import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import { prisma } from "@/lib/prisma";
import { nextDocNumber } from "@/lib/auth";
import { buildSafeObjectKey, getHybridStorage, validateUploadFile } from "@/lib/hybrid/storage";

export interface EnquiryFieldCheck {
  companyName?: string | null;
  pocName?: string | null;
  pocMobile?: string | null;
  scopeOfWorks?: string | null;
  location?: string | null;
}

const PLACEHOLDERS = new Set(["", "n/a", "na", "tbd", "pending", "unknown", "-"]);

export function computeEnquiryMissingFields(input: EnquiryFieldCheck): string | null {
  const missing: string[] = [];
  const check = (val: string | null | undefined, label: string) => {
    const clean = (val || "").trim().toLowerCase();
    if (!clean || PLACEHOLDERS.has(clean)) missing.push(label);
  };
  check(input.companyName, "Company Name");
  check(input.pocName, "POC Name");
  check(input.pocMobile, "POC Mobile");
  check(input.scopeOfWorks, "Scope of Works");
  check(input.location, "Location");
  return missing.length > 0 ? missing.join(", ") : null;
}

export async function testImapConnection(opts: {
  host: string;
  port: number;
  secure: boolean;
  username: string;
  password: string;
  mailbox: string;
}): Promise<{ ok: boolean; messages?: number; error?: string }> {
  const client = new ImapFlow({
    host: opts.host,
    port: opts.port,
    secure: opts.secure,
    auth: { user: opts.username, pass: opts.password },
    logger: false,
  });

  try {
    await client.connect();
    const lock = await client.getMailboxLock(opts.mailbox || "INBOX");
    try {
      const total = typeof client.mailbox === "object" && client.mailbox ? client.mailbox.exists : 0;
      return { ok: true, messages: total };
    } finally {
      lock.release();
    }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "IMAP connection failed" };
  } finally {
    try {
      await client.logout();
    } catch {
      // ignore logout error if connect failed
    }
  }
}

function extractPhone(text: string): string | null {
  const m = text.match(/(?:\+?\d{1,3}[\s-]?)?(?:\(?\d{2,4}\)?[\s-]?)?\d{3,4}[\s-]?\d{4}/);
  return m ? m[0].trim() : null;
}

function extractEmail(text: string): string | null {
  const m = text.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
  return m ? m[0].trim() : null;
}

function extractLabeledField(text: string, labels: string[]): string | null {
  for (const label of labels) {
    const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`(?:^|\\n)\\s*${escaped}\\s*[:\\-]\\s*([^\\r\\n]+)`, "i");
    const m = text.match(re);
    if (m && m[1]?.trim()) {
      const val = m[1].trim();
      if (!PLACEHOLDERS.has(val.toLowerCase())) return val;
    }
  }
  return null;
}

