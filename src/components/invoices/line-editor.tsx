"use client";

import { useEffect, useRef, useState } from "react";
import { ImagePlus, Loader2, Plus, Trash2, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { UNIT_SUGGESTIONS, type CatalogItem } from "@/lib/catalog/catalog";
import type { InvoiceLineInput } from "@/lib/invoices/gst";
import { LINE_DESCRIPTION_MAX, LINE_IMAGE_BUCKET, LINE_IMAGE_FOLDER } from "@/lib/invoices/line-image";
import { uploadAccountMedia } from "@/lib/storage/upload-media";
import { createClient } from "@/lib/supabase/client";

const SELECT_CLASS =
  "h-9 w-full rounded-lg border border-input bg-transparent px-2 text-sm text-foreground outline-none focus-visible:border-ring dark:bg-input/30";
const RATES = ["0", "3", "5", "12", "18", "28", "40"];
const MAX_LINES = 50;

export interface FormLine {
  /** Keeps a row's own state with it when another row is removed. */
  key: number;
  name: string;
  hsnSac: string;
  quantity: string;
  price: string;
  gstRate: string;
  unit: string;
  discount: string;
  description: string;
  image: string;
  section: string;
}

let nextKey = 0;

export const blankLine = (rate = "18", hsnSac = ""): FormLine => ({
  key: ++nextKey,
  name: "",
  hsnSac,
  quantity: "1",
  price: "",
  gstRate: rate,
  unit: "",
  discount: "",
  description: "",
  image: "",
  section: "",
});

const rupeeText = (paise: number) => (paise / 100).toFixed(2).replace(/\.00$/, "");

export function lineFromInput(l: InvoiceLineInput): FormLine {
  return {
    ...blankLine(String(l.gstRate), l.hsnSac ?? ""),
    name: l.name,
    quantity: String(l.quantity),
    price: rupeeText(l.unitPrice),
    unit: l.unit ?? "",
    discount: l.discount ? String(l.discount) : "",
    description: l.description ?? "",
    image: l.image ?? "",
    section: l.section ?? "",
  };
}

export function lineToInput(l: FormLine, unitPrice: number, taxExtra: boolean, noGst: boolean): InvoiceLineInput {
  const discount = Number(l.discount);
  return {
    name: l.name,
    hsnSac: l.hsnSac,
    quantity: Number(l.quantity),
    unitPrice,
    gstRate: noGst ? 0 : Number(l.gstRate),
    description: l.description.trim() || undefined,
    unit: l.unit.trim() || undefined,
    discount: discount > 0 && discount < 100 ? discount : undefined,
    taxExtra: (taxExtra && !noGst) || undefined,
    image: l.image || undefined,
    section: l.section.trim() || undefined,
  };
}

/** A small JPEG, so the PDF stays light whatever was uploaded. */
async function shrinkPicture(source: Blob): Promise<File> {
  const bitmap = await createImageBitmap(source);
  const scale = Math.min(1, 600 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas");
  // JPEG has no see-through parts; they would turn black.
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.82));
  if (!blob) throw new Error("canvas");
  return new File([blob], "item.jpg", { type: "image/jpeg" });
}

/** The document gets its own copy, so changing the catalog later leaves it alone. */
async function storePicture(source: Blob): Promise<string> {
  const { path } = await uploadAccountMedia(LINE_IMAGE_BUCKET, await shrinkPicture(source), LINE_IMAGE_FOLDER);
  return path;
}

const pictureUrl = (path: string) => createClient().storage.from(LINE_IMAGE_BUCKET).getPublicUrl(path).data.publicUrl;

