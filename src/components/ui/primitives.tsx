"use client";

import React from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { cn, statusTone } from "@/lib/utils";

type ButtonVariant = "primary" | "secondary" | "danger" | "ghost";
type ButtonSize = "sm" | "md" | "lg";

/** The look of a button, also for links that act like one. */
export function buttonClass(variant: ButtonVariant = "primary", size: ButtonSize = "md", className?: string) {
  return cn(
    "inline-flex items-center justify-center gap-1.5 rounded-full font-semibold transition-all duration-150 focus:outline-none focus:ring-2 focus:ring-brand-500/40 disabled:cursor-not-allowed disabled:opacity-50 active:scale-[0.98]",
    size === "sm" && "px-3 py-1.5 text-xs",
    size === "md" && "px-4 py-2 text-sm",
    size === "lg" && "px-5 py-2.5 text-sm",
    variant === "primary" &&
      "bg-[#181b1a] text-white shadow-sm hover:bg-zinc-800 dark:bg-emerald-500 dark:text-zinc-950 dark:hover:bg-emerald-400",
    variant === "secondary" &&
      "border border-stone-200/90 bg-white/90 text-stone-700 shadow-xs hover:bg-white dark:border-zinc-700 dark:bg-zinc-800/80 dark:text-stone-200 dark:hover:bg-zinc-800",
    variant === "danger" && "bg-rose-600 text-white hover:bg-rose-700",
    variant === "ghost" &&
      "text-stone-600 hover:bg-stone-200/60 hover:text-stone-900 dark:text-stone-400 dark:hover:bg-zinc-800 dark:hover:text-stone-100",
    className,
  );
}

export function Button({
  children,
  variant = "primary",
  size = "md",
  className,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
}) {
  return (
    <button
      {...props}
      className={buttonClass(variant, size, className)}
    >
      {children}
    </button>
  );
}

export function Badge({ status, label, className }: { status?: string; label?: string; className?: string }) {
  const text = label || (status ? status.replace(/_/g, " ") : "");
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide whitespace-nowrap",
        status ? statusTone(status) : "bg-stone-100 text-stone-700 border-stone-200 dark:bg-zinc-800 dark:text-stone-300 dark:border-zinc-700",
        className,
      )}
    >
      {text}
    </span>
  );
}

export function Card({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        "rounded-2xl border border-stone-200/80 bg-white/85 shadow-[0_2px_10px_-3px_rgba(24,27,26,0.05)] backdrop-blur-md transition-colors dark:border-zinc-800/90 dark:bg-zinc-900/80",
        className,
      )}
    >
      {children}
    </div>
  );
}

export function KpiTile({
  label,
  value,
  sub,
  icon: Icon,
  tone = "frost",
  className,
}: {
  label: string;
  value: string;
  sub?: string;
  icon?: React.ComponentType<{ className?: string }>;
  tone?: "mint" | "rose" | "amber" | "sky" | "frost";
  className?: string;
}) {
  const toneClasses = {
    mint: "border-emerald-200/70 bg-emerald-100/75 text-emerald-950 dark:border-emerald-900/60 dark:bg-emerald-950/45 dark:text-emerald-100",
    rose: "border-rose-200/70 bg-rose-100/75 text-rose-950 dark:border-rose-900/60 dark:bg-rose-950/45 dark:text-rose-100",
    amber: "border-amber-200/70 bg-amber-100/75 text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/45 dark:text-amber-100",
    sky: "border-sky-200/70 bg-sky-100/75 text-sky-950 dark:border-sky-900/60 dark:bg-sky-950/45 dark:text-sky-100",
    frost: "border-stone-200/80 bg-white/85 text-slate-900 dark:border-zinc-800 dark:bg-zinc-900/80 dark:text-stone-100",
  };
  return (
    <div
      className={cn(
        "rounded-2xl border p-4 shadow-[0_2px_8px_-3px_rgba(0,0,0,0.04)] backdrop-blur-md transition-all duration-150 hover:-translate-y-0.5 hover:shadow-md",
        toneClasses[tone],
        className,
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold opacity-80">{label}</span>
        {Icon && <Icon className="h-4 w-4 opacity-60 shrink-0" />}
      </div>
      <p className="mt-2.5 text-2xl font-extrabold tracking-tight tabular-nums">{value}</p>
      {sub && <p className="mt-1 truncate text-[11px] font-medium opacity-75">{sub}</p>}
    </div>
  );
}

export function Field({
  label,
  required,
  children,
}: {
  label: string;
  required?: boolean;
  children: React.ReactNode;
}) {
  return (
    <label className="block min-w-0 space-y-1.5">
      <span className="block text-xs font-semibold leading-snug text-stone-700 dark:text-stone-300">
        {label} {required && <span className="text-rose-500">*</span>}
      </span>
      {children}
    </label>
  );
}

export function Input({ className, ...props }: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      {...props}
      className={cn(
        "w-full min-w-0 rounded-xl border border-stone-200 bg-white/90 px-3 py-2 text-[13px] text-slate-900 placeholder:text-stone-400 focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-500/20 dark:border-zinc-700 dark:bg-zinc-900 dark:text-stone-100 dark:placeholder:text-zinc-500",
        className,
      )}
    />
  );
}

export function Select({ className, children, ...props }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      {...props}
      className={cn(
        "w-full min-w-0 rounded-xl border border-stone-200 bg-white/90 px-3 py-2 text-[13px] text-slate-900 focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-500/20 dark:border-zinc-700 dark:bg-zinc-900 dark:text-stone-100",
        className,
      )}
    >
      {children}
    </select>
  );
}

