"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Check, FileText, Undo2 } from "lucide-react";
import { useTenantApi } from "@/lib/useTenantApi";
import { inboxChanged } from "@/lib/useInbox";
import type { ApprovalItem, ApprovalKind } from "@/lib/approvals";
import { usePermissions } from "@/components/app/PermissionsContext";
import { AlertBanner, Badge, Button, Card, EmptyState, Field, Modal, PageHeader, PageRecordsSkeleton, Tabs, Textarea } from "@/components/ui/primitives";
import { formatDate, formatMoney } from "@/lib/utils";
import { FormDraft } from "@/components/app/FormDraft";
import { JobCode } from "@/components/app/JobCode";

type Item = Omit<ApprovalItem, "waitingSince"> & { waitingSince: string };

const KINDS: { id: ApprovalKind; label: string; plural: string }[] = [
  { id: "SITE_REPORT", label: "Site report", plural: "Site reports" },
  { id: "ESTIMATION", label: "Estimation", plural: "Estimations" },
  { id: "QUOTATION", label: "Quotation", plural: "Quotations" },
  { id: "CLIENT_PO", label: "Client PO", plural: "Client POs" },
  { id: "SCHEDULE", label: "Schedule", plural: "Schedules" },
  { id: "SUPPLY_PO", label: "Supply PO", plural: "Supply POs" },
  { id: "MANPOWER", label: "Manpower", plural: "Manpower" },
  { id: "BUDGET", label: "More budget", plural: "More budget" },
  { id: "LEAVE", label: "Leave", plural: "Leave" },
  { id: "PAYROLL", label: "Payroll", plural: "Payroll" },
];

const kindLabel = (kind: ApprovalKind) => KINDS.find((k) => k.id === kind)!.label;

function waitingText(since: string): string {
  const days = Math.floor((Date.now() - new Date(since).getTime()) / 86_400_000);
  if (days < 1) return "Since today";
  return `Waiting ${days} ${days === 1 ? "day" : "days"}`;
}

