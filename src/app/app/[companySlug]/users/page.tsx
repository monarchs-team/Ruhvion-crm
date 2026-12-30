"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Monitor, RefreshCw, Smartphone, Tablet } from "lucide-react";
import { useHashView } from "@/lib/useHashView";
import { useTenantApi } from "@/lib/useTenantApi";
import { AlertBanner, Badge, Button, Card, ConfirmDialog, EmptyState, Field, Input, PageHeader, PageRecordsSkeleton, Select, Tabs } from "@/components/ui/primitives";

interface Device { type: string | null; system: string; browser: string | null; ip: string | null }
interface Person {
  id: string; userId: string; fullName: string; email: string; role: string; isActive: boolean; canChange: boolean;
  lastLoginAt: string | null; signedIn: number; device: Device | null;
}
interface Entry { id: string; at: string; who: string; action: string; entity: string; summary: string; device: Device | null; state: "OPEN" | "EXPIRED" | "ENDED" | null }
interface Log { total: number; pageSize: number; entries: Entry[] }

const VIEWS = ["users", "signins", "activity"] as const;
type View = (typeof VIEWS)[number];
const NO_FILTER = { userId: "", from: "", to: "" };

const ACTIONS: Record<string, { label: string; tone: string }> = {
  LOGIN: { label: "Signed in", tone: "ACTIVE" },
  SWITCH_COMPANY: { label: "Signed in", tone: "ACTIVE" },
  LOGOUT: { label: "Signed out", tone: "CLOSED" },
  LOGIN_FAILED: { label: "Refused", tone: "REJECTED" },
};
const STATES = { OPEN: "Still signed in", EXPIRED: "Expired", ENDED: "Ended" };
const HERE = ["::1", "127.0.0.1", "local"];
const HEAD = "py-2 pr-3";

const words = (text: string) => text.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/_/g, " ");
const time = (value: string | null) =>
  value ? new Date(value).toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "Never";

/** The start of a day on this computer, a number of days later. */
function dayStart(date: string, later = 0) {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(y, m - 1, d + later).toISOString();
}

function DeviceText({ device }: { device: Device | null }) {
  if (!device) return <span className="text-slate-500">Not recorded</span>;
  const Icon = device.type === "Phone" ? Smartphone : device.type === "Tablet" ? Tablet : Monitor;
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-slate-600">
      <Icon className="h-3.5 w-3.5 shrink-0" aria-label={device.type || "Device"} /> {device.system}, {device.browser}
    </span>
  );
}

const address = (device: Device | null) => (!device?.ip ? "—" : HERE.includes(device.ip) ? "This server's PC" : device.ip);

