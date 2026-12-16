"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Check, Loader2, Package, Video } from "lucide-react";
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
import { SearchInput } from "@/components/ui/search-input";
import { Switch } from "@/components/ui/switch";
import { isInStock, itemCardBody, itemCardFooter, priceLabel, type CatalogCategory, type CatalogItem } from "@/lib/catalog/catalog";
import { confirmSend } from "@/components/send-preview/confirm-send-dialog";
import { cn } from "@/lib/utils";

/** Matches SEND_MAX_ITEMS in lib/catalog/send.ts. */
const MAX_PICK = 10;

/**
 * Inbox > + > Send from catalog. Each picked item goes to the customer
 * as its own message with the cover photo or video, price, and "Buy
 * now" / "Ask a question" buttons.
 */
export function CatalogPicker({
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
      {open && <PickerContent conversationId={conversationId} onOpenChange={onOpenChange} />}
    </Dialog>
  );
}

function PickerContent({
  conversationId,
  onOpenChange,
}: {
  conversationId: string;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations("CatalogPicker");
  const tc = useTranslations("SendCheck");
  const [items, setItems] = useState<CatalogItem[] | null>(null);
  const [categories, setCategories] = useState<CatalogCategory[]>([]);
  const [paymentsReady, setPaymentsReady] = useState(true);
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [withGallery, setWithGallery] = useState(false);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/catalog", { cache: "no-store" })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (!res.ok) {
          toast.error(data.error ?? t("loadError"));
          setItems([]);
          return;
        }
        setItems(((data.items ?? []) as CatalogItem[]).filter((i) => i.active));
        setCategories(data.categories ?? []);
        setPaymentsReady(data.paymentsReady !== false);
      })
      .catch(() => !cancelled && setItems([]));
    return () => {
      cancelled = true;
    };
  }, [t]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!items) return [];
    if (!q) return items;
    return items.filter((i) => [i.name, i.description, i.sku ?? ""].some((s) => s.toLowerCase().includes(q)));
  }, [items, query]);

  const toggle = (id: string) => {
    setPicked((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= MAX_PICK) {
        toast.error(t("max", { max: MAX_PICK }));
        return prev;
      }
      return [...prev, id];
    });
  };

  const send = async () => {
    const chosen = (items ?? []).filter((i) => picked.includes(i.id));
    const ok = await confirmSend({
      title: tc("catalogTitle", { count: chosen.length }),
      recipient: { name: null, whatsapp: null, email: null },
      parts: chosen.map((item) => {
        const footer = itemCardFooter(item);
        return {
          channel: "whatsapp" as const,
          kind: "buttons" as const,
          text: footer ? `${itemCardBody(item)}\n\n${footer}` : itemCardBody(item),
          buttons: [...(isInStock(item) ? ["Buy now"] : []), "Ask a question"],
          ...(item.media[0] ? { fileName: item.media[0].type === "video" ? tc("withVideo") : tc("withPhoto") } : {}),
        };
      }),
      notes: [tc("buyNowNote"), ...(withGallery ? [tc("galleryNote")] : [])],
    });
    if (!ok) return;
    setSending(true);
    try {
      const res = await fetch("/api/catalog/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conversationId, itemIds: picked, withGallery }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? t("sendError"));
        return;
      }
      toast.success(t("sent", { count: data.sent ?? picked.length }));
      onOpenChange(false);
    } finally {
      setSending(false);
    }
  };

  const categoryName = (id: string | null) => categories.find((c) => c.id === id)?.name;

  return (
    <DialogContent className="flex max-h-[90vh] flex-col sm:max-w-lg">
      <DialogHeader>
        <DialogTitle>{t("title")}</DialogTitle>
        <DialogDescription>{t("description")}</DialogDescription>
      </DialogHeader>

      {items === null ? (
        <div className="flex justify-center py-10">
          <Loader2 className="h-5 w-5 animate-spin text-primary" />
        </div>
      ) : items.length === 0 ? (
        <div className="py-8 text-center text-sm text-muted-foreground">
          <Package className="mx-auto mb-2 h-7 w-7" />
          {t("empty")}{" "}
          <Link href="/catalog" className="font-medium text-primary hover:underline">
            {t("openCatalog")}
          </Link>
        </div>
      ) : (
        <>
          <SearchInput value={query} onChange={setQuery} placeholder={t("search")} />
          <ul className="-mx-1 min-h-0 flex-1 space-y-1 overflow-y-auto px-1">
            {visible.map((item) => {
              const on = picked.includes(item.id);
              const cover = item.media[0];
              const cat = categoryName(item.categoryId);
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => toggle(item.id)}
                    className={cn(
                      "flex w-full items-center gap-3 rounded-lg border p-2 text-left",
                      on ? "border-primary bg-primary/5" : "border-border hover:bg-muted/50",
                    )}
                  >
                    <div className="relative h-12 w-12 shrink-0 overflow-hidden rounded-md bg-muted">
                      {cover ? (
                        cover.type === "video" ? (
                          <>
                            <video src={cover.url} className="h-full w-full object-cover" muted playsInline preload="metadata" />
                            <Video className="absolute left-1 top-1 h-3.5 w-3.5 text-white drop-shadow" />
                          </>
                        ) : (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={cover.url} alt="" className="h-full w-full object-cover" loading="lazy" />
                        )
                      ) : (
                        <Package className="m-3 h-6 w-6 text-muted-foreground/60" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-foreground">{item.name}</p>
                      <p className="truncate text-xs text-muted-foreground">
                        {priceLabel(item)}
                        {cat ? ` · ${cat}` : ""}
                        {!isInStock(item) ? ` · ${t("outOfStock")}` : ""}
                      </p>
                    </div>
                    <span
                      className={cn(
                        "flex h-5 w-5 shrink-0 items-center justify-center rounded border",
                        on ? "border-primary bg-primary text-primary-foreground" : "border-border",
                      )}
                    >
                      {on && <Check className="h-3.5 w-3.5" />}
                    </span>
                  </button>
                </li>
              );
            })}
            {visible.length === 0 && <li className="py-6 text-center text-sm text-muted-foreground">{t("noMatches")}</li>}
          </ul>

          <label className="flex items-start justify-between gap-4">
            <span>
              <span className="block text-sm font-medium text-foreground">{t("withGallery")}</span>
              <span className="block text-xs text-muted-foreground">{t("withGalleryHint")}</span>
            </span>
            <Switch checked={withGallery} onCheckedChange={setWithGallery} />
          </label>
          {!paymentsReady && <p className="text-xs text-amber-600">{t("noPayments")}</p>}
        </>
      )}

      <DialogFooter>
        <Button variant="outline" onClick={() => onOpenChange(false)} disabled={sending}>
          {t("cancel")}
        </Button>
        <Button onClick={() => void send()} disabled={sending || picked.length === 0}>
          {sending && <Loader2 className="h-4 w-4 animate-spin" />}
          {t("send", { count: picked.length })}
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}