export default function ApprovalsPage() {
  const { companySlug } = useParams<{ companySlug: string }>();
  const { apiFetch } = useTenantApi(companySlug);
  const { canApproveAnything } = usePermissions();
  const [data, setData] = useState<{ currency: string; items: Item[] } | null>(null);
  const [kind, setKind] = useState<ApprovalKind | "ALL">("ALL");
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [request, setRequest] = useState<{ item: Item; decision: "approve" | "sendBack"; text: string } | null>(null);

  const load = useCallback(async () => setData(await apiFetch("/api/v1/approvals")), [apiFetch]);

  useEffect(() => {
    const refresh = () => load().catch((e) => setFeedback({ type: "error", text: e.message }));
    refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [load]);

  async function decide(item: Item, decision: "approve" | "sendBack", reason = "") {
    const { url, body, reasonField } = item[decision]!;
    setRequest(null);
    setBusyKey(item.key);
    setFeedback(null);
    let result: { type: "success" | "error"; text: string };
    try {
      await apiFetch(url, { method: "PATCH", body: JSON.stringify(reasonField && reason ? { ...body, [reasonField]: reason } : body) });
      result = { type: "success", text: `${kindLabel(item.kind)} ${item.ref} ${decision === "approve" ? "approved" : "sent back"}.` };
    } catch (e) {
      result = { type: "error", text: e instanceof Error ? e.message : "The decision could not be saved" };
    }
    // Someone else may have decided meanwhile, so the list is read again after a refusal too.
    await load().catch(() => {});
    setFeedback(result);
    setBusyKey(null);
    inboxChanged();
  }

  function start(item: Item, decision: "approve" | "sendBack") {
    if (decision === "approve" && !item.needsReason) return decide(item, decision);
    setRequest({ item, decision, text: "" });
  }

  if (!data) {
    return feedback ? <AlertBanner feedback={feedback} onClose={() => setFeedback(null)} /> : <PageRecordsSkeleton kpiCount={0} tabsCount={4} rows={6} columns={4} />;
  }

  const counts = KINDS.map((k) => ({ ...k, count: data.items.filter((i) => i.kind === k.id).length })).filter((k) => k.count > 0);
  const active = kind !== "ALL" && counts.some((k) => k.id === kind) ? kind : "ALL";
  const shown = data.items.filter((i) => active === "ALL" || i.kind === active);
  const keepsReason = Boolean(request && request.item[request.decision]?.reasonField);

  return (
    <div className="space-y-5">
      <PageHeader title="Approvals" subtitle="Everything waiting for your decision, oldest first" />
      <AlertBanner feedback={feedback} onClose={() => setFeedback(null)} />

      {counts.length > 1 && (
        <Tabs
          active={active}
          onChange={(id) => setKind(id as ApprovalKind | "ALL")}
          tabs={[{ id: "ALL", label: "All", count: data.items.length }, ...counts.map((k) => ({ id: k.id, label: k.plural, count: k.count }))]}
        />
      )}

      {shown.length === 0 ? (
        <EmptyState
          title={canApproveAnything ? "Nothing is waiting for you" : "Your role does not approve anything"}
          description={canApproveAnything ? "New site reports, estimations, quotations, schedules and requests appear here when they need your decision." : undefined}
        />
      ) : (
        <Card className="divide-y divide-stone-200/80 dark:divide-zinc-800">
          {shown.map((item) => (
            <div key={item.key} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge label={kindLabel(item.kind)} />
                  <Link href={`/app/${companySlug}${item.path}`} className="text-sm font-bold text-brand-700 hover:underline dark:text-emerald-400">
                    {item.ref}
                  </Link>
                  <span className="text-sm font-semibold text-slate-900 dark:text-stone-100">{item.title}</span>
                </div>
                <JobCode id={item.projectId ?? item.key.split(":")[1]} className="max-w-none" />
                {item.detail && <p className="line-clamp-2 text-xs text-stone-600 first-letter:uppercase dark:text-zinc-400">{item.detail}</p>}
                <p className="text-xs text-stone-500 dark:text-zinc-400" title={formatDate(item.waitingSince)}>
                  {waitingText(item.waitingSince)}
                  {item.file && (
                    <>
                      {" · "}
                      <a href={item.file.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-semibold text-brand-700 hover:underline dark:text-emerald-400">
                        <FileText className="h-3 w-3" /> {item.file.name}
                      </a>
                    </>
                  )}
                </p>
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-2 sm:justify-end">
                {item.amount !== null && <span className="mr-2 text-sm font-bold tabular-nums text-slate-900 dark:text-stone-100">{formatMoney(item.amount, data.currency)}</span>}
                {item.sendBack && (
                  <Button size="sm" variant="secondary" disabled={busyKey !== null} onClick={() => start(item, "sendBack")}>
                    <Undo2 className="h-3.5 w-3.5" /> Send back
                  </Button>
                )}
                <Button size="sm" disabled={busyKey !== null} onClick={() => start(item, "approve")}>
                  <Check className="h-3.5 w-3.5" /> {busyKey === item.key ? "Saving..." : "Approve"}
                </Button>
              </div>
            </div>
          ))}
        </Card>
      )}

      <Modal
        open={Boolean(request)}
        onClose={() => setRequest(null)}
        title={request ? `${request.decision === "approve" ? "Approve" : "Send back"} ${request.item.ref}` : ""}
        maxWidth="max-w-lg"
      >
        {request && (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              decide(request.item, request.decision, request.text.trim());
            }}
          >
            <p className="text-sm text-stone-600 dark:text-stone-300">
              {request.decision === "approve"
                ? "Your reason is kept on record."
                : `${kindLabel(request.item.kind)} for ${request.item.title} will not be approved.`}
            </p>
            {keepsReason && (
              <Field label={request.decision === "approve" ? "Reason" : "What needs to change?"} required>
                <Textarea rows={3} required minLength={3} autoFocus value={request.text} onChange={(e) => setRequest({ ...request, text: e.target.value })} />
              </Field>
            )}
            {keepsReason && <FormDraft id={`decision-${request.item.kind}-${request.item.key}-${request.decision}`} value={request.text} onChange={(text) => setRequest({ ...request, text })} />}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setRequest(null)}>Cancel</Button>
              <Button type="submit" variant={request.decision === "approve" ? "primary" : "danger"} disabled={keepsReason && request.text.trim().length < 3}>
                {request.decision === "approve" ? "Approve" : "Send back"}
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
