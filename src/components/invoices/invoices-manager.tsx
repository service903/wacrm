"use client";

import { QuickChatButton } from "@/components/quick-chat/quick-chat";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, BellOff, BellRing, CheckCircle2, Download, FileText, Loader2, MoreHorizontal, Plus, ReceiptText } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { GatedButton } from "@/components/ui/gated-button";
import { Input } from "@/components/ui/input";
import { SearchInput } from "@/components/ui/search-input";
import { useCan } from "@/hooks/use-can";
import { formatAmount, lineAsInput } from "@/lib/invoices/gst";
import { cn } from "@/lib/utils";

import { NewInvoiceDialog, type DocumentPrefill } from "./new-invoice-dialog";
import { EmailDialog } from "@/components/email/email-dialog";
import { TallyExportDialog } from "./tally-export-dialog";
import { EmailMark, showDelivery } from "@/components/documents/delivery-dialog";
import { confirmSend, previewFrom, sendDocumentChecked } from "@/components/send-preview/confirm-send-dialog";

interface Invoice {
  id: string;
  number: string;
  invoice_date: string;
  doc_type: "tax_invoice" | "bill_of_supply" | "invoice";
  status: "unpaid" | "paid" | "cancelled";
  conversation_id: string | null;
  contact_id: string | null;
  customer_name: string;
  customer_phone: string | null;
  customer_gstin?: string | null;
  customer_address?: string;
  place_of_supply?: string;
  customer_country?: string | null;
  export_type?: "lut" | "igst" | null;
  notes?: string;
  receipt_number?: string | null;
  receipt_sent_at?: string | null;
  items?: { name: string; hsnSac: string | null; quantity: number; gstRate: number; total: number }[];
  total: number;
  sent_at: string | null;
  send_error: string | null;
  email_to?: string | null;
  emailed_at?: string | null;
  email_error?: string | null;
  // Payment collection (migration 085); missing before it is run.
  due_date?: string | null;
  reminders_paused?: boolean;
  reminders_sent?: number;
  last_reminder_at?: string | null;
  reminder_error?: string | null;
  paid_claim?: { utr: string; paid_on: string; note?: string } | null;
}

type Bucket = "notDue" | "d1_30" | "d31_60" | "d60plus";
interface Outstanding {
  total: number;
  count: number;
  overdue: number;
  overdueCount: number;
  buckets: Record<Bucket, { amount: number; count: number }>;
  topCustomers: { name: string; phone: string | null; amount: number; count: number; oldestDue: string | null }[];
  claims: number;
}

const STATUSES = ["all", "unpaid", "overdue", "paid", "cancelled"] as const;
const BUCKETS: Bucket[] = ["notDue", "d1_30", "d31_60", "d60plus"];
const BUCKET_COLOR: Record<Bucket, string> = {
  notDue: "bg-sky-500",
  d1_30: "bg-amber-400",
  d31_60: "bg-orange-500",
  d60plus: "bg-red-600",
};

type CollectAction = "remind" | "pause_reminders" | "resume_reminders" | "pay_link" | "set_due" | "clear_claim";

function todayIndia(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
}

