import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { TenantContext } from "@/lib/auth";

/**
 * The three client follow-ups. Those on an enquiry and a quotation are optional. An open one on a lead or enquiry must be
 * closed before it moves on. An open one on a quotation is closed by the client's PO.
 */
export const FOLLOW_UP_STAGES = ["LEAD", "ENQUIRY", "QUOTATION"] as const;
export type FollowUpStage = (typeof FOLLOW_UP_STAGES)[number];

const DAYS_UNTIL_DUE = 2;

export const isFollowUpStage = (stage: string): stage is FollowUpStage => (FOLLOW_UP_STAGES as readonly string[]).includes(stage);

export type FollowUpRecord = {
  stage: FollowUpStage;
  id: string;
  label: string;
  companyName: string | null;
  branchId: string | null;
  link: Pick<Prisma.ActivityUncheckedCreateInput, "leadId" | "enquiryId" | "quotationId" | "clientId">;
  where: Prisma.ActivityWhereInput;
};

/** The lead, enquiry or quotation a follow-up is about. Quotations made from one estimation share a follow-up. */
export async function findFollowUpRecord(companyId: string, stage: FollowUpStage, id: string): Promise<FollowUpRecord | null> {
  if (stage === "LEAD") {
    const lead = await prisma.lead.findFirst({ where: { id, companyId } });
    if (!lead) return null;
    return {
      stage, id, label: lead.leadNo, companyName: lead.companyName || lead.senderName, branchId: lead.branchId,
      link: { leadId: id },
      where: { companyId, stage, leadId: id },
    };
  }
  if (stage === "ENQUIRY") {
    const enquiry = await prisma.enquiry.findFirst({ where: { id, companyId } });
    if (!enquiry) return null;
    return {
      stage, id, label: enquiry.inquiryNo, companyName: enquiry.companyName, branchId: enquiry.branchId,
      link: { enquiryId: id, clientId: enquiry.clientId },
      where: { companyId, stage, enquiryId: id },
    };
  }
  const quote = await prisma.quotation.findFirst({ where: { id, companyId } });
  if (!quote) return null;
  return {
    stage, id, label: quote.quoteNo, companyName: quote.companyName, branchId: quote.branchId,
    link: { quotationId: id, enquiryId: quote.enquiryId, clientId: quote.clientId },
    where: { companyId, stage, ...(quote.estimationId ? { quotation: { estimationId: quote.estimationId } } : { quotationId: id }) },
  };
}

export async function findMember(companyId: string, userId: string) {
  const membership = await prisma.membership.findFirst({
    where: { companyId, userId, isActive: true },
    select: { user: { select: { id: true, fullName: true } } },
  });
  return membership?.user ?? null;
}

/** Opens the follow-up for a record, unless one is already open. */
export async function openFollowUp(ctx: TenantContext, record: FollowUpRecord, assignee?: { id: string; fullName: string } | null) {
  const open = await prisma.activity.findFirst({ where: { ...record.where, status: "OPEN" } });
  if (open) return open;
  return prisma.activity.create({
    data: {
      companyId: ctx.companyId,
      ...record.link,
      stage: record.stage,
      title: followUpTitle(record),
      dueDate: new Date(Date.now() + DAYS_UNTIL_DUE * 86_400_000),
      assignedTo: assignee?.fullName ?? ctx.userName,
      assignedUserId: assignee?.id ?? ctx.userId,
    },
  });
}

export const followUpTitle = (record: Pick<FollowUpRecord, "label" | "companyName">) =>
  `Follow up ${record.label}${record.companyName ? ` with ${record.companyName}` : ""}`;

/** Closes the open follow-ups on a record with a note, and does nothing when there are none. */
export async function closeOpenFollowUps(ctx: TenantContext, record: FollowUpRecord, remarks: string) {
  if (await prisma.activity.count({ where: { ...record.where, status: "OPEN" } })) await closeFollowUp(ctx, record, remarks);
}

/** Closes every open follow-up on a record with a note. With none open, records the conversation as a closed one. */
export async function closeFollowUp(ctx: TenantContext, record: FollowUpRecord, remarks: string) {
  const now = new Date();
  const log = { companyId: ctx.companyId, stage: record.stage, logDate: now, loggedByUserId: ctx.userId, loggedByName: ctx.userName, remarks };
  await prisma.$transaction(async (tx) => {
    const open = await tx.activity.findMany({ where: { ...record.where, status: "OPEN" }, select: { id: true } });
    for (const { id } of open) {
      await tx.activity.update({ where: { id }, data: { status: "DONE", completedAt: now, logs: { create: log } } });
    }
    if (open.length > 0) return;
    await tx.activity.create({
      data: {
        companyId: ctx.companyId,
        ...record.link,
        stage: record.stage,
        title: followUpTitle(record),
        dueDate: now,
        assignedTo: ctx.userName,
        assignedUserId: ctx.userId,
        status: "DONE",
        completedAt: now,
        logs: { create: log },
      },
    });
  });
}

/** For a stage where a follow-up is optional: without one the step may go on, but an open one has to be closed first. */
export async function refuseWhileFollowUpOpen(companyId: string, stage: FollowUpStage, id: string, nextStep: string) {
  const record = await findFollowUpRecord(companyId, stage, id);
  if (record && !(await prisma.activity.count({ where: { ...record.where, status: "OPEN" } }))) return null;
  return refuseUntilFollowedUp(companyId, stage, id, nextStep);
}

/** For a record that will not go further, such as a closed lead. The follow-up stays in the history. */
export function cancelFollowUps(record: FollowUpRecord) {
  return prisma.activity.updateMany({ where: { ...record.where, status: "OPEN" }, data: { status: "CANCELLED" } });
}

/** The refusal to send when a record's follow-up is still open or was never made, or null when it may move on. */
export async function refuseUntilFollowedUp(companyId: string, stage: FollowUpStage, id: string, nextStep: string) {
  const record = await findFollowUpRecord(companyId, stage, id);
  if (!record) return NextResponse.json({ error: "Record not found" }, { status: 404 });
  const [open, closed] = await Promise.all([
    prisma.activity.findFirst({ where: { ...record.where, status: "OPEN" }, orderBy: { dueDate: "asc" }, select: { assignedTo: true } }),
    prisma.activity.count({ where: { ...record.where, status: "DONE" } }),
  ]);
  if (!open && closed > 0) return null;
  const error = open
    ? `Close the open follow-up on ${record.label}${open.assignedTo ? ` (${open.assignedTo})` : ""} before you ${nextStep}`
    : `Record a client follow-up on ${record.label} before you ${nextStep}`;
  return NextResponse.json({ error, followUp: { stage, recordId: id, label: record.label, isOpen: Boolean(open) } }, { status: 409 });
}
