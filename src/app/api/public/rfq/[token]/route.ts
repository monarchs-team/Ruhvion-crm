import crypto from "crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { handleApiError, num, round2 } from "@/lib/api";
import { buildSafeObjectKey, getHybridStorage, validateUploadFile } from "@/lib/hybrid/storage";

export const dynamic = "force-dynamic";

function verifyPasscode(input: string, expected: string): boolean {
  const a = Buffer.from(String(input || "").trim(), "utf8");
  const b = Buffer.from(String(expected || "").trim(), "utf8");
  if (a.length !== 6 || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export async function GET(
  _req: Request,
  context: { params: Promise<{ token: string }> },
) {
  try {
    const { token } = await context.params;
    const link = await prisma.supplierRfqLink.findUnique({
      where: { token },
      include: {
        company: { select: { name: true, currency: true } },
        estimation: {
          select: {
            estNo: true,
            companyName: true,
            scopeSummary: true,
            currency: true,
            bor: { select: { borNo: true, projectTitle: true } },
          },
        },
      },
    });
    if (!link) {
      return NextResponse.json({ error: "RFQ link not found" }, { status: 404 });
    }
    const expired = new Date() > link.expiresAt;
    return NextResponse.json({
      companyName: link.company.name,
      clientCompany: link.estimation.companyName,
      projectTitle: link.estimation.bor?.projectTitle || link.estimation.scopeSummary || "Project Requirements",
      borNo: link.estimation.bor?.borNo || null,
      estNo: link.estimation.estNo,
      supplierName: link.supplierName,
      currency: link.estimation.currency || link.company.currency || "AED",
      expiresAt: link.expiresAt,
      expired,
      submittedAt: link.submittedAt,
      lastEditedAt: link.lastEditedAt,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(
  req: Request,
  context: { params: Promise<{ token: string }> },
) {
  try {
    const { token } = await context.params;
    const link = await prisma.supplierRfqLink.findUnique({
      where: { token },
      include: {
        company: { select: { id: true, name: true, currency: true } },
        estimation: {
          include: {
            lines: true,
            bor: { include: { lines: true } },
          },
        },
      },
    });
    if (!link) {
      return NextResponse.json({ error: "RFQ link not found" }, { status: 404 });
    }
    if (new Date() > link.expiresAt) {
      return NextResponse.json({ error: "This RFQ link has expired.", expired: true }, { status: 410 });
    }

    const contentType = req.headers.get("content-type") || "";
    if (contentType.includes("multipart/form-data")) {
      const formData = await req.formData();
      const passcode = String(formData.get("passcode") || "");
      if (!verifyPasscode(passcode, link.passcode)) {
        return NextResponse.json({ error: "Invalid 6-digit passcode" }, { status: 401 });
      }
      const file = formData.get("file");
      if (!(file instanceof File)) {
        return NextResponse.json({ error: "No file uploaded" }, { status: 400 });
      }
      const bytes = Buffer.from(await file.arrayBuffer());
      const mime = validateUploadFile(file.name, file.type || "application/octet-stream", bytes);
      const key = buildSafeObjectKey(link.companyId, file.name);
      const storage = getHybridStorage();
      const stored = await storage.putObject(key, bytes, mime);
      const url = `/api/v1/files?key=${encodeURIComponent(stored.key)}`;
      await prisma.supplierRfqLink.update({
        where: { id: link.id },
        data: {
          quotationDocName: file.name,
          quotationDocUrl: url,
          lastEditedAt: new Date(),
        },
      });
      return NextResponse.json({ ok: true, quotationDocName: file.name, quotationDocUrl: url });
    }

    const body = await req.json();
    const parsed = z
      .object({
        action: z.enum(["VERIFY", "SUBMIT"]),
        passcode: z.string().min(6).max(6),
        itemPrices: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
        quoteValue: z.coerce.number().min(0).optional(),
        supplierNotes: z.string().optional(),
        quotationDocName: z.string().optional(),
        quotationDocUrl: z.string().optional(),
      })
      .parse(body);

    if (!verifyPasscode(parsed.passcode, link.passcode)) {
      return NextResponse.json({ error: "Invalid 6-digit passcode" }, { status: 401 });
    }

    const borLinesRaw = link.estimation.bor?.lines?.length
      ? link.estimation.bor.lines.map((l) => ({
          category: l.description || "PURCHASE",
          itemName: l.itemName,
          unit: l.unit || "NOS",
          qty: Number(l.qty || 1),
          duration: l.notes || "",
        }))
      : link.estimation.lines.map((l) => ({
          category: l.head || "PURCHASE",
          itemName: l.description,
          unit: l.unit || "NOS",
          qty: Number(l.qty || 1),
          duration: l.duration || "",
        }));

    let savedItemPrices: Record<string, string> = {};
    if (link.itemPrices) {
      try {
        savedItemPrices = JSON.parse(link.itemPrices);
      } catch {
        savedItemPrices = {};
      }
    }

    if (parsed.action === "VERIFY") {
      return NextResponse.json({
        ok: true,
        borLines: borLinesRaw,
        itemPrices: savedItemPrices,
        quoteValue: Number(link.quoteValue || 0),
        quotationDocName: link.quotationDocName || "",
        quotationDocUrl: link.quotationDocUrl || "",
        supplierNotes: link.supplierNotes || "",
        submittedAt: link.submittedAt,
        lastEditedAt: link.lastEditedAt,
      });
    }

    // SUBMIT / UPDATE
    const cleanedPrices: Record<string, string> = {};
    let itemSum = 0;
    for (const [k, v] of Object.entries(parsed.itemPrices || {})) {
      const val = round2(num(v));
      if (val > 0) {
        cleanedPrices[k] = String(val);
        itemSum = round2(itemSum + val);
      }
    }
    const finalQuoteValue = itemSum > 0 ? itemSum : round2(num(parsed.quoteValue));
    const now = new Date();

    const updated = await prisma.supplierRfqLink.update({
      where: { id: link.id },
      data: {
        itemPrices: JSON.stringify(cleanedPrices),
        quoteValue: finalQuoteValue,
        supplierNotes: parsed.supplierNotes?.trim() || null,
        quotationDocName: parsed.quotationDocName !== undefined ? parsed.quotationDocName || null : link.quotationDocName,
        quotationDocUrl: parsed.quotationDocUrl !== undefined ? parsed.quotationDocUrl || null : link.quotationDocUrl,
        submittedAt: link.submittedAt || now,
        lastEditedAt: now,
      },
    });

    // Auto-sync into EstimationVendorQuote so Pre-Est matrix reflects it live
    const notesPayload = JSON.stringify({
      itemPrices: cleanedPrices,
      quotedCount: Object.keys(cleanedPrices).length,
      totalItems: borLinesRaw.length,
      rfqLinkId: link.id,
    });

    const existingVq = await prisma.estimationVendorQuote.findFirst({
      where: {
        companyId: link.companyId,
        estimationId: link.estimationId,
        vendorName: { equals: link.supplierName, mode: "insensitive" },
      },
    });

    if (existingVq) {
      await prisma.estimationVendorQuote.update({
        where: { id: existingVq.id },
        data: {
          vendorId: link.vendorId || existingVq.vendorId,
          quoteValue: finalQuoteValue,
          quotationDocName: updated.quotationDocName,
          quotationDocUrl: updated.quotationDocUrl,
          notes: notesPayload,
        },
      });
    } else {
      await prisma.estimationVendorQuote.create({
        data: {
          companyId: link.companyId,
          estimationId: link.estimationId,
          vendorId: link.vendorId,
          vendorName: link.supplierName,
          quoteValue: finalQuoteValue,
          quotationDocName: updated.quotationDocName,
          quotationDocUrl: updated.quotationDocUrl,
          notes: notesPayload,
        },
      });
    }

    return NextResponse.json({
      ok: true,
      quoteValue: finalQuoteValue,
      submittedAt: updated.submittedAt,
      lastEditedAt: updated.lastEditedAt,
      itemPrices: cleanedPrices,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
