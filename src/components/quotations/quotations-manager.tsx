"use client";

import { QuickChatButton } from "@/components/quick-chat/quick-chat";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, FileSignature, Loader2, MoreHorizontal, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { NewInvoiceDialog, type DocumentPrefill } from "@/components/invoices/new-invoice-dialog";
import { EmailDialog } from "@/components/email/email-dialog";
import { Badge } from "@/components/ui/badge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { GatedButton } from "@/components/ui/gated-button";
import { SearchInput } from "@/components/ui/search-input";
import { useCan } from "@/hooks/use-can";
import { formatAmount, lineAsInput } from "@/lib/invoices/gst";
import { cn } from "@/lib/utils";
import { SignatureStatus, type SignatureListItem } from "@/components/pipelines/deal-agreements";
import { EmailMark, showDelivery } from "@/components/documents/delivery-dialog";
import { confirmSend, previewFrom, sendDocumentChecked } from "@/components/send-preview/confirm-send-dialog";

interface QuoteLine {
  name: string;
  hsnSac: string | null;
  quantity: number;
  gstRate: number;
  total: number;
}

interface Quotation {
  id: string;
  number: string;
  quote_date: string;
  valid_until: string;
  status: "open" | "accepted" | "declined" | "cancelled";
  conversation_id: string | null;
  contact_id: string | null;
  customer_name: string;
  customer_phone: string | null;
  customer_gstin: string | null;
  customer_address: string;
  place_of_supply: string;
  customer_country?: string | null;
  export_type?: "lut" | "igst" | null;
  items: QuoteLine[];
  notes: string;
  total: number;
  sent_at: string | null;
  send_error: string | null;
  email_to?: string | null;
  emailed_at?: string | null;
  email_error?: string | null;
  payment_id: string | null;
  invoice_id: string | null;
  proforma_number?: string | null;
  proforma_sent_at?: string | null;
}

type Shown = Quotation["status"] | "expired" | "invoiced";

const FILTERS = ["all", "open", "expired", "accepted", "declined", "cancelled"] as const;

function fmtDate(iso: string): string {
  const [y, m, d] = iso.split("-");
  return `${d}-${m}-${y}`;
}

function todayInIndia(): string {
  return new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
}

