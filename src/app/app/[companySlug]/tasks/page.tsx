"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { useTenantApi } from "@/lib/useTenantApi";
import { AlertBanner, Badge, Button, Card, ConfirmDialog, EmptyState, Field, Input, Modal, PageHeader, PageRecordsSkeleton, Select, Tabs, Textarea } from "@/components/ui/primitives";
import { formatDate } from "@/lib/utils";
import { FormDraft } from "@/components/app/FormDraft";
import { JobCode } from "@/components/app/JobCode";

interface Task {
  id: string;
  title: string;
  description: string | null;
  projectId: string | null;
  project: { projectCode: string; name: string } | null;
  assignedTo: string | null;
  assignedUserId: string | null;
  createdById: string | null;
  createdByName: string | null;
  priority: string;
  dueDate: string | null;
  status: string;
  isMine: boolean;
  canEdit: boolean;
  canDelete: boolean;
}

interface TasksData {
  tasks: Task[];
  people: { id: string; fullName: string }[];
  projects: { id: string; projectCode: string; name: string }[];
  me: string;
  seesAll: boolean;
  canCreate: boolean;
}

type View = "mine" | "given" | "all" | "done";
interface TaskForm { id?: string; title: string; description: string; projectId: string; assignedUserId: string; priority: string; dueDate: string }

const STATUS_LABELS: Record<string, string> = { TODO: "To do", IN_PROGRESS: "In progress", REVIEW: "To check", DONE: "Done" };
const isLate = (t: Task) => t.status !== "DONE" && Boolean(t.dueDate) && t.dueDate!.slice(0, 10) < new Date().toISOString().slice(0, 10);

