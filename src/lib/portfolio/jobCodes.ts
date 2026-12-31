import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { INSPECTION_REF, jobNumber, type CodeStep } from "./jobCode";
import { AUTO_ACTOR, syncDeal } from "./sync";

export interface JobCode {
  id: string;
  branchId: string | null;
  enquiryId: string | null;
  quotationId: string | null;
  code: string;
  /** The ids of every record of the job, from the lead to the project. */
  records: string[];
}

type Entry = { head: string; job: JobCode; unnumbered: boolean };

// A job's number only changes when a step is recorded, and each step changes the head of its chain.
const known = new Map<string, Entry>();
const NUMBER_BATCH = 25;

async function read(companyId: string): Promise<Entry[]> {
  const deals = await prisma.dealPortfolio.findMany({ where: { companyId }, select: { id: true, headHash: true, branchId: true, enquiryId: true, quotationId: true } });
  const changed = deals.filter((d) => known.get(d.id)?.head !== d.headHash);
  if (changed.length) {
    const rows = await prisma.$queryRaw<(CodeStep & { portfolioId: string })[]>`
      SELECT "portfolioId", "blockIndex" AS "index", "stage", "entityId", "entityRef", "recordedAt",
             COALESCE("snapshot"->>'status', '') AS "status",
             COALESCE(("snapshot"->>'revision')::float, ("snapshot"->>'version')::float) AS "version",
             "snapshot"->>'subject' AS "subject", "snapshot"->>'poDate' AS "poDate"
      FROM "PortfolioBlock" WHERE "portfolioId" IN (${Prisma.join(changed.map((d) => d.id))}) ORDER BY "blockIndex"`;
    const steps = new Map<string, CodeStep[]>();
    for (const { portfolioId, ...step } of rows) steps.set(portfolioId, [...(steps.get(portfolioId) ?? []), step]);
    for (const { headHash, ...d } of changed) {
      const own = steps.get(d.id) ?? [];
      const latest = [...new Map(own.filter((s) => s.stage === "INSPECTION").map((s) => [s.entityId, s])).values()];
      known.set(d.id, {
        head: headHash,
        job: { ...d, code: jobNumber(own).code, records: [...new Set(own.map((s) => s.entityId))] },
        unnumbered: latest.some((s) => s.status !== "REMOVED" && !INSPECTION_REF.test(s.entityRef ?? "")),
      });
    }
  }
  return deals.map((d) => known.get(d.id)!);
}

/** The number of every job of the company. Site inspections from before these numbers get theirs here, oldest first. */
export async function jobCodes(companyId: string): Promise<JobCode[]> {
  let jobs = await read(companyId);
  const waiting = new Set(jobs.filter((j) => j.unnumbered && j.job.enquiryId).map((j) => j.job.enquiryId!));
  if (waiting.size) {
    const visits = await prisma.siteInspection.findMany({ where: { companyId, enquiryId: { in: [...waiting] } }, orderBy: { createdAt: "asc" }, select: { enquiryId: true } });
    for (const id of [...new Set(visits.map((v) => v.enquiryId))].slice(0, NUMBER_BATCH)) await syncDeal(companyId, { kind: "enquiry", id }, AUTO_ACTOR);
    jobs = await read(companyId);
  }
  return jobs.map((j) => j.job);
}