export function QuotationsManager() {
  const t = useTranslations("Quotations");
  const tGate = useTranslations("GatedButton");
  const canAct = useCan("send-messages");

  const [quotes, setQuotes] = useState<Quotation[] | null>(null);
  const [today, setToday] = useState(todayInIndia());
  const [ready, setReady] = useState(true);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>("all");
  const [newOpen, setNewOpen] = useState(false);
  const [emailQuoteId, setEmailQuoteId] = useState<string | null>(null);
  const [prefill, setPrefill] = useState<DocumentPrefill | null>(null);
  const [editing, setEditing] = useState<{ id: string; prefill: DocumentPrefill } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [signs, setSigns] = useState<Record<string, SignatureListItem & { quotation_id: string }>>({});

  const load = useCallback(async () => {
    const p = new URLSearchParams();
    if (filter !== "all") p.set("status", filter);
    if (query.trim()) p.set("q", query.trim());
    const res = await fetch(`/api/quotations?${p.toString()}`, { cache: "no-store" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error(data.error ?? t("loadError"));
      setQuotes([]);
      return;
    }
    if (data.today) setToday(data.today);
    const list: Quotation[] = data.quotations ?? [];
    setQuotes(list);
    if (list.length) {
      const r = await fetch(`/api/signatures?quotation_ids=${list.map((q) => q.id).join(",")}`, { cache: "no-store" });
      const d = await r.json().catch(() => ({}));
      const map: Record<string, SignatureListItem & { quotation_id: string }> = {};
      // Newest first: keep the latest request per quotation.
      for (const sg of (d.signatures ?? []) as (SignatureListItem & { quotation_id: string })[]) map[sg.quotation_id] ??= sg;
      setSigns(map);
    }
  }, [filter, query, t]);

  useEffect(() => {
    const id = setTimeout(load, 250);
    return () => clearTimeout(id);
  }, [load]);

  useEffect(() => {
    fetch("/api/invoices/settings", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => setReady(Boolean(d.settings)))
      .catch(() => undefined);
  }, []);

  const shown = (q: Quotation): Shown => {
    if (q.invoice_id) return "invoiced";
    if (q.status === "open" && q.valid_until < today) return "expired";
    return q.status;
  };

  const act = async (q: Quotation, action: "send" | "cancel" | "decline" | "invoice") => {
    if (action === "cancel" && !window.confirm(t("cancelConfirm", { number: q.number }))) return;
    if (action === "invoice" && !window.confirm(t("invoiceConfirm", { number: q.number }))) return;
    setBusyId(q.id);
    try {
      if (action === "send") {
        const result = await sendDocumentChecked("quotation", q.id);
        if (!result) return;
        const { ok, data } = result;
        if (data.quotation?.delivery) showDelivery("quotation", q, data.quotation.delivery);
        else if (!ok) toast.error(data.error ?? t("actionError"));
        else toast.success(t("done.send", { number: q.number }));
        if (data.quotation) setQuotes((list) => (list ?? []).map((x) => (x.id === q.id ? { ...x, ...data.quotation } : x)));
        return;
      }
      // The invoice is made first and sent only after "Check before sending".
      const res = await fetch(`/api/quotations/${q.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, send: false }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) toast.error(data.error ?? t("actionError"));
      else if (action === "invoice") toast.success(t("done.invoice", { number: data.invoice?.number ?? "" }));
      else toast.success(t(`done.${action}`, { number: q.number }));
      if (data.quotation) setQuotes((list) => (list ?? []).map((x) => (x.id === q.id ? { ...x, ...data.quotation } : x)));
      if (res.ok && action === "invoice" && data.invoice?.id) {
        const result = await sendDocumentChecked("invoice", data.invoice.id, { emailOnly: !data.invoice.conversation_id });
        if (result?.data.invoice?.delivery) showDelivery("invoice", data.invoice, result.data.invoice.delivery);
        else if (result && !result.ok) toast.error(result.data.error ?? t("actionError"));
      }
    } finally {
      setBusyId(null);
    }
  };

  const sendProforma = async (q: Quotation) => {
    const url = `/api/quotations/${q.id}/proforma`;
    if (!(await confirmSend(previewFrom(url, {})))) return;
    setBusyId(q.id);
    try {
      const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) toast.error(data.error ?? t("actionError"));
      else {
        toast.success(t("proforma.sent", { number: data.number }));
        if (data.errors?.length) toast.warning(data.errors[0], { duration: 10000 });
      }
      await load();
    } finally {
      setBusyId(null);
    }
  };

  const sendForSignature = async (q: Quotation) => {
    if (!(await confirmSend(previewFrom("/api/signatures", { kind: "quotation", quotation_id: q.id })))) return;
    setBusyId(q.id);
    try {
      const res = await fetch("/api/signatures", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "quotation", quotation_id: q.id }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) toast.error(data.error ?? t("actionError"));
      else toast.success(t("done.sign", { number: q.number }));
      await load();
    } finally {
      setBusyId(null);
    }
  };

  const remove = async (q: Quotation) => {
    if (!window.confirm(t("deleteConfirm", { number: q.number }))) return;
    setBusyId(q.id);
    try {
      const res = await fetch(`/api/quotations/${q.id}`, { method: "DELETE" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? t("actionError"));
        return;
      }
      toast.success(t("done.delete", { number: q.number }));
      setQuotes((list) => (list ?? []).filter((x) => x.id !== q.id));
    } finally {
      setBusyId(null);
    }
  };

  const filled = (q: Quotation): DocumentPrefill => ({
      customer: { name: q.customer_name, phone: q.customer_phone, gstin: q.customer_gstin, address: q.customer_address, country: q.customer_country ?? null },
      placeOfSupply: q.place_of_supply,
      exportType: q.export_type ?? null,
      lines: (q.items ?? []).map(lineAsInput),
      notes: q.notes,
  });

  const duplicate = (q: Quotation) => {
    setPrefill(filled(q));
    setNewOpen(true);
  };

  const startEdit = (q: Quotation) => {
    const days = Math.round((Date.parse(q.valid_until) - Date.parse(q.quote_date)) / 86_400_000);
    setEditing({ id: q.id, prefill: { ...filled(q), validDays: Math.max(1, days) } });
  };

  const badge = (s: Shown) => (
    <Badge
      variant="outline"
      className={cn(
        s === "open" && "border-sky-500/40 text-sky-700 dark:text-sky-400",
        (s === "accepted" || s === "invoiced") && "border-emerald-500/40 text-emerald-700 dark:text-emerald-400",
        s === "expired" && "border-amber-500/40 text-amber-700 dark:text-amber-400",
        (s === "declined" || s === "cancelled") && "border-destructive/40 text-destructive",
      )}
    >
      {t(`status.${s}`)}
    </Badge>
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold text-foreground">{t("title")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t("subtitle")}</p>
        </div>
        <GatedButton
          canAct={canAct}
          gateReason={tGate("reasons.sendMessages")}
          onClick={() => {
            setPrefill(null);
            setNewOpen(true);
          }}
        >
          <Plus className="h-4 w-4" />
          {t("newQuotation")}
        </GatedButton>
      </div>

      {!ready && (
        <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-700 dark:text-amber-400">
          {t("setupMissing")}{" "}
          <Link href="/settings?tab=invoices" className="font-medium underline">
            {t("setupLink")}
          </Link>
        </div>
      )}

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
        <SearchInput value={query} onChange={setQuery} placeholder={t("search")} className="lg:max-w-xs" />
        <div className="flex flex-wrap gap-1.5">
          {FILTERS.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setFilter(s)}
              className={cn(
                "rounded-full border px-3 py-1 text-xs",
                filter === s
                  ? "border-primary bg-primary/10 font-medium text-primary"
                  : "border-border text-muted-foreground hover:text-foreground",
              )}
            >
              {s === "all" ? t("all") : t(`status.${s}`)}
            </button>
          ))}
        </div>
      </div>

      {quotes === null ? (
        <Loader2 className="size-5 animate-spin text-primary" />
      ) : quotes.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border p-10 text-center text-sm text-muted-foreground">
          <FileSignature className="mx-auto mb-2 size-6" />
          {t("empty")}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full text-sm">
            <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">{t("col.number")}</th>
                <th className="px-3 py-2 font-medium">{t("col.date")}</th>
                <th className="px-3 py-2 font-medium">{t("col.validUntil")}</th>
                <th className="px-3 py-2 font-medium">{t("col.customer")}</th>
                <th className="px-3 py-2 text-right font-medium">{t("col.total")}</th>
                <th className="px-3 py-2 font-medium">{t("col.status")}</th>
                <th className="px-3 py-2 font-medium">{t("col.chat")}</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {quotes.map((q) => {
                const s = shown(q);
                const live = s === "open";
                return (
                  <tr key={q.id} className="border-t border-border">
                    <td className="whitespace-nowrap px-3 py-2 font-medium text-foreground">
                      <a href={`/api/quotations/${q.id}`} target="_blank" rel="noopener noreferrer" className="hover:underline">
                        {q.number}
                      </a>
                      {q.proforma_number && (
                        <a
                          href={`/api/quotations/${q.id}/proforma`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="block text-xs font-normal text-muted-foreground hover:underline"
                        >
                          {q.proforma_number}
                          {q.proforma_sent_at ? ` · ${t("sent")}` : ""}
                        </a>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2">{fmtDate(q.quote_date)}</td>
                    <td className="whitespace-nowrap px-3 py-2">{fmtDate(q.valid_until)}</td>
                    <td className="px-3 py-2">
                      <div className="text-foreground">{q.customer_name}</div>
                      {q.customer_phone && <div className="text-xs text-muted-foreground">{q.customer_phone}</div>}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 text-right">₹{formatAmount(q.total)}</td>
                    <td className="px-3 py-2">
                      {badge(s)}
                      {signs[q.id] && (
                        <div className="mt-1">
                          <SignatureStatus s={signs[q.id]} />
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2 text-xs">
                      {q.sent_at ? (
                        <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
                          <CheckCircle2 className="size-3.5" />
                          {t("sent")}
                        </span>
                      ) : q.send_error ? (
                        <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400" title={q.send_error}>
                          <AlertTriangle className="size-3.5" />
                          {t("notSent")}
                        </span>
                      ) : q.emailed_at ? null : (
                        <span className="text-muted-foreground">{q.conversation_id || q.customer_phone ? "" : t("noChat")}</span>
                      )}
                      {q.payment_id && q.status === "open" && <span className="block text-muted-foreground">{t("paymentAsked")}</span>}
                      <EmailMark sentAt={q.emailed_at} to={q.email_to} error={q.email_error} />
                    </td>
                    <td className="px-3 py-2 text-right">
                      <div className="flex items-center justify-end gap-0.5">
                      <QuickChatButton
                        target={{ conversationId: q.conversation_id, contactId: q.contact_id, phone: q.customer_phone, name: q.customer_name }}
                        label={t("chatWith", { name: q.customer_name })}
                      />
                      {busyId === q.id ? (
                        <Loader2 className="size-4 animate-spin" />
                      ) : (
                        <DropdownMenu>
                          <DropdownMenuTrigger
                            className="ml-auto flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                            aria-label={t("actions")}
                          >
                            <MoreHorizontal className="size-4" />
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="w-60">
                            <DropdownMenuItem onClick={() => window.open(`/api/quotations/${q.id}`, "_blank", "noopener")}>
                              {t("openPdf")}
                            </DropdownMenuItem>
                            {canAct && !q.invoice_id && q.status === "open" && (
                              <DropdownMenuItem onClick={() => startEdit(q)}>{t("editQuotation")}</DropdownMenuItem>
                            )}
                            {canAct && live && (
                              <DropdownMenuItem onClick={() => setEmailQuoteId(q.id)}>{t("email")}</DropdownMenuItem>
                            )}
                            {canAct && live && (
                              <DropdownMenuItem onClick={() => act(q, "send")}>
                                {q.sent_at ? t("resend") : t("send")}
                              </DropdownMenuItem>
                            )}
                            {(q.proforma_number || (canAct && !q.invoice_id && (s === "open" || s === "accepted"))) && (
                              <DropdownMenuItem
                                onClick={() => {
                                  window.open(`/api/quotations/${q.id}/proforma`, "_blank", "noopener");
                                  // The first open gives it a number; show it in the list.
                                  if (!q.proforma_number) setTimeout(() => void load(), 4000);
                                }}
                              >
                                {t("proforma.open")}
                              </DropdownMenuItem>
                            )}
                            {canAct && !q.invoice_id && (s === "open" || s === "accepted") && (
                              <DropdownMenuItem onClick={() => void sendProforma(q)}>{t("proforma.send")}</DropdownMenuItem>
                            )}
                            {canAct && live && (q.conversation_id || q.customer_phone) && signs[q.id]?.status !== "pending" && (
                              <DropdownMenuItem onClick={() => void sendForSignature(q)}>{t("sendForSignature")}</DropdownMenuItem>
                            )}
                            {signs[q.id]?.status === "signed" && (
                              <DropdownMenuItem onClick={() => window.open(`/api/signatures/${signs[q.id].id}`, "_blank", "noopener")}>
                                {t("openSigned")}
                              </DropdownMenuItem>
                            )}
                            {canAct && (
                              <DropdownMenuItem onClick={() => duplicate(q)}>{t("duplicate")}</DropdownMenuItem>
                            )}
                            {canAct && !q.invoice_id && (s === "open" || s === "expired" || s === "accepted") && (
                              <DropdownMenuItem onClick={() => act(q, "invoice")}>{t("makeInvoice")}</DropdownMenuItem>
                            )}
                            {canAct && (s === "open" || s === "expired") && (
                              <DropdownMenuItem onClick={() => act(q, "decline")}>{t("markDeclined")}</DropdownMenuItem>
                            )}
                            {canAct && !q.invoice_id && q.status !== "cancelled" && q.status !== "declined" && (
                              <DropdownMenuItem className="text-destructive" onClick={() => act(q, "cancel")}>
                                {t("cancelQuotation")}
                              </DropdownMenuItem>
                            )}
                            {canAct && !q.invoice_id && (
                              <DropdownMenuItem className="text-destructive" onClick={() => void remove(q)}>
                                {t("deleteQuotation")}
                              </DropdownMenuItem>
                            )}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <NewInvoiceDialog mode="quotation" open={newOpen} onOpenChange={setNewOpen} prefill={prefill} onCreated={load} />
      <NewInvoiceDialog
        mode="quotation"
        open={editing !== null}
        onOpenChange={(o) => !o && setEditing(null)}
        editQuotationId={editing?.id ?? null}
        prefill={editing?.prefill ?? null}
        onCreated={load}
      />
      <EmailDialog
        open={emailQuoteId !== null}
        onOpenChange={(o) => !o && setEmailQuoteId(null)}
        target={emailQuoteId ? { quotationId: emailQuoteId } : null}
      />
    </div>
  );
}
