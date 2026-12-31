export interface LeadFile { name: string; url?: string; mimeType?: string; size?: number; kind?: string }

/** The files of a lead. Old leads have only the names. */
export function leadFiles(lead: { attachmentDocs?: string | null; attachmentNames?: string | null }): LeadFile[] {
  try {
    const docs = JSON.parse(lead.attachmentDocs || "[]");
    if (Array.isArray(docs) && docs.length) return docs.filter((d) => d?.name);
  } catch {
    // The names are still there.
  }
  return (lead.attachmentNames || "").split(",").map((n) => n.trim()).filter(Boolean).map((name) => ({ name }));
}

/** What to save on the lead and the enquiry after files were added at the confirm step. */
export function withLeadFiles(lead: { attachmentDocs?: string | null; attachmentNames?: string | null }, added: LeadFile[]) {
  if (!added.length) return { attachmentDocs: lead.attachmentDocs || null, attachmentNames: lead.attachmentNames || null };
  const files = [...leadFiles(lead), ...added];
  return { attachmentDocs: JSON.stringify(files), attachmentNames: files.map((f) => f.name.replace(/,/g, " ")).join(", ") };
}
