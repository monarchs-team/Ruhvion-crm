import { NextResponse } from "next/server";
import { requireTenant } from "@/lib/auth";
import { mayReadList, panelsOf, refuseOtherRecords } from "@/lib/crmAccess";
import { prisma } from "@/lib/prisma";
import { assertSafeObjectKey, getHybridStorage } from "@/lib/hybrid/storage";

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildZip(entries: Array<{ name: string; data: Buffer }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;
  const usedNames = new Set<string>();

  for (const entry of entries) {
    let safeName = entry.name.replace(/[\\/:*?"<>|]/g, "_").trim() || "attachment.bin";
    if (usedNames.has(safeName)) {
      const dot = safeName.lastIndexOf(".");
      let idx = 2;
      while (usedNames.has(dot > 0 ? `${safeName.slice(0, dot)}_${idx}${safeName.slice(dot)}` : `${safeName}_${idx}`)) {
        idx++;
      }
      safeName = dot > 0 ? `${safeName.slice(0, dot)}_${idx}${safeName.slice(dot)}` : `${safeName}_${idx}`;
    }
    usedNames.add(safeName);

    const nameBuf = Buffer.from(safeName, "utf8");
    const data = entry.data;
    const crc = crc32(data);

    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(0, 8); // store (no compression)
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    nameBuf.copy(local, 30);

    localParts.push(local, data);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);
    centralParts.push(central);

    offset += local.length + data.length;
  }

  const centralSize = centralParts.reduce((s, b) => s + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, ...centralParts, eocd]);
}

export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  const auth = await requireTenant(req, undefined, { module: "crm", action: "view" });
  if ("error" in auth) return auth.error;
  const { ctx } = auth;
  const { id } = await context.params;
  if (!mayReadList(panelsOf(ctx), "leads")) return NextResponse.json({ error: `Your role (${ctx.role}) cannot open leads` }, { status: 403 });
  const elsewhere = await refuseOtherRecords(ctx, "lead", { id });
  if (elsewhere) return elsewhere;

  const lead = await prisma.lead.findFirst({
    where: { id, companyId: ctx.companyId },
    select: { id: true, leadNo: true, attachmentDocs: true },
  });
  if (!lead) return NextResponse.json({ error: "Lead not found" }, { status: 404 });

  let docs: Array<{ name?: string; url?: string }> = [];
  if (lead.attachmentDocs) {
    try {
      const parsed = JSON.parse(lead.attachmentDocs);
      if (Array.isArray(parsed)) docs = parsed;
    } catch {
      docs = [];
    }
  }

  const entries: Array<{ name: string; data: Buffer }> = [];
  const safeCompanyPrefix = `${ctx.companyId.replace(/[^a-zA-Z0-9_-]/g, "")}/`;

  for (const d of docs) {
    if (!d?.url) continue;
    const urlStr = String(d.url);
    const name = String(d.name || "attachment");
    if (urlStr.startsWith("data:")) {
      const comma = urlStr.indexOf(",");
      if (comma !== -1) {
        const meta = urlStr.slice(0, comma);
        const body = urlStr.slice(comma + 1);
        const data = meta.includes(";base64")
          ? Buffer.from(body, "base64")
          : Buffer.from(decodeURIComponent(body), "utf8");
        entries.push({ name, data });
      }
      continue;
    }
    try {
      const parsedUrl = new URL(urlStr, "http://localhost");
      const rawKey = parsedUrl.searchParams.get("key") || "";
      if (!rawKey) continue;
      const key = assertSafeObjectKey(rawKey);
      if (!key.startsWith(safeCompanyPrefix)) continue;
      const obj = await getHybridStorage().getObject(key);
      if (obj) entries.push({ name, data: obj.body });
    } catch {
      // skip unreadable attachment
    }
  }

  if (entries.length === 0) {
    return NextResponse.json({ error: "No downloadable attachments found for this lead" }, { status: 404 });
  }

  const zipBuf = buildZip(entries);
  const filename = `${lead.leadNo.replace(/[^a-zA-Z0-9_-]/g, "_")}-attachments.zip`;
  return new NextResponse(new Uint8Array(zipBuf), {
    status: 200,
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}
