import { hasClientPo } from "@/lib/clientPo";
import { refuseSecondPo } from "@/lib/jobPo";
import { NextResponse } from "next/server";
import { logged } from "@/lib/auditLog";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { logAudit, requireTenant, type TenantContext } from "@/lib/auth";
import { handleApiError } from "@/lib/api";
import { canEmail, draftEmail, visibleEmails } from "@/lib/clientEmail";
import { isRefusal, loadDocument } from "@/lib/documents";
import { attachmentsOf, checkServer, deliver, ownFileKey, saveMessage } from "@/lib/mailer";
import { canPerform } from "@/lib/permissions";
import { EMAIL_TYPES, emailHtml, isEmailType } from "@/lib/printDoc";
import { markQuotationSent } from "@/lib/quotationSent";
import { seal, unseal } from "@/lib/secretBox";
import { checkRateLimitHybrid } from "@/lib/security";

const refuse = (error: string, status = 403) => NextResponse.json({ error }, { status });
const managesEmail = (ctx: TenantContext) => ctx.isSystemAdmin || canPerform(ctx.role, "settings", "edit");
const PORTS = [465, 587, 25, 2525];

const summary = { id: true, kind: true, reference: true, toAddress: true, ccAddress: true, subject: true, status: true, error: true, createdByName: true, createdAt: true, sentAt: true } as const;

/** With a type and id: the draft for that document. Without: the company's email settings and what was sent. */
export async function GET(req: Request) {
  const auth = await requireTenant(req);
  if ("error" in auth) return auth.error;
  const { ctx } = auth;
  const params = new URL(req.url).searchParams;
  const type = params.get("type");

  try {
    const account = await prisma.emailAccount.findUnique({ where: { companyId: ctx.companyId } });
    if (type) {
      if (!isEmailType(type)) return refuse("Document not found", 404);
      if (!canEmail(ctx, type)) return refuse(`Your role (${ctx.role}) cannot email this`);
      const id = params.get("id") || "";
      const doc = await loadDocument(ctx, type, id);
      if (isRefusal(doc)) return refuse(doc.error, doc.status);
      const [draft, sent] = await Promise.all([
        draftEmail(ctx, type, id),
        prisma.emailMessage.findMany({ where: { companyId: ctx.companyId, kind: type, entityId: id, status: "SENT" }, select: { toAddress: true, sentAt: true }, orderBy: { sentAt: "desc" }, take: 3 }),
      ]);
      return draft ? NextResponse.json({ ...draft, from: account?.address ?? null, sent }) : refuse("Document not found", 404);
    }

    if (!managesEmail(ctx)) return refuse(`Your role (${ctx.role}) cannot open the email settings`);
    const messages = await prisma.emailMessage.findMany({ where: visibleEmails(ctx), select: summary, orderBy: { createdAt: "desc" }, take: 50 });
    return NextResponse.json({
      // The password never leaves the server.
      account: account && { fromName: account.fromName, address: account.address, host: account.host, port: account.port, username: account.username, verifiedAt: account.verifiedAt },
      messages,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

const addresses = (max: number) => z.string().trim().transform((s) => [...new Set(s.split(/[,;\s]+/).filter(Boolean))]).pipe(z.array(z.string().email("One of the email addresses is not complete")).max(max, `Use at most ${max} addresses`));
const oneLine = z.string().trim().transform((s) => s.replace(/[\r\n]+/g, " "));

const input = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("send"),
    type: z.enum(EMAIL_TYPES),
    id: z.string().min(1),
    to: addresses(10).refine((l) => l.length > 0, "Fill in the client's email address"),
    cc: addresses(10),
    subject: oneLine.pipe(z.string().min(1, "Fill in the subject").max(250)),
    message: z.string().trim().min(1, "Write a message").max(10_000),
    attachments: z.array(z.object({ name: oneLine.pipe(z.string().min(1).max(200)), url: z.string().max(1000) })).max(5, "Attach at most 5 files"),
  }),
  z.object({ action: z.literal("resend"), id: z.string().min(1) }),
  z.object({
    action: z.literal("save_account"),
    fromName: oneLine.pipe(z.string().min(2, "Fill in the name that clients see").max(120)),
    address: z.string().trim().email("The company email address is not complete"),
    host: z.string().trim().toLowerCase().regex(/^[a-z0-9.-]+$/, "Fill in the mail server, such as smtp.gmail.com"),
    port: z.coerce.number().refine((p) => PORTS.includes(p), "Use port 465 or 587"),
    username: z.string().trim().min(1, "Fill in the sign-in name").max(200),
    password: z.string().max(500),
  }),
  z.object({ action: z.literal("remove_account") }),
]);