function extractLocationHint(text: string): string | null {
  const knownLocations = [
    "Abu Dhabi", "Dubai", "Sharjah", "Ajman", "Al Ain", "Ras Al Khaimah", "Fujairah", "Umm Al Quwain",
    "Jebel Ali", "JAFZA", "DIP", "Dubai Investment Park", "Dubai Industrial City", "Al Quoz",
    "Mussafah", "ICAD", "KIZAD", "Business Bay", "DIFC", "Deira", "Bur Dubai",
    "Riyadh", "Jeddah", "Dammam", "Doha", "Muscat", "Kuwait", "Bahrain",
  ];
  for (const loc of knownLocations) {
    if (new RegExp(`\\b${loc.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(text)) {
      return loc;
    }
  }
  return null;
}

const FREE_EMAIL_DOMAINS = new Set(["gmail", "yahoo", "outlook", "hotmail", "icloud", "live", "proton", "aol", "mail"]);

export function extractEnquiryFieldsFromEmail(opts: {
  subject: string;
  rawText: string;
  senderName: string | null;
  senderEmail: string | null;
}) {
  const text = `${opts.subject}\n${opts.rawText}`;

  const labeledCompany = extractLabeledField(text, ["Company Name", "Company", "Client Name", "Client", "Organization", "Firm"]);
  const domainSlug = opts.senderEmail?.split("@")[1]?.split(".")[0]?.toLowerCase() || "";
  const domainCompany = domainSlug && !FREE_EMAIL_DOMAINS.has(domainSlug) ? domainSlug.toUpperCase() : null;
  const companyName = labeledCompany || domainCompany || null;

  const labeledPocName = extractLabeledField(text, ["POC Name", "POC", "Contact Person", "Contact Name", "Attention", "Attn", "Name"]);
  const pocName = labeledPocName || (opts.senderName && !opts.senderName.includes("@") ? opts.senderName : null);

  const labeledMobile = extractLabeledField(text, ["POC Mobile", "Mobile", "Phone", "Tel", "Contact No", "WhatsApp", "Cell"]);
  const pocMobile = (labeledMobile ? extractPhone(labeledMobile) || labeledMobile : null) || extractPhone(opts.rawText);

  const labeledEmail = extractLabeledField(text, ["POC Email", "Email", "E-mail"]);
  const pocEmail = (labeledEmail ? extractEmail(labeledEmail) : null) || opts.senderEmail;

  const labeledLocation = extractLabeledField(text, ["Site Location", "Project Location", "Location", "Address", "City", "Emirate", "Site"]);
  const location = labeledLocation || extractLocationHint(text);

  const labeledScope = extractLabeledField(text, ["Scope of Works", "Scope of Work", "Scope", "Requirement", "Requirements", "Work Description", "Project Title", "Project"]);
  const scopeOfWorks = labeledScope || opts.rawText.slice(0, 800) || opts.subject || null;

  return { companyName, pocName, pocMobile, pocEmail, location, scopeOfWorks };
}

function extractForwardedSender(text: string): { name?: string; email?: string } | null {
  const m = text.match(/From:\s*([^<\r\n]+)?\s*<([^>\s]+@[^>\s]+)>/i);
  if (!m) return null;
  return { name: m[1]?.trim() || undefined, email: m[2]?.trim() || undefined };
}

export async function syncLeadsFromImap(companyId: string): Promise<{ imported: number; skipped: number; error?: string }> {
  const config = await prisma.mailIntegrationConfig.findUnique({ where: { companyId } });
  if (!config) return { imported: 0, skipped: 0, error: "Mail service not configured" };

  const client = new ImapFlow({
    host: config.host,
    port: config.port,
    secure: config.secure,
    auth: { user: config.username, pass: config.password },
    logger: false,
  });

  let imported = 0;
  let skipped = 0;

  try {
    await client.connect();
    const lock = await client.getMailboxLock(config.mailbox || "INBOX");
    try {
      const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
      const uids = (await client.search({ since }, { uid: true })) || [];
      const recentUids = uids.slice(-30);

      for (const uid of recentUids) {
        const msg = await client.fetchOne(String(uid), { source: true, envelope: true }, { uid: true });
        if (!msg || !msg.source) continue;

        const parsed = await simpleParser(msg.source);
        const messageId = (parsed.messageId || msg.envelope?.messageId || `uid-${uid}`).trim();
        const threadId = (typeof parsed.inReplyTo === "string" ? parsed.inReplyTo : "") || null;

        // Deduplicate by messageId or existing thread reply
        const existing = await prisma.lead.findFirst({
          where: {
            companyId,
            OR: [
              { messageId },
              ...(threadId ? [{ messageId: threadId }] : []),
            ],
          },
          select: { id: true },
        });
        if (existing) {
          skipped++;
          continue;
        }

        const rawText = (parsed.text || "").trim();
        const fwd = extractForwardedSender(rawText);
        const fromAddr = parsed.from?.value?.[0];
        const senderEmail = fwd?.email || fromAddr?.address || null;
        const senderName = fwd?.name || fromAddr?.name || senderEmail || null;

        // Skip messages sent by the configured mailbox itself
        if (senderEmail && senderEmail.toLowerCase() === config.username.toLowerCase()) {
          skipped++;
          continue;
        }

        const subject = parsed.subject || "(No subject)";
        const storage = getHybridStorage();
        const storedDocs: { name: string; url: string; mimeType: string; size: number; kind: string }[] = [];

        // 1. Store each valid email attachment into hybrid storage
        for (const att of parsed.attachments || []) {
          try {
            const fname = att.filename || `attachment-${storedDocs.length + 1}.bin`;
            const buf = Buffer.isBuffer(att.content) ? att.content : Buffer.from(att.content);
            const mime = validateUploadFile(fname, att.contentType || "application/octet-stream", buf);
            const key = buildSafeObjectKey(companyId, fname);
            const saved = await storage.putObject(key, buf, mime);
            storedDocs.push({
              name: fname,
              url: `/api/v1/files?key=${encodeURIComponent(saved.key)}`,
              mimeType: saved.contentType,
              size: saved.size,
              kind: "EMAIL_ATTACHMENT",
            });
          } catch {
            // Skip unsupported or oversized attachments safely without failing the lead sync
          }
        }

        // 2. Store the email itself as a readable document ("Mail as Doc")
        try {
          const emailDocBody = [
            `Subject: ${subject}`,
            `From: ${senderName ? `${senderName} <${senderEmail || ""}>` : senderEmail || "Unknown"}`,
            `Date: ${(parsed.date || new Date()).toISOString()}`,
            `Attachments: ${parsed.attachments?.map((a) => a.filename).filter(Boolean).join(", ") || "None"}`,
            "",
            "--- Email Body ---",
            rawText || "(Empty body)",
          ].join("\n");
          const emailBuf = Buffer.from(emailDocBody, "utf8");
          const mailDocName = `${subject.replace(/[^a-zA-Z0-9_-]+/g, "_").slice(0, 32) || "email"}-mail.txt`;
          const mailKey = buildSafeObjectKey(companyId, mailDocName);
          const savedMail = await storage.putObject(mailKey, emailBuf, "text/plain");
          storedDocs.push({
            name: mailDocName,
            url: `/api/v1/files?key=${encodeURIComponent(savedMail.key)}`,
            mimeType: "text/plain",
            size: savedMail.size,
            kind: "EMAIL_DOC",
          });
        } catch {
          // ignore if email snapshot fails
        }

        const attachmentNames =
          storedDocs.map((d) => d.name).join(", ") ||
          parsed.attachments?.map((a) => a.filename).filter(Boolean).join(", ") ||
          null;
        const attachmentDocs = storedDocs.length > 0 ? JSON.stringify(storedDocs) : null;
        const extracted = extractEnquiryFieldsFromEmail({
          subject,
          rawText,
          senderName,
          senderEmail,
        });

        const missingFields = computeEnquiryMissingFields({
          companyName: extracted.companyName,
          pocName: extracted.pocName,
          pocMobile: extracted.pocMobile,
          scopeOfWorks: extracted.scopeOfWorks,
          location: extracted.location,
        });

        const leadNo = await nextDocNumber(companyId, "LEAD", "LEAD-");
        await prisma.lead.create({
          data: {
            companyId,
            leadNo,
            source: "EMAIL",
            messageId,
            threadId,
            senderEmail,
            senderName,
            subject,
            bodyPreview: rawText.slice(0, 400) || null,
            companyName: extracted.companyName,
            pocName: extracted.pocName,
            pocMobile: extracted.pocMobile,
            pocEmail: extracted.pocEmail,
            location: extracted.location,
            scopeOfWorks: extracted.scopeOfWorks,
            attachmentNames,
            attachmentDocs,
            missingFields,
            status: "NEW",
            receivedAt: parsed.date || new Date(),
          },
        });
        imported++;
      }
    } finally {
      lock.release();
    }

    await prisma.mailIntegrationConfig.update({
      where: { companyId },
      data: { lastSyncAt: new Date(), lastSyncStatus: "OK", lastSyncError: null },
    });
    return { imported, skipped };
  } catch (err) {
    const message = err instanceof Error ? err.message : "IMAP sync failed";
    await prisma.mailIntegrationConfig.update({
      where: { companyId },
      data: { lastSyncAt: new Date(), lastSyncStatus: "ERROR", lastSyncError: message },
    });
    return { imported, skipped, error: message };
  } finally {
    try {
      await client.logout();
    } catch {
      // ignore logout error
    }
  }
}

export async function maybeAutoSyncLeads(companyId: string): Promise<void> {
  const config = await prisma.mailIntegrationConfig.findUnique({ where: { companyId } });
  if (!config || !config.autoSyncEnabled) return;
  const intervalMs = Math.max(5, config.syncIntervalMin || 60) * 60 * 1000;
  const due = !config.lastSyncAt || Date.now() - config.lastSyncAt.getTime() >= intervalMs;
  if (!due) return;
  // Trigger in background without blocking GET response
  void syncLeadsFromImap(companyId);
}
