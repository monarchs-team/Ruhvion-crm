"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { Check, Clock, FileText, Lock, Upload, X } from "lucide-react";
import { FormDraft } from "@/components/app/FormDraft";
import { trackSave } from "@/lib/drafts";

interface PublicHeader {
  companyName: string;
  clientCompany: string;
  projectTitle: string;
  borNo: string | null;
  estNo: string;
  supplierName: string;
  currency: string;
  expiresAt: string;
  expired: boolean;
  submittedAt: string | null;
  lastEditedAt: string | null;
}

interface BorLineItem {
  category: string;
  itemName: string;
  unit: string;
  qty: number;
  duration: string;
}

export default function SupplierRfqPortalPage() {
  const params = useParams<{ token: string }>();
  const token = params?.token || "";

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [header, setHeader] = useState<PublicHeader | null>(null);

  const [passcode, setPasscode] = useState("");
  const [unlocked, setUnlocked] = useState(false);
  const [verifying, setVerifying] = useState(false);

  const [borLines, setBorLines] = useState<BorLineItem[]>([]);
  const [itemPrices, setItemPrices] = useState<Record<string, string>>({});
  const [passedItems, setPassedItems] = useState<Record<string, boolean>>({});
  const [quoteValue, setQuoteValue] = useState("");
  const [quotationDocName, setQuotationDocName] = useState("");
  const [quotationDocUrl, setQuotationDocUrl] = useState("");
  const [supplierNotes, setSupplierNotes] = useState("");

  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!token) return;
    fetch(`/api/public/rfq/${encodeURIComponent(token)}`)
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Unable to load RFQ");
        setHeader(data);
      })
      .catch((err) => setError(err instanceof Error ? err.message : "Unable to load RFQ"))
      .finally(() => setLoading(false));
  }, [token]);

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setVerifying(true);
    try {
      const res = await fetch(`/api/public/rfq/${encodeURIComponent(token)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "VERIFY", passcode: passcode.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Invalid passcode");
      setBorLines(Array.isArray(data.borLines) ? data.borLines : []);
      setItemPrices(data.itemPrices || {});
      setQuoteValue(data.quoteValue ? String(data.quoteValue) : "");
      setQuotationDocName(data.quotationDocName || "");
      setQuotationDocUrl(data.quotationDocUrl || "");
      setSupplierNotes(data.supplierNotes || "");
      setUnlocked(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Verification failed");
    } finally {
      setVerifying(false);
    }
  };

  const handleFileUpload = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append("passcode", passcode.trim());
      fd.append("file", file);
      const res = await fetch(`/api/public/rfq/${encodeURIComponent(token)}`, {
        method: "POST",
        body: fd,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Upload failed");
      setQuotationDocName(data.quotationDocName || file.name);
      setQuotationDocUrl(data.quotationDocUrl || "");
      setSavedMsg("Quotation document uploaded.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setUploading(false);
    }
  };

  const itemSum = Object.values(itemPrices).reduce((sum, v) => sum + (Number(v) || 0), 0);
  const displayTotal = itemSum > 0 ? itemSum : Number(quoteValue || 0);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSavedMsg(null);
    setSubmitting(true);
    try {
      const data = await trackSave(async () => {
      const res = await fetch(`/api/public/rfq/${encodeURIComponent(token)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "SUBMIT",
          passcode: passcode.trim(),
          itemPrices,
          quoteValue: displayTotal,
          quotationDocName,
          quotationDocUrl,
          supplierNotes,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Submission failed");
      return data;
      });
      setHeader((prev) => (prev ? { ...prev, submittedAt: data.submittedAt, lastEditedAt: data.lastEditedAt } : prev));
      setSavedMsg("Your quotation has been submitted! You can reopen this same link with your 6-digit passcode anytime before expiry to edit.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Submission failed");
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="max-w-2xl w-full rounded-2xl border border-slate-200 bg-white p-6 space-y-4 shadow-sm animate-pulse">
          <div className="flex items-center justify-between">
            <div className="h-6 w-48 rounded-lg bg-slate-200" />
            <div className="h-6 w-24 rounded-full bg-slate-200" />
          </div>
          <div className="h-4 w-72 rounded bg-slate-200" />
          <div className="space-y-2.5 pt-2">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="grid grid-cols-4 gap-3">
                <div className="h-8 rounded-lg bg-slate-200 col-span-2" />
                <div className="h-8 rounded-lg bg-slate-200" />
                <div className="h-8 rounded-lg bg-slate-200" />
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (!header) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="max-w-md w-full rounded-2xl border border-slate-200 bg-white p-6 text-center space-y-2 shadow-sm">
          <h1 className="text-lg font-bold text-slate-900">RFQ Link Unavailable</h1>
          <p className="text-sm text-slate-600">{error || "This link is invalid or no longer available."}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 py-8 px-4">
      <div className="mx-auto max-w-4xl space-y-5">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="text-xs font-semibold uppercase tracking-wider text-teal-700">
              {header.companyName} · Supplier Quotation Portal
            </div>
            <h1 className="text-xl font-bold text-slate-900">{header.projectTitle}</h1>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
              <span>Supplier: <strong className="text-slate-900">{header.supplierName}</strong></span>
              {header.borNo && <span className="rounded bg-slate-100 px-2 py-0.5 font-mono">{header.borNo}</span>}
              <span className="rounded bg-slate-100 px-2 py-0.5 font-mono">{header.estNo}</span>
            </div>
          </div>
          <div className="text-right text-xs space-y-1">
            <div className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-semibold ${header.expired ? "bg-rose-50 text-rose-700 border border-rose-200" : "bg-amber-50 text-amber-800 border border-amber-200"}`}>
              <Clock className="h-3.5 w-3.5" />
              {header.expired ? "Expired" : `Expires ${new Date(header.expiresAt).toLocaleString()}`}
            </div>
            {header.submittedAt && (
              <div className="text-[11px] font-medium text-emerald-700">
                Last submitted: {new Date(header.lastEditedAt || header.submittedAt).toLocaleString()}
              </div>
            )}
          </div>
        </div>

        {error && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-700">
            {error}
          </div>
        )}
        {savedMsg && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-800 flex items-center gap-2">
            <Check className="h-4 w-4 shrink-0" />
            <span>{savedMsg}</span>
          </div>
        )}

        {header.expired ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center space-y-2 shadow-sm">
            <h2 className="text-base font-bold text-slate-900">This RFQ Link Has Expired</h2>
            <p className="text-xs text-slate-600">
              Please contact {header.companyName} to request a new RFQ link if you need to submit or revise your quotation.
            </p>
          </div>
        ) : !unlocked ? (
          <form onSubmit={handleUnlock} className="mx-auto max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm space-y-4">
            <div className="flex items-center gap-2 text-slate-900">
              <Lock className="h-5 w-5 text-teal-700" />
              <h2 className="text-base font-bold">Enter 6-Digit Passcode</h2>
            </div>
            <p className="text-xs text-slate-600">
              Enter the 6-digit passcode shared with you to view the items and {header.submittedAt ? "edit your submitted quote" : "submit your quotation"}.
            </p>
            <input
              type="text"
              inputMode="numeric"
              pattern="\d{6}"
              maxLength={6}
              required
              autoFocus
              placeholder="6-digit passcode (e.g. 482910)"
              value={passcode}
              onChange={(e) => setPasscode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              className="w-full rounded-xl border border-slate-300 px-4 py-2.5 text-center font-mono text-lg font-bold tracking-[0.35em] text-slate-900 focus:border-teal-600 focus:outline-none"
            />
            <button
              type="submit"
              disabled={verifying || passcode.length !== 6}
              className="w-full rounded-xl bg-slate-900 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              {verifying ? "Verifying..." : header.submittedAt ? "Unlock & Edit Quote" : "Unlock & Fill Quote"}
            </button>
          </form>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="rounded-2xl border border-slate-200 bg-white overflow-x-auto shadow-sm">
              <div className="border-b border-slate-100 px-4 py-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="text-xs font-bold uppercase text-slate-700">
                    Required Items ({borLines.length})
                  </span>
                  <span className="ml-2 text-[11px] text-slate-500">
                    Enter: next item · Press P or click Pass: skip unavailable item (click Passed ↺ to reverse)
                  </span>
                </div>
                <span className="rounded-full bg-emerald-50 border border-emerald-200 px-3 py-1 text-xs font-bold text-emerald-700">
                  Your Total: {header.currency} {displayTotal.toFixed(2)}
                </span>
              </div>
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[10px] uppercase text-slate-500">
                    <th className="py-2.5 px-3">#</th>
                    <th className="py-2.5 px-3">Category</th>
                    <th className="py-2.5 px-3">Item Name</th>
                    <th className="py-2.5 px-3">Unit · Qty · Duration</th>
                    <th className="py-2.5 px-3 w-44">Your Price ({header.currency})</th>
                    <th className="py-2.5 px-3 text-center w-24">Pass</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {borLines.map((ln, idx) => {
                    const key = String(idx);
                    const isPassed = Boolean(passedItems[key]) && !itemPrices[key];
                    const focusPrice = (targetIdx: number) => {
                      const el = document.querySelector<HTMLInputElement>(`input[data-rfq-price="${targetIdx}"]`);
                      el?.focus();
                      el?.select?.();
                    };
                    const togglePass = () => {
                      if (isPassed) {
                        setPassedItems((prev) => {
                          const next = { ...prev };
                          delete next[key];
                          return next;
                        });
                        setTimeout(() => focusPrice(idx), 15);
                        return;
                      }
                      setItemPrices((prev) => {
                        const next = { ...prev };
                        delete next[key];
                        return next;
                      });
                      setPassedItems((prev) => ({ ...prev, [key]: true }));
                      setTimeout(() => focusPrice(idx + 1), 15);
                    };
                    return (
                    <tr key={idx} className={isPassed ? "bg-slate-50/80 text-slate-400" : ""}>
                      <td className="py-2.5 px-3 text-slate-400">{idx + 1}</td>
                      <td className="py-2.5 px-3 font-semibold text-slate-600">{ln.category}</td>
                      <td className="py-2.5 px-3 font-semibold text-slate-900">{ln.itemName}</td>
                      <td className="py-2.5 px-3 text-slate-600">
                        {ln.qty} {ln.unit}{ln.duration ? ` · ${ln.duration}` : ""}
                      </td>
                      <td className="py-2 px-3">
                        <input
                          data-rfq-price={idx}
                          type="number"
                          step="0.01"
                          min="0"
                          placeholder={isPassed ? "PASSED" : "0.00"}
                          value={itemPrices[key] ?? ""}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              focusPrice(idx + 1);
                            } else if (e.key === "p" || e.key === "P") {
                              e.preventDefault();
                              togglePass();
                            }
                          }}
                          onChange={(e) => {
                            const val = e.target.value;
                            setItemPrices((prev) => {
                              const next = { ...prev };
                              if (!val || Number(val) <= 0) delete next[key];
                              else next[key] = val;
                              return next;
                            });
                            if (val && Number(val) > 0) {
                              setPassedItems((prev) => {
                                if (!prev[key]) return prev;
                                const next = { ...prev };
                                delete next[key];
                                return next;
                              });
                            }
                          }}
                          className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-xs focus:border-teal-600 focus:outline-none"
                        />
                      </td>
                      <td className="py-2 px-3 text-center">
                        <button
                          type="button"
                          title={isPassed ? "Click or press P to unpass and enter price" : "Click or press P to pass item"}
                          onClick={togglePass}
                          className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold ${isPassed ? "border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"}`}
                        >
                          {isPassed ? "Passed ↺" : "Pass"}
                        </button>
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div className="space-y-2">
                <label className="block font-semibold text-slate-700">
                  Attach Official Quotation Document (PDF / Excel / Image)
                </label>
                <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-dashed border-slate-300 bg-slate-50 px-3 py-2.5 text-slate-600 hover:border-teal-500">
                  <Upload className="h-4 w-4 text-teal-700" />
                  <span>{uploading ? "Uploading..." : "Choose quotation file..."}</span>
                  <input
                    type="file"
                    accept=".pdf,.doc,.docx,.xls,.xlsx,.csv,.jpg,.jpeg,.png"
                    className="hidden"
                    disabled={uploading}
                    onChange={(e) => handleFileUpload(e.target.files?.[0])}
                  />
                </label>
                {quotationDocName && (
                  <div className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px]">
                    <FileText className="h-3.5 w-3.5 text-teal-700" />
                    <span className="font-medium text-slate-800">{quotationDocName}</span>
                    <button
                      type="button"
                      onClick={() => { setQuotationDocName(""); setQuotationDocUrl(""); }}
                      className="text-slate-400 hover:text-rose-600"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
              </div>

              <div className="space-y-2">
                <label className="block font-semibold text-slate-700">Notes / Terms / Lead Time (Optional)</label>
                <textarea
                  rows={3}
                  placeholder="Delivery timeline, validity, payment terms..."
                  value={supplierNotes}
                  onChange={(e) => setSupplierNotes(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs focus:border-teal-600 focus:outline-none"
                />
              </div>
            </div>

            <FormDraft
              owner="supplier"
              id={`quote-${token}`}
              value={{ itemPrices, quoteValue, quotationDocName, quotationDocUrl, supplierNotes }}
              onChange={(v) => { setItemPrices(v.itemPrices || {}); setQuoteValue(v.quoteValue); setQuotationDocName(v.quotationDocName); setQuotationDocUrl(v.quotationDocUrl); setSupplierNotes(v.supplierNotes); }}
            />
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={submitting || displayTotal <= 0}
                className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-6 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                <Check className="h-4 w-4" />
                {submitting ? "Saving..." : header.submittedAt ? "Update Submitted Quote" : "Submit Quotation"}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
