"use client";

import { useContext, useEffect, useRef, useState } from "react";
import { usePermissions } from "@/components/app/PermissionsContext";
import { Button, ModalCloseContext } from "@/components/ui/primitives";
import { applyDraft, draftKey, draftNotSent, draftSent, hasSecrets, isDraftSent, isSaving, readDraft, removeDraft, removeOldDrafts, same, withoutSecrets, writeDraft } from "@/lib/drafts";
import { cn } from "@/lib/utils";

const SAVE_AFTER_MS = 400;
export const DRAFT_KEPT = "ruhvion:draft-kept";

const time = (at: number) => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/**
 * Keeps an unfinished form as a draft while the person types, brings it back when the same form is opened again, and
 * shows "Save as draft" and "Clear". Put it inside the form, above its buttons. For a window without a form element,
 * put `data-draft-scope` on the element around the fields. A button that saves without submitting the form gets
 * `data-draft-send`.
 */
export function FormDraft({
  id,
  value,
  onChange,
  owner,
  saveButton = true,
  local = false,
  className,
}: {
  /** Names the form and its record. Only the id at the moment of opening counts. */
  id: string;
  value: any;
  onChange: (value: any) => void;
  /** For pages without a sign-in. */
  owner?: string;
  saveButton?: boolean;
  /** Submitting it closes the form and hands the value to the page, without a request of its own. */
  local?: boolean;
  className?: string;
}) {
  const { userId } = usePermissions();
  const closeModal = useContext(ModalCloseContext);
  const [key] = useState(() => draftKey(owner || userId, id));
  const box = useRef<HTMLDivElement>(null);
  const latest = useRef(value);
  const base = useRef(value);
  const touched = useRef(false);
  const started = useRef(false);
  /** What the form held while its draft is on its way back into it. */
  const beforeRestore = useRef<string | null>(null);
  const [state, setState] = useState<{ kind: "none" | "saved" | "restored" | "changed" | "full"; at: number }>({ kind: "none", at: 0 });
  const [confirming, setConfirming] = useState(false);

  latest.current = value;
  if (!touched.current) base.current = value;

  function store(): boolean {
    if (!touched.current || isDraftSent(key)) return false;
    if (beforeRestore.current !== null) {
      if (JSON.stringify(latest.current) === beforeRestore.current) return false;
      beforeRestore.current = null;
    }
    const now = withoutSecrets(latest.current);
    const before = withoutSecrets(base.current);
    if (same(now, before)) {
      removeDraft(key);
      setState({ kind: "none", at: 0 });
      return false;
    }
    const at = Date.now();
    const kept = writeDraft(key, { base: before, value: now, savedAt: at });
    setState((s) => (kept ? { kind: s.kind === "changed" ? "changed" : "saved", at } : { kind: "full", at }));
    return kept;
  }
  const storeRef = useRef(store);
  storeRef.current = store;

  // Bring back what was left, once, before the person types anything.
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    removeOldDrafts();
    const draft = readDraft(key);
    if (!draft) return;
    touched.current = true;
    const now = withoutSecrets(latest.current);
    if (same(now, draft.value)) {
      // The page itself already brought the form back after a reload.
      base.current = draft.base;
      setState({ kind: "restored", at: draft.savedAt });
      return;
    }
    const outdated = typeof (now as any)?.updatedAt === "string" && !same((now as any).updatedAt, (draft.base as any)?.updatedAt);
    setState({ kind: outdated ? "changed" : "restored", at: draft.savedAt });
    beforeRestore.current = JSON.stringify(latest.current) ?? "";
    onChange(applyDraft(latest.current, draft));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!touched.current) return;
    const timer = setTimeout(() => storeRef.current(), SAVE_AFTER_MS);
    return () => clearTimeout(timer);
  }, [value]);

  useEffect(() => {
    const scope = box.current?.closest("form, [data-draft-scope]");
    if (!scope) return;
    const onSaved = () => {
      removeDraft(key);
      touched.current = false;
      base.current = latest.current;
      setState({ kind: "none", at: 0 });
    };
    const send = () => {
      storeRef.current();
      draftSent(key, onSaved);
    };
    const touch = (e: Event) => {
      const target = e.target as HTMLElement;
      if (box.current?.contains(target)) return;
      if (e.type === "click" && target.closest?.("[data-draft-send]")) return send();
      touched.current = true;
      if (!isSaving()) draftNotSent(key);
    };
    const leave = () => void storeRef.current();
    for (const type of ["input", "change", "click"]) scope.addEventListener(type, touch, true);
    scope.addEventListener("submit", send);
    window.addEventListener("pagehide", leave);
    return () => {
      for (const type of ["input", "change", "click"]) scope.removeEventListener(type, touch, true);
      scope.removeEventListener("submit", send);
      window.removeEventListener("pagehide", leave);
      if (isDraftSent(key) && isSaving()) return;
      if (isDraftSent(key) && local) {
        draftNotSent(key);
        removeDraft(key);
        return;
      }
      draftNotSent(key);
      if (storeRef.current()) window.dispatchEvent(new Event(DRAFT_KEPT));
    };
  }, [key, local]);

  function clear() {
    removeDraft(key);
    draftNotSent(key);
    touched.current = false;
    beforeRestore.current = null;
    onChange(base.current);
    setConfirming(false);
    setState({ kind: "none", at: 0 });
  }

  const secrets = hasSecrets(value) ? " Passwords and bank details are not kept." : "";
  const text = {
    none: "Saves as a draft by itself while you type",
    saved: `Draft saved ${time(state.at)}`,
    restored: `Your draft from ${time(state.at)} is back`,
    changed: "Your draft is back. This record was changed since, so check it before you save.",
    full: "This browser has no room for a draft. Save the form before you close it.",
  }[state.kind];

  return (
    <div ref={box} className={cn("flex flex-wrap items-center justify-between gap-2 border-t border-stone-200/70 pt-3 text-[11px] text-stone-500 dark:border-zinc-800 dark:text-zinc-400", className)}>
      <span role="status" className={cn((state.kind === "changed" || state.kind === "full") && "font-semibold text-amber-700 dark:text-amber-300")}>{confirming ? "Clear everything you typed here?" : `${text}${secrets && state.kind !== "none" ? `.${secrets}` : ""}`}</span>
      <span className="flex gap-1.5">
        {confirming ? (
          <>
            <Button type="button" size="sm" variant="ghost" onClick={() => setConfirming(false)}>Keep</Button>
            <Button type="button" size="sm" variant="danger" onClick={clear}>Yes, clear</Button>
          </>
        ) : (
          <>
            <Button type="button" size="sm" variant="ghost" onClick={() => setConfirming(true)}>Clear</Button>
            {saveButton && (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => {
                  touched.current = true;
                  if (store()) closeModal?.();
                }}
              >
                Save as draft
              </Button>
            )}
          </>
        )}
      </span>
    </div>
  );
}

/** A short note after a form was closed with something typed in it. */
export function DraftKeptNote() {
  const [shown, setShown] = useState(0);
  useEffect(() => {
    const show = () => setShown(Date.now());
    window.addEventListener(DRAFT_KEPT, show);
    return () => window.removeEventListener(DRAFT_KEPT, show);
  }, []);
  useEffect(() => {
    if (!shown) return;
    const timer = setTimeout(() => setShown(0), 5000);
    return () => clearTimeout(timer);
  }, [shown]);
  if (!shown) return null;
  return (
    <p role="status" className="no-print fixed bottom-20 left-1/2 z-[200] w-max max-w-[90vw] -translate-x-1/2 rounded-full bg-[#181b1a] px-4 py-2 text-xs font-semibold text-white shadow-lg dark:bg-white dark:text-zinc-900">
      Kept as a draft. Open the same form to go on.
    </p>
  );
}