export default function UsersPage() {
  const { companySlug } = useParams<{ companySlug: string }>();
  const { apiFetch } = useTenantApi(companySlug);
  const [view, setView] = useState<View>("users");
  const [people, setPeople] = useState<Person[] | null>(null);
  const [log, setLog] = useState<Log | null>(null);
  const [filter, setFilter] = useState(NO_FILTER);
  const [page, setPage] = useState(1);
  const [changing, setChanging] = useState<Person | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [reload, setReload] = useState(0);
  useHashView((v) => { if ((VIEWS as readonly string[]).includes(v)) open(v as View); });

  const fail = (e: unknown) => setFeedback({ type: "error", text: e instanceof Error ? e.message : "This could not be loaded" });

  const loadPeople = useCallback(async () => {
    setPeople((await apiFetch("/api/v1/users", { cache: "no-store" })).users);
  }, [apiFetch]);

  useEffect(() => { loadPeople().catch(fail); }, [loadPeople, reload]);

  useEffect(() => {
    if (view === "users") return;
    let current = true;
    const params = new URLSearchParams({ view, page: String(page) });
    if (filter.userId) params.set("userId", filter.userId);
    if (filter.from) params.set("from", dayStart(filter.from));
    if (filter.to) params.set("to", dayStart(filter.to, 1));
    apiFetch(`/api/v1/users?${params}`, { cache: "no-store" }).then((l) => { if (current) setLog(l); }).catch((e) => { if (current) fail(e); });
    return () => { current = false; };
  }, [apiFetch, view, filter, page, reload]);

  function open(next: View) {
    setView(next);
    setLog(null);
    setPage(1);
  }

  function changeFilter(part: Partial<typeof NO_FILTER>) {
    setFilter((f) => ({ ...f, ...part }));
    setPage(1);
  }

  async function changeStatus(person: Person) {
    setBusy(true);
    setFeedback(null);
    try {
      await apiFetch("/api/v1/users", { method: "PATCH", body: JSON.stringify({ id: person.id, isActive: !person.isActive }) });
      setFeedback({ type: "success", text: `${person.fullName} is now ${person.isActive ? "inactive and signed out everywhere" : "active"}` });
      await loadPeople();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
      setChanging(null);
    }
  }

  const pages = log ? Math.max(1, Math.ceil(log.total / log.pageSize)) : 1;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Users"
        subtitle="Who can sign in, from which device, and what they did"
        actions={
          <>
            <Button size="sm" variant="secondary" onClick={() => setReload((n) => n + 1)}><RefreshCw className="h-3.5 w-3.5" /> Refresh</Button>
            <Link href={`/app/${companySlug}/settings#users`} className="text-xs font-semibold text-brand-700 underline dark:text-emerald-400">Roles &amp; panels</Link>
          </>
        }
      />
      <AlertBanner feedback={feedback} onClose={() => setFeedback(null)} />
      <Tabs tabs={[{ id: "users", label: "Users", count: people?.length }, { id: "signins", label: "Sign-ins" }, { id: "activity", label: "Activity" }]} active={view} onChange={(id) => open(id as View)} />

      {view === "users" && (!people ? !feedback && <PageRecordsSkeleton /> : (
        <Card className="overflow-x-auto p-4">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-[11px] text-slate-500"><th className={HEAD}>Name</th><th className={HEAD}>Role</th><th className={HEAD}>Status</th><th className={HEAD}>Last sign-in</th><th className={HEAD}>Last device</th><th className={HEAD}>IP address</th><th className={HEAD}>Signed in now</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {people.map((p) => (
                <tr key={p.id}>
                  <td className="py-2.5 pr-3"><p className="font-semibold text-slate-900">{p.fullName}</p><p className="text-slate-500">{p.email}</p></td>
                  <td className="py-2.5 pr-3"><Badge label={words(p.role)} /></td>
                  <td className="py-2.5 pr-3">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={p.isActive}
                      aria-label={`${p.fullName} is active`}
                      disabled={!p.canChange || busy}
                      title={p.canChange ? (p.isActive ? "Make inactive" : "Make active") : "You cannot change this person's status"}
                      onClick={() => (p.isActive ? setChanging(p) : changeStatus(p))}
                      className="inline-flex items-center gap-2 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      <span className={`relative h-5 w-9 rounded-full transition ${p.isActive ? "bg-emerald-600" : "bg-stone-300 dark:bg-zinc-700"}`}>
                        <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all ${p.isActive ? "left-[18px]" : "left-0.5"}`} />
                      </span>
                      <span className="font-semibold text-slate-700">{p.isActive ? "Active" : "Inactive"}</span>
                    </button>
                  </td>
                  <td className="whitespace-nowrap py-2.5 pr-3 text-slate-600">{time(p.lastLoginAt)}</td>
                  <td className="py-2.5 pr-3"><DeviceText device={p.device} /></td>
                  <td className="whitespace-nowrap py-2.5 pr-3 text-slate-600">{address(p.device)}</td>
                  <td className="whitespace-nowrap py-2.5 pr-3 text-slate-600">{p.signedIn === 0 ? "No" : p.signedIn === 1 ? "Yes" : `Yes, ${p.signedIn} sign-ins`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      ))}

      {view !== "users" && (
        <Card className="overflow-x-auto p-4">
          <div className="mb-4 flex flex-wrap items-end gap-3">
            <Field label="Person">
              <Select value={filter.userId} onChange={(e) => changeFilter({ userId: e.target.value })}>
                <option value="">Everyone</option>
                {(people || []).map((p) => <option key={p.userId} value={p.userId}>{p.fullName}</option>)}
              </Select>
            </Field>
            <Field label="From"><Input type="date" value={filter.from} max={filter.to || undefined} onChange={(e) => changeFilter({ from: e.target.value })} /></Field>
            <Field label="To"><Input type="date" value={filter.to} min={filter.from || undefined} onChange={(e) => changeFilter({ to: e.target.value })} /></Field>
            {(filter.userId || filter.from || filter.to) && <Button size="sm" variant="ghost" onClick={() => changeFilter(NO_FILTER)}>Clear</Button>}
          </div>
          {!log ? !feedback && <PageRecordsSkeleton /> : log.entries.length === 0 ? <EmptyState title="Nothing found" description="Try another person or other dates." /> : (
            <>
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-[11px] text-slate-500">
                    <th className={HEAD}>Time</th><th className={HEAD}>Person</th><th className={HEAD}>{view === "signins" ? "Sign-in" : "Action"}</th><th className={HEAD}>Details</th><th className={HEAD}>Device</th><th className={HEAD}>IP address</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {log.entries.map((e) => (
                    <tr key={e.id}>
                      <td className="whitespace-nowrap py-2 pr-3 text-slate-600">{time(e.at)}</td>
                      <td className="whitespace-nowrap py-2 pr-3 font-semibold text-slate-900">{e.who}</td>
                      <td className="py-2 pr-3">{view === "signins" ? <Badge status={ACTIONS[e.action]?.tone} label={ACTIONS[e.action]?.label || words(e.action)} /> : <Badge label={words(e.action)} />}</td>
                      <td className="min-w-52 py-2 pr-3 text-slate-600">{view === "activity" && <span className="font-semibold text-slate-700">{words(e.entity)}: </span>}{e.state ? STATES[e.state] : e.summary}</td>
                      <td className="py-2 pr-3"><DeviceText device={e.device} /></td>
                      <td className="whitespace-nowrap py-2 pr-3 text-slate-600">{address(e.device)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="mt-4 flex items-center justify-between gap-3 text-xs text-slate-600">
                <span>{log.total} entries, page {page} of {pages}</span>
                <span className="flex gap-2">
                  <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
                  <Button size="sm" variant="secondary" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</Button>
                </span>
              </div>
            </>
          )}
          <p className="mt-4 text-[11px] text-slate-500">Devices and IP addresses are recorded from 31 December 2026. Closing the browser is not a sign-out: that sign-in stays open until it expires.</p>
        </Card>
      )}

      <ConfirmDialog
        open={Boolean(changing)}
        title="Make this user inactive?"
        description={changing ? `${changing.fullName} is signed out everywhere and cannot sign in until you make them active again. Their records, role and password stay.` : ""}
        confirmLabel="Make inactive"
        busy={busy}
        onCancel={() => setChanging(null)}
        onConfirm={() => { if (changing) void changeStatus(changing); }}
      />
    </div>
  );
}
