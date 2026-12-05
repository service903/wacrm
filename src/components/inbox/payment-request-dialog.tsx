"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { IndianRupee, Loader2, Plus, RefreshCw, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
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
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { customerPrice, type CatalogItem } from "@/lib/catalog/catalog";
import { ITEM_NAME_MAX, MAX_ITEMS, formatRupees, rupeesToPaise } from "@/lib/payments/whatsapp-pay";

interface ItemDraft {
  name: string;
  price: string;
  quantity: string;
  /** Set when picked from the catalog; cleared if the name or price is edited. */
  catalogItemId?: string;
}

interface PaymentRow {
  id: string;
  referenceId: string;
  description: string | null;
  amount: number;
  status: "pending" | "paid" | "failed" | "canceled";
  gateway: string;
  method: string | null;
  lastError: string | null;
  paidAt: string | null;
  createdAt: string;
}

const blankItem = (): ItemDraft => ({ name: "", price: "", quantity: "1" });

/**
 * Inbox > + > Request payment. Sends WhatsApp's "Review and pay"
 * message and lists this chat's earlier requests with their status.
 */
export function PaymentRequestDialog({
  open,
  onOpenChange,
  conversationId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  conversationId: string;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open && <PaymentRequestContent conversationId={conversationId} onOpenChange={onOpenChange} />}
    </Dialog>
  );
}

