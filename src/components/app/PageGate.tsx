"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ShieldAlert } from "lucide-react";
import { canOpenPage } from "@/lib/permissions";

/** Says so when someone opens a page that their role doesn't have. The server refuses the data in any case. */
export function PageGate({ role, isSystemAdmin, home, children }: { role: string; isSystemAdmin: boolean; home: string; children: React.ReactNode }) {
  const page = usePathname().split("/")[3] ?? "";
  if (isSystemAdmin || canOpenPage(role, page)) return <>{children}</>;
  return (
    <div className="mx-auto mt-16 max-w-md text-center">
      <ShieldAlert className="mx-auto h-10 w-10 text-stone-500 dark:text-zinc-400" />
      <h1 className="mt-4 text-xl font-extrabold text-slate-900 dark:text-stone-100">You don’t have access to this page</h1>
      <p className="mt-2 text-sm text-stone-600 dark:text-zinc-400">Ask your Admin if you need it for your work.</p>
      <Link href={home} className="mt-5 inline-flex rounded-full bg-[#181b1a] px-5 py-2.5 text-sm font-semibold text-white dark:bg-white dark:text-zinc-950">Go to Overview</Link>
    </div>
  );
}
