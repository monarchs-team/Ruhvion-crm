import { NextResponse } from "next/server";
import { logged } from "@/lib/auditLog";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getBranchFilter, logAudit, nextDocNumber, requireTenant, type TenantContext } from "@/lib/auth";
import { byProject, refuseOtherBranch } from "@/lib/branchScope";
import { canOrderSupplies, canPerform, canSetOrderLimits, canViewBank, canViewPrices } from "@/lib/permissions";
import { deleteWithCopy } from "@/lib/recycleBin";
import { hidePrices } from "@/lib/redact";
import { refuseOverBudget } from "@/lib/projectCosts";
import { handleApiError, num, round2 } from "@/lib/api";

const seesPrices = (ctx: TenantContext) => canViewPrices(ctx.role, ctx.isSystemAdmin, ctx.extraAccess);

/** Orders, bills and approval limits are all about amounts. Stock and suppliers can be kept without seeing any. */
const PRICED = new Set(["purchase_order", "po_status", "purchase_bill", "bill_void", "po_approval_level"]);
const AMOUNTS = ["unitCost", "oldBalance"] as const;

/** Refuses priced records to people who can't see prices, and drops amounts they send with the rest, so real ones aren't overwritten. */
function refusePriced(ctx: TenantContext, entity: string, body: Record<string, unknown>): NextResponse | null {
  if ((entity === "purchase_order" || entity === "po_status") && !canOrderSupplies(ctx.role, ctx.isSystemAdmin)) {
    return NextResponse.json({ error: `Your role (${ctx.role}) can look at supplier orders, but not change them` }, { status: 403 });
  }
  if (entity === "po_approval_level" && !canSetOrderLimits(ctx.role, ctx.isSystemAdmin)) {
    return NextResponse.json({ error: `Your role (${ctx.role}) cannot set who approves supplier orders` }, { status: 403 });
  }
  if (seesPrices(ctx)) return null;
  if (PRICED.has(entity)) return NextResponse.json({ error: `Your role (${ctx.role}) cannot work with supplier prices` }, { status: 403 });
  for (const key of AMOUNTS) delete body[key];
  return null;
}

