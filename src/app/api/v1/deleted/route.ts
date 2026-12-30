import { NextResponse } from "next/server";
import { logged } from "@/lib/auditLog";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { canAccessBranchRecord, logAudit, requireTenant, type TenantContext } from "@/lib/auth";
import { handleApiError } from "@/lib/api";
import { canPerform, type AppModule } from "@/lib/permissions";
import { withPortfolio } from "@/lib/portfolio/record";
import { BIN_MODULES, NAMES, RestoreError, restoreRecord, type BinModel } from "@/lib/recycleBin";

export const dynamic = "force-dynamic";

const mayDelete = (ctx: TenantContext, module: AppModule) => ctx.isSystemAdmin || canPerform(ctx.role, module, "delete");

type Named = { id: string; label: string; detail: string | null };
type Where = { companyId: string; isActive: boolean };

/** Records that are only hidden when somebody archives them. Restoring one shows it again. */
const ARCHIVES: Record<string, { module: AppModule; name: string; list: (where: Where) => Promise<Named[]>; show: (id: string, companyId: string) => Promise<{ count: number }> }> = {
  Client: {
    module: "crm", name: "client",
    list: async (where) => (await prisma.client.findMany({ where, orderBy: { updatedAt: "desc" } })).map((c) => ({ id: c.id, label: c.name, detail: c.phone })),
    show: (id, companyId) => prisma.client.updateMany({ where: { id, companyId, isActive: false }, data: { isActive: true } }),
  },
  Vendor: {
    module: "crm", name: "supplier",
    list: async (where) => (await prisma.vendor.findMany({ where, orderBy: { name: "asc" } })).map((v) => ({ id: v.id, label: v.name, detail: v.trade })),
    show: (id, companyId) => prisma.vendor.updateMany({ where: { id, companyId, isActive: false }, data: { isActive: true } }),
  },
  InventoryItem: {
    module: "procurement", name: "stock item",
    list: async (where) => (await prisma.inventoryItem.findMany({ where, orderBy: { name: "asc" } })).map((i) => ({ id: i.id, label: i.name, detail: i.sku })),
    show: (id, companyId) => prisma.inventoryItem.updateMany({ where: { id, companyId, isActive: false }, data: { isActive: true } }),
  },
  FinancialAccount: {
    module: "finance", name: "account",
    list: async (where) => (await prisma.financialAccount.findMany({ where, orderBy: { name: "asc" } })).map((a) => ({ id: a.id, label: a.name, detail: a.bankName })),
    show: (id, companyId) => prisma.financialAccount.updateMany({ where: { id, companyId, isActive: false }, data: { isActive: true } }),
  },
  Employee: {
    module: "workforce", name: "employee",
    list: async (where) => (await prisma.employee.findMany({ where, orderBy: { fullName: "asc" } })).map((e) => ({ id: e.id, label: e.fullName, detail: e.designation })),
    show: (id, companyId) => prisma.employee.updateMany({ where: { id, companyId, isActive: false }, data: { isActive: true } }),
  },
  Vehicle: {
    module: "workforce", name: "vehicle",
    list: async (where) => (await prisma.vehicle.findMany({ where, orderBy: { plateNo: "asc" } })).map((v) => ({ id: v.id, label: v.plateNo, detail: v.brand })),
    show: (id, companyId) => prisma.vehicle.updateMany({ where: { id, companyId, isActive: false }, data: { isActive: true } }),
  },
  ServiceItem: {
    module: "settings", name: "service",
    list: async (where) => (await prisma.serviceItem.findMany({ where, orderBy: { name: "asc" } })).map((s) => ({ id: s.id, label: s.name, detail: null })),
    show: (id, companyId) => prisma.serviceItem.updateMany({ where: { id, companyId, isActive: false }, data: { isActive: true } }),
  },
  ExpenseHeader: {
    module: "settings", name: "expense header",
    list: async (where) => (await prisma.expenseHeader.findMany({ where, orderBy: { name: "asc" } })).map((h) => ({ id: h.id, label: h.name, detail: null })),
    show: (id, companyId) => prisma.expenseHeader.updateMany({ where: { id, companyId, isActive: false }, data: { isActive: true } }),
  },
  GradeCategory: {
    module: "settings", name: "client category",
    list: async (where) => (await prisma.gradeCategory.findMany({ where, orderBy: { name: "asc" } })).map((g) => ({ id: g.id, label: g.name, detail: null })),
    show: (id, companyId) => prisma.gradeCategory.updateMany({ where: { id, companyId, isActive: false }, data: { isActive: true } }),
  },
  Designation: {
    module: "settings", name: "job title",
    list: async (where) => (await prisma.designation.findMany({ where, orderBy: { name: "asc" } })).map((d) => ({ id: d.id, label: d.name, detail: d.department })),
    show: (id, companyId) => prisma.designation.updateMany({ where: { id, companyId, isActive: false }, data: { isActive: true } }),
  },
  TaxCode: {
    module: "settings", name: "tax code",
    list: async (where) => (await prisma.taxCode.findMany({ where, orderBy: { code: "asc" } })).map((t) => ({ id: t.id, label: t.name, detail: t.code })),
    show: (id, companyId) => prisma.taxCode.updateMany({ where: { id, companyId, isActive: false }, data: { isActive: true } }),
  },
  Branch: {
    module: "settings", name: "branch",
    list: async (where) => (await prisma.branch.findMany({ where, orderBy: { name: "asc" } })).map((b) => ({ id: b.id, label: b.name, detail: b.code })),
    show: (id, companyId) => prisma.branch.updateMany({ where: { id, companyId, isActive: false }, data: { isActive: true } }),
  },
};

