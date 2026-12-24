"use client";

import { useEffect, useState } from "react";
import { FileSignature, Loader2, ReceiptText, Search } from "lucide-react";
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
import { sendDocumentChecked } from "@/components/send-preview/confirm-send-dialog";
import { cn } from "@/lib/utils";

interface DocumentSummary {
  id: string;
  number: string;
  invoice_date?: string;
  quote_date?: string;
  customer_name: string;
  customer_phone: string | null;
  total: number;
  status: string;
}

/**
 * "Send invoice" and "Send quotation" in the chat's + menu: pick one
 * already made and send it in this chat. This customer's come first; the
 * search finds any other one, e.g. one made with a wrong number. Only
 * quotations that are open and not expired are listed, as only those can
 * be sent.
 */
export function DocumentPicker({
  kind,
  open,
  onOpenChange,
  conversationId,
}: {
  kind: "invoice" | "quotation";
  open: boolean;
  onOpenChange: (open: boolean) => void;
  conversationId: string;
}) {
  const quote = kind === "quotation";
  const t = useTranslations(quote ? "Inbox.quotationPicker" : "Inbox.invoicePicker");
  const [q, setQ] = useState("");
  const [list, setList] = useState<DocumentSummary[] | null>(null);
  // None for this customer: show the latest ones instead.
  const [recent, setRecent] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (!open) return;
    setSelected(null);
    setList(null);
    let cancelled = false;
    const timer = setTimeout(() => {
      const get = (params: URLSearchParams) => {
        if (quote) params.set("status", "open");
        return fetch(`/api/${quote ? "quotations" : "invoices"}?${params}`, { cache: "no-store" })
          .then((r) => r.json())
          .then((d) => ((quote ? d.quotations : d.invoices) ?? []) as DocumentSummary[])
          .then((l) => l.slice(0, 50));
      };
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
  }, [open, q, conversationId, quote]);

  useEffect(() => {
    if (!open) setQ("");
  }, [open]);

  const send = async () => {
    if (!selected) return;
    setSending(true);
    try {
      const result = await sendDocumentChecked(kind, selected, { conversationId });
      if (!result) return;
      const { data } = result;
      if (!result.ok) {
        toast.error(data.error ?? t("error"));
        return;
      }
      toast.success(t("sent", { number: (quote ? data.quotation : data.invoice)?.number ?? "" }));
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
            {quote ? <FileSignature className="h-4 w-4 text-primary" /> : <ReceiptText className="h-4 w-4 text-primary" />}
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
                    {inv.customer_name} · {quote ? inv.quote_date : inv.invoice_date}
                  </span>
                </span>
                <span className="shrink-0 text-right">
                  <span className="block font-medium text-foreground">{formatAmount(inv.total)}</span>
                  {!quote && (
                    <span
                      className={cn(
                        "text-xs font-medium uppercase",
                        inv.status === "paid" ? "text-emerald-600" : "text-amber-600",
                      )}
                    >
                      {inv.status === "paid" ? t("paid") : t("unpaid")}
                    </span>
                  )}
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
