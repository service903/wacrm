"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ImagePlus, Loader2, Star, Trash2, Video } from "lucide-react";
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
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  CATALOG_NAME_MAX,
  DESCRIPTION_MAX,
  GST_RATES,
  MEDIA_MAX,
  SKU_MAX,
  UNIT_MAX,
  UNIT_SUGGESTIONS,
  formatGstRate,
  gstBreakup,
  type CatalogCategory,
  type CatalogItem,
  type CatalogMedia,
  type ItemKind,
} from "@/lib/catalog/catalog";
import { formatRupees, rupeesToPaise } from "@/lib/payments/whatsapp-pay";
import {
  MEDIA_MAX_BYTES_BY_KIND,
  deleteAccountMedia,
  uploadAccountMedia,
} from "@/lib/storage/upload-media";

const BUCKET = "chat-media";
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
const VIDEO_TYPES = ["video/mp4", "video/3gpp"];

export const selectClass =
  "h-9 w-full rounded-lg border border-input bg-transparent px-2 text-sm text-foreground outline-none focus-visible:border-ring dark:bg-input/30";

interface Draft {
  kind: ItemKind;
  name: string;
  description: string;
  categoryId: string;
  price: string;
  mrp: string;
  unit: string;
  priceIncludesGst: boolean;
  gstRate: number;
  hsnSac: string;
  sku: string;
  stock: string;
  active: boolean;
  media: CatalogMedia[];
}

function paiseToInput(p: number | null): string {
  if (p === null) return "";
  return p % 100 === 0 ? String(p / 100) : (p / 100).toFixed(2);
}

function toDraft(item: CatalogItem | null, categoryId: string): Draft {
  if (!item) {
    return {
      kind: "product",
      name: "",
      description: "",
      categoryId,
      price: "",
      mrp: "",
      unit: "",
      priceIncludesGst: true,
      gstRate: 18,
      hsnSac: "",
      sku: "",
      stock: "",
      active: true,
      media: [],
    };
  }
  return {
    kind: item.kind,
    name: item.name,
    description: item.description,
    categoryId: item.categoryId ?? "",
    price: paiseToInput(item.price),
    mrp: paiseToInput(item.mrp),
    unit: item.unit ?? "",
    priceIncludesGst: item.priceIncludesGst,
    gstRate: item.gstRate,
    hsnSac: item.hsnSac ?? "",
    sku: item.sku ?? "",
    stock: item.stock === null ? "" : String(item.stock),
    active: item.active,
    media: item.media,
  };
}

/**
 * Add or edit one catalog item. Photos and videos upload as soon as
 * they are picked; ones uploaded here but never saved are deleted
 * again when the dialog is cancelled.
 */
export function ItemEditor({
  open,
  item,
  categories,
  defaultCategoryId,
  onOpenChange,
  onSaved,
}: {
  open: boolean;
  item: CatalogItem | null;
  categories: CatalogCategory[];
  defaultCategoryId: string;
  onOpenChange: (open: boolean) => void;
  onSaved: (item: CatalogItem) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange} disablePointerDismissal>
      {open && (
        <EditorContent
          item={item}
          categories={categories}
          defaultCategoryId={defaultCategoryId}
          onOpenChange={onOpenChange}
          onSaved={onSaved}
        />
      )}
    </Dialog>
  );
}