export function Textarea({ className, ...props }: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      {...props}
      className={cn(
        "w-full min-w-0 rounded-xl border border-stone-200 bg-white/90 px-3 py-2 text-[13px] text-slate-900 placeholder:text-stone-400 focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-500/20 dark:border-zinc-700 dark:bg-zinc-900 dark:text-stone-100 dark:placeholder:text-zinc-500",
        className,
      )}
    />
  );
}

/** Closes the window around a form. Null outside a window. */
export const ModalCloseContext = React.createContext<(() => void) | null>(null);

/** The windows that are open now, oldest first, with their layer. */
const openModals: { layer: number }[] = [];
/** The layer of the window around, so that a window inside it lies above it. */
const LayerContext = React.createContext(0);

export function Modal({
  open,
  onClose,
  title,
  children,
  maxWidth = "max-w-2xl",
  layer = 50,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  maxWidth?: string;
  /** The lowest layer. A window that opens later always lies above the ones already open. */
  layer?: number;
}) {
  const close = React.useRef(onClose);
  close.current = onClose;
  const outer = React.useContext(LayerContext);
  const own = React.useRef(0);
  if (!open) own.current = 0;
  else if (!own.current) own.current = Math.max(layer, outer + 1, (openModals.at(-1)?.layer ?? 0) + 1);
  // Escape closes only the window on top, so a form below it stays open.
  React.useEffect(() => {
    if (!open) return;
    const self = { layer: own.current };
    openModals.push(self);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && openModals.at(-1) === self) close.current();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      openModals.splice(openModals.indexOf(self), 1);
    };
  }, [open]);

  const body = React.useRef<HTMLDivElement>(null);

  if (!open || typeof document === "undefined") return null;
  // It hangs on the page itself: inside a card, a table or the menu bar it would be cut off or covered.
  return createPortal(
    <div
      style={{ zIndex: own.current }}
      className={`fixed inset-0 !m-0 flex items-center justify-center bg-zinc-950/55 p-4 backdrop-blur-sm`}
      // A click beside a window with a form in it is mostly a slip, so only its buttons close it.
      onClick={() => { if (!body.current?.querySelector("form, [data-draft-scope]")) onClose(); }}
    >
      <div
        className={cn(
          "w-full overflow-hidden rounded-3xl border border-stone-200/80 bg-white/95 shadow-2xl backdrop-blur-xl max-h-[90vh] flex flex-col dark:border-zinc-800 dark:bg-zinc-900/95",
          maxWidth,
        )}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex shrink-0 items-center justify-between border-b border-stone-200/70 px-6 py-4 dark:border-zinc-800">
          <h3 className="text-base font-bold text-slate-900 dark:text-stone-100 truncate pr-4">{title}</h3>
          <button
            type="button"
            aria-label="Close modal"
            onClick={onClose}
            className="shrink-0 rounded-full p-1.5 text-stone-500 hover:bg-stone-100 hover:text-stone-800 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-stone-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div ref={body} className="flex-1 overflow-y-auto overflow-x-hidden p-5 sm:p-6"><LayerContext.Provider value={own.current}><ModalCloseContext.Provider value={onClose}>{children}</ModalCloseContext.Provider></LayerContext.Provider></div>
      </div>
    </div>,
    document.body,
  );
}

