"use client";

import { useEffect, useState } from "react";
import { Loader2, ReceiptText, Search } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { formatAmount } from "@/lib/invoices/gst";
import { cn } from "@/lib/utils";

interface InvoiceSummary {
  id: string;
  number: string;
  invoice_date: string;
  customer_name: string;
  customer_phone: string | null;
  total: number;
  status: "unpaid" | "paid" | "cancelled";
}

/**
 * "Send invoice" in the chat's + menu: pick an invoice already made and
 * send its PDF (and, when unpaid, the pay message) in this chat. This
 * customer's invoices come first; the search finds any other one, e.g.
 * an invoice made with a wrong number.
 */
export function InvoicePicker({
  open,
  onOpenChange,
  conversationId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  conversationId: string;
}) {
  const t = useTranslations("Inbox.invoicePicker");
  const [q, setQ] = useState("");
  const [list, setList] = useState<InvoiceSummary[] | null>(null);
  // No invoice for this customer: show the latest ones instead.
  const [recent, setRecent] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (!open) return;
    setSelected(null);
    setList(null);
    let cancelled = false;
    const timer = setTimeout(() => {
      const get = (params: URLSearchParams) =>
        fetch(`/api/invoices?${params}`, { cache: "no-store" })
          .then((r) => r.json())
          .then((d) => ((d.invoices ?? []) as InvoiceSummary[]).slice(0, 50));
      void (async () => {
        try {
          if (q.trim()) {
            const found = await get(new URLSearchParams({ q: q.trim() }));
            if (!cancelled) {
              setRecent(false);
              setList(found);
            }
            return;
          }
          const mine = await get(new URLSearchParams({ conversation: conversationId }));
          if (mine.length > 0) {
            if (!cancelled) {
              setRecent(false);
              setList(mine);
            }
            return;
          }
          const latest = await get(new URLSearchParams());
          if (!cancelled) {
            setRecent(latest.length > 0);
            setList(latest);
          }
        } catch {
          if (!cancelled) setList([]);
        }
      })();
    }, q ? 300 : 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [open, q, conversationId]);

  useEffect(() => {
    if (!open) setQ("");
  }, [open]);

  const send = async () => {
    if (!selected) return;
    setSending(true);
    try {
      const res = await fetch(`/api/invoices/${selected}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "resend", conversationId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? t("error"));
        return;
      }
      toast.success(t("sent", { number: data.invoice?.number ?? "" }));
      onOpenChange(false);
    } finally {
      setSending(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ReceiptText className="h-4 w-4 text-primary" />
            {t("title")}
          </DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>

        <div className="relative">
          <Search className="pointer-events-none absolute top-2.5 left-2.5 h-4 w-4 text-muted-foreground" />
          <Input className="pl-8" placeholder={t("search")} value={q} onChange={(e) => setQ(e.target.value)} />
        </div>

        {list === null ? (
          <div className="flex justify-center py-8">
            <Loader2 className="h-5 w-5 animate-spin text-primary" />
          </div>
        ) : list.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">{q ? t("noMatch") : t("none")}</p>
        ) : (
          <div className="max-h-72 space-y-1.5 overflow-y-auto">
            {recent && <p className="text-xs text-muted-foreground">{t("recent")}</p>}
            {list.map((inv) => (
              <button
                key={inv.id}
                type="button"
                onClick={() => setSelected(inv.id)}
                className={cn(
                  "flex w-full items-center justify-between gap-3 rounded-md border p-2.5 text-left text-sm transition-colors",
                  selected === inv.id ? "border-primary bg-primary/10" : "border-border hover:border-primary/40",
                )}
              >
                <span className="min-w-0">
                  <span className="block truncate font-medium text-foreground">{inv.number}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {inv.customer_name} · {inv.invoice_date}
                  </span>
                </span>
                <span className="shrink-0 text-right">
                  <span className="block font-medium text-foreground">{formatAmount(inv.total)}</span>
                  <span
                    className={cn(
                      "text-[10px] font-medium uppercase",
                      inv.status === "paid" ? "text-emerald-600" : "text-amber-600",
                    )}
                  >
                    {inv.status === "paid" ? t("paid") : t("unpaid")}
                  </span>
                </span>
              </button>
            ))}
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={sending}>
            {t("cancel")}
          </Button>
          <Button onClick={send} disabled={!selected || sending}>
            {sending && <Loader2 className="size-4 animate-spin" />}
            {t("send")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
