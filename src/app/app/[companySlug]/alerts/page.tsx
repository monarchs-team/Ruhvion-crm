"use client";

import { useState } from "react";
import { useParams } from "next/navigation";
import { CheckCheck } from "lucide-react";
import { useInbox } from "@/lib/useInbox";
import type { AlertGroup } from "@/lib/alerts";
import { AlertRow } from "@/components/app/AlertRow";
import { AlertBanner, Button, Card, EmptyState, PageHeader, PageRecordsSkeleton, Tabs } from "@/components/ui/primitives";

const GROUPS: { id: AlertGroup; label: string }[] = [
  { id: "MINE", label: "Assigned to you" },
  { id: "TEAM", label: "Overdue in the team" },
  { id: "DECISIONS", label: "Decisions" },
  { id: "MONEY", label: "Money" },
  { id: "PROJECTS", label: "Projects" },
  { id: "DOCUMENTS", label: "Expiring documents" },
];

export default function AlertsPage() {
  const { companySlug } = useParams<{ companySlug: string }>();
  const { inbox, error, markRead } = useInbox(companySlug);
  const [group, setGroup] = useState<AlertGroup | "ALL">("ALL");
  const [failed, setFailed] = useState<string | null>(null);

  if (!inbox) return error ? <EmptyState title="Alerts could not be loaded" description={error} /> : <PageRecordsSkeleton kpiCount={0} tabsCount={4} rows={6} columns={3} />;

  const read = (keys: string[]) => markRead(keys).catch((e) => setFailed(e.message));
  const unread = inbox.alerts.filter((a) => !a.isRead).map((a) => a.key);
  const counts = GROUPS.map((g) => ({ ...g, count: inbox.alerts.filter((a) => a.group === g.id).length })).filter((g) => g.count > 0);
  const active = group !== "ALL" && counts.some((g) => g.id === group) ? group : "ALL";

  return (
    <div className="space-y-5">
      <PageHeader
        title="Alerts"
        subtitle="Assignments, due dates, decisions and warnings. An alert goes away when the work is done."
        actions={
          unread.length > 0 && (
            <Button size="sm" variant="secondary" onClick={() => read(unread)}>
              <CheckCheck className="h-3.5 w-3.5" /> Mark all as read
            </Button>
          )
        }
      />
      <AlertBanner feedback={failed ? { type: "error", text: failed } : null} onClose={() => setFailed(null)} />

      {counts.length > 1 && (
        <Tabs active={active} onChange={(id) => setGroup(id as AlertGroup | "ALL")} tabs={[{ id: "ALL", label: "All", count: inbox.alerts.length }, ...counts]} />
      )}

      {inbox.alerts.length === 0 && <EmptyState title="No alerts" description="Nothing is due, overdue or waiting for your attention." />}

      {counts
        .filter((g) => active === "ALL" || g.id === active)
        .map((g) => (
          <section key={g.id} className="space-y-2">
            <h2 className="text-sm font-bold text-slate-900 dark:text-stone-100">{g.label}</h2>
            <Card className="divide-y divide-stone-200/80 dark:divide-zinc-800">
              {inbox.alerts
                .filter((a) => a.group === g.id)
                .map((a) => (
                  <AlertRow key={a.key} alert={a} href={`/app/${companySlug}${a.path}`} onOpen={() => !a.isRead && read([a.key])} className="px-4 py-3" />
                ))}
            </Card>
          </section>
        ))}
    </div>
  );
}
