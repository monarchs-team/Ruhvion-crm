import type { Prisma } from "@prisma/client";
import { clash, type BusyPeriod } from "@/lib/siteWork";

type Tx = Prisma.TransactionClient;
const day = (d: Date) => d.toISOString().slice(0, 10);

/** Approved leave and other manpower requests, from a day on. A request that waits for HR already holds its people. */
export async function busyPeriods(tx: Tx, companyId: string, from: Date): Promise<BusyPeriod[]> {
  const [leaves, people] = await Promise.all([
    tx.leaveRequest.findMany({ where: { companyId, status: "APPROVED", endDate: { gte: from } } }),
    tx.manpowerPerson.findMany({
      where: { finishDate: { gte: from }, request: { companyId, status: { in: ["PENDING", "CONFIRMED"] }, project: { status: { notIn: ["COMPLETED", "CANCELLED"] } } } },
      include: { request: { select: { status: true, project: { select: { projectCode: true } } } } },
    }),
  ]);
  return [
    ...leaves.map((l) => ({ employeeId: l.employeeId, from: day(l.startDate), to: day(l.endDate), label: "On leave" })),
    ...people.map((p) => ({
      employeeId: p.employeeId, from: day(p.startDate), to: day(p.finishDate), requestId: p.requestId,
      label: `${p.request.status === "CONFIRMED" ? "Works on" : "Asked for"} ${p.request.project.projectCode}`,
    })),
  ];
}

/** Asks HR for people. It is refused when one of them is not free, so a request never promises somebody twice. */
export async function saveManpowerRequest(
  tx: Tx,
  ctx: { companyId: string; userId: string; userName: string },
  ask: { projectId: string; employeeIds: string[]; startDate: string; finishDate: string; note?: string; requestId?: string },
): Promise<{ count: number } | { error: string }> {
  const employeeIds = [...new Set(ask.employeeIds)];
  const employees = await tx.employee.findMany({ where: { companyId: ctx.companyId, isActive: true, id: { in: employeeIds } }, select: { id: true, fullName: true } });
  if (employees.length !== employeeIds.length) return { error: "One of the chosen people is not an active employee" };
  const busy = await busyPeriods(tx, ctx.companyId, new Date(ask.startDate));
  for (const e of employees) {
    const reason = clash(busy, e.id, ask.startDate, ask.finishDate, ask.requestId);
    if (reason) return { error: `${e.fullName} is not free: ${reason}` };
  }
  const data = { status: "PENDING", note: ask.note || null, requestedById: ctx.userId, requestedByName: ctx.userName, requestedAt: new Date(), decidedByName: null, decidedAt: null, answer: null };
  const people = { create: employeeIds.map((employeeId) => ({ employeeId, startDate: new Date(ask.startDate), finishDate: new Date(ask.finishDate) })) };
  if (ask.requestId) await tx.manpowerRequest.update({ where: { id: ask.requestId }, data: { ...data, people: { deleteMany: {}, ...people } } });
  else await tx.manpowerRequest.create({ data: { ...data, companyId: ctx.companyId, projectId: ask.projectId, people } });
  return { count: employees.length };
}
