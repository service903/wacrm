"use client";

import { QuickChatButton } from "@/components/quick-chat/quick-chat";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, Download, FileText, Loader2, MoreHorizontal, Plus } from "lucide-react";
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
import { formatAmount } from "@/lib/invoices/gst";
import { cn } from "@/lib/utils";

import { NewInvoiceDialog } from "./new-invoice-dialog";
import { EmailDialog } from "@/components/email/email-dialog";
import { TallyExportDialog } from "./tally-export-dialog";

interface Invoice {
  id: string;
  number: string;
  invoice_date: string;
  doc_type: "tax_invoice" | "bill_of_supply";
  status: "unpaid" | "paid" | "cancelled";
  conversation_id: string | null;
  contact_id: string | null;
  customer_name: string;
  customer_phone: string | null;
  total: number;
  sent_at: string | null;
  send_error: string | null;
}

const STATUSES = ["all", "paid", "unpaid", "cancelled"] as const;

function fmtDate(iso: string): string {
  const [y, m, d] = iso.split("-");
  return `${d}-${m}-${y}`;
}

export function InvoicesManager() {
  const t = useTranslations("Invoices");
  const tGate = useTranslations("GatedButton");
  const canAct = useCan("send-messages");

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

  const act = async (inv: Invoice, action: "resend" | "cancel" | "mark_paid") => {
    if (action === "cancel" && !window.confirm(t("cancelConfirm", { number: inv.number }))) return;
    setBusyId(inv.id);
    try {
      const res = await fetch(`/api/invoices/${inv.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) toast.error(data.error ?? t("actionError"));
      else toast.success(t(`done.${action}`, { number: inv.number }));
      if (data.invoice) setInvoices((list) => (list ?? []).map((i) => (i.id === inv.id ? { ...i, ...data.invoice } : i)));
    } finally {
      setBusyId(null);
    }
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
                <tr key={inv.id} className="border-t border-border">
                  <td className="whitespace-nowrap px-3 py-2 font-medium text-foreground">
                    <a href={`/api/invoices/${inv.id}`} target="_blank" rel="noopener noreferrer" className="hover:underline">
                      {inv.number}
                    </a>
                    {inv.doc_type === "bill_of_supply" && (
                      <span className="ml-1 text-xs text-muted-foreground">({t("bos")})</span>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2">{fmtDate(inv.invoice_date)}</td>
                  <td className="px-3 py-2">
                    <div className="text-foreground">{inv.customer_name}</div>
                    {inv.customer_phone && <div className="text-xs text-muted-foreground">{inv.customer_phone}</div>}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-right">₹{formatAmount(inv.total)}</td>
                  <td className="px-3 py-2">{statusBadge(inv.status)}</td>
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
                    ) : (
                      <span className="text-muted-foreground">{inv.conversation_id ? "" : t("noChat")}</span>
                    )}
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
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onClick={() => window.open(`/api/invoices/${inv.id}`, "_blank", "noopener")}>
                            {t("openPdf")}
                          </DropdownMenuItem>
                          {canAct && inv.conversation_id && inv.status !== "cancelled" && (
                            <DropdownMenuItem onClick={() => act(inv, "resend")}>
                              {inv.sent_at ? t("resend") : t("send")}
                            </DropdownMenuItem>
                          )}
                          {canAct && inv.status !== "cancelled" && (
                            <DropdownMenuItem onClick={() => setEmailInvoiceId(inv.id)}>{t("email")}</DropdownMenuItem>
                          )}
                          {canAct && inv.status === "unpaid" && (
                            <DropdownMenuItem onClick={() => act(inv, "mark_paid")}>{t("markPaid")}</DropdownMenuItem>
                          )}
                          {canAct && inv.status !== "cancelled" && (
                            <DropdownMenuItem className="text-destructive" onClick={() => act(inv, "cancel")}>
                              {t("cancelInvoice")}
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
      <EmailDialog
        open={emailInvoiceId !== null}
        onOpenChange={(o) => !o && setEmailInvoiceId(null)}
        target={emailInvoiceId ? { invoiceId: emailInvoiceId } : null}
      />
    </div>
  );
}