export async function GET(req: Request) {
  const auth = await requireTenant(req, undefined, { module: "procurement", action: "view" });
  if ("error" in auth) return auth.error;
  const { ctx } = auth;
  const { companyId } = ctx;
  const showPrices = seesPrices(ctx);
  const inBranch = byProject(ctx);
  const bf = getBranchFilter(ctx);
  if ("error" in bf) return bf.error;

  try {
    const [vendors, items, movements, purchaseOrders, purchaseBills, projects, boqs, poApprovalLevels] = await Promise.all([
      prisma.vendor.findMany({ where: { companyId, isActive: true }, orderBy: { createdAt: "desc" } }),
      prisma.inventoryItem.findMany({ where: { companyId, isActive: true }, orderBy: { name: "asc" } }),
      prisma.stockMovement.findMany({ where: { companyId, ...inBranch }, include: { item: { select: { sku: true, name: true, unit: true } }, project: { select: { projectCode: true } } }, orderBy: { movedAt: "desc" }, take: 100 }),
      prisma.purchaseOrder.findMany({ where: { companyId, ...inBranch }, include: { vendor: { select: { name: true, vendorType: true } }, project: { select: { projectCode: true } }, lines: true }, orderBy: { createdAt: "desc" } }),
      prisma.purchaseBill.findMany({ where: { companyId, ...inBranch }, include: { vendor: { select: { name: true } }, project: { select: { projectCode: true } }, purchaseOrder: { select: { poNo: true } } }, orderBy: { createdAt: "desc" } }),
      prisma.project.findMany({ where: { companyId, ...bf.where }, select: { id: true, projectCode: true, name: true }, orderBy: { createdAt: "desc" } }),
      prisma.boq.findMany({ where: { companyId, ...bf.where }, select: { id: true, boqNo: true, docType: true, companyName: true, grandTotal: true, status: true }, orderBy: { createdAt: "desc" } }),
      prisma.poApprovalLevel.findMany({ where: { companyId }, orderBy: { levelNumber: "asc" } }),
    ]);

    const priced = <T,>(value: T): T => (showPrices ? value : hidePrices(value));
    return NextResponse.json({
      showPrices,
      vendors: priced(vendors.map((v) => ({ ...v, oldBalance: num(v.oldBalance) }))),
      items: priced(items.map((i) => ({ ...i, unitCost: num(i.unitCost), stockQty: num(i.stockQty), reorderLevel: num(i.reorderLevel) }))),
      movements: priced(movements.map((m) => ({ ...m, qty: num(m.qty), unitCost: num(m.unitCost) }))),
      purchaseOrders: !showPrices ? [] : purchaseOrders.map((p) => ({ ...p, subtotal: num(p.subtotal), taxAmount: num(p.taxAmount), grandTotal: num(p.grandTotal), taxRate: num(p.taxRate), retentionPercent: num(p.retentionPercent) })),
      purchaseBills: !showPrices ? [] : purchaseBills.map((b) => ({ ...b, baseAmount: num(b.baseAmount), taxAmount: num(b.taxAmount), totalAmount: num(b.totalAmount), paidAmount: num(b.paidAmount) })),
      projects,
      boqs: !showPrices ? [] : boqs.map((b) => ({ ...b, grandTotal: num(b.grandTotal) })),
      poApprovalLevels: !showPrices || !canViewBank(ctx.role, ctx.isSystemAdmin) ? [] : poApprovalLevels.map((l) => ({ ...l, amountLimit: l.amountLimit !== null ? num(l.amountLimit) : null })),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

async function postHandler(req: Request) {
  const auth = await requireTenant(req, undefined, { module: "procurement", action: "create" });
  if ("error" in auth) return auth.error;
  const { ctx } = auth;
  const body = await req.json();
  const entity = String(body.entity || "");

  const refused = refusePriced(ctx, entity, body);
  if (refused) return refused;

  try {
    const elsewhere = await refuseOtherBranch(ctx, { projectId: body.projectId, links: { purchase_order: body.purchaseOrderId } });
    if (elsewhere) return elsewhere;
    if (entity === "vendor") {
      const data = z.object({
        vendorType: z.enum(["SUPPLIER", "SUBCONTRACTOR"]).default("SUPPLIER"),
        name: z.string().min(2),
        phone: z.string().min(3),
        email: z.string().email().optional().or(z.literal("")),
        trnNumber: z.string().optional(),
        address: z.string().optional(),
        trade: z.string().optional(),
        oldBalance: z.coerce.number().min(0).default(0),
      }).parse(body);

      const vendor = await prisma.vendor.create({
        data: {
          companyId: ctx.companyId,
          vendorType: data.vendorType,
          name: data.name,
          phone: data.phone,
          email: data.email || null,
          trnNumber: data.trnNumber || null,
          address: data.address || null,
          trade: data.trade || null,
          oldBalance: data.oldBalance,
          createdByName: ctx.userName,
        },
      });
      await logAudit(ctx.companyId, ctx.userId, "CREATE", "Vendor", vendor.id, `Added ${vendor.vendorType} ${vendor.name}`);
      return NextResponse.json(vendor, { status: 201 });
    }

    if (entity === "item") {
      const data = z.object({
        sku: z.string().min(1),
        name: z.string().min(2),
        category: z.string().default("Material"),
        unit: z.string().default("PCS"),
        unitCost: z.coerce.number().min(0).default(0),
        stockQty: z.coerce.number().min(0).default(0),
        reorderLevel: z.coerce.number().min(0).default(0),
        warehouse: z.string().default("Main Store"),
      }).parse(body);

      const item = await prisma.inventoryItem.create({
        data: { companyId: ctx.companyId, ...data },
      });
      if (data.stockQty > 0) {
        await prisma.stockMovement.create({
          data: {
            companyId: ctx.companyId,
            itemId: item.id,
            movementType: "GRN",
            qty: data.stockQty,
            unitCost: data.unitCost,
            referenceNo: "OPENING",
            notes: "Initial stock",
          },
        });
      }
      return NextResponse.json(item, { status: 201 });
    }

    if (entity === "stock_movement") {
      const data = z.object({
        itemId: z.string().min(1),
        projectId: z.string().optional().or(z.literal("")),
        movementType: z.enum(["GRN", "ISSUE_TO_PROJECT", "RETURN", "TRANSFER", "ADJUSTMENT"]),
        qty: z.coerce.number().min(0.01),
        unitCost: z.coerce.number().min(0).optional(),
        referenceNo: z.string().optional(),
        notes: z.string().optional(),
      }).parse(body);

      const item = await prisma.inventoryItem.findFirst({ where: { id: data.itemId, companyId: ctx.companyId } });
      if (!item) return NextResponse.json({ error: "Inventory item not found" }, { status: 404 });

      const isOut = data.movementType === "ISSUE_TO_PROJECT";
      const result = await prisma.$transaction(async (tx) => {
        const mv = await tx.stockMovement.create({
          data: {
            companyId: ctx.companyId,
            itemId: item.id,
            projectId: data.projectId || null,
            movementType: data.movementType,
            qty: data.qty,
            unitCost: data.unitCost ?? num(item.unitCost),
            referenceNo: data.referenceNo || null,
            notes: data.notes || null,
          },
        });
        await tx.inventoryItem.update({
          where: { id: item.id },
          data: { stockQty: isOut ? { decrement: data.qty } : { increment: data.qty } },
        });
        return mv;
      });
      await logAudit(ctx.companyId, ctx.userId, "STOCK_MOVE", "InventoryItem", item.id, `${data.movementType} ${data.qty} ${item.unit} of ${item.sku}`);
      return NextResponse.json(seesPrices(ctx) ? result : hidePrices(result), { status: 201 });
    }

    if (entity === "purchase_order") {
      const data = z.object({
        poType: z.enum(["MATERIAL", "SUBCONTRACT"]).default("MATERIAL"),
        vendorId: z.string().min(1),
        projectId: z.string().optional().or(z.literal("")),
        subtotal: z.coerce.number().min(0.01),
        retentionPercent: z.coerce.number().min(0).max(50).default(0),
        description: z.string().optional(),
        notes: z.string().optional(),
      }).parse(body);

      const vendor = await prisma.vendor.findFirst({ where: { id: data.vendorId, companyId: ctx.companyId } });
      if (!vendor) return NextResponse.json({ error: "Vendor not found" }, { status: 404 });

      const taxRate = ctx.defaultTaxRate;
      const taxAmount = round2((data.subtotal * taxRate) / 100);
      const grandTotal = round2(data.subtotal + taxAmount);
      const poNo = await nextDocNumber(
        ctx.companyId,
        data.poType === "SUBCONTRACT" ? "SUB_PO" : "PO",
        data.poType === "SUBCONTRACT" ? "SPO-" : "PO-",
      );

      const po = await prisma.purchaseOrder.create({
        data: {
          companyId: ctx.companyId,
          poNo,
          poType: data.poType,
          vendorId: vendor.id,
          projectId: data.projectId || null,
          subtotal: data.subtotal,
          taxRate,
          taxAmount,
          grandTotal,
          retentionPercent: data.retentionPercent,
          status: canPerform(ctx.role, "procurement", "approve") ? "APPROVED" : "DRAFT",
          notes: data.notes || null,
          lines: { create: [{ description: data.description || `${data.poType} Order`, unit: "LOT", qty: 1, unitPrice: data.subtotal, totalAmount: data.subtotal }] },
        },
      });
      await logAudit(ctx.companyId, ctx.userId, "CREATE", "PurchaseOrder", po.id, `Created ${po.poNo} (${ctx.currency} ${grandTotal})`);
      return NextResponse.json(po, { status: 201 });
    }

    if (entity === "purchase_bill") {
      const data = z.object({
        vendorId: z.string().min(1),
        projectId: z.string().optional().or(z.literal("")),
        purchaseOrderId: z.string().optional().or(z.literal("")),
        sourceType: z.enum(["PROJECT", "JOBCARD", "OVERHEAD"]).default("PROJECT"),
        vendorBillNo: z.string().optional(),
        baseAmount: z.coerce.number().min(0.01),
        hasVat: z.boolean().optional().default(true),
        particulars: z.string().optional(),
      }).parse(body);

      const vendor = await prisma.vendor.findFirst({ where: { id: data.vendorId, companyId: ctx.companyId } });
      if (!vendor) return NextResponse.json({ error: "Vendor not found" }, { status: 404 });

      const taxAmount = data.hasVat ? round2((data.baseAmount * ctx.defaultTaxRate) / 100) : 0;
      const totalAmount = round2(data.baseAmount + taxAmount);
      const billNo = await nextDocNumber(ctx.companyId, "BILL", "BILL-");

      if (data.projectId && !(await prisma.project.count({ where: { id: data.projectId, companyId: ctx.companyId } }))) return NextResponse.json({ error: "Project not found" }, { status: 404 });
      const bill = await prisma.$transaction(async (tx) => {
        const refusal = await refuseOverBudget(tx, ctx.companyId, { projectId: data.projectId || null, category: "PURCHASE", amount: data.baseAmount }, ctx.currency);
        return refusal ?? tx.purchaseBill.create({
          data: {
            companyId: ctx.companyId,
            billNo,
            vendorBillNo: data.vendorBillNo || null,
            sourceType: data.sourceType,
            vendorId: vendor.id,
            projectId: data.projectId || null,
            purchaseOrderId: data.purchaseOrderId || null,
            baseAmount: data.baseAmount,
            taxAmount,
            totalAmount,
            particulars: data.particulars || null,
          },
        });
      });
      if ("overBudget" in bill) return NextResponse.json(bill, { status: 409 });
      await logAudit(ctx.companyId, ctx.userId, "CREATE", "PurchaseBill", bill.id, `Recorded bill ${bill.billNo} (${ctx.currency} ${totalAmount})`);
      return NextResponse.json(bill, { status: 201 });
    }

    if (entity === "po_approval_level") {
      const data = z.object({
        levelNumber: z.coerce.number().int().min(1),
        levelName: z.string().min(2),
        amountLimit: z.coerce.number().min(0).optional().nullable(),
        requiredDesignations: z.string().optional(),
        requiredApprovers: z.coerce.number().int().min(1).default(1),
      }).parse(body);
      const lvl = await prisma.poApprovalLevel.upsert({
        where: { companyId_levelNumber: { companyId: ctx.companyId, levelNumber: data.levelNumber } },
        create: {
          companyId: ctx.companyId,
          levelNumber: data.levelNumber,
          levelName: data.levelName.trim(),
          amountLimit: data.amountLimit ?? null,
          requiredDesignations: data.requiredDesignations || null,
          requiredApprovers: data.requiredApprovers,
        },
        update: {
          levelName: data.levelName.trim(),
          amountLimit: data.amountLimit ?? null,
          requiredDesignations: data.requiredDesignations || null,
          requiredApprovers: data.requiredApprovers,
        },
      });
      await logAudit(ctx.companyId, ctx.userId, "CREATE", "PoApprovalLevel", lvl.id, `Saved PO approval level ${lvl.levelNumber}: ${lvl.levelName}`);
      return NextResponse.json(lvl, { status: 201 });
    }

    return NextResponse.json({ error: "Unsupported entity" }, { status: 400 });
  } catch (err) {
    return handleApiError(err);
  }
}

export const POST = logged(postHandler);

async function patchHandler(req: Request) {
  const body = await req.json();
  const entity = String(body.entity || "");
  const id = String(body.id || "");
  if (!id) return NextResponse.json({ error: "id is required" }, { status: 400 });

  const action = entity === "bill_void" || (entity === "po_status" && body.status === "APPROVED") ? "approve" : "edit";
  const auth = await requireTenant(req, undefined, { module: "procurement", action });
  if ("error" in auth) return auth.error;
  const { ctx } = auth;

  const refused = refusePriced(ctx, entity, body);
  if (refused) return refused;

  try {
    const elsewhere = await refuseOtherBranch(ctx, { entity, id, projectId: body.projectId });
    if (elsewhere) return elsewhere;
    if (entity === "vendor") {
      const updated = await prisma.vendor.updateMany({
        where: { id, companyId: ctx.companyId },
        data: {
          name: body.name ? String(body.name) : undefined,
          vendorType: body.vendorType === "SUBCONTRACTOR" ? "SUBCONTRACTOR" : body.vendorType === "SUPPLIER" ? "SUPPLIER" : undefined,
          phone: body.phone ? String(body.phone) : undefined,
          trade: body.trade !== undefined ? String(body.trade || "") : undefined,
          trnNumber: body.trnNumber !== undefined ? String(body.trnNumber || "") : undefined,
          oldBalance: body.oldBalance !== undefined ? num(body.oldBalance) : undefined,
        },
      });
      if (updated.count === 0) return NextResponse.json({ error: "Vendor not found" }, { status: 404 });
      await logAudit(ctx.companyId, ctx.userId, "UPDATE", "Vendor", id, `Updated vendor ${body.name || id}`);
      return NextResponse.json({ ok: true });
    }

    if (entity === "item") {
      const updated = await prisma.inventoryItem.updateMany({
        where: { id, companyId: ctx.companyId },
        data: {
          name: body.name ? String(body.name) : undefined,
          category: body.category ? String(body.category) : undefined,
          unit: body.unit ? String(body.unit) : undefined,
          unitCost: body.unitCost !== undefined ? num(body.unitCost) : undefined,
          reorderLevel: body.reorderLevel !== undefined ? num(body.reorderLevel) : undefined,
          warehouse: body.warehouse ? String(body.warehouse) : undefined,
        },
      });
      if (updated.count === 0) return NextResponse.json({ error: "Item not found" }, { status: 404 });
      return NextResponse.json({ ok: true });
    }

    if (entity === "po_status" || entity === "purchase_order") {
      const existing = await prisma.purchaseOrder.findFirst({ where: { id, companyId: ctx.companyId } });
      if (!existing) return NextResponse.json({ error: "PO not found" }, { status: 404 });
      const subtotal = body.subtotal !== undefined ? num(body.subtotal) : num(existing.subtotal);
      const status = body.status ? String(body.status) : existing.status;
      if (!canPerform(ctx.role, "procurement", "approve")) {
        const unapproved = ["DRAFT", "REJECTED"].includes(existing.status);
        if (unapproved && !["DRAFT", "REJECTED", "CANCELLED"].includes(status)) {
          return NextResponse.json({ error: `${existing.poNo} must be approved first` }, { status: 403 });
        }
        if (!unapproved && round2(subtotal) !== num(existing.subtotal)) {
          return NextResponse.json({ error: `${existing.poNo} is already approved. Set it back to DRAFT to change the amount.` }, { status: 409 });
        }
      }
      const taxRate = num(existing.taxRate);
      const taxAmount = round2((subtotal * taxRate) / 100);
      await prisma.purchaseOrder.update({
        where: { id: existing.id },
        data: {
          status,
          subtotal,
          taxAmount,
          grandTotal: round2(subtotal + taxAmount),
          retentionPercent: body.retentionPercent !== undefined ? num(body.retentionPercent) : existing.retentionPercent,
          notes: body.notes !== undefined ? String(body.notes) : existing.notes,
        },
      });
      if (status !== existing.status) await logAudit(ctx.companyId, ctx.userId, "UPDATE", "PurchaseOrder", existing.id, `${existing.poNo}: ${existing.status} to ${status}`);
      return NextResponse.json({ ok: true });
    }

    if (entity === "purchase_bill") {
      const existing = await prisma.purchaseBill.findFirst({ where: { id, companyId: ctx.companyId } });
      if (!existing) return NextResponse.json({ error: "Bill not found" }, { status: 404 });
      const base = body.baseAmount !== undefined ? num(body.baseAmount) : num(existing.baseAmount);
      const tax = existing.taxAmount && num(existing.taxAmount) > 0 ? round2((base * ctx.defaultTaxRate) / 100) : 0;
      const refusal = await prisma.$transaction(async (tx) => {
        const over = base > num(existing.baseAmount) ? await refuseOverBudget(tx, ctx.companyId, { projectId: existing.projectId, category: "PURCHASE", amount: base, replaces: { billId: existing.id } }, ctx.currency) : null;
        if (over) return over;
        await tx.purchaseBill.update({
          where: { id: existing.id },
          data: {
            vendorBillNo: body.vendorBillNo !== undefined ? String(body.vendorBillNo || "") : existing.vendorBillNo,
            particulars: body.particulars !== undefined ? String(body.particulars || "") : existing.particulars,
            baseAmount: base,
            taxAmount: tax,
            totalAmount: round2(base + tax),
          },
        });
        return null;
      });
      if (refusal) return NextResponse.json(refusal, { status: 409 });
      return NextResponse.json({ ok: true });
    }

    if (entity === "bill_void") {
      const updated = await prisma.purchaseBill.updateMany({ where: { id, companyId: ctx.companyId }, data: { status: "VOID" } });
      if (updated.count === 0) return NextResponse.json({ error: "Bill not found" }, { status: 404 });
      await logAudit(ctx.companyId, ctx.userId, "VOID", "PurchaseBill", id, `Voided purchase bill ${id}`);
      return NextResponse.json({ ok: true });
    }

    return NextResponse.json({ error: "Unsupported patch entity" }, { status: 400 });
  } catch (err) {
    return handleApiError(err);
  }
}

export const PATCH = logged(patchHandler);

async function deleteHandler(req: Request) {
  const auth = await requireTenant(req, undefined, { module: "procurement", action: "delete" });
  if ("error" in auth) return auth.error;
  const { ctx } = auth;
  const url = new URL(req.url);
  const entity = url.searchParams.get("entity") || "";
  const id = url.searchParams.get("id") || "";
  if (!entity || !id) return NextResponse.json({ error: "entity and id are required" }, { status: 400 });

  try {
    const elsewhere = await refuseOtherBranch(ctx, { entity, id });
    if (elsewhere) return elsewhere;
    if (entity === "vendor") {
      const updated = await prisma.vendor.updateMany({ where: { id, companyId: ctx.companyId }, data: { isActive: false } });
      if (updated.count === 0) return NextResponse.json({ error: "Vendor not found" }, { status: 404 });
      await logAudit(ctx.companyId, ctx.userId, "ARCHIVE", "Vendor", id, `Archived vendor ${id}`);
      return NextResponse.json({ ok: true, mode: "archived" });
    }
    if (entity === "item") {
      const updated = await prisma.inventoryItem.updateMany({ where: { id, companyId: ctx.companyId }, data: { isActive: false } });
      if (updated.count === 0) return NextResponse.json({ error: "Item not found" }, { status: 404 });
      await logAudit(ctx.companyId, ctx.userId, "ARCHIVE", "InventoryItem", id, `Archived item ${id}`);
      return NextResponse.json({ ok: true, mode: "archived" });
    }
    if (entity === "stock_movement") {
      const mv = await prisma.stockMovement.findFirst({ where: { id, companyId: ctx.companyId }, include: { item: { select: { name: true, unit: true } }, project: { select: { branchId: true } } } });
      if (!mv) return NextResponse.json({ error: "Movement not found" }, { status: 404 });
      const wasOut = mv.movementType === "ISSUE_TO_PROJECT";
      await prisma.$transaction(async (tx) => {
        await deleteWithCopy(tx, ctx, { model: "StockMovement", id: mv.id, label: `Stock movement, ${num(mv.qty)} ${mv.item.unit} of ${mv.item.name}`, branchId: mv.project?.branchId });
        await tx.inventoryItem.updateMany({
          where: { id: mv.itemId, companyId: ctx.companyId },
          data: { stockQty: wasOut ? { increment: num(mv.qty) } : { decrement: num(mv.qty) } },
        });
      });
      await logAudit(ctx.companyId, ctx.userId, "DELETE", "StockMovement", id, `Deleted movement ${id} & rolled back stock`);
      return NextResponse.json({ ok: true });
    }
    if (entity === "purchase_order") {
      const po = await prisma.purchaseOrder.findFirst({ where: { id, companyId: ctx.companyId }, include: { vendor: { select: { name: true } }, project: { select: { branchId: true } } } });
      if (!po) return NextResponse.json({ error: "PO not found" }, { status: 404 });
      await prisma.$transaction((tx) => deleteWithCopy(tx, ctx, { model: "PurchaseOrder", id, label: `Supplier order ${po.poNo}, ${po.vendor.name}`, branchId: po.project?.branchId }));
      await logAudit(ctx.companyId, ctx.userId, "DELETE", "PurchaseOrder", id, `Deleted PO ${id}`);
      return NextResponse.json({ ok: true });
    }
    if (entity === "po_approval_level") {
      const del = await prisma.poApprovalLevel.deleteMany({ where: { id, companyId: ctx.companyId } });
      if (del.count === 0) return NextResponse.json({ error: "Approval level not found" }, { status: 404 });
      return NextResponse.json({ ok: true });
    }
    return NextResponse.json({ error: "Unsupported delete entity" }, { status: 400 });
  } catch (err) {
    return handleApiError(err);
  }
}

export const DELETE = logged(deleteHandler);
