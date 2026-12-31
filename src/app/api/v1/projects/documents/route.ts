import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { canAccessBranchRecord, requireTenant } from "@/lib/auth";
import { handleApiError, num } from "@/lib/api";
import { canViewCosts, canPerform, canViewPrices, getAllowedCrmPanels } from "@/lib/permissions";
import { getOwnProjectScope } from "@/lib/projectScope";
import { withoutScope } from "@/lib/jobScope";
import { hidePrices } from "@/lib/redact";

export interface HandoverDocument {
  name: string;
  detail: string;
  /** A stored file, or a page inside the company's workspace. Neither when the document is not there yet. */
  url?: string;
  path?: string;
  amount?: number;
}

/** File links are typed or stored by people, so only our own files and web addresses are passed on. */
const safeUrl = (url: string | null | undefined) => (url && (url.startsWith("/api/v1/files") || /^https?:\/\//i.test(url)) ? url : undefined);

/** Files the client sent with the enquiry: photos, drawings and layouts. */
function clientFiles(json: string | null): HandoverDocument[] {
  if (!json) return [];
  try {
    const files: unknown = JSON.parse(json);
    if (!Array.isArray(files)) return [];
    return files.flatMap((f) => {
      const url = safeUrl(f?.url);
      return url ? [{ name: String(f.name || "File"), detail: "Sent by the client with the enquiry", url }] : [];
    });
  } catch {
    return [];
  }
}

/** A work order with the documents that belong to it: the full set, or the set without prices for the engineers. */
export async function GET(req: Request) {
  const auth = await requireTenant(req, undefined, { module: "projects", action: "view" });
  if ("error" in auth) return auth.error;
  const { ctx } = auth;
  const params = new URL(req.url).searchParams;

  try {
    const own = await getOwnProjectScope(ctx);
    const engineer = { select: { fullName: true, phone: true } } as const;
    const order = await prisma.workOrder.findFirst({
      where: { id: params.get("workOrderId") || "", companyId: ctx.companyId, ...(own ? { AND: [own.workOrder] } : {}) },
      include: {
        siteVisits: { where: { status: { in: ["SUBMITTED", "COMPLETED"] } }, orderBy: { createdAt: "desc" }, take: 1 },
        projectEngineer: engineer,
        siteEngineer: engineer,
        technicalEngineer: engineer,
        project: {
          select: {
            id: true, projectCode: true, name: true, drawings: { orderBy: { createdAt: "desc" } },
            schedules: { where: { status: "ACTIVE" }, select: { version: true, documentName: true, documentUrl: true } },
          },
        },
        quotation: {
          include: {
            estimation: { include: { vendorQuotes: { select: { vendorName: true, quoteValue: true, quotationDocUrl: true } } } },
            enquiry: { include: { drawings: true, inspections: { where: { status: { in: ["REPORT_CREATED", "REPORT_VERIFIED"] } }, orderBy: { createdAt: "desc" } }, clarifications: true, bors: { where: { status: "FINALIZED" }, orderBy: { updatedAt: "desc" }, take: 1, include: { lines: true } } } },
          },
        },
      },
    });
    if (!order) return NextResponse.json({ error: "Work order not found" }, { status: 404 });
    if (order.branchId && !canAccessBranchRecord(ctx, order.branchId)) return NextResponse.json({ error: "Branch access denied" }, { status: 403 });

    const checked = order.projectId ? await prisma.approvalHistory.findFirst({ where: { companyId: ctx.companyId, entityType: "INITIATION", entityId: order.projectId }, orderBy: { decidedAt: "desc" }, select: { approverName: true, decidedAt: true, comments: true } }) : null;
    const showPrices = canViewPrices(ctx.role, ctx.isSystemAdmin, ctx.extraAccess);
    // People who may see prices can still ask for the engineer's copy, for example to print it.
    const full = showPrices && params.get("copy") !== "engineer";
    const showCosts = full && canViewCosts(ctx.role, ctx.isSystemAdmin, ctx.extraAccess);
    const { quotation, project, siteVisits: [visit], ...fields } = order;
    const enquiry = quotation?.enquiry;
    const estimation = quotation?.estimation;
    const panels = canPerform(ctx.role, "crm", "view") ? getAllowedCrmPanels(ctx.role, ctx.extraAccess) : [];
    const printPath = (copy: string) => `/projects/work-order/${order.id}?copy=${copy}`;

    const site: HandoverDocument[] = [
      { name: `Work order ${order.iwoNo}`, detail: "Copy without prices, to print", path: printPath("engineer") },
      ...(enquiry?.inspections ?? []).flatMap((i) => {
        const state = i.verifiedAt || i.status === "REPORT_VERIFIED" ? "approved" : "not approved yet";
        return [
          { name: "Site inspection report", detail: `To print, ${state}`, path: `/print/site-report/${i.id}` },
          ...(i.externalReportUrl ? [{ name: i.externalReportName || "Site inspection report", detail: `Site inspection report, ${state}`, url: safeUrl(i.externalReportUrl) }] : []),
        ];
      }),
      ...[...(project?.drawings ?? []), ...(enquiry?.drawings ?? []).filter((d) => !d.projectId || d.projectId !== project?.id)].map((d) => ({ name: d.label, detail: `Drawing ${d.version}`, url: safeUrl(d.url) })),
      ...clientFiles(enquiry?.leadAttachments ?? null),
      ...(project?.schedules ?? []).flatMap((s) => [
        { name: `Schedule S${s.version}`, detail: "In use", path: `/projects#schedule/${project!.id}` },
        ...(s.documentUrl ? [{ name: s.documentName || "Official schedule", detail: `Official document for S${s.version}`, url: safeUrl(s.documentUrl) }] : []),
      ]),
    ];

    const commercial: HandoverDocument[] = !full
      ? []
      : [
          { name: `Work order ${order.iwoNo}`, detail: "Full copy, to print", path: printPath("full") },
          { name: `Client PO ${order.clientPoNumber || ""}`.trim(), detail: order.clientPoUrl ? "" : "No file was added", url: safeUrl(order.clientPoUrl) },
          ...(quotation ? [{ name: `Quotation ${quotation.quoteNo}`, detail: "", amount: num(quotation.grandTotal), ...(panels.includes("quotations") ? { path: `/crm#quotation/${quotation.id}` } : {}) }] : []),
          ...(estimation && showCosts ? [{ name: `Estimation ${estimation.estNo}`, detail: "Total cost budget", amount: num(estimation.grandTotal), ...(panels.includes("estimations") ? { path: `/crm#estimation/${estimation.id}` } : {}) }] : []),
          ...((showCosts && estimation?.vendorQuotes) || []).map((v) => ({ name: `Supplier quote, ${v.vendorName}`, detail: "", amount: num(v.quoteValue), url: safeUrl(v.quotationDocUrl) })),
          ...(order.termsFileUrl ? [{ name: "Client terms and conditions", detail: "", url: safeUrl(order.termsFileUrl) }] : []),
        ];

    return NextResponse.json({
      full,
      showPrices,
      company: { name: ctx.companyName, currency: ctx.currency },
      project: project && { id: project.id, projectCode: project.projectCode, name: project.name },
      workOrder: full ? fields : hidePrices(fields),
      budget:
        showCosts && estimation
          ? [["Materials", estimation.purchaseTotal], ["Labour", estimation.labourTotal], ["Overheads", estimation.overheadTotal], ["Other", estimation.miscTotal]].map(([label, amount]) => ({ label, amount: num(amount) }))
          : [],
      // What the engineers need to know about the job, without a single amount.
      job: enquiry && {
        enquiry: {
          inquiryNo: enquiry.inquiryNo, companyName: enquiry.companyName, projectTitle: enquiry.projectTitle, scopeOfWorks: enquiry.scopeOfWorks, enquiryDate: enquiry.enquiryDate, deadlineDate: enquiry.deadlineDate,
          pocName: enquiry.pocName, pocMobile: enquiry.pocMobile, pocEmail: enquiry.pocEmail, sitePersonName: enquiry.sitePersonName, siteContactNo: enquiry.siteContactNo, siteEmail: enquiry.siteEmail,
          location: enquiry.location, address: enquiry.address, mapUrl: enquiry.mapUrl, referenceDrawingNo: enquiry.referenceDrawingNo, remarks: enquiry.remarks, clarifications: enquiry.clarifications,
        },
        inspection: enquiry.inspections[0] && {
          inspectorName: enquiry.inspections[0].inspectorName, date: enquiry.inspections[0].actualDate ?? enquiry.inspections[0].scheduledAt, findings: enquiry.inspections[0].findings,
          measurements: enquiry.inspections[0].measurements, siteConditions: enquiry.inspections[0].siteConditions, requirements: enquiry.inspections[0].requirements,
        },
        bor: enquiry.bors[0] && { borNo: enquiry.bors[0].borNo, notes: withoutScope(enquiry.bors[0].notes) || null, items: enquiry.bors[0].lines.map((l) => ({ category: l.description, itemName: l.itemName, unit: l.unit, qty: num(l.qty), duration: l.notes })) },
      },
      initiation: checked && { by: checked.approverName, at: checked.decidedAt, text: checked.comments },
      visit: visit && { visitNo: visit.visitNo, visitedAt: visit.visitedAt, readyToStart: visit.readyToStart, scopeOfWorks: visit.scopeOfWorks, findings: visit.findings, measurements: visit.measurements, siteConditions: visit.siteConditions, files: visit.files, submittedBy: visit.submittedBy || visit.visitorName },
      site,
      commercial,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