/** Kinds of deleted record this person may bring back. */
const readableModels = (ctx: TenantContext) => (Object.keys(BIN_MODULES) as BinModel[]).filter((m) => mayDelete(ctx, BIN_MODULES[m]));

/** A copy without a branch belongs to the whole company, as the record did. */
const inBranch = (ctx: TenantContext): Prisma.DeletedRecordWhereInput => (ctx.allBranchesAccess ? {} : { OR: [{ branchId: null }, { branchId: { in: ctx.allowedBranchIds } }] });

export async function GET(req: Request) {
  const auth = await requireTenant(req);
  if ("error" in auth) return auth.error;
  const { ctx } = auth;
  const models = readableModels(ctx);
  if (!models.length) return NextResponse.json({ error: "Only an Admin or Branch Admin can see deleted records" }, { status: 403 });
  try {
    const archives = Object.entries(ARCHIVES).filter(([, a]) => mayDelete(ctx, a.module));
    const [deleted, archived] = await Promise.all([
      // The copy itself holds prices and contacts, so it never leaves the server.
      prisma.deletedRecord.findMany({
        where: { companyId: ctx.companyId, restoredAt: null, model: { in: models }, ...inBranch(ctx) },
        select: { id: true, model: true, label: true, extraRows: true, deletedByName: true, deletedAt: true },
        orderBy: { deletedAt: "desc" },
        take: 300,
      }),
      Promise.all(archives.map(async ([kind, a]) => (await a.list({ companyId: ctx.companyId, isActive: false })).map((x) => ({ ...x, kind, kindName: a.name })))),
    ]);
    const visible = archived.flat().filter((a) => a.kind !== "Branch" || canAccessBranchRecord(ctx, a.id));
    return NextResponse.json({ deleted: deleted.map((d) => ({ ...d, kindName: NAMES[d.model as BinModel] ?? d.model })), archived: visible });
  } catch (err) {
    return handleApiError(err);
  }
}

export const POST = logged(withPortfolio(postHandler));

async function postHandler(req: Request) {
  const auth = await requireTenant(req);
  if ("error" in auth) return auth.error;
  const { ctx } = auth;
  try {
    const body = z.object({ id: z.string().min(1), archive: z.string().optional() }).parse(await req.json());
    if (body.archive) {
      const archive = Object.hasOwn(ARCHIVES, body.archive) ? ARCHIVES[body.archive] : null;
      if (!archive || !mayDelete(ctx, archive.module) || (body.archive === "Branch" && !canAccessBranchRecord(ctx, body.id))) return NextResponse.json({ error: "Your role cannot restore this" }, { status: 403 });
      const shown = await archive.show(body.id, ctx.companyId);
      if (!shown.count) return NextResponse.json({ error: "This record was already restored" }, { status: 409 });
      await logAudit(ctx.companyId, ctx.userId, "RESTORE", body.archive, body.id, `Restored ${archive.name}`);
      return NextResponse.json({ ok: true });
    }
    const record = await prisma.deletedRecord.findFirst({ where: { id: body.id, companyId: ctx.companyId, ...inBranch(ctx) }, select: { model: true, recordId: true } });
    if (!record) return NextResponse.json({ error: "Record not found" }, { status: 404 });
    if (!readableModels(ctx).includes(record.model as BinModel)) return NextResponse.json({ error: "Your role cannot restore this" }, { status: 403 });
    const restored = await restoreRecord(ctx, body.id);
    await logAudit(ctx.companyId, ctx.userId, "RESTORE", restored.model, restored.recordId, `Restored ${restored.label}`);
    return NextResponse.json({ ok: true, recordId: restored.recordId, label: restored.label });
  } catch (err) {
    if (err instanceof RestoreError) return NextResponse.json({ error: err.message }, { status: 409 });
    return handleApiError(err);
  }
}
