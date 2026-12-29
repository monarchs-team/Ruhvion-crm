import { prisma } from "./prisma";
import type { TenantContext } from "./auth";
import { deliver, saveMessage } from "./mailer";
import { emailHtml } from "./printDoc";
import { formatDate } from "./utils";

const SEATS = [["projectEngineer", "project engineer"], ["siteEngineer", "site engineer"], ["technicalEngineer", "technical engineer"]] as const;

/**
 * Writes an email to each engineer who is new on a work order. It holds no amounts and no commercial terms.
 * The emails are saved here and sent by sendAssignments, so a slow mail server doesn't hold up the assignment.
 */
export async function prepareAssignments(ctx: TenantContext, workOrderId: string, before: (string | null)[]): Promise<{ ids: string[]; noAddress: string[] }> {
  const engineer = { select: { id: true, fullName: true, email: true, phone: true } } as const;
  const wo = await prisma.workOrder.findFirstOrThrow({
    where: { id: workOrderId, companyId: ctx.companyId },
    include: { projectEngineer: engineer, siteEngineer: engineer, technicalEngineer: engineer, siteVisits: { where: { status: "SCHEDULED" }, orderBy: { createdAt: "desc" }, take: 1 }, project: { select: { projectCode: true, name: true } } },
  });
  const people = new Map<string, { person: NonNullable<typeof wo.projectEngineer>; seats: string[]; isNew: boolean }>();
  SEATS.forEach(([key, seat], i) => {
    const person = wo[key];
    if (!person) return;
    const entry = people.get(person.id) ?? { person, seats: [], isNew: false };
    entry.seats.push(seat);
    if (before[i] !== person.id) entry.isNew = true;
    people.set(person.id, entry);
  });

  const ids: string[] = [];
  const noAddress: string[] = [];
  const lead = wo.projectEngineer;
  const visit = wo.siteVisits[0];
  for (const { person, seats, isNew } of people.values()) {
    if (!isNew) continue;
    if (!person.email?.trim()) {
      noAddress.push(person.fullName);
      continue;
    }
    const details = [
      ["Work order", wo.iwoNo], ["Project", wo.project && `${wo.project.projectCode}, ${wo.project.name}`], ["Client", wo.clientName], ["Site", wo.siteLocation],
      ["Site visit", visit && `${formatDate(visit.scheduledAt)}, ${visit.visitorName}`], ["Work starts", wo.commenceDate && formatDate(wo.commenceDate)], ["Work ends", wo.completionDate && formatDate(wo.completionDate)],
      ["Project engineer", lead && person.id !== lead.id ? [lead.fullName, lead.phone].filter(Boolean).join(", ") : null],
    ].flatMap(([label, value]) => (value ? [`${label}: ${value}`] : []));
    const message = [
      `Dear ${person.fullName},`,
      `You are the ${seats.join(" and ")} for ${wo.iwoNo}${wo.clientName ? `, ${wo.clientName}` : ""}.`,
      details.join("\n"),
      ...(wo.scopeOfWorks?.trim() ? [`Scope of works:\n${wo.scopeOfWorks.trim()}`] : []),
      person.id === lead?.id ? "The documents are in the CRM, under Projects." : "The project engineer has the documents and will contact you.",
      `Kind regards,\n${ctx.userName}\n${ctx.companyName}`,
    ].join("\n\n");
    ids.push(await saveMessage({
      companyId: ctx.companyId, branchId: wo.branchId, kind: "assignment", entityId: wo.id, reference: wo.iwoNo, toAddress: person.email.trim(),
      subject: `You are the ${seats.join(" and ")} for ${wo.iwoNo}`, message, html: emailHtml(message), createdById: ctx.userId, createdByName: ctx.userName,
    }));
  }
  return { ids, noAddress };
}

/** A failure stays on the message, where Settings, Email shows it. */
export async function sendAssignments(ids: string[]) {
  for (const id of ids) await deliver(id).catch((err) => console.error(JSON.stringify({ timestamp: new Date().toISOString(), level: "error", service: "ruhvion-crm", message: `Assignment email: ${err instanceof Error ? err.message : String(err)}` })));
}