/** A menu under a button. It hangs on the page itself, so no card, table or bar can cover or cut it off. */
export function DropMenu({
  button,
  onClose,
  className,
  children,
}: {
  /** The box around the button that opens it. */
  button: React.RefObject<HTMLElement | null>;
  onClose: () => void;
  className?: string;
  children: React.ReactNode;
}) {
  const box = React.useRef<HTMLDivElement>(null);
  const close = React.useRef(onClose);
  close.current = onClose;
  const outer = React.useContext(LayerContext);

  React.useLayoutEffect(() => {
    const place = () => {
      const at = button.current?.getBoundingClientRect();
      const menu = box.current;
      if (!at || !menu) return;
      const { offsetWidth: w, offsetHeight: h } = menu;
      const { clientWidth, clientHeight } = document.documentElement;
      const below = at.bottom + 8;
      const top = below + h <= clientHeight - 8 ? below : at.top - 8 - h;
      menu.style.left = `${Math.max(8, Math.min(at.right - w, clientWidth - w - 8))}px`;
      menu.style.top = `${Math.max(8, Math.min(top, clientHeight - h - 8))}px`;
    };
    place();
    const size = new ResizeObserver(place);
    if (box.current) size.observe(box.current);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      size.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [button]);

  React.useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (!box.current?.contains(target) && !button.current?.contains(target)) close.current();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close.current();
    };
    document.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [button]);

  return createPortal(
    <div
      ref={box}
      style={{ zIndex: Math.max(40, outer + 1) }}
      className={cn(
        "no-print fixed left-0 top-0 max-h-[calc(100vh-1rem)] max-w-[calc(100vw-1rem)] overflow-y-auto rounded-2xl border border-stone-200/90 bg-white shadow-xl dark:border-zinc-800 dark:bg-zinc-900",
        className,
      )}
    >
      {children}
    </div>,
    document.body,
  );
}

