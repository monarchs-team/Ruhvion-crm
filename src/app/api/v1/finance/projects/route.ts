import { NextResponse } from "next/server";
import { logged } from "@/lib/auditLog";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { canAccessBranchRecord, getBranchFilter, logAudit, nextDocNumber, requireTenant } from "@/lib/auth";
import { handleApiError, num, round2 } from "@/lib/api";
import { canApproveBudget, canPerform, needsApprovalReason } from "@/lib/permissions";
import { billingStates, contractValue, MONEY_INCLUDE, projectCosts } from "@/lib/projectCosts";
import { COST_CATEGORIES, stageAmounts, stagesFromTerms, stagesProblem } from "@/lib/projectMoney";
import { withPortfolio } from "@/lib/portfolio/record";

const refuse = (error: string, status = 403) => NextResponse.json({ error }, { status });

/** Contract, billing stages, costs against budget and profit of each project. All amounts are without VAT unless they say so. */
export async function GET(req: Request) {
  const auth = await requireTenant(req, undefined, { module: "finance", action: "view" });
  if ("error" in auth) return auth.error;
  const { ctx } = auth;
  const bf = getBranchFilter(ctx);
  if ("error" in bf) return bf.error;

  try {
    const rows = await prisma.project.findMany({
      where: { companyId: ctx.companyId, ...bf.where, status: { not: "CANCELLED" } },
      include: {
        ...MONEY_INCLUDE,
        schedules: { where: { status: "ACTIVE" }, include: { items: { orderBy: { startDate: "asc" } } } },
        invoices: { where: { status: { not: "VOID" } }, select: { invoiceType: true, subtotal: true, discount: true, grandTotal: true, paidAmount: true } },
      },
      orderBy: { createdAt: "desc" },
    });

    return NextResponse.json({
      currency: ctx.currency,
      canEdit: ctx.isSystemAdmin || canPerform(ctx.role, "finance", "edit"),
      canApproveBudget: canApproveBudget(ctx.role, ctx.isSystemAdmin),
      needsReason: needsApprovalReason(ctx.role, ctx.isSystemAdmin),
      projects: rows.map((p) => {
        const contract = contractValue(p);
        const states = billingStates(p);
        const amounts = stageAmounts(contract, states.map((s) => num(s.percent)));
        const sign = (i: { invoiceType: string }) => (i.invoiceType === "CREDIT_NOTE" ? -1 : 1);
        const invoicedWithVat = round2(p.invoices.reduce((sum, i) => sum + sign(i) * num(i.grandTotal), 0));
        const collected = round2(p.invoices.reduce((sum, i) => sum + sign(i) * num(i.paidAmount), 0));
        // Incurred and paid are different things: a cost counts when it is entered, also when its cheque is still to clear.
        const unpaid = p.expenses.reduce((sum, e) => sum + (e.cheque && e.cheque.status !== "CLEARED" ? num(e.totalAmount) : 0), 0) + p.purchaseBills.reduce((sum, b) => sum + Math.max(0, num(b.totalAmount) - num(b.paidAmount)), 0);
        return {
          id: p.id, projectCode: p.projectCode, name: p.name, clientName: p.clientName, status: p.status, progressPct: p.progressPct,
          quoteNo: p.quotation?.quoteNo ?? null,
          paymentTerms: p.quotation?.paymentTerms ?? null,
          contract,
          invoiced: round2(p.invoices.reduce((sum, i) => sum + sign(i) * (num(i.subtotal) - num(i.discount)), 0)),
          invoicedWithVat,
          collected,
          outstanding: round2(invoicedWithVat - collected),
          unpaidCosts: round2(unpaid),
          costs: projectCosts(p),
          stages: states.map((s, i) => ({
            id: s.id, label: s.label, percent: num(s.percent), trigger: s.trigger, activityCode: s.activityCode, state: s.state, amount: amounts[i],
            invoice: s.invoice && s.invoice.status !== "VOID" ? { invoiceNo: s.invoice.invoiceNo, dueDate: s.invoice.dueDate, grandTotal: num(s.invoice.grandTotal), paidAmount: num(s.invoice.paidAmount) } : null,
          })),
          suggestedStages: states.length ? [] : stagesFromTerms(p.quotation?.paymentTerms),
          activities: (p.schedules[0]?.items ?? []).map((a) => ({ code: a.activityCode || a.id, name: a.activityName, isInvoiceMilestone: a.isInvoiceMilestone })),
          budgetRequests: p.budgetRequests.map((r) => ({ id: r.id, category: r.category, amount: num(r.amount), reason: r.reason, status: r.status, requestedByName: r.requestedByName, requestedAt: r.requestedAt, decidedByName: r.decidedByName, answer: r.answer })),
        };
      }),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

const id = z.string().min(1);
const input = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("save_stages"),
    projectId: id,
    stages: z.array(z.object({ id: z.string().optional(), label: z.string().trim().max(120), percent: z.coerce.number().min(0).max(100).transform(round2), trigger: z.enum(["BEFORE_START", "ACTIVITY", "COMPLETION"]), activityCode: z.string().nullish() })).max(20),
  }),
  z.object({ action: z.literal("create_invoice"), projectId: id, stageId: id }),
  z.object({ action: z.literal("ask_budget"), projectId: id, category: z.enum(COST_CATEGORIES), amount: z.coerce.number().positive("Fill in an amount").max(1_000_000_000).transform(round2), reason: z.string().trim().min(3, "Write why more budget is needed").max(1000) }),
  z.object({ action: z.literal("decide_budget"), projectId: id, requestId: id, decision: z.enum(["APPROVE", "REJECT"]), comments: z.string().trim().max(1000).optional() }),
]);

