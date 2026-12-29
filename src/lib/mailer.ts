import nodemailer from "nodemailer";
import type { EmailAccount, EmailMessage } from "@prisma/client";
import { prisma } from "./prisma";
import { unseal } from "./secretBox";
import { getHybridStorage } from "./hybrid/storage";

/** After this long, a message that is still "sending" was cut off by a restart and may be sent again. */
const STUCK_MS = 10 * 60_000;

type Server = Pick<EmailAccount, "host" | "port" | "username"> & { password: string };

function transport(server: Server) {
  return nodemailer.createTransport({
    host: server.host,
    port: server.port,
    secure: server.port === 465,
    requireTLS: true, // the password never travels unencrypted
    auth: { user: server.username, pass: server.password },
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 60_000,
  });
}

/** What went wrong, in words that say what to do next. */
export function mailProblem(err: unknown): string {
  const { code, responseCode, message = "" } = (err ?? {}) as { code?: string; responseCode?: number; message?: string };
  if (code === "EAUTH") return "The mail server refused the sign-in. Check the email address and the app password in Settings, Email.";
  if (code === "EDNS" || /ENOTFOUND|EAI_AGAIN/.test(message)) return "The mail server was not found. Check its name in Settings, Email.";
  if (code === "ETLS" || /certificate|self.signed|SSL|wrong version number/i.test(message)) return "The mail server did not offer a safe connection. Check its name and port in Settings, Email.";
  if (code === "EENVELOPE" || (responseCode && responseCode >= 500)) return `The mail server refused this email${responseCode ? ` (${responseCode})` : ""}. Check the addresses.`;
  if (["ECONNECTION", "ESOCKET", "ETIMEDOUT", "ECONNREFUSED"].includes(code ?? "")) return "The mail server did not answer. Check the internet connection, and the server name and port in Settings, Email.";
  return "The email could not be sent. Try again.";
}

/** Signs in to the mail server without sending anything. */
export async function checkServer(server: Server): Promise<string | null> {
  const t = transport(server);
  try {
    await t.verify();
    return null;
  } catch (err) {
    return mailProblem(err);
  } finally {
    t.close();
  }
}

export const attachmentsOf = (message: Pick<EmailMessage, "attachments">) => message.attachments as unknown as { name: string; url: string }[];

/** The key of a file stored for this company, or null for any other address. */
export function ownFileKey(companyId: string, url: string): string | null {
  if (!url.startsWith("/api/v1/files?key=")) return null;
  const key = new URLSearchParams(url.split("?")[1]).get("key") || "";
  return key.startsWith(`${companyId.replace(/[^a-zA-Z0-9_-]/g, "")}/`) && !key.includes("..") ? key : null;
}

/**
 * Sends a saved message and records the result. Only the caller that takes the message sends it, so two clicks
 * don't send it twice.
 */
export async function deliver(messageId: string): Promise<{ sent: boolean; error?: string }> {
  const taken = await prisma.emailMessage.updateMany({ where: { id: messageId, OR: [{ status: { in: ["WAITING", "FAILED"] } }, { status: "SENDING", createdAt: { lt: new Date(Date.now() - STUCK_MS) } }] }, data: { status: "SENDING", error: null } });
  if (taken.count === 0) return { sent: false, error: "This email is already being sent or was sent" };
  const message = await prisma.emailMessage.findUniqueOrThrow({ where: { id: messageId }, include: { company: { include: { emailAccount: true } } } });
  const account = message.company.emailAccount;
  const end = async (status: "WAITING" | "FAILED", error: string) => {
    await prisma.emailMessage.update({ where: { id: messageId }, data: { status, error } });
    return { sent: false, error };
  };
  if (!account) return end("WAITING", "The company's email is not set up yet. See Settings, Email.");

  let password: string;
  try {
    password = unseal(account.secret);
  } catch {
    return end("FAILED", "The saved email password can't be read any more. Enter it again in Settings, Email.");
  }

  const attachments: { filename: string; content: Buffer; contentType: string }[] = [];
  for (const file of attachmentsOf(message)) {
    const key = ownFileKey(message.companyId, file.url);
    const stored = key ? await getHybridStorage().getObject(key).catch(() => null) : null;
    if (!stored) return end("FAILED", `The attachment ${file.name} was not found`);
    attachments.push({ filename: file.name, content: Buffer.from(stored.body), contentType: stored.contentType });
  }

  const t = transport({ ...account, password });
  let problem: string | null = null;
  try {
    const result = await t.sendMail({
      from: { name: account.fromName, address: account.address },
      to: message.toAddress,
      cc: message.ccAddress || undefined,
      subject: message.subject,
      text: message.message,
      html: message.html,
      attachments,
      disableFileAccess: true,
      disableUrlAccess: true,
    });
    // The server takes the email when at least one address is good.
    if (result.rejected?.length) problem = `The mail server refused ${result.rejected.join(", ")}. The others got it.`;
  } catch (err) {
    return end("FAILED", mailProblem(err));
  } finally {
    t.close();
  }
  await prisma.emailMessage.update({ where: { id: messageId }, data: { status: "SENT", sentAt: new Date(), error: problem } });
  return { sent: true, ...(problem ? { error: problem } : {}) };
}

export async function saveMessage(data: {
  companyId: string; branchId: string | null; kind: string; entityId: string; reference: string; toAddress: string; ccAddress?: string | null; subject: string; message: string; html: string;
  attachments?: { name: string; url: string }[]; createdById: string; createdByName: string;
}): Promise<string> {
  const { id } = await prisma.emailMessage.create({ data: { ...data, attachments: data.attachments ?? [], status: "WAITING" }, select: { id: true } });
  return id;
}