export function LineEditor({
  lines,
  onChange,
  noGst,
  taxExtra,
  defaultRate,
  defaultHsn,
  accountId,
}: {
  lines: FormLine[];
  onChange: React.Dispatch<React.SetStateAction<FormLine[]>>;
  noGst: boolean;
  taxExtra: boolean;
  defaultRate: string;
  defaultHsn: string;
  accountId: string | null;
}) {
  const t = useTranslations("Invoices");
  const [items, setItems] = useState<CatalogItem[]>([]);
  const [open, setOpen] = useState<number | null>(null);
  const [more, setMore] = useState<number[]>([]);
  const [busy, setBusy] = useState<number[]>([]);
  const fileInput = useRef<HTMLInputElement>(null);
  const pictureFor = useRef(0);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/catalog", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!cancelled && d?.items) setItems((d.items as CatalogItem[]).filter((i) => i.active));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [accountId]);

  const set = (key: number, patch: Partial<FormLine>) =>
    onChange((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  const addPicture = async (key: number, source: () => Promise<Blob>) => {
    setBusy((b) => [...b, key]);
    try {
      set(key, { image: await storePicture(await source()) });
    } catch {
      toast.error(t("new.pictureError"));
    } finally {
      setBusy((b) => b.filter((k) => k !== key));
    }
  };

  const pick = (key: number, item: CatalogItem) => {
    setOpen(null);
    const rate = noGst ? 0 : item.gstRate;
    // The catalog price is turned into the kind this document uses.
    let price = item.price;
    if (rate && item.priceIncludesGst && taxExtra) price = Math.round((price * 100) / (100 + rate));
    if (rate && !item.priceIncludesGst && !taxExtra) price = Math.round((price * (100 + rate)) / 100);
    set(key, {
      name: item.name.slice(0, 200),
      description: item.description.slice(0, LINE_DESCRIPTION_MAX),
      price: rupeeText(price),
      gstRate: String(item.gstRate),
      hsnSac: item.hsnSac ?? defaultHsn,
      unit: item.unit ?? "",
      image: "",
    });
    const photo = item.media.find((m) => m.type === "image");
    if (photo) {
      void addPicture(key, async () => {
        const res = await fetch(photo.url);
        if (!res.ok) throw new Error("picture");
        return res.blob();
      });
    }
  };

  const matches = (typed: string) => {
    const q = typed.trim().toLowerCase();
    return items.filter((i) => !q || i.name.toLowerCase().includes(q) || (i.sku ?? "").toLowerCase().includes(q)).slice(0, 8);
  };

  return (
    <div className="space-y-2">
      <input
        ref={fileInput}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void addPicture(pictureFor.current, async () => file);
        }}
      />
      <datalist id="ni-units">
        {UNIT_SUGGESTIONS.map((u) => (
          <option key={u} value={u} />
        ))}
      </datalist>
      {lines.map((l) => {
        const found = open === l.key ? matches(l.name) : [];
        // A saved description or heading shows without being asked for.
        const extra = more.includes(l.key) || Boolean(l.description || l.section);
        return (
          <div key={l.key} className="space-y-2 rounded-lg border border-border p-2">
            {extra && (
              <Input
                aria-label={t("new.section")}
                placeholder={t("new.section")}
                className="font-medium"
                maxLength={80}
                value={l.section}
                onChange={(e) => set(l.key, { section: e.target.value })}
              />
            )}
            <div className="flex items-start gap-2">
              <div className="relative shrink-0">
                <button
                  type="button"
                  aria-label={t("new.picture")}
                  title={t("new.picture")}
                  className="flex size-9 items-center justify-center overflow-hidden rounded-lg border border-dashed border-input text-muted-foreground"
                  onClick={() => {
                    pictureFor.current = l.key;
                    fileInput.current?.click();
                  }}
                >
                  {busy.includes(l.key) ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : l.image ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={pictureUrl(l.image)} alt="" className="size-full object-cover" />
                  ) : (
                    <ImagePlus className="size-4" />
                  )}
                </button>
                {l.image && (
                  <button
                    type="button"
                    aria-label={t("new.removePicture")}
                    className="absolute -right-1.5 -top-1.5 rounded-full border border-border bg-background p-0.5"
                    onClick={() => set(l.key, { image: "" })}
                  >
                    <X className="size-3" />
                  </button>
                )}
              </div>
              <div className="relative min-w-0 flex-1">
                <Input
                  aria-label={t("new.item")}
                  placeholder={items.length ? t("new.itemOrCatalog") : t("new.item")}
                  maxLength={200}
                  autoComplete="off"
                  value={l.name}
                  onFocus={() => setOpen(l.key)}
                  onBlur={() => setOpen((k) => (k === l.key ? null : k))}
                  onChange={(e) => {
                    setOpen(l.key);
                    set(l.key, { name: e.target.value });
                  }}
                />
                {found.length > 0 && (
                  <ul className="absolute inset-x-0 top-full z-20 mt-1 max-h-48 overflow-y-auto rounded-lg border border-border bg-popover p-1 shadow-md">
                    {found.map((item) => (
                      <li key={item.id}>
                        <button
                          type="button"
                          className="flex w-full justify-between gap-3 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted"
                          // Before the box loses focus and the list closes.
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => pick(l.key, item)}
                        >
                          <span className="min-w-0 truncate">{item.name}</span>
                          <span className="shrink-0 tabular-nums text-muted-foreground">₹{rupeeText(item.price)}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <Button
                variant="ghost"
                size="icon-sm"
                className="self-center"
                aria-label={t("new.removeLine")}
                disabled={lines.length === 1}
                onClick={() => onChange((ls) => ls.filter((x) => x.key !== l.key))}
              >
                <Trash2 className="size-4" />
              </Button>
            </div>
            <div className="grid grid-cols-6 gap-2">
              <label className="col-span-2 space-y-0.5 text-xs text-muted-foreground sm:col-span-1">
                {t("new.qty")}
                <Input inputMode="numeric" value={l.quantity} onChange={(e) => set(l.key, { quantity: e.target.value.replace(/\D/g, "") })} />
              </label>
              <label className="col-span-2 space-y-0.5 text-xs text-muted-foreground sm:col-span-1">
                {t("new.unit")}
                <Input list="ni-units" maxLength={20} value={l.unit} onChange={(e) => set(l.key, { unit: e.target.value })} />
              </label>
              <label className="col-span-2 space-y-0.5 text-xs text-muted-foreground sm:col-span-1">
                {t("new.price")}
                <Input inputMode="decimal" value={l.price} onChange={(e) => set(l.key, { price: e.target.value })} />
              </label>
              <label className="col-span-2 space-y-0.5 text-xs text-muted-foreground sm:col-span-1">
                {t("new.discount")}
                <Input
                  inputMode="decimal"
                  maxLength={5}
                  value={l.discount}
                  onChange={(e) => set(l.key, { discount: e.target.value.replace(/[^0-9.]/g, "") })}
                />
              </label>
              <label className="col-span-2 space-y-0.5 text-xs text-muted-foreground sm:col-span-1">
                GST
                <select
                  className={SELECT_CLASS}
                  value={noGst ? "0" : l.gstRate}
                  disabled={noGst}
                  onChange={(e) => set(l.key, { gstRate: e.target.value })}
                >
                  {(RATES.includes(l.gstRate) ? RATES : [...RATES, l.gstRate]).map((r) => (
                    <option key={r} value={r}>{r}%</option>
                  ))}
                </select>
              </label>
              <label className="col-span-2 space-y-0.5 text-xs text-muted-foreground sm:col-span-1">
                HSN/SAC
                <Input inputMode="numeric" maxLength={8} value={l.hsnSac} onChange={(e) => set(l.key, { hsnSac: e.target.value.replace(/\D/g, "") })} />
              </label>
            </div>
            {extra ? (
              <Textarea
                aria-label={t("new.description_line")}
                placeholder={t("new.description_line")}
                rows={3}
                maxLength={LINE_DESCRIPTION_MAX}
                value={l.description}
                onChange={(e) => set(l.key, { description: e.target.value })}
              />
            ) : (
              <button type="button" className="text-xs font-medium text-primary" onClick={() => setMore((m) => [...m, l.key])}>
                {t("new.addDescription")}
              </button>
            )}
          </div>
        );
      })}
      <Button variant="outline" size="sm" disabled={lines.length >= MAX_LINES} onClick={() => onChange((ls) => [...ls, blankLine(defaultRate, defaultHsn)])}>
        <Plus className="size-4" />
        {t("new.addLine")}
      </Button>
    </div>
  );
}
