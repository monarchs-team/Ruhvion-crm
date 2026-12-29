"use client";

import Link from "next/link";
import type { InboxAlert } from "@/lib/useInbox";
import { cn } from "@/lib/utils";

const DOT = { red: "bg-rose-500", amber: "bg-amber-500", info: "bg-sky-500" };

export function AlertRow({ alert, href, onOpen, className }: { alert: InboxAlert; href: string; onOpen: () => void; className?: string }) {
  return (
    <Link
      href={href}
      onClick={() => {
        onOpen();
        // Next.js changes only the address when the target is on the page already open, so the page is told here.
        if (href.split("#")[0] === window.location.pathname) setTimeout(() => window.dispatchEvent(new HashChangeEvent("hashchange")));
      }}
      className={cn("flex items-start gap-3 text-left transition hover:bg-stone-100/70 dark:hover:bg-zinc-800/60", className)}
    >
      <span className={cn("mt-1.5 h-2 w-2 shrink-0 rounded-full", DOT[alert.tone], alert.isRead && "opacity-30")} />
      <span className="min-w-0">
        <span className={cn("block text-sm text-slate-900 dark:text-stone-100", alert.isRead ? "font-medium opacity-70" : "font-bold")}>
          {alert.title}
          {!alert.isRead && <span className="sr-only"> (not read)</span>}
        </span>
        {alert.detail && <span className={cn("block text-xs", alert.tone === "red" ? "text-rose-700 dark:text-rose-300" : "text-stone-600 dark:text-zinc-400")}>{alert.detail}</span>}
      </span>
    </Link>
  );
}
