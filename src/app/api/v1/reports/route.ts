import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getBranchFilter, requireTenant } from "@/lib/auth";
import { auditInBranch, byProject, paymentsInBranch } from "@/lib/branchScope";
import { handleApiError, num, round2 } from "@/lib/api";
import { canViewAuditTrail, canViewCosts, canViewFinance, canViewPrices, canViewSalaries } from "@/lib/permissions";
import { MONEY_INCLUDE, projectTotals } from "@/lib/projectCosts";

export async function GET(req: Request) {
  const auth = await requireTenant(req, undefined, { module: "reports", action: "view" });
  if ("error" in auth) return auth.error;
  const { ctx } = auth;
  const { companyId } = ctx;
  const access = {
    prices: canViewPrices(ctx.role, ctx.isSystemAdmin, ctx.extraAccess),
    costs: canViewCosts(ctx.role, ctx.isSystemAdmin, ctx.extraAccess),
    finance: canViewFinance(ctx.role, ctx.isSystemAdmin),
    salaries: canViewSalaries(ctx.role, ctx.isSystemAdmin),
    audit: canViewAuditTrail(ctx.role, ctx.isSystemAdmin),
  };
  const bf = getBranchFilter(ctx, new URL(req.url).searchParams.get("branchId"));
  if ("error" in bf) return bf.error;

  try {
    const [enquiries, quotations, projects, invoices, purchaseBills, expenses, clients, vendors, payments, attendances, auditLogs] =
      await Promise.all([
        prisma.enquiry.findMany({ where: { companyId, ...bf.where }, orderBy: { enquiryDate: "desc" } }),
        prisma.quotation.findMany({ where: { companyId, ...bf.where }, orderBy: { quoteDate: "desc" } }),
        prisma.project.findMany({
          where: { companyId, ...bf.where },
          include: MONEY_INCLUDE,
          orderBy: { createdAt: "desc" },
        }),
        prisma.invoice.findMany({ where: { companyId, ...byProject(ctx), status: { not: "VOID" } }, include: { client: { select: { name: true } } }, orderBy: { invoiceDate: "desc" } }),
        prisma.purchaseBill.findMany({ where: { companyId, ...byProject(ctx), status: { not: "VOID" } }, include: { vendor: { select: { name: true } } }, orderBy: { billDate: "desc" } }),
        prisma.expense.findMany({ where: { companyId, ...byProject(ctx) }, include: { header: { select: { name: true } } }, orderBy: { expenseDate: "desc" } }),
        prisma.client.findMany({ where: { companyId }, orderBy: { name: "asc" } }),
        prisma.vendor.findMany({ where: { companyId }, orderBy: { name: "asc" } }),
        prisma.payment.findMany({ where: { companyId, ...paymentsInBranch(ctx), status: "POSTED" }, include: { client: { select: { name: true } }, vendor: { select: { name: true } }, account: { select: { name: true } } }, orderBy: { paymentDate: "desc" } }),
        prisma.attendance.findMany({ where: { companyId, ...byProject(ctx) }, include: { employee: { select: { fullName: true } }, project: { select: { projectCode: true } } }, orderBy: { workDate: "desc" } }),
        prisma.auditLog.findMany({ where: { companyId, ...auditInBranch(ctx), action: { not: "LOGIN_FAILED" } }, omit: { metadata: true }, include: { user: { select: { fullName: true } } }, orderBy: { createdAt: "desc" }, take: 100 }),
      ]);

    const costVariance = projects.map((p) => {
      const { contract, budget, actual, variance, marginPct } = projectTotals(p);
      return {
        projectCode: p.projectCode,
        name: p.name,
        clientName: p.clientName,
        status: p.status,
        quoted: contract,
        budget,
        actual,
        variance,
        marginPct,
      };
    });

    const salesVatTotal = round2(invoices.reduce((s, i) => s + num(i.taxAmount), 0));
    const purchaseVatTotal = round2(purchaseBills.reduce((s, b) => s + num(b.taxAmount), 0));
    const expenseVatTotal = round2(expenses.reduce((s, e) => s + num(e.taxAmount), 0));

    const clientSoa = clients.map((c) => {
      const cInv = invoices.filter((i) => i.clientId === c.id);
      const billed = round2(cInv.reduce((s, i) => s + num(i.grandTotal), 0));
      const paid = round2(cInv.reduce((s, i) => s + num(i.paidAmount), 0));
      const oldBal = num(c.oldBalance);
      return { name: c.name, creditLimit: num(c.creditLimit), oldBalance: oldBal, billed, paid, balance: round2(oldBal + billed - paid) };
    });

    const vendorSoa = vendors.map((v) => {
      const vBills = purchaseBills.filter((b) => b.vendorId === v.id);
      const billed = round2(vBills.reduce((s, b) => s + num(b.totalAmount), 0));
      const paid = round2(vBills.reduce((s, b) => s + num(b.paidAmount), 0));
      const oldBal = num(v.oldBalance);
      return { name: v.name, type: v.vendorType, oldBalance: oldBal, billed, paid, balance: round2(oldBal + billed - paid) };
    });

    return NextResponse.json({
      access,
      summary: {
        enquiriesCount: enquiries.length,
        convertedCount: enquiries.filter((e) => e.status === "CONVERTED").length,
        quotedTotal: !access.prices ? null : round2(quotations.reduce((s, q) => s + num(q.grandTotal), 0)),
        salesVatTotal: access.finance ? salesVatTotal : null,
        purchaseVatTotal: access.finance ? round2(purchaseVatTotal + expenseVatTotal) : null,
        netVatPayable: access.finance ? round2(salesVatTotal - purchaseVatTotal - expenseVatTotal) : null,
        labourCostTotal: !access.salaries ? null : round2(attendances.reduce((s, a) => s + num(a.labourCost), 0)),
      },
      costVariance: access.costs ? costVariance : [],
      salesVatRows: !access.finance ? [] : invoices.map((i) => ({ invoiceNo: i.invoiceNo, date: i.invoiceDate, client: i.client.name, subtotal: num(i.subtotal), taxRate: num(i.taxRate), taxAmount: num(i.taxAmount), grandTotal: num(i.grandTotal), status: i.status })),
      purchaseVatRows: !access.finance ? [] : purchaseBills.map((b) => ({ billNo: b.billNo, date: b.billDate, vendor: b.vendor.name, sourceType: b.sourceType, baseAmount: num(b.baseAmount), taxAmount: num(b.taxAmount), totalAmount: num(b.totalAmount), status: b.status })),
      clientSoa: access.finance ? clientSoa : [],
      vendorSoa: access.finance ? vendorSoa : [],
      daybookRows: !access.finance ? [] : payments.map((p) => ({ voucherNo: p.voucherNo, date: p.paymentDate, type: p.paymentType, method: p.method, party: p.client?.name || p.vendor?.name || "—", account: p.account?.name || "—", amount: num(p.amount) })),
      labourRows: !access.salaries ? [] : attendances.map((a) => ({ date: a.workDate, employee: a.employee.fullName, project: a.project?.projectCode || "General", hours: num(a.hoursWorked), overtime: num(a.overtimeHours), rate: num(a.hourlyRate), cost: num(a.labourCost), status: a.status })),
      auditLogs: access.audit ? auditLogs : [],
    });
  } catch (err) {
    return handleApiError(err);
  }
}