function EditorContent({
  item,
  categories,
  defaultCategoryId,
  onOpenChange,
  onSaved,
}: {
  item: CatalogItem | null;
  categories: CatalogCategory[];
  defaultCategoryId: string;
  onOpenChange: (open: boolean) => void;
  onSaved: (item: CatalogItem) => void;
}) {
  const t = useTranslations("Catalog");
  const [draft, setDraft] = useState<Draft>(() => toDraft(item, defaultCategoryId));
  const [uploading, setUploading] = useState(0);
  const [saving, setSaving] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  // Uploaded in this dialog and not saved yet.
  const fresh = useRef(new Set<string>());

  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));

  // However the dialog closes (Cancel, the X, Escape), uploads that were
  // never saved are deleted. Saving empties the set first.
  useEffect(() => {
    const pending = fresh.current;
    return () => {
      for (const path of pending) void deleteAccountMedia(BUCKET, path).catch(() => undefined);
      pending.clear();
    };
  }, []);

  const pricePaise = rupeesToPaise(draft.price);
  const preview = useMemo(() => {
    if (!pricePaise) return null;
    return gstBreakup(pricePaise, draft.gstRate, draft.priceIncludesGst);
  }, [pricePaise, draft.gstRate, draft.priceIncludesGst]);

  const pickFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const room = MEDIA_MAX - draft.media.length;
    const list = Array.from(files).slice(0, Math.max(0, room));
    if (files.length > room) toast.error(t("editor.mediaLimit", { max: MEDIA_MAX }));
    for (const file of list) {
      const isImage = IMAGE_TYPES.includes(file.type);
      const isVideo = VIDEO_TYPES.includes(file.type);
      if (!isImage && !isVideo) {
        toast.error(t("editor.mediaType", { name: file.name }));
        continue;
      }
      const max = isImage ? MEDIA_MAX_BYTES_BY_KIND.image : MEDIA_MAX_BYTES_BY_KIND.video;
      if (file.size > max) {
        toast.error(t("editor.mediaSize", { name: file.name, max: Math.round(max / 1024 / 1024) }));
        continue;
      }
      setUploading((n) => n + 1);
      try {
        const { publicUrl, path } = await uploadAccountMedia(BUCKET, file, "catalog");
        fresh.current.add(path);
        setDraft((d) => ({
          ...d,
          media: [...d.media, { type: isImage ? ("image" as const) : ("video" as const), url: publicUrl, path }].slice(0, MEDIA_MAX),
        }));
      } catch (err) {
        toast.error(err instanceof Error ? err.message : t("editor.uploadError"));
      } finally {
        setUploading((n) => n - 1);
      }
    }
  };

  const removeMedia = (path: string) => {
    set({ media: draft.media.filter((m) => m.path !== path) });
    if (fresh.current.has(path)) {
      fresh.current.delete(path);
      void deleteAccountMedia(BUCKET, path).catch(() => undefined);
    }
  };

  const makeCover = (path: string) => {
    const m = draft.media.find((x) => x.path === path);
    if (!m) return;
    set({ media: [m, ...draft.media.filter((x) => x.path !== path)] });
  };

  const cancel = () => onOpenChange(false);

  const save = async () => {
    setSaving(true);
    try {
      const res = await fetch(item ? `/api/catalog/${item.id}` : "/api/catalog", {
        method: item ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...draft,
          categoryId: draft.categoryId || null,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.item) {
        toast.error(data.error ?? t("editor.saveError"));
        return;
      }
      fresh.current.clear();
      toast.success(t("editor.saved"));
      onSaved(data.item as CatalogItem);
      onOpenChange(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
      <DialogHeader>
        <DialogTitle>{item ? t("editor.editTitle") : t("editor.newTitle")}</DialogTitle>
        <DialogDescription>{t("editor.description")}</DialogDescription>
      </DialogHeader>

      <div className="space-y-5">
        {/* Product or service */}
        <div className="flex gap-2">
          {(["product", "service"] as const).map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => set({ kind: k })}
              className={
                draft.kind === k
                  ? "rounded-md border border-primary bg-primary/10 px-3 py-1.5 text-sm font-medium text-primary"
                  : "rounded-md border border-border px-3 py-1.5 text-sm text-muted-foreground hover:text-foreground"
              }
            >
              {t(`kind.${k}`)}
            </button>
          ))}
        </div>

        {/* Photos and videos */}
        <div className="space-y-2">
          <Label className="text-xs">{t("editor.media", { max: MEDIA_MAX })}</Label>
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
            {draft.media.map((m, i) => (
              <div key={m.path} className="group relative aspect-square overflow-hidden rounded-lg border border-border bg-muted">
                {m.type === "video" ? (
                  <video src={m.url} className="h-full w-full object-cover" muted playsInline preload="metadata" />
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={m.url} alt="" className="h-full w-full object-cover" />
                )}
                {m.type === "video" && (
                  <Video className="absolute left-1.5 top-1.5 h-4 w-4 text-white drop-shadow" />
                )}
                {i === 0 && (
                  <span className="absolute bottom-1 left-1 rounded bg-primary px-1.5 py-0.5 text-[10px] font-semibold text-primary-foreground">
                    {t("editor.cover")}
                  </span>
                )}
                <div className="absolute right-1 top-1 flex gap-1">
                  {i > 0 && (
                    <button
                      type="button"
                      title={t("editor.makeCover")}
                      aria-label={t("editor.makeCover")}
                      onClick={() => makeCover(m.path)}
                      className="rounded bg-black/60 p-1 text-white hover:bg-black/80"
                    >
                      <Star className="h-3.5 w-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    title={t("editor.remove")}
                    aria-label={t("editor.remove")}
                    onClick={() => removeMedia(m.path)}
                    className="rounded bg-black/60 p-1 text-white hover:bg-black/80"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
            {draft.media.length < MEDIA_MAX && (
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                disabled={uploading > 0}
                className="flex aspect-square flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-border text-xs text-muted-foreground hover:border-primary hover:text-primary disabled:opacity-60"
              >
                {uploading > 0 ? <Loader2 className="h-5 w-5 animate-spin" /> : <ImagePlus className="h-5 w-5" />}
                {uploading > 0 ? t("editor.uploading") : t("editor.addMedia")}
              </button>
            )}
          </div>
          <input
            ref={fileRef}
            type="file"
            multiple
            accept={[...IMAGE_TYPES, ...VIDEO_TYPES].join(",")}
            className="hidden"
            onChange={(e) => {
              void pickFiles(e.target.files);
              e.target.value = "";
            }}
          />
          <p className="text-xs text-muted-foreground">{t("editor.mediaHint")}</p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="cat-name" className="text-xs">{t("editor.name")}</Label>
            <Input
              id="cat-name"
              value={draft.name}
              maxLength={CATALOG_NAME_MAX}
              placeholder={draft.kind === "service" ? t("editor.namePlaceholderService") : t("editor.namePlaceholderProduct")}
              onChange={(e) => set({ name: e.target.value })}
            />
          </div>

          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="cat-desc" className="text-xs">{t("editor.descriptionLabel")}</Label>
            <Textarea
              id="cat-desc"
              rows={3}
              value={draft.description}
              maxLength={DESCRIPTION_MAX}
              onChange={(e) => set({ description: e.target.value })}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="cat-category" className="text-xs">{t("editor.category")}</Label>
            <select
              id="cat-category"
              className={selectClass}
              value={draft.categoryId}
              onChange={(e) => set({ categoryId: e.target.value })}
            >
              <option value="">{t("noCategory")}</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="cat-unit" className="text-xs">{t("editor.unit")}</Label>
            <Input
              id="cat-unit"
              list="cat-units"
              value={draft.unit}
              maxLength={UNIT_MAX}
              placeholder={t("editor.unitPlaceholder")}
              onChange={(e) => set({ unit: e.target.value })}
            />
            <datalist id="cat-units">
              {UNIT_SUGGESTIONS.map((u) => <option key={u} value={u} />)}
            </datalist>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="cat-price" className="text-xs">{t("editor.price")}</Label>
            <Input
              id="cat-price"
              inputMode="decimal"
              value={draft.price}
              placeholder={t("editor.pricePlaceholder")}
              onChange={(e) => set({ price: e.target.value })}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="cat-mrp" className="text-xs">{t("editor.mrp")}</Label>
            <Input
              id="cat-mrp"
              inputMode="decimal"
              value={draft.mrp}
              placeholder={t("editor.optional")}
              onChange={(e) => set({ mrp: e.target.value })}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="cat-gst" className="text-xs">{t("editor.gstRate")}</Label>
            <select
              id="cat-gst"
              className={selectClass}
              value={String(draft.gstRate)}
              onChange={(e) => set({ gstRate: Number(e.target.value) })}
            >
              {GST_RATES.map((r) => (
                <option key={r} value={String(r)}>
                  {r === 0 ? t("editor.gstNone") : formatGstRate(r)}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="cat-hsn" className="text-xs">
              {draft.kind === "service" ? t("editor.sac") : t("editor.hsn")}
            </Label>
            <Input
              id="cat-hsn"
              inputMode="numeric"
              value={draft.hsnSac}
              maxLength={8}
              placeholder={t("editor.optional")}
              onChange={(e) => set({ hsnSac: e.target.value.replace(/\D/g, "") })}
            />
          </div>

          {draft.gstRate > 0 && (
            <label className="flex items-start justify-between gap-4 sm:col-span-2">
              <span>
                <span className="block text-sm font-medium text-foreground">{t("editor.includesGst")}</span>
                <span className="block text-xs text-muted-foreground">
                  {preview
                    ? t("editor.gstPreview", {
                        taxable: formatRupees(preview.taxable),
                        gst: formatRupees(preview.gst),
                        total: formatRupees(preview.total),
                      })
                    : t("editor.includesGstHint")}
                </span>
              </span>
              <Switch
                checked={draft.priceIncludesGst}
                onCheckedChange={(v) => set({ priceIncludesGst: v })}
              />
            </label>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="cat-sku" className="text-xs">{t("editor.sku")}</Label>
            <Input
              id="cat-sku"
              value={draft.sku}
              maxLength={SKU_MAX}
              placeholder={t("editor.optional")}
              onChange={(e) => set({ sku: e.target.value })}
            />
          </div>

          {draft.kind === "product" && (
            <div className="space-y-1.5">
              <Label htmlFor="cat-stock" className="text-xs">{t("editor.stock")}</Label>
              <Input
                id="cat-stock"
                inputMode="numeric"
                value={draft.stock}
                placeholder={t("editor.stockPlaceholder")}
                onChange={(e) => set({ stock: e.target.value.replace(/\D/g, "") })}
              />
            </div>
          )}

          <label className="flex items-start justify-between gap-4 sm:col-span-2">
            <span>
              <span className="block text-sm font-medium text-foreground">{t("editor.active")}</span>
              <span className="block text-xs text-muted-foreground">{t("editor.activeHint")}</span>
            </span>
            <Switch checked={draft.active} onCheckedChange={(v) => set({ active: v })} />
          </label>
        </div>
      </div>

      <DialogFooter>
        <Button variant="outline" onClick={cancel} disabled={saving}>
          {t("cancel")}
        </Button>
        <Button onClick={() => void save()} disabled={saving || uploading > 0 || !draft.name.trim() || !pricePaise}>
          {saving && <Loader2 className="h-4 w-4 animate-spin" />}
          {t("editor.save")}
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}