export const PATCH = logged(withPortfolio(async (req: Request) => {
  const auth = await requireTenant(req);
  if ("error" in auth) return auth.error;
  const { ctx } = auth;

  try {
    const parsed = input.safeParse(await req.json());
    if (!parsed.success) return refuse(parsed.error.issues[0].message, 400);
    const body = parsed.data;
    const may = (module: "finance" | "procurement", action: "create" | "edit") => ctx.isSystemAdmin || canPerform(ctx.role, module, action);
    // Everyone who enters vendor bills can run into the budget, so they can ask for more.
    const allowed = body.action === "decide_budget" ? canApproveBudget(ctx.role, ctx.isSystemAdmin) : may("finance", "edit") || (body.action === "ask_budget" && may("procurement", "create"));
    if (!allowed) {
      return refuse(`Your role (${ctx.role}) cannot do this`);
    }
    const found = await prisma.project.findFirst({ where: { id: body.projectId, companyId: ctx.companyId }, select: { branchId: true, projectCode: true, status: true } });
    if (!found) return refuse("Project not found", 404);
    if (!canAccessBranchRecord(ctx, found.branchId)) return refuse("Branch access denied");
    if (found.status === "CANCELLED") return refuse("This project is cancelled", 409);

    const invoiceNo = body.action === "create_invoice" ? await nextDocNumber(ctx.companyId, "INVOICE", "INV-") : "";
    const result = await prisma.$transaction(async (tx): Promise<{ audit: string; data?: Prisma.JsonObject } | NextResponse> => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`money:${body.projectId}`}))`;
      const project = await tx.project.findUniqueOrThrow({ where: { id: body.projectId }, include: { ...MONEY_INCLUDE, client: { select: { id: true, creditDays: true } } } });
      const states = billingStates(project);

      switch (body.action) {
        case "save_stages": {
          const problem = stagesProblem(body.stages);
          if (problem) return refuse(problem, 400);
          const invoiced = states.filter((s) => s.state === "INVOICED" || s.state === "PAID");
          for (const s of invoiced) {
            const kept = body.stages.find((x) => x.id === s.id);
            if (!kept || kept.percent !== num(s.percent) || kept.trigger !== s.trigger) return refuse(`"${s.label}" is already invoiced. Void the invoice first to change it.`, 409);
          }
          const known = new Map(project.billingStages.map((s) => [s.id, s]));
          await tx.billingStage.deleteMany({ where: { projectId: project.id } });
          await tx.billingStage.createMany({
            data: body.stages.map((s, position) => ({
              ...(s.id && known.has(s.id) ? { id: s.id, invoiceId: known.get(s.id)!.invoiceId } : {}),
              companyId: ctx.companyId, projectId: project.id, position, label: s.label, percent: s.percent, trigger: s.trigger, activityCode: s.trigger === "ACTIVITY" ? s.activityCode : null,
            })),
          });
          return { audit: `Set the billing stages of ${project.projectCode}: ${body.stages.map((s) => `${s.percent}% ${s.label}`).join(", ")}` };
        }

        case "create_invoice": {
          const index = states.findIndex((s) => s.id === body.stageId);
          const stage = states[index];
          if (!stage) return refuse("Billing stage not found", 404);
          if (stage.state === "INVOICED" || stage.state === "PAID") return refuse(`"${stage.label}" is already invoiced`, 409);
          if (stage.state !== "DUE") return refuse(`"${stage.label}" is not due yet`, 409);
          const client = project.client;
          if (!client) return refuse("Link this project to a client first", 409);
          const subtotal = stageAmounts(contractValue(project), states.map((s) => num(s.percent)))[index];
          if (subtotal <= 0) return refuse("This project has no contract value to invoice", 409);
          const taxRate = project.quotation ? num(project.quotation.taxRate) : ctx.defaultTaxRate;
          const taxAmount = round2((subtotal * taxRate) / 100);
          const description = `${stage.label}, ${num(stage.percent)}% of ${project.quotation?.quoteNo ?? project.projectCode}`;
          const invoice = await tx.invoice.create({
            data: {
              companyId: ctx.companyId, invoiceNo, clientId: client.id, projectId: project.id,
              invoiceType: stage.trigger === "BEFORE_START" ? "ADVANCE" : stage.trigger === "COMPLETION" ? "FINAL" : "MILESTONE",
              dueDate: new Date(Date.now() + client.creditDays * 86_400_000),
              subtotal, taxRate, taxAmount, grandTotal: round2(subtotal + taxAmount), status: "POSTED", notes: description,
              lines: { create: [{ description, unit: "LOT", qty: 1, unitPrice: subtotal, totalAmount: subtotal }] },
            },
          });
          await tx.billingStage.update({ where: { id: stage.id }, data: { invoiceId: invoice.id } });
          return { audit: `Created invoice ${invoiceNo} for ${project.projectCode}: ${description}`, data: { invoiceNo } };
        }

        case "ask_budget": {
          if (project.budgetRequests.some((r) => r.status === "PENDING" && r.category === body.category)) return refuse("A request for this category is already waiting for the Manager", 409);
          await tx.budgetRequest.create({ data: { companyId: ctx.companyId, projectId: project.id, category: body.category, amount: body.amount, reason: body.reason, requestedById: ctx.userId, requestedByName: ctx.userName } });
          return { audit: `Asked for ${ctx.currency} ${body.amount} more ${body.category.toLowerCase()} budget for ${project.projectCode}: ${body.reason}` };
        }

        case "decide_budget": {
          const request = project.budgetRequests.find((r) => r.id === body.requestId);
          if (!request) return refuse("Request not found", 404);
          if (request.status !== "PENDING") return refuse("This request has already been answered", 409);
          const approved = body.decision === "APPROVE";
          if ((!approved || needsApprovalReason(ctx.role, ctx.isSystemAdmin)) && (body.comments || "").length < 3) return refuse("Write a reason", 400);
          await tx.budgetRequest.update({ where: { id: request.id }, data: { status: approved ? "APPROVED" : "REJECTED", decidedByName: ctx.userName, decidedAt: new Date(), answer: body.comments || null } });
          return { audit: `${approved ? "Approved" : "Refused"} ${ctx.currency} ${num(request.amount)} more ${request.category.toLowerCase()} budget for ${project.projectCode}${body.comments ? `: ${body.comments}` : ""}` };
        }
      }
    });
    if (result instanceof Response) return result;
    await logAudit(ctx.companyId, ctx.userId, "UPDATE", "ProjectMoney", body.projectId, result.audit);
    return NextResponse.json({ ok: true, projectId: body.projectId, ...result.data });
  } catch (err) {
    return handleApiError(err);
  }
}));
