"use client";

import { useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Mail, Printer } from "lucide-react";
import { EmailDialog } from "@/components/app/EmailDialog";
import { Button, buttonClass } from "@/components/ui/primitives";
import { isEmailType, type PrintType } from "@/lib/printDoc";

/** Opens the printed page of a document, and sends it to the client where that is allowed. */
export function DocumentButtons({ type, id, number, label, email = false, onSent }: { type: PrintType; id: string; number: string; label?: string; email?: boolean; onSent?: (message: string) => void }) {
  const { companySlug } = useParams<{ companySlug: string }>();
  const [writing, setWriting] = useState(false);
  return (
    <>
      <Link href={`/app/${companySlug}/print/${type}/${encodeURIComponent(id)}`} target="_blank" aria-label={label ? undefined : `Print ${number}`} title={label ? undefined : "Print"} className={buttonClass(label ? "secondary" : "ghost", "sm")}>
        <Printer className="h-3.5 w-3.5" /> {label}
      </Link>
      {email && isEmailType(type) && (
        <>
          <Button size="sm" variant="ghost" aria-label={`Email ${number}`} title="Email to the client" onClick={() => setWriting(true)}><Mail className="h-3.5 w-3.5" /></Button>
          {writing && <EmailDialog type={type} id={id} onClose={() => setWriting(false)} onSent={(message) => { setWriting(false); onSent?.(message); }} />}
        </>
      )}
    </>
  );
}