async function postHandler(req: Request) {
  const auth = await requireTenant(req);
  if ("error" in auth) return auth.error;
  const { ctx } = auth;

  try {
    const parsed = input.safeParse(await req.json());
    if (!parsed.success) return refuse(parsed.error.issues[0].message, 400);
    const body = parsed.data;
    const limited = await checkRateLimitHybrid(req, "email", 30, 60_000);
    if (limited) return limited;

    if (body.action === "send") {
      if (!canEmail(ctx, body.type)) return refuse(`Your role (${ctx.role}) cannot email this`);
      const doc = await loadDocument(ctx, body.type, body.id);
      if (isRefusal(doc)) return refuse(doc.error, doc.status);
      const draft = await draftEmail(ctx, body.type, body.id);
      if (!draft) return refuse("Document not found", 404);
      if (draft.problem) return refuse(draft.problem, 409);
      const second = await refuseSentTwice(ctx, body.type, body.id);
      if (second) return second;
      if (body.attachments.some((a) => !ownFileKey(ctx.companyId, a.url))) return refuse("One of the attachments can't be used. Add it again.", 400);
      if (!(await prisma.emailAccount.count({ where: { companyId: ctx.companyId } }))) return refuse("The company's email is not set up yet. Ask an Admin to do this in Settings, Email.", 409);

      const messageId = await saveMessage({
        companyId: ctx.companyId, branchId: draft.branchId, kind: body.type, entityId: body.id, reference: draft.reference, toAddress: body.to.join(", "), ccAddress: body.cc.join(", ") || null,
        subject: body.subject, message: body.message, html: emailHtml(body.message, doc), attachments: body.attachments, createdById: ctx.userId, createdByName: ctx.userName,
      });
      return finish(ctx, messageId);
    }

    if (body.action === "resend") {
      const message = await prisma.emailMessage.findFirst({ where: { id: body.id, ...visibleEmails(ctx) } });
      if (!message) return refuse("Email not found", 404);
      if (!managesEmail(ctx)) return refuse(`Your role (${ctx.role}) cannot send this email again`);
      // The saved text can be old by now: an invoice may be void or a quotation changed.
      if (isEmailType(message.kind)) {
        const doc = await loadDocument(ctx, message.kind, message.entityId);
        if (isRefusal(doc)) return refuse(doc.error, doc.status);
        const draft = await draftEmail(ctx, message.kind, message.entityId);
        if (!draft || draft.problem) return refuse(draft?.problem ?? "The document no longer exists", 409);
        const second = await refuseSentTwice(ctx, message.kind, message.entityId);
        if (second) return second;
        await prisma.emailMessage.updateMany({ where: { id: message.id, status: { in: ["WAITING", "FAILED"] } }, data: { html: emailHtml(message.message, doc), attachments: attachmentsOf(message) } });
      }
      return finish(ctx, message.id);
    }

    if (!managesEmail(ctx)) return refuse(`Your role (${ctx.role}) cannot change the email settings`);
    if (body.action === "remove_account") {
      await prisma.emailAccount.deleteMany({ where: { companyId: ctx.companyId } });
      await logAudit(ctx.companyId, ctx.userId, "DELETE", "EmailAccount", ctx.companyId, "Removed the company's email account");
      return NextResponse.json({ ok: true });
    }

    const { action: _action, password: typed, ...details } = body;
    const existing = await prisma.emailAccount.findUnique({ where: { companyId: ctx.companyId } });
    // App passwords are shown in groups of four, and people copy the spaces along.
    let password = /^([a-z]{4} ){3}[a-z]{4}$/i.test(typed.trim()) ? typed.replace(/ /g, "") : typed.trim();
    if (!password) {
      // A saved password only goes to the server and sign-in it was entered for.
      if (!existing || existing.host !== details.host || existing.username !== details.username) return refuse("Fill in the password", 400);
      try {
        password = unseal(existing.secret);
      } catch {
        return refuse("Fill in the password again", 400);
      }
    }
    const problem = await checkServer({ ...details, password });
    if (problem) return refuse(problem, 409);
    const data = { ...details, secret: seal(password), verifiedAt: new Date(), updatedByName: ctx.userName };
    await prisma.emailAccount.upsert({ where: { companyId: ctx.companyId }, create: { companyId: ctx.companyId, ...data }, update: data });
    await logAudit(ctx.companyId, ctx.userId, existing ? "UPDATE" : "CREATE", "EmailAccount", ctx.companyId, `Set up email from ${details.address}`);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}

export const POST = logged(postHandler);

/** A quotation of a job that already follows the PO on another quotation is not sent any more. */
async function refuseSentTwice(ctx: TenantContext, kind: string, id: string) {
  const quote = kind === "quotation" ? await prisma.quotation.findFirst({ where: { id, companyId: ctx.companyId } }) : null;
  return quote && !hasClientPo(quote) ? refuseSecondPo(quote) : null;
}

/** Sends the message now and moves the quotation on when it was one. */
async function finish(ctx: TenantContext, messageId: string) {
  const result = await deliver(messageId);
  if (!result.sent) return refuse(result.error ?? "The email could not be sent", 409);
  const message = await prisma.emailMessage.findUniqueOrThrow({ where: { id: messageId }, select: { kind: true, entityId: true, reference: true, toAddress: true } });
  const entity = { quotation: "Quotation", invoice: "Invoice", receipt: "Payment", assignment: "WorkOrder" }[message.kind] ?? "EmailMessage";
  if (message.kind === "quotation") {
    const quote = await prisma.quotation.findFirst({ where: { id: message.entityId, companyId: ctx.companyId } });
    if (quote?.clientStage === "OPEN") await markQuotationSent(ctx, quote);
  }
  await logAudit(ctx.companyId, ctx.userId, "SEND", entity, message.entityId, `Emailed ${message.reference} to ${message.toAddress}`);
  return NextResponse.json({ ok: true, to: message.toAddress, warning: result.error ?? null });
}