export function Tabs({
  tabs,
  active,
  onChange,
}: {
  tabs: { id: string; label: string; count?: number }[];
  active: string;
  onChange: (id: string) => void;
}) {
  return (
    <div className="no-print inline-flex max-w-full flex-nowrap items-center gap-1 overflow-x-auto rounded-2xl border border-stone-200/80 bg-white/70 p-1 backdrop-blur-sm dark:border-zinc-800 dark:bg-zinc-900/70">
      {tabs.map((t) => {
        const isActive = t.id === active;
        return (
          <button
            key={t.id}
            type="button"
            onClick={() => onChange(t.id)}
            className={cn(
              "inline-flex shrink-0 items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-semibold transition-all duration-150 whitespace-nowrap",
              isActive
                ? "bg-[#181b1a] text-white shadow-sm dark:bg-white dark:text-zinc-900"
                : "text-stone-600 hover:bg-stone-200/60 hover:text-stone-900 dark:text-stone-400 dark:hover:bg-zinc-800 dark:hover:text-stone-100",
            )}
          >
            {t.label}
            {t.count !== undefined && (
              <span
                className={cn(
                  "rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums",
                  isActive
                    ? "bg-white/20 text-white dark:bg-zinc-900/15 dark:text-zinc-900"
                    : "bg-stone-200/80 text-stone-700 dark:bg-zinc-800 dark:text-stone-300",
                )}
              >
                {t.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export function EmptyState({ title, description }: { title: string; description?: string }) {
  return (
    <div className="rounded-2xl border border-dashed border-stone-300 bg-stone-50/70 px-6 py-10 text-center dark:border-zinc-700 dark:bg-zinc-900/40">
      <p className="text-sm font-semibold text-stone-700 dark:text-stone-300">{title}</p>
      {description && <p className="mt-1 text-xs text-stone-500 dark:text-zinc-400">{description}</p>}
    </div>
  );
}

export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight text-slate-900 dark:text-stone-100">{title}</h1>
        {subtitle && <p className="mt-0.5 text-sm text-stone-500 dark:text-zinc-400">{subtitle}</p>}
      </div>
      {actions && <div className="no-print flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = "Confirm Delete",
  busy = false,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <Modal open={open} onClose={onCancel} title={title} maxWidth="max-w-md">
      <div className="space-y-4">
        <p className="text-sm text-stone-600 dark:text-stone-300">{description}</p>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
          <Button type="button" variant="danger" onClick={onConfirm} disabled={busy}>
            {busy ? "Processing..." : confirmLabel}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

export function AlertBanner({
  feedback,
  onClose,
}: {
  feedback: { type: "success" | "error"; text: string } | null;
  onClose: () => void;
}) {
  if (!feedback) return null;
  return (
    <div
      role="status"
      className={cn(
        "flex items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-xs font-medium backdrop-blur-sm",
        feedback.type === "success"
          ? "border-emerald-200 bg-emerald-50/90 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-200"
          : "border-rose-200 bg-rose-50/90 text-rose-800 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-200",
      )}
    >
      <span>{feedback.text}</span>
      <button type="button" aria-label="Dismiss message" onClick={onClose} className="rounded-full p-1 hover:bg-black/5">
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return (
    <div
      className={cn(
        "animate-pulse rounded-xl bg-stone-200/75 dark:bg-zinc-800/80",
        className,
      )}
    />
  );
}

export function TableRecordsSkeleton({
  rows = 7,
  columns = 6,
}: {
  rows?: number;
  columns?: number;
}) {
  return (
    <Card className="p-4 overflow-hidden">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <Skeleton className="h-4 w-48" />
        <Skeleton className="h-8 w-36 rounded-xl" />
      </div>
      <div className="space-y-2.5">
        <div
          className="grid gap-3 border-b border-stone-200/80 pb-2.5 dark:border-zinc-800"
          style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
        >
          {Array.from({ length: columns }).map((_, c) => (
            <Skeleton key={c} className="h-3 w-3/4" />
          ))}
        </div>
        {Array.from({ length: rows }).map((_, r) => (
          <div
            key={r}
            className="grid items-center gap-3 border-b border-stone-100 py-2.5 last:border-none dark:border-zinc-800/60"
            style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
          >
            {Array.from({ length: columns }).map((_, c) => (
              <Skeleton
                key={c}
                className={cn(
                  "h-3.5",
                  c === 0 ? "w-20" : c === columns - 1 ? "w-16 justify-self-end" : "w-full",
                )}
              />
            ))}
          </div>
        ))}
      </div>
    </Card>
  );
}

export function PageRecordsSkeleton({
  kpiCount = 4,
  pipelineSteps = 0,
  tabsCount = 0,
  rows = 7,
  columns = 6,
}: {
  kpiCount?: number;
  pipelineSteps?: number;
  tabsCount?: number;
  rows?: number;
  columns?: number;
}) {
  return (
    <div className="space-y-5" aria-busy="true" aria-label="Loading section">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-2">
          <Skeleton className="h-7 w-52" />
          <Skeleton className="h-3.5 w-80 max-w-full" />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Skeleton className="h-8 w-24 rounded-full" />
          <Skeleton className="h-8 w-24 rounded-full" />
          <Skeleton className="h-8 w-28 rounded-full" />
        </div>
      </div>

      {pipelineSteps > 0 && (
        <Card className="p-4 space-y-3">
          <div className="flex items-center justify-between">
            <Skeleton className="h-3.5 w-36" />
            <Skeleton className="h-3 w-28" />
          </div>
          <div
            className="grid gap-2"
            style={{ gridTemplateColumns: `repeat(${Math.min(pipelineSteps, 7)}, minmax(0, 1fr))` }}
          >
            {Array.from({ length: pipelineSteps }).map((_, i) => (
              <div key={i} className="rounded-xl border border-stone-200/80 p-3 space-y-2 dark:border-zinc-800">
                <Skeleton className="h-3 w-16" />
                <Skeleton className="h-6 w-10" />
              </div>
            ))}
          </div>
        </Card>
      )}

      {kpiCount > 0 && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: kpiCount }).map((_, i) => (
            <Card key={i} className="p-4 space-y-2.5">
              <Skeleton className="h-3 w-24" />
              <Skeleton className="h-7 w-28" />
              <Skeleton className="h-3 w-20" />
            </Card>
          ))}
        </div>
      )}

      {(tabsCount > 0) && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-1.5 rounded-2xl border border-stone-200/80 bg-white/70 p-1 dark:border-zinc-800 dark:bg-zinc-900/70">
            {Array.from({ length: tabsCount }).map((_, i) => (
              <Skeleton key={i} className="h-7 w-24 rounded-xl" />
            ))}
          </div>
          <Skeleton className="h-9 w-64 rounded-xl" />
        </div>
      )}

      <TableRecordsSkeleton rows={rows} columns={columns} />
    </div>
  );
}
