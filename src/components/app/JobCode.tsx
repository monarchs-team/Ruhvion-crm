"use client";

import { Fragment } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { openJob } from "@/lib/jobPopup";
import { useJobCodes } from "@/lib/useJobCodes";
import { cn } from "@/lib/utils";

/** A long number may break after a dash, never inside a part such as PO26/1. */
export function JobNumberText({ code }: { code: string }) {
  return code.split("-").map((part, i) => <Fragment key={i}>{i > 0 && <>-<wbr /></>}<span className="whitespace-nowrap">{part}</span></Fragment>);
}

/** Opens a job's portfolio over the page. Its address still works in a new tab. */
export function JobLink({ code, className, children }: { code: string; className?: string; children: React.ReactNode }) {
  const { companySlug } = useParams<{ companySlug: string }>();
  return (
    <Link
      href={`/app/${companySlug}/dashboard#portfolio/${code}`}
      title="Open this job's portfolio"
      aria-haspopup="dialog"
      className={className}
      onClick={(e) => {
        e.stopPropagation();
        if (e.metaKey || e.ctrlKey || e.shiftKey) return;
        e.preventDefault();
        openJob({ code });
      }}
    >
      {children}
    </Link>
  );
}

/** The number of the job a record belongs to, the same in every panel. It opens the job's portfolio. */
export function JobCode({ id, className, plain }: { id: string | null | undefined; className?: string; /** Inside a button, where a link can't be. */ plain?: boolean }) {
  const { companySlug } = useParams<{ companySlug: string }>();
  const { canOpen, codes } = useJobCodes(companySlug);
  const code = id ? codes[id] : undefined;
  if (!code) return null;
  const look = cn("block max-w-[12.5rem] whitespace-normal font-mono text-[10px] font-semibold leading-snug text-slate-500 dark:text-zinc-400", className);
  if (plain || !canOpen) return <span className={look}><JobNumberText code={code} /></span>;
  return (
    <JobLink code={code} className={cn(look, "hover:text-brand-700 hover:underline dark:hover:text-brand-400")}>
      <JobNumberText code={code} />
    </JobLink>
  );
}
