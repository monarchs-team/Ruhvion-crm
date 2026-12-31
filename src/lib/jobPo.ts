import type { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { isOverallQuote, isPoReceived, isSupplierCopy, jobKey, PO_RECEIVED_WHERE, sameJobWhere } from "@/lib/clientPo";
import { cancelFollowUps, findFollowUpRecord } from "@/lib/followUps";

/*
 * One job follows one client PO. An estimation makes an overall quotation and one for each supplier, and only one of
 * them becomes the job. The others stay on record as NOT_SELECTED.
 */

type Quote = { id: string; companyId: string; enquiryId: string | null; estimationId: string | null; subject: string | null };

const HAS_WORK: Prisma.QuotationWhereInput = { OR: [{ workOrders: { some: { status: { not: "CANCELLED" } } } }, { projects: { some: {} } }] };

/** The overall quotations of these estimations. Older estimations have none, only quotations per supplier. */
export async function overallQuotes(companyId: string, estimationIds: (string | null)[]) {
  const quotes = await prisma.quotation.findMany({
    where: { companyId, estimationId: { in: [...new Set(estimationIds.filter((id): id is string => Boolean(id)))] }, subject: { contains: "overall", mode: "insensitive" } },
    select: { id: true, quoteNo: true, estimationId: true, subject: true, poStatus: true },
  });
  return quotes.filter(isOverallQuote);
}

/** What is wrong with sending this quotation to the client or recording their PO on it, or null. */
export async function supplierCopyProblem(quote: Quote & { quoteNo: string }): Promise<string | null> {
  const overall = (await overallQuotes(quote.companyId, [quote.estimationId])).find((o) => isSupplierCopy(quote, [o]));
  return overall ? `${quote.quoteNo} is the supplier's copy, for printing only. The client gets and orders the overall quotation ${overall.quoteNo}.` : null;
}

/** Refuses when another quotation of the job already holds the client's PO, verified or waiting to be verified. */
export async function refuseSecondPo(quote: Quote): Promise<NextResponse | null> {
  const others = await prisma.quotation.findMany({
    where: { companyId: quote.companyId, ...sameJobWhere(quote) },
    select: { id: true, quoteNo: true, estimationId: true, subject: true, poStatus: true, clientStage: true, clientPoNumber: true, _count: { select: { projects: true, workOrders: { where: { status: { not: "CANCELLED" } } } } } },
  });
  // A PO that was put on a supplier's copy by mistake doesn't keep the overall quotation from getting it, until work started.
  const rivals = others.filter((o) => o._count.projects + o._count.workOrders > 0 || !isSupplierCopy(o, [quote]));
  const holder = rivals.find(isPoReceived) ?? rivals.find((q) => q.poStatus === "TO_VERIFY");
  if (!holder) return null;
  const po = holder.clientPoNumber ? ` (PO ${holder.clientPoNumber})` : "";
  return NextResponse.json({ error: `This job already follows the client's PO on ${holder.quoteNo}${po}. One job has one PO.` }, { status: 409 });
}

/** After a PO is confirmed: the job's other quotations are kept, but no longer wait for a PO. */
export async function deselectOthers(quote: Quote) {
  const others = await prisma.quotation.findMany({
    where: { companyId: quote.companyId, ...sameJobWhere(quote), poStatus: { not: "NOT_SELECTED" }, NOT: HAS_WORK },
    select: { id: true, clientStage: true },
  });
  for (const { id, clientStage } of others) {
    await prisma.quotation.update({ where: { id }, data: { poStatus: "NOT_SELECTED", ...(clientStage === "CONFIRMED" ? { clientStage: "SENT", confirmedAt: null } : {}) } });
    const followUps = await findFollowUpRecord(quote.companyId, "QUOTATION", id);
    if (followUps) await cancelFollowUps(followUps);
  }
}

/** When the confirmed PO is taken back, every quotation of the job can receive the PO again. */
export async function reselectOthers(quote: Quote) {
  const set = await prisma.quotation.findMany({ where: { companyId: quote.companyId, ...sameJobWhere(quote), poStatus: "NOT_SELECTED" }, select: { id: true, estimationId: true, subject: true } });
  const overall = [quote, ...(await overallQuotes(quote.companyId, set.map((q) => q.estimationId)))];
  const copies = set.filter((q) => isSupplierCopy(q, overall)).map((q) => q.id);
  await prisma.quotation.updateMany({ where: { id: { in: copies } }, data: { poStatus: "NONE", clientStage: "OPEN" } });
  const others = { id: { in: set.map((q) => q.id).filter((id) => !copies.includes(id)) } };
  await prisma.quotation.updateMany({ where: { ...others, sentAt: { not: null } }, data: { poStatus: "AWAITING_PO", clientStage: "SENT" } });
  await prisma.quotation.updateMany({ where: { ...others, sentAt: null }, data: { poStatus: "NONE", clientStage: "OPEN" } });
}

/**
 * One card for each job. The overall quotation goes before its suppliers' copies. A received quotation goes when work started on another one of its job. When a job has several
 * received quotations and no work yet, they become one card to choose the real PO from.
 */
export async function oneCardPerJob<T extends { id: string; enquiryId: string | null; estimationId: string | null; subject: string | null; workOrders: unknown[] }>(companyId: string, received: T[]): Promise<{ quote: T; choices: T[] }[]> {
  const withPo = [...received, ...(await overallQuotes(companyId, received.map((q) => q.estimationId))).filter((q) => q.poStatus === "TO_VERIFY")];
  const quotes = received.filter((q) => q.workOrders.length > 0 || !isSupplierCopy(q, withPo));
  const ids = (key: "enquiryId" | "estimationId") => quotes.map((q) => q[key]).filter((id): id is string => Boolean(id));
  const withWork = await prisma.quotation.findMany({
    where: { companyId, AND: [HAS_WORK, { OR: [{ enquiryId: { in: ids("enquiryId") } }, { estimationId: { in: ids("estimationId") } }] }] },
    select: { id: true, enquiryId: true, estimationId: true },
  });
  const started = new Map(withWork.map((q) => [jobKey(q), true]));
  const working = new Set(withWork.map((q) => q.id));
  const waiting = new Map<string, T[]>();
  for (const q of quotes) if (!working.has(q.id) && !started.has(jobKey(q))) waiting.set(jobKey(q), [...(waiting.get(jobKey(q)) ?? []), q]);
  return quotes.flatMap((quote) => {
    if (working.has(quote.id)) return [{ quote, choices: [] }];
    const job = waiting.get(jobKey(quote));
    return job?.[0] === quote ? [{ quote, choices: job.length > 1 ? job : [] }] : [];
  });
}

/** True when the job has another received PO, so somebody has to choose the real one first. */
export async function hasOtherReceivedPo(quote: Quote): Promise<boolean> {
  const others = await prisma.quotation.findMany({ where: { companyId: quote.companyId, AND: [sameJobWhere(quote), PO_RECEIVED_WHERE] }, select: { id: true, estimationId: true, subject: true } });
  return others.some((o) => !isSupplierCopy(o, [quote]));
}

/** True when work already started on another quotation of the job. */
export const otherHasWork = async (quote: Quote) =>
  (await prisma.quotation.count({ where: { companyId: quote.companyId, AND: [sameJobWhere(quote), HAS_WORK] } })) > 0;
