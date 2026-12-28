import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getBranchFilter, requireTenant } from "@/lib/auth";
import { handleApiError, num } from "@/lib/api";
import { canViewAuditTrail, canViewFinance } from "@/lib/permissions";

export async function GET(req: Request) {
  const auth = await requireTenant(req, undefined, { module: "dashboard", action: "view" });
  if ("error" in auth) return auth.error;
  const { ctx } = auth;
  const { companyId } = ctx;
  const access = {
    finance: canViewFinance(ctx.role, ctx.isSystemAdmin),
    audit: canViewAuditTrail(ctx.role, ctx.isSystemAdmin),
  };
  const bf = getBranchFilter(ctx, new URL(req.url).searchParams.get("branchId"));
  if ("error" in bf) return bf.error;

  try {
    const [
      company,
      enquiries,
      estimations,
      quotations,
      projects,
      invoices,
      payments,
      expenses,
      purchaseBills,
      accounts,
      employees,
      vehicles,
      attendances,
      leaveRequests,
      tasks,
      activities,
      auditLogs,
      notifications,
      cheques,
      bankCount,
      clientCount,
    ] = await Promise.all([
      prisma.company.findUnique({ where: { id: companyId }, select: { id: true, name: true, slug: true, currency: true, defaultTaxRate: true, trnNumber: true, logoUrl: true, onboardingDismissed: true, country: true, planTier: true } }),
      prisma.enquiry.findMany({ where: { companyId, ...bf.where }, select: { id: true, status: true, enquiryDate: true } }),
      prisma.estimation.findMany({ where: { companyId, ...bf.where }, select: { id: true, status: true, grandTotal: true } }),
      prisma.quotation.findMany({ where: { companyId, ...bf.where }, select: { id: true, grandTotal: true, approvalStatus: true, clientStage: true, quoteDate: true } }),
      prisma.project.findMany({
        where: { companyId, ...bf.where },
        include: {
          expenses: { select: { totalAmount: true } },
          purchaseBills: { select: { totalAmount: true } },
          attendances: { select: { labourCost: true } },
          stockMovements: { where: { movementType: "ISSUE_TO_PROJECT" }, select: { qty: true, unitCost: true } },
        },
        orderBy: { createdAt: "desc" },
      }),
      prisma.invoice.findMany({ where: { companyId, status: { not: "VOID" } }, select: { id: true, grandTotal: true, paidAmount: true, status: true, dueDate: true, invoiceDate: true } }),
      prisma.payment.findMany({ where: { companyId, status: "POSTED" }, select: { id: true, paymentType: true, amount: true, paymentDate: true } }),
      prisma.expense.findMany({ where: { companyId }, select: { id: true, totalAmount: true, expenseDate: true } }),
      prisma.purchaseBill.findMany({ where: { companyId, status: { not: "VOID" } }, select: { id: true, totalAmount: true, paidAmount: true, status: true } }),
      prisma.financialAccount.findMany({ where: { companyId, isActive: true }, select: { id: true, name: true, accountType: true, currentBalance: true, currency: true } }),
      prisma.employee.findMany({ where: { companyId, isActive: true }, select: { id: true, fullName: true, visaExpiry: true } }),
      prisma.vehicle.findMany({ where: { companyId, isActive: true }, select: { id: true, brand: true, plateNo: true, mulkiyaExpiry: true, insuranceExpiry: true, licenseExpiry: true } }),
      prisma.attendance.findMany({ where: { companyId, workDate: { gte: new Date(new Date().setHours(0, 0, 0, 0)) } }, select: { id: true, status: true } }),
      prisma.leaveRequest.findMany({ where: { companyId, status: "PENDING" }, select: { id: true } }),
      prisma.task.findMany({ where: { companyId, status: { not: "DONE" } }, orderBy: { dueDate: "asc" }, take: 8, include: { project: { select: { projectCode: true } } } }),
      prisma.activity.findMany({ where: { companyId, status: "OPEN" }, orderBy: { dueDate: "asc" }, take: 8, include: { client: { select: { name: true } } } }),
      prisma.auditLog.findMany({ where: { companyId }, orderBy: { createdAt: "desc" }, take: 10, include: { user: { select: { fullName: true } } } }),
      prisma.notification.findMany({ where: { companyId }, orderBy: { createdAt: "desc" }, take: 10 }),
      prisma.cheque.findMany({ where: { companyId, status: "PENDING" }, select: { id: true, direction: true, amount: true, chequeDate: true, partyName: true, chequeNo: true } }),
      prisma.financialAccount.count({ where: { companyId, accountType: "BANK", isActive: true } }),
      prisma.client.count({ where: { companyId, isActive: true } }),
    ]);

    const openEnquiries = enquiries.filter((e) => !["CLOSED", "REJECTED", "CONVERTED"].includes(e.status));
    const pipelineValue = quotations
      .filter((q) => q.clientStage !== "DECLINED")
      .reduce((sum, q) => sum + num(q.grandTotal), 0);

    const pendingApprovals =
      estimations.filter((e) => e.status === "SUBMITTED").length +
      quotations.filter((q) => q.approvalStatus === "PENDING").length +
      leaveRequests.length;

    const activeProjects = projects.filter((p) => ["OPEN", "IN_PROGRESS", "ON_HOLD"].includes(p.status));
    const totalRevenueBilled = invoices.reduce((s, i) => s + num(i.grandTotal), 0);
    const pendingReceivables = invoices.reduce((s, i) => s + Math.max(0, num(i.grandTotal) - num(i.paidAmount)), 0);
    const overdueReceivables = invoices
      .filter((i) => i.dueDate && i.dueDate < new Date() && num(i.grandTotal) > num(i.paidAmount))
      .reduce((s, i) => s + (num(i.grandTotal) - num(i.paidAmount)), 0);
    const totalCollected = payments
      .filter((p) => ["RECEIPT", "ADVANCE", "CREDIT_SETTLEMENT"].includes(p.paymentType))
      .reduce((s, p) => s + num(p.amount), 0);
    const totalExpenses = expenses.reduce((s, e) => s + num(e.totalAmount), 0);
    const totalPayables = purchaseBills.reduce((s, b) => s + Math.max(0, num(b.totalAmount) - num(b.paidAmount)), 0);
    const cashAndBankBalance = accounts.reduce((s, a) => s + num(a.currentBalance), 0);

    const stages = ["RECEIVED", "INSPECTION_SCHEDULED", "ESTIMATED", "QUOTED", "APPROVED", "CONVERTED"];
    const pipelineStages = stages.map((stage) => ({
      stage,
      count: enquiries.filter((e) => e.status === stage).length,
    }));

    const projectSummaries = projects.slice(0, 6).map((p) => {
      const actualCost =
        p.expenses.reduce((s, x) => s + num(x.totalAmount), 0) +
        p.purchaseBills.reduce((s, x) => s + num(x.totalAmount), 0) +
        p.attendances.reduce((s, x) => s + num(x.labourCost), 0) +
        p.stockMovements.reduce((s, x) => s + num(x.qty) * num(x.unitCost), 0);
      return {
        id: p.id,
        projectCode: p.projectCode,
        name: p.name,
        jobType: p.jobType,
        clientName: p.clientName,
        status: p.status,
        progressPct: p.progressPct,
        quotedValue: num(p.quotedValue),
        boqBudget: num(p.boqBudget),
        actualCost,
      };
    });

    const nowMs = Date.now();
    const expiringDocuments: Array<{ type: string; label: string; expiresAt: string; daysLeft: number }> = [];
    const checkExpiry = (type: string, label: string, dt: Date | null | undefined) => {
      if (!dt) return;
      const daysLeft = Math.ceil((dt.getTime() - nowMs) / (1000 * 60 * 60 * 24));
      if (daysLeft <= 30) {
        expiringDocuments.push({ type, label, expiresAt: dt.toISOString(), daysLeft });
      }
    };
    for (const emp of employees) {
      checkExpiry("Employee Visa", emp.fullName, emp.visaExpiry);
    }
    for (const v of vehicles) {
      checkExpiry("Mulkiya", `${v.brand} (${v.plateNo})`, v.mulkiyaExpiry);
      checkExpiry("Vehicle Insurance", `${v.brand} (${v.plateNo})`, v.insuranceExpiry);
      checkExpiry("Vehicle License", `${v.brand} (${v.plateNo})`, v.licenseExpiry);
    }
    expiringDocuments.sort((a, b) => a.daysLeft - b.daysLeft);
    const expiringDocs30d = expiringDocuments.length;

    const pendingQuotes = quotations.filter((q) => q.approvalStatus !== "APPROVED" || q.clientStage === "OPEN" || q.clientStage === "SENT");
    const oldestQuoteDays = pendingQuotes.length > 0
      ? Math.max(0, ...pendingQuotes.map((q) => Math.floor((nowMs - new Date(q.quoteDate).getTime()) / (1000 * 60 * 60 * 24))))
      : 0;
    const pendingQuotesValue = pendingQuotes.reduce((s, q) => s + num(q.grandTotal), 0);

    const monthBuckets: Array<{ month: string; enquiries: number; wins: number }> = [];
    for (let m = 5; m >= 0; m--) {
      const d = new Date();
      d.setMonth(d.getMonth() - m);
      const yr = d.getFullYear();
      const mo = d.getMonth();
      const label = d.toLocaleDateString("en-US", { month: "short" });
      const enqCount = enquiries.filter((e) => {
        const dt = new Date(e.enquiryDate);
        return dt.getFullYear() === yr && dt.getMonth() === mo;
      }).length;
      const winCount = quotations.filter((q) => {
        const dt = new Date(q.quoteDate);
        return q.clientStage === "CONFIRMED" && dt.getFullYear() === yr && dt.getMonth() === mo;
      }).length;
      monthBuckets.push({ month: label, enquiries: enqCount, wins: winCount });
    }

    const onboardingSteps = [
      { key: "trn", label: "Add TRN / Tax Number", done: Boolean(company?.trnNumber && company.trnNumber !== "0") },
      { key: "bank", label: "Add a Bank Account (optional for invoices)", done: bankCount > 0 },
      { key: "clients", label: "Add or import your first Client", done: clientCount > 0 },
      { key: "employees", label: "Add your Team / Employees", done: employees.length > 0 },
    ];

    return NextResponse.json({
      access,
      company: { ...company, defaultTaxRate: num(company?.defaultTaxRate) },
      currentUser: { id: ctx.userId, fullName: ctx.userName },
      kpis: {
        openEnquiries: openEnquiries.length,
        totalEnquiries: enquiries.length,
        pipelineValue,
        pendingApprovals,
        pendingQuotesCount: pendingQuotes.length,
        oldestQuoteDays,
        pendingQuotesValue,
        activeProjects: activeProjects.length,
        totalProjects: projects.length,
        totalRevenueBilled: access.finance ? totalRevenueBilled : 0,
        pendingReceivables: access.finance ? pendingReceivables : 0,
        overdueReceivables: access.finance ? overdueReceivables : 0,
        totalCollected: access.finance ? totalCollected : 0,
        totalExpenses: access.finance ? totalExpenses : 0,
        totalPayables: access.finance ? totalPayables : 0,
        cashAndBankBalance: access.finance ? cashAndBankBalance : 0,
      },
      monthlyEnquiriesAndWins: monthBuckets,
      expiringDocuments: expiringDocuments.slice(0, 12),
      pipelineStages,
      projectSummaries,
      accounts: (access.finance ? accounts : []).map((a) => ({ ...a, currentBalance: num(a.currentBalance) })),
      workforce: {
        totalEmployees: employees.length,
        presentToday: attendances.filter((a) => a.status === "PRESENT").length,
        pendingLeaves: leaveRequests.length,
        expiringDocs30d,
      },
      pendingTasks: tasks,
      pendingActivities: activities,
      pendingCheques: (access.finance ? cheques : []).map((c) => ({ ...c, amount: num(c.amount) })),
      recentActivity: access.audit ? auditLogs : [],
      notifications,
      onboardingSteps,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