function PaymentRequestContent({
  conversationId,
  onOpenChange,
}: {
  conversationId: string;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations("PaymentRequest");
  const [items, setItems] = useState<ItemDraft[]>(() => [blankItem()]);
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const [history, setHistory] = useState<PaymentRow[] | null>(null);
  const [setupMissing, setSetupMissing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [catalog, setCatalog] = useState<CatalogItem[]>([]);

  const total = useMemo(
    () =>
      items.reduce((sum, it) => {
        const p = rupeesToPaise(it.price);
        const q = Number(it.quantity) || 0;
        return p ? sum + p * Math.max(0, Math.floor(q)) : sum;
      }, 0),
    [items],
  );

  const loadHistory = useCallback(async () => {
    const res = await fetch(`/api/payments?conversationId=${encodeURIComponent(conversationId)}`, {
      cache: "no-store",
    });
    const data = await res.json().catch(() => ({}));
    setHistory(res.ok ? (data.payments ?? []) : []);
  }, [conversationId]);

  useEffect(() => {
    let cancelled = false;
    void loadHistory();
    fetch("/api/payments/settings", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => !cancelled && setSetupMissing(!d.settings))
      .catch(() => undefined);
    fetch("/api/catalog", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : { items: [] }))
      .then((d) => !cancelled && setCatalog(((d.items ?? []) as CatalogItem[]).filter((i) => i.active)))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [loadHistory]);

  const update = (i: number, patch: Partial<ItemDraft>) =>
    setItems((prev) =>
      prev.map((it, idx) => {
        if (idx !== i) return it;
        const next = { ...it, ...patch };
        // A hand-edited name or price is no longer the catalog item.
        if (patch.name !== undefined || patch.price !== undefined) delete next.catalogItemId;
        return next;
      }),
    );

  const addFromCatalog = (id: string) => {
    const c = catalog.find((x) => x.id === id);
    if (!c) return;
    const paise = customerPrice(c);
    const line: ItemDraft = {
      name: c.name,
      price: paise % 100 === 0 ? String(paise / 100) : (paise / 100).toFixed(2),
      quantity: "1",
      catalogItemId: c.id,
    };
    setItems((prev) => {
      const filled = prev.filter((it) => it.name.trim() || it.price.trim());
      return [...filled, line].slice(0, MAX_ITEMS);
    });
  };

  const send = async () => {
    setSending(true);
    try {
      const res = await fetch("/api/payments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          conversationId,
          note,
          items: items.map((it) => ({
            name: it.name,
            price: it.price,
            quantity: Number(it.quantity) || 1,
            catalogItemId: it.catalogItemId,
          })),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? t("sendError"));
        return;
      }
      toast.success(t("sent"));
      onOpenChange(false);
    } finally {
      setSending(false);
    }
  };

  const act = async (id: string, action: "check" | "mark_paid" | "cancel") => {
    setBusyId(id);
    try {
      const res = await fetch("/api/payments", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, action }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) toast.error(data.error ?? t("actionError"));
      else if (action === "check") toast.success(data.payment?.status === "paid" ? t("isPaid") : t("stillPending"));
      await loadHistory();
    } finally {
      setBusyId(null);
    }
  };

  const canSend =
    !setupMissing &&
    total > 0 &&
    items.every((it) => (it.name.trim() === "" && it.price.trim() === "") || (it.name.trim() && rupeesToPaise(it.price)));

  return (
    <DialogContent className="sm:max-w-lg">
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2">
          <IndianRupee className="h-4 w-4 text-emerald-600" />
          {t("title")}
        </DialogTitle>
        <DialogDescription>{t("description")}</DialogDescription>
      </DialogHeader>

      {setupMissing ? (
        <p className="rounded-md border border-dashed border-border p-3 text-sm text-muted-foreground">
          {t("setupMissing")}{" "}
          <Link href="/settings?tab=payments" className="text-primary hover:underline">
            {t("openSettings")}
          </Link>
        </p>
      ) : (
        <div className="space-y-3">
          <div className="space-y-2">
            {items.map((it, i) => (
              <div key={i} className="grid grid-cols-[minmax(0,1fr)_6.5rem_3.5rem_2rem] items-end gap-2">
                <div className="space-y-1">
                  {i === 0 && <Label className="text-xs">{t("itemName")}</Label>}
                  <Input
                    value={it.name}
                    maxLength={ITEM_NAME_MAX}
                    placeholder={t("itemPlaceholder")}
                    onChange={(e) => update(i, { name: e.target.value })}
                  />
                </div>
                <div className="space-y-1">
                  {i === 0 && <Label className="text-xs">{t("price")}</Label>}
                  <Input
                    inputMode="decimal"
                    value={it.price}
                    placeholder="0"
                    onChange={(e) => update(i, { price: e.target.value })}
                  />
                </div>
                <div className="space-y-1">
                  {i === 0 && <Label className="text-xs">{t("qty")}</Label>}
                  <Input
                    inputMode="numeric"
                    value={it.quantity}
                    onChange={(e) => update(i, { quantity: e.target.value.replace(/\D/g, "").slice(0, 4) })}
                  />
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-9 w-8 p-0"
                  disabled={items.length === 1}
                  onClick={() => setItems((prev) => prev.filter((_, idx) => idx !== i))}
                  aria-label={t("removeItem")}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            ))}
            {items.length < MAX_ITEMS && (
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="sm" onClick={() => setItems((prev) => [...prev, blankItem()])}>
                  <Plus className="h-4 w-4" />
                  {t("addItem")}
                </Button>
                {catalog.length > 0 && (
                  <select
                    aria-label={t("fromCatalog")}
                    className="h-8 max-w-[14rem] rounded-lg border border-input bg-transparent px-2 text-sm text-foreground outline-none focus-visible:border-ring dark:bg-input/30"
                    value=""
                    onChange={(e) => addFromCatalog(e.target.value)}
                  >
                    <option value="">{t("fromCatalog")}</option>
                    {catalog.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} · {formatRupees(customerPrice(c))}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            )}
          </div>

          <div className="space-y-1">
            <Label className="text-xs">{t("noteLabel")}</Label>
            <Textarea
              value={note}
              rows={2}
              maxLength={900}
              placeholder={t("notePlaceholder")}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>

          <div className="flex items-center justify-between rounded-lg bg-muted/40 px-3 py-2">
            <span className="text-sm text-muted-foreground">{t("total")}</span>
            <span className="text-lg font-semibold tabular-nums text-foreground">{formatRupees(total || 0)}</span>
          </div>
        </div>
      )}

      {history && history.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("earlier")}</p>
          <ul className="max-h-48 divide-y divide-border overflow-y-auto rounded-lg border border-border">
            {history.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="font-medium tabular-nums text-foreground">{formatRupees(p.amount)}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {p.description} · {new Date(p.createdAt).toLocaleDateString()}
                  </p>
                  {p.status === "pending" && p.lastError && (
                    <p className="text-xs text-destructive">{t("lastAttemptFailed", { reason: p.lastError })}</p>
                  )}
                </div>
                <Badge
                  variant={p.status === "paid" ? "default" : p.status === "pending" ? "secondary" : "outline"}
                  className={p.status === "paid" ? "bg-emerald-600 text-white" : undefined}
                >
                  {t(`status_${p.status}`)}
                </Badge>
                {p.status === "pending" && (
                  <div className="flex gap-1">
                    {p.gateway === "upi" ? (
                      <Button size="sm" variant="outline" disabled={busyId !== null} onClick={() => void act(p.id, "mark_paid")}>
                        {t("markPaid")}
                      </Button>
                    ) : (
                      <Button size="sm" variant="outline" disabled={busyId !== null} onClick={() => void act(p.id, "check")}>
                        {busyId === p.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
                        {t("check")}
                      </Button>
                    )}
                    <Button size="sm" variant="ghost" disabled={busyId !== null} onClick={() => void act(p.id, "cancel")}>
                      {t("cancel")}
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      <DialogFooter>
        <Button variant="outline" onClick={() => onOpenChange(false)}>
          {t("close")}
        </Button>
        <Button onClick={() => void send()} disabled={!canSend || sending}>
          {sending && <Loader2 className="h-4 w-4 animate-spin" />}
          {t("send", { amount: formatRupees(total || 0) })}
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}