export default function TasksPage() {
  const { companySlug } = useParams<{ companySlug: string }>();
  const { apiFetch } = useTenantApi(companySlug);
  const [data, setData] = useState<TasksData | null>(null);
  const [view, setView] = useState<View | null>(null);
  const [form, setForm] = useState<TaskForm | null>(null);
  const [removing, setRemoving] = useState<Task | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const load = useCallback(async () => setData(await apiFetch("/api/v1/tasks")), [apiFetch]);
  useEffect(() => {
    load().catch((e) => setFeedback({ type: "error", text: e.message }));
  }, [load]);

  async function run(change: () => Promise<unknown>, text: string) {
    setBusy(true);
    setFeedback(null);
    try {
      await change();
      setForm(null);
      setRemoving(null);
      await load();
      setFeedback({ type: "success", text });
    } catch (e) {
      setFeedback({ type: "error", text: e instanceof Error ? e.message : "The task could not be saved" });
    } finally {
      setBusy(false);
    }
  }

  if (!data) return feedback ? <EmptyState title="Tasks could not be loaded" description={feedback.text} /> : <PageRecordsSkeleton kpiCount={0} tabsCount={3} rows={6} columns={4} />;

  const open = data.tasks.filter((t) => t.status !== "DONE");
  const lists: Record<View, Task[]> = {
    mine: open.filter((t) => t.isMine),
    given: open.filter((t) => t.createdById === data.me && !t.isMine),
    all: open,
    done: data.tasks.filter((t) => t.status === "DONE"),
  };
  // A viewer has no tasks of their own, so they start on the full list.
  const active = view ?? (data.canCreate ? "mine" : "all");
  const shown = lists[active];
  const save = (f: TaskForm) => {
    const { id, ...task } = f;
    return run(() => apiFetch("/api/v1/tasks", { method: id ? "PATCH" : "POST", body: JSON.stringify(id ? { id, ...task } : task) }), id ? "Task updated." : "Task created.");
  };
  const setStatus = (t: Task, status: string) => run(() => apiFetch("/api/v1/tasks", { method: "PATCH", body: JSON.stringify({ id: t.id, status }) }), status === "DONE" ? `"${t.title}" is done.` : "Task updated.");

  return (
    <div className="space-y-5">
      <PageHeader
        title="Tasks"
        subtitle="What you have to do, and what you asked others to do"
        actions={
          data.canCreate && (
            <Button size="sm" onClick={() => setForm({ title: "", description: "", projectId: "", assignedUserId: data.me, priority: "MEDIUM", dueDate: "" })}>
              <Plus className="h-3.5 w-3.5" /> New task
            </Button>
          )
        }
      />
      <AlertBanner feedback={feedback} onClose={() => setFeedback(null)} />

      <Tabs
        active={active}
        onChange={(id) => setView(id as View)}
        tabs={[
          ...(data.canCreate
            ? [
                { id: "mine", label: "My tasks", count: lists.mine.length },
                { id: "given", label: "Given to others", count: lists.given.length },
              ]
            : []),
          ...(data.seesAll || !data.canCreate ? [{ id: "all", label: "Everyone", count: lists.all.length }] : []),
          { id: "done", label: "Done", count: lists.done.length },
        ]}
      />

      {shown.length === 0 ? (
        <EmptyState title={active === "done" ? "Nothing finished yet" : active === "given" ? "You have no open tasks with others" : "No open tasks"} />
      ) : (
        <Card className="divide-y divide-stone-200/80 dark:divide-zinc-800">
          {shown.map((t) => (
            <div key={t.id} className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
              <div className="min-w-0 text-xs">
                <p className="text-sm font-semibold text-slate-900">{t.title}</p>
                {t.description && <p className="mt-0.5 whitespace-pre-line text-slate-600">{t.description}</p>}
                <JobCode id={t.projectId} className="mt-1 max-w-none" />
                <p className="mt-1 text-slate-500">
                  {[t.project ? `${t.project.projectCode}, ${t.project.name}` : null, t.isMine ? null : `For ${t.assignedTo || "nobody yet"}`, t.createdByName && t.createdById !== data.me ? `From ${t.createdByName}` : null].filter(Boolean).join(" · ")}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className={isLate(t) ? "font-semibold text-rose-600" : "text-slate-500"}>{t.dueDate ? `${isLate(t) ? "Was due" : "Due"} ${formatDate(t.dueDate)}` : "No due date"}</span>
                {t.priority !== "MEDIUM" && <Badge status={t.priority} />}
                <Badge status={t.status === "DONE" ? "COMPLETED" : t.status === "TODO" ? undefined : "IN_PROGRESS"} label={STATUS_LABELS[t.status] ?? t.status} />
                {data.canCreate && t.status === "TODO" && <Button size="sm" variant="secondary" disabled={busy} onClick={() => setStatus(t, "IN_PROGRESS")}>Start</Button>}
                {data.canCreate && t.status !== "DONE" && <Button size="sm" disabled={busy} onClick={() => setStatus(t, "DONE")}>Done</Button>}
                {data.canCreate && t.status === "DONE" && <Button size="sm" variant="ghost" disabled={busy} onClick={() => setStatus(t, "TODO")}>Reopen</Button>}
                {t.canEdit && (
                  <Button size="sm" variant="ghost" aria-label={`Edit ${t.title}`} onClick={() => setForm({ id: t.id, title: t.title, description: t.description || "", projectId: t.projectId || "", assignedUserId: t.assignedUserId || "", priority: t.priority, dueDate: t.dueDate?.slice(0, 10) || "" })}>
                    <Pencil className="h-3.5 w-3.5" />
                  </Button>
                )}
                {t.canDelete && <Button size="sm" variant="ghost" className="text-rose-600 hover:bg-rose-50" aria-label={`Delete ${t.title}`} onClick={() => setRemoving(t)}><Trash2 className="h-3.5 w-3.5" /></Button>}
              </div>
            </div>
          ))}
        </Card>
      )}

      <Modal open={Boolean(form)} onClose={() => setForm(null)} title={form?.id ? "Edit task" : "New task"}>
        {form && (
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save(form); }}>
            <Field label="What has to be done" required><Input required minLength={2} maxLength={200} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></Field>
            <Field label="Details"><Textarea rows={3} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></Field>
            <Field label="Who does it">
              <Select value={form.assignedUserId} onChange={(e) => setForm({ ...form, assignedUserId: e.target.value })}>
                {!form.assignedUserId && <option value="">As it is now</option>}
                {data.people.map((p) => <option key={p.id} value={p.id}>{p.fullName}{p.id === data.me ? " (you)" : ""}</option>)}
              </Select>
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Due date"><Input type="date" value={form.dueDate} onChange={(e) => setForm({ ...form, dueDate: e.target.value })} /></Field>
              <Field label="Priority"><Select value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })}><option value="LOW">Low</option><option value="MEDIUM">Normal</option><option value="HIGH">High</option></Select></Field>
            </div>
            {data.projects.length > 0 && (
              <Field label="Project">
                <Select value={form.projectId} onChange={(e) => setForm({ ...form, projectId: e.target.value })}>
                  <option value="">No project</option>
                  {data.projects.map((p) => <option key={p.id} value={p.id}>{p.projectCode}, {p.name}</option>)}
                </Select>
              </Field>
            )}
            <FormDraft id={`task-${form.id || "new"}`} value={form} onChange={setForm} />
            <div className="flex justify-end gap-2"><Button variant="secondary" type="button" onClick={() => setForm(null)}>Cancel</Button><Button type="submit" disabled={busy}>Save task</Button></div>
          </form>
        )}
      </Modal>

      <ConfirmDialog
        open={Boolean(removing)}
        title="Delete task?"
        description={removing ? `Delete "${removing.title}"? An Admin or Branch Admin can restore it in Settings.` : ""}
        confirmLabel="Delete"
        busy={busy}
        onCancel={() => setRemoving(null)}
        onConfirm={() => removing && run(() => apiFetch(`/api/v1/tasks?id=${encodeURIComponent(removing.id)}`, { method: "DELETE" }), "Task deleted.")}
      />
    </div>
  );
}
