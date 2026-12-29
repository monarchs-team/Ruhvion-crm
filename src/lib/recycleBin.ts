import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { num } from "@/lib/api";
import type { TenantContext } from "@/lib/auth";
import { refuseOverBudget } from "@/lib/projectCosts";
import { isCategory } from "@/lib/projectMoney";
import type { AppModule } from "@/lib/permissions";

type Tx = Prisma.TransactionClient;
type Row = Record<string, unknown> & { id: string };
type Table = {
  findMany(args: { where: Record<string, unknown> }): Promise<Row[]>;
  create(args: { data: Record<string, unknown> }): Promise<unknown>;
  delete(args: { where: { id: string } }): Promise<unknown>;
  count(args: { where: Record<string, unknown> }): Promise<number>;
  updateMany(args: { where: Record<string, unknown>; data: Record<string, unknown> }): Promise<{ count: number }>;
};

const MODELS = new Map(Prisma.dmmf.datamodel.models.map((m) => [m.name, m]));
const table = (tx: Tx, model: string) => (tx as unknown as Record<string, Table>)[model[0].toLowerCase() + model.slice(1)];
const fieldsOf = (model: string) => MODELS.get(model)?.fields ?? [];

/** What a deleted record took with it: its own rows, parents first, and the links that other records had to them. */
interface Copy {
  rows: { model: string; row: Row }[];
  links: { model: string; field: string; id: string; value: string }[];
}

/** Every relation that points at a model, with what the database does to it when the target is deleted. */
function pointingAt(model: string) {
  return [...MODELS.values()].flatMap((m) =>
    m.fields
      .filter((f) => f.type === model && f.relationFromFields?.length === 1)
      .map((f) => ({ model: m.name, field: f.relationFromFields![0], cascades: f.relationOnDelete === "Cascade", isRequired: f.isRequired })),
  );
}

async function collect(tx: Tx, model: string, ids: string[], copy: Copy, seen: Set<string>) {
  if (!ids.length) return;
  for (const child of pointingAt(model)) {
    const rows = await table(tx, child.model).findMany({ where: { [child.field]: { in: ids } } });
    if (!child.cascades) {
      if (!child.isRequired) copy.links.push(...rows.map((r) => ({ model: child.model, field: child.field, id: r.id, value: String(r[child.field]) })));
      continue;
    }
    const fresh = rows.filter((r) => !seen.has(`${child.model}:${r.id}`));
    for (const r of fresh) seen.add(`${child.model}:${r.id}`);
    copy.rows.push(...fresh.map((row) => ({ model: child.model, row })));
    await collect(tx, child.model, fresh.map((r) => r.id), copy, seen);
  }
}

export type BinModel =
  | "Lead" | "Enquiry" | "SiteInspection" | "Bor" | "Estimation" | "Boq" | "Quotation"
  | "Project" | "WorkOrder" | "Drawing" | "Task"
  | "Expense" | "Cheque" | "PurchaseOrder" | "StockMovement"
  | "Attendance" | "LeaveRequest" | "PayrollRun";

/** The part of the CRM each kind of record belongs to. Whoever may delete there may also see and restore it. */
export const BIN_MODULES: Record<BinModel, AppModule> = {
  Lead: "crm", Enquiry: "crm", SiteInspection: "crm", Bor: "crm", Estimation: "crm", Boq: "crm", Quotation: "crm",
  Project: "projects", WorkOrder: "projects", Drawing: "projects", Task: "projects",
  Expense: "finance", Cheque: "finance", PurchaseOrder: "procurement", StockMovement: "procurement",
  Attendance: "workforce", LeaveRequest: "workforce", PayrollRun: "workforce",
};

/**
 * Deletes a record and keeps a full copy, so that it can be put back exactly as it was. "also" names records that go
 * with it without the database doing so, such as the cheque of an expense.
 */
export async function deleteWithCopy(
  tx: Tx,
  ctx: Pick<TenantContext, "companyId" | "userId" | "userName">,
  target: { model: BinModel; id: string; label: string; branchId?: string | null; also?: { model: BinModel; id: string }[] },
) {
  const copy: Copy = { rows: [], links: [] };
  const all = [...(target.also ?? []), { model: target.model, id: target.id }];
  const seen = new Set(all.map((x) => `${x.model}:${x.id}`));
  for (const { model, id } of all) {
    const [row] = await table(tx, model).findMany({ where: { id, companyId: ctx.companyId } });
    if (!row) throw new Error(`${model} ${id} not found`);
    copy.rows.push({ model, row });
  }
  for (const { model, id } of all) await collect(tx, model, [id], copy, seen);
  // Links between records that go together are kept in their own rows.
  copy.links = copy.links.filter((l) => !seen.has(`${l.model}:${l.id}`));

  await tx.deletedRecord.create({
    data: {
      companyId: ctx.companyId,
      branchId: target.branchId ?? null,
      model: target.model,
      recordId: target.id,
      label: target.label,
      extraRows: copy.rows.length - 1,
      copy: JSON.parse(JSON.stringify(copy)) as Prisma.InputJsonValue,
      deletedById: ctx.userId,
      deletedByName: ctx.userName,
    },
  });
  for (const { model, id } of [...all].reverse()) await table(tx, model).delete({ where: { id } });
}