function lateDays(due: string, today: string): number {
  return Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${due}T00:00:00Z`)) / 86_400_000);
}

function fmtDate(iso: string): string {
  const [y, m, d] = iso.split("-");
  return `${d}-${m}-${y}`;
}

export function InvoicesManager() {
  const t = useTranslations("Invoices");
  const tGate = useTranslations("GatedButton");
  const canAct = useCan("send-messages");
  const isAdmin = useCan("edit-settings");
  const [editing, setEditing] = useState<{ id: string; prefill: DocumentPrefill } | null>(null);

  const [invoices, setInvoices] = useState<Invoice[] | null>(null);
  const [ready, setReady] = useState(true);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<(typeof STATUSES)[number]>("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [newOpen, setNewOpen] = useState(false);
  const [emailInvoiceId, setEmailInvoiceId] = useState<string | null>(null);
  const [tallyOpen, setTallyOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [outstanding, setOutstanding] = useState<Outstanding | null>(null);
  const [focusId, setFocusId] = useState<string | null>(null);
  const today = todayIndia();

  // From a "payment claimed" alert: /invoices?invoice=<id>
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("invoice");
    if (id) setFocusId(id);
  }, []);
  useEffect(() => {
    if (!focusId || !invoices) return;
    document.getElementById(`inv-${focusId}`)?.scrollIntoView({ block: "center" });
  }, [focusId, invoices]);

  const params = useCallback(() => {
    const p = new URLSearchParams();
    if (status !== "all") p.set("status", status);
    if (query.trim()) p.set("q", query.trim());
    if (from) p.set("from", from);
    if (to) p.set("to", to);
    return p;
  }, [status, query, from, to]);

  const load = useCallback(async () => {
    const res = await fetch(`/api/invoices?${params().toString()}`, { cache: "no-store" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error(data.error ?? t("loadError"));
      setInvoices([]);
      return;
    }
    setInvoices(data.invoices ?? []);
    setOutstanding(data.outstanding ?? null);
  }, [params, t]);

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

  const act = async (inv: Invoice, action: "resend" | "cancel" | "mark_paid" | "review") => {
    if (action === "cancel" && !window.confirm(t("cancelConfirm", { number: inv.number }))) return;
    if (action === "resend") {
      setBusyId(inv.id);
      try {
        const result = await sendDocumentChecked("invoice", inv.id);
        if (!result) return;
        const { ok, data } = result;
        if (data.invoice?.delivery) showDelivery("invoice", inv, data.invoice.delivery);
        else if (!ok) toast.error(data.error ?? t("actionError"));
        else toast.success(t("done.resend", { number: inv.number }));
        if (data.invoice) setInvoices((list) => (list ?? []).map((i) => (i.id === inv.id ? { ...i, ...data.invoice } : i)));
      } finally {
        setBusyId(null);
      }
      return;
    }
    let reference: string | null = "";
    if (action === "mark_paid") {
      reference = window.prompt(t("receipt.reference", { number: inv.number }), "");
      // Cancel means: not marked paid.
      if (reference === null) return;
    }
    setBusyId(inv.id);
    try {
      const res = await fetch(`/api/invoices/${inv.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ...(reference ? { reference } : {}) }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) toast.error(data.error ?? t("actionError"));
      else toast.success(t(`done.${action}`, { number: inv.number }));
      if (data.invoice) setInvoices((list) => (list ?? []).map((i) => (i.id === inv.id ? { ...i, ...data.invoice } : i)));
    } finally {
      setBusyId(null);
    }
  };

  const sendReceipt = async (inv: Invoice) => {
    const url = `/api/invoices/${inv.id}/receipt`;
    if (!(await confirmSend(previewFrom(url, {})))) return;
    setBusyId(inv.id);
    try {
      const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) toast.error(data.error ?? t("actionError"));
      else {
        toast.success(t("receipt.sent", { number: data.number }));
        if (data.errors?.length) toast.warning(data.errors[0], { duration: 10000 });
        setInvoices((list) =>
          (list ?? []).map((i) => (i.id === inv.id ? { ...i, receipt_number: data.number, receipt_sent_at: new Date().toISOString() } : i)),
        );
      }
    } finally {
      setBusyId(null);
    }
  };

  const startEdit = (inv: Invoice) => {
    setEditing({
      id: inv.id,
      prefill: {
        customer: {
          name: inv.customer_name,
          phone: inv.customer_phone,
          gstin: inv.customer_gstin ?? null,
          address: inv.customer_address ?? "",
          country: inv.customer_country ?? null,
        },
        placeOfSupply: inv.place_of_supply ?? null,
        exportType: inv.export_type ?? null,
        lines: (inv.items ?? []).map(lineAsInput),
        notes: inv.notes ?? "",
      },
    });
  };

  const remove = async (inv: Invoice) => {
    if (!window.confirm(t("deleteConfirm", { number: inv.number }))) return;
    setBusyId(inv.id);
    try {
      const res = await fetch(`/api/invoices/${inv.id}`, { method: "DELETE" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? t("actionError"));
        return;
      }
      toast.success(t("deleted", { number: inv.number }));
      setInvoices((list) => (list ?? []).filter((i) => i.id !== inv.id));
    } finally {
      setBusyId(null);
    }
  };

  const collect = async (inv: Invoice, action: CollectAction, extra: Record<string, unknown> = {}) => {
    setBusyId(inv.id);
    try {
      let res: { ok: boolean };
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let data: any;
      if (action === "remind") {
        const result = await sendDocumentChecked("reminder", inv.id);
        if (!result) return;
        res = result;
        data = result.data;
      } else {
        const r = await fetch(`/api/invoices/${inv.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action, ...extra }),
        });
        res = r;
        data = await r.json().catch(() => ({}));
      }
      if (data.invoice) setInvoices((list) => (list ?? []).map((i) => (i.id === inv.id ? { ...i, ...data.invoice } : i)));
      if (action === "remind" && data.delivery) {
        showDelivery("reminder", inv, data.delivery);
        return;
      }
      if (!res.ok) {
        toast.error(data.error ?? t("actionError"));
        return;
      }
      if (action === "pay_link") {
        await navigator.clipboard?.writeText(data.url).catch(() => undefined);
        toast.success(t("collect.linkCopied"), { description: data.url });
      } else {
        toast.success(t(`collect.done.${action}`, { number: inv.number }));
      }
      if (action === "set_due" || action === "clear_claim") void load();
    } finally {
      setBusyId(null);
    }
  };

  const changeDue = (inv: Invoice) => {
    const v = window.prompt(t("collect.duePrompt"), inv.due_date ?? today);
    if (v === null) return;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v.trim())) {
      toast.error(t("collect.dueInvalid"));
      return;
    }
    void collect(inv, "set_due", { due_date: v.trim() });
  };

  const dueInfo = (inv: Invoice) => {
    if (inv.status !== "unpaid" || !inv.due_date) return null;
    const late = lateDays(inv.due_date, today);
    return (
      <div className="mt-1 space-y-0.5 text-xs">
        {late > 0 ? (
          <div className="font-medium text-red-600 dark:text-red-400">{t("collect.overdueDays", { days: late })}</div>
        ) : (
          <div className="text-muted-foreground">
            {late === 0 ? t("collect.dueToday") : t("collect.dueOn", { date: fmtDate(inv.due_date) })}
          </div>
        )}
        {inv.paid_claim ? (
          <div className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400" title={inv.paid_claim.note || undefined}>
            <ReceiptText className="size-3" />
            {t("collect.claimed", { utr: inv.paid_claim.utr })}
          </div>
        ) : inv.reminders_paused ? (
          <div className="inline-flex items-center gap-1 text-muted-foreground">
            <BellOff className="size-3" />
            {t("collect.paused")}
          </div>
        ) : (inv.reminders_sent ?? 0) > 0 ? (
          <div className="inline-flex items-center gap-1 text-muted-foreground">
            <BellRing className="size-3" />
            {t("collect.remindersSent", { count: inv.reminders_sent ?? 0 })}
          </div>
        ) : null}
        {inv.reminder_error && (
          <div className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400" title={inv.reminder_error}>
            <AlertTriangle className="size-3" />
            {t("collect.reminderFailed")}
          </div>
        )}
      </div>
    );
  };

  const statusBadge = (s: Invoice["status"]) => (
    <Badge
      variant="outline"
      className={cn(
        s === "paid" && "border-emerald-500/40 text-emerald-700 dark:text-emerald-400",
        s === "unpaid" && "border-amber-500/40 text-amber-700 dark:text-amber-400",
        s === "cancelled" && "border-destructive/40 text-destructive",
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
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            onClick={() => {
              const p = params();
              p.set("format", "csv");
              window.open(`/api/invoices?${p.toString()}`, "_blank", "noopener");
            }}
          >
            <Download className="h-4 w-4" />
            {t("export")}
          </Button>
          <Button variant="outline" onClick={() => setTallyOpen(true)}>
            <FileText className="h-4 w-4" />
            {t("tally.button")}
          </Button>
          <GatedButton canAct={canAct} gateReason={tGate("reasons.sendMessages")} onClick={() => setNewOpen(true)}>
            <Plus className="h-4 w-4" />
            {t("newInvoice")}
          </GatedButton>
        </div>
      </div>

      {!ready && (
        <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-700 dark:text-amber-400">
          {t("setupMissing")}{" "}
          <Link href="/settings?tab=invoices" className="font-medium underline">
            {t("setupLink")}
          </Link>
        </div>
      )}

      {outstanding && outstanding.count > 0 && (
        <section className="rounded-xl border border-border bg-card p-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex flex-wrap gap-8">
              <div>
                <p className="text-xs text-muted-foreground">{t("collect.outstanding")}</p>
                <p className="text-2xl font-semibold text-foreground">₹{formatAmount(outstanding.total)}</p>
                <p className="text-xs text-muted-foreground">{t("collect.invoiceCount", { count: outstanding.count })}</p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">{t("collect.overdue")}</p>
                <p className={cn("text-2xl font-semibold", outstanding.overdue > 0 ? "text-red-600 dark:text-red-400" : "text-foreground")}>
                  ₹{formatAmount(outstanding.overdue)}
                </p>
                <p className="text-xs text-muted-foreground">{t("collect.invoiceCount", { count: outstanding.overdueCount })}</p>
              </div>
            </div>
            {outstanding.topCustomers.length > 0 && (
              <div className="min-w-56 text-xs">
                <p className="mb-1 text-muted-foreground">{t("collect.topCustomers")}</p>
                <ul className="space-y-0.5">
                  {outstanding.topCustomers.slice(0, 3).map((c, i) => (
                    <li key={i} className="flex justify-between gap-4">
                      <button type="button" className="truncate text-left text-foreground hover:underline" onClick={() => { setStatus("unpaid"); setQuery(c.name); }}>
                        {c.name || c.phone || "-"}
                      </button>
                      <span className="whitespace-nowrap font-medium text-foreground">₹{formatAmount(c.amount)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
          <div className="mt-4 flex h-2 overflow-hidden rounded-full bg-muted">
            {BUCKETS.map((b) =>
              outstanding.buckets[b].amount > 0 ? (
                <div
                  key={b}
                  className={BUCKET_COLOR[b]}
                  style={{ width: `${(outstanding.buckets[b].amount / outstanding.total) * 100}%` }}
                  title={`${t(`collect.bucket.${b}`)}: ₹${formatAmount(outstanding.buckets[b].amount)}`}
                />
              ) : null,
            )}
          </div>
          <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground">
            {BUCKETS.map((b) => (
              <span key={b} className="inline-flex items-center gap-1.5">
                <span className={cn("size-2 rounded-full", BUCKET_COLOR[b])} />
                {t(`collect.bucket.${b}`)}: <span className="font-medium text-foreground">₹{formatAmount(outstanding.buckets[b].amount)}</span>
              </span>
            ))}
          </div>
          {outstanding.claims > 0 && (
            <p className="mt-3 rounded-lg bg-emerald-500/10 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-300">
              {t("collect.claimsBanner", { count: outstanding.claims })}
            </p>
          )}
        </section>
      )}

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
        <SearchInput value={query} onChange={setQuery} placeholder={t("search")} className="lg:max-w-xs" />
        <div className="flex flex-wrap gap-1.5">
          {STATUSES.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setStatus(s)}
              className={cn(
                "rounded-full border px-3 py-1 text-xs",
                status === s
                  ? "border-primary bg-primary/10 font-medium text-primary"
                  : "border-border text-muted-foreground hover:text-foreground",
              )}
            >
              {s === "all" ? t("all") : t(`status.${s}`)}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <Input type="date" aria-label={t("from")} value={from} onChange={(e) => setFrom(e.target.value)} className="h-8 w-36" />
          {t("to")}
          <Input type="date" aria-label={t("toDate")} value={to} onChange={(e) => setTo(e.target.value)} className="h-8 w-36" />
        </div>
      </div>

      {invoices === null ? (
        <Loader2 className="size-5 animate-spin text-primary" />
      ) : invoices.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border p-10 text-center text-sm text-muted-foreground">
          <FileText className="mx-auto mb-2 size-6" />
          {t("empty")}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full text-sm">
            <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">{t("col.number")}</th>
                <th className="px-3 py-2 font-medium">{t("col.date")}</th>
                <th className="px-3 py-2 font-medium">{t("col.customer")}</th>
                <th className="px-3 py-2 text-right font-medium">{t("col.total")}</th>
                <th className="px-3 py-2 font-medium">{t("col.status")}</th>
                <th className="px-3 py-2 font-medium">{t("col.chat")}</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {invoices.map((inv) => (
                <tr key={inv.id} id={`inv-${inv.id}`} className={cn("border-t border-border", focusId === inv.id && "bg-primary/5")}>
                  <td className="whitespace-nowrap px-3 py-2 font-medium text-foreground">
                    <a href={`/api/invoices/${inv.id}`} target="_blank" rel="noopener noreferrer" className="hover:underline">
                      {inv.number}
                    </a>
                    {inv.doc_type === "bill_of_supply" && (
                      <span className="ml-1 text-xs text-muted-foreground">({t("bos")})</span>
                    )}
                    {inv.receipt_number && inv.status === "paid" && (
                      <a
                        href={`/api/invoices/${inv.id}/receipt`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="block text-xs font-normal text-muted-foreground hover:underline"
                      >
                        {inv.receipt_number}
                        {inv.receipt_sent_at ? ` · ${t("sent")}` : ""}
                      </a>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2">{fmtDate(inv.invoice_date)}</td>
                  <td className="px-3 py-2">
                    <div className="text-foreground">{inv.customer_name}</div>
                    {inv.customer_phone && <div className="text-xs text-muted-foreground">{inv.customer_phone}</div>}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-right">₹{formatAmount(inv.total)}</td>
                  <td className="px-3 py-2">
                    {statusBadge(inv.status)}
                    {dueInfo(inv)}
                  </td>
                  <td className="px-3 py-2 text-xs">
                    {inv.sent_at ? (
                      <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
                        <CheckCircle2 className="size-3.5" />
                        {t("sent")}
                      </span>
                    ) : inv.send_error ? (
                      <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400" title={inv.send_error}>
                        <AlertTriangle className="size-3.5" />
                        {t("notSent")}
                      </span>
                    ) : inv.emailed_at ? null : (
                      <span className="text-muted-foreground">{inv.conversation_id || inv.customer_phone ? "" : t("noChat")}</span>
                    )}
                    <EmailMark sentAt={inv.emailed_at} to={inv.email_to} error={inv.email_error} />
                  </td>
                  <td className="px-3 py-2 text-right">
                    <div className="flex items-center justify-end gap-0.5">
                    <QuickChatButton
                      target={{ conversationId: inv.conversation_id, contactId: inv.contact_id, phone: inv.customer_phone, name: inv.customer_name }}
                      label={t("chatWith", { name: inv.customer_name })}
                    />
                    {busyId === inv.id ? (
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
                          <DropdownMenuItem onClick={() => window.open(`/api/invoices/${inv.id}`, "_blank", "noopener")}>
                            {t("openPdf")}
                          </DropdownMenuItem>
                          {canAct && inv.status !== "cancelled" && (
                            <DropdownMenuItem onClick={() => act(inv, "resend")}>
                              {inv.sent_at ? t("resend") : t("send")}
                            </DropdownMenuItem>
                          )}
                          {canAct && inv.status !== "cancelled" && (
                            <DropdownMenuItem onClick={() => setEmailInvoiceId(inv.id)}>{t("email")}</DropdownMenuItem>
                          )}
                          {canAct && inv.status === "unpaid" && (
                            <DropdownMenuItem onClick={() => startEdit(inv)}>{t("editInvoice")}</DropdownMenuItem>
                          )}
                          {canAct && inv.status === "unpaid" && (
                            <DropdownMenuItem onClick={() => act(inv, "mark_paid")}>{t("markPaid")}</DropdownMenuItem>
                          )}
                          {canAct && inv.status === "unpaid" && inv.due_date !== undefined && (
                            <>
                              <DropdownMenuItem onClick={() => collect(inv, "remind")}>{t("collect.remindNow")}</DropdownMenuItem>
                              <DropdownMenuItem onClick={() => collect(inv, "pay_link")}>{t("collect.copyLink")}</DropdownMenuItem>
                              <DropdownMenuItem onClick={() => changeDue(inv)}>{t("collect.changeDue")}</DropdownMenuItem>
                              {inv.paid_claim ? (
                                <DropdownMenuItem onClick={() => collect(inv, "clear_claim")}>{t("collect.clearClaim")}</DropdownMenuItem>
                              ) : inv.reminders_paused ? (
                                <DropdownMenuItem onClick={() => collect(inv, "resume_reminders")}>{t("collect.resume")}</DropdownMenuItem>
                              ) : (
                                <DropdownMenuItem onClick={() => collect(inv, "pause_reminders")}>{t("collect.pause")}</DropdownMenuItem>
                              )}
                            </>
                          )}
                          {inv.status === "paid" && (canAct || inv.receipt_number) && (
                            <DropdownMenuItem
                              onClick={() => {
                                window.open(`/api/invoices/${inv.id}/receipt`, "_blank", "noopener");
                                // The first open gives it a number; show it in the list.
                                if (!inv.receipt_number)
                                  setTimeout(() => {
                                    void fetch("/api/invoices", { cache: "no-store" })
                                      .then((r) => r.json())
                                      .then((d) => {
                                        const fresh = (d.invoices as Invoice[] | undefined)?.find((i) => i.id === inv.id);
                                        if (fresh) setInvoices((list) => (list ?? []).map((i) => (i.id === inv.id ? { ...i, ...fresh } : i)));
                                      })
                                      .catch(() => undefined);
                                  }, 4000);
                              }}
                            >
                              {t("receipt.open")}
                            </DropdownMenuItem>
                          )}
                          {canAct && inv.status === "paid" && (
                            <DropdownMenuItem onClick={() => void sendReceipt(inv)}>{t("receipt.send")}</DropdownMenuItem>
                          )}
                          {canAct && inv.status === "paid" && inv.contact_id && (
                            <DropdownMenuItem onClick={() => act(inv, "review")}>{t("askReview")}</DropdownMenuItem>
                          )}
                          {canAct && inv.status !== "cancelled" && (
                            <DropdownMenuItem className="text-destructive" onClick={() => act(inv, "cancel")}>
                              {t("cancelInvoice")}
                            </DropdownMenuItem>
                          )}
                          {isAdmin && inv.status === "cancelled" && (
                            <DropdownMenuItem className="text-destructive" onClick={() => remove(inv)}>
                              {t("deleteInvoice")}
                            </DropdownMenuItem>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <TallyExportDialog open={tallyOpen} onOpenChange={setTallyOpen} />
      <NewInvoiceDialog open={newOpen} onOpenChange={setNewOpen} onCreated={load} />
      <NewInvoiceDialog
        open={Boolean(editing)}
        onOpenChange={(o) => !o && setEditing(null)}
        editInvoiceId={editing?.id ?? null}
        prefill={editing?.prefill ?? null}
        onCreated={load}
      />
      <EmailDialog
        open={emailInvoiceId !== null}
        onOpenChange={(o) => !o && setEmailInvoiceId(null)}
        target={emailInvoiceId ? { invoiceId: emailInvoiceId } : null}
      />
    </div>
  );
}