export class RestoreError extends Error {}

/** A row as it can be written again. Links to optional records that are gone are left out; a missing parent stops it. */
async function readyToInsert(tx: Tx, model: string, row: Row): Promise<Record<string, unknown>> {
  const data: Record<string, unknown> = {};
  for (const f of fieldsOf(model)) {
    const value = row[f.name];
    if (f.kind === "object" || value === undefined) continue;
    if (f.type === "Json" && value === null) continue;
    data[f.name] = value;
  }
  for (const f of fieldsOf(model)) {
    const from = f.relationFromFields?.length === 1 ? f.relationFromFields[0] : null;
    if (!from || !data[from]) continue;
    if (await table(tx, f.type).count({ where: { id: data[from] } })) continue;
    if (f.isRequired) throw new RestoreError(`Restore the ${NAMES[f.type as BinModel] ?? f.type.toLowerCase()} it belongs to first`);
    data[from] = null;
  }
  return data;
}

export const NAMES: Record<BinModel, string> = {
  Lead: "lead", Enquiry: "enquiry", SiteInspection: "site inspection", Bor: "BOR", Estimation: "estimation", Boq: "BOQ", Quotation: "quotation",
  Project: "project", WorkOrder: "work order", Drawing: "drawing", Task: "task",
  Expense: "expense", Cheque: "cheque", PurchaseOrder: "supplier order", StockMovement: "stock movement",
  Attendance: "attendance", LeaveRequest: "leave request", PayrollRun: "payroll",
};

/** Steps that must hold before a record comes back, and the balances it moves again. */
async function applyEffects(tx: Tx, ctx: Pick<TenantContext, "companyId" | "currency">, model: string, row: Row) {
  if (model === "Expense") {
    const expense = await tx.expense.findUniqueOrThrow({ where: { id: row.id }, include: { cheque: true } });
    if (isCategory(expense.category)) {
      const over = await refuseOverBudget(tx, ctx.companyId, { projectId: expense.projectId, category: expense.category, amount: num(expense.baseAmount), replaces: { expenseId: expense.id } }, ctx.currency);
      if (over) throw new RestoreError(over.error);
    }
    if (expense.accountId && (!expense.cheque || expense.cheque.status === "CLEARED")) {
      await tx.financialAccount.updateMany({ where: { id: expense.accountId, companyId: ctx.companyId }, data: { currentBalance: { decrement: expense.totalAmount } } });
    }
  }
  if (model === "StockMovement") {
    const moved = await tx.stockMovement.findUniqueOrThrow({ where: { id: row.id } });
    await tx.inventoryItem.updateMany({
      where: { id: moved.itemId, companyId: ctx.companyId },
      data: { stockQty: moved.movementType === "ISSUE_TO_PROJECT" ? { decrement: moved.qty } : { increment: moved.qty } },
    });
  }
}

/** Puts a deleted record back with everything it took with it. Rejects with a RestoreError when something is in the way. */
export async function restoreRecord(ctx: Pick<TenantContext, "companyId" | "userName" | "currency">, id: string) {
  try {
    return await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`restore:${id}`}))`;
      const record = await tx.deletedRecord.findFirst({ where: { id, companyId: ctx.companyId, restoredAt: null } });
      if (!record) throw new RestoreError("This record was already restored");
      const { rows, links } = record.copy as unknown as Copy;
      for (const { model, row } of rows) await table(tx, model).create({ data: await readyToInsert(tx, model, row) });
      for (const { model, field, id: linked, value } of links) {
        // A record that was linked to something else in the meantime keeps its new link.
        await table(tx, model).updateMany({ where: { id: linked, [field]: null }, data: { [field]: value } });
      }
      for (const { model, row } of rows) await applyEffects(tx, ctx, model, row);
      await tx.deletedRecord.update({ where: { id: record.id }, data: { restoredAt: new Date(), restoredByName: ctx.userName } });
      return record;
    }, { timeout: 30_000 });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      throw new RestoreError("A newer record already uses its number, so it can't be put back");
    }
    throw err;
  }
}
