"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowDown,
  ArrowUp,
  Eye,
  EyeOff,
  Loader2,
  Package,
  Pencil,
  Plus,
  Settings2,
  Tags,
  Trash2,
  Video,
} from "lucide-react";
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
import { GatedButton } from "@/components/ui/gated-button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SearchInput } from "@/components/ui/search-input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useCan } from "@/hooks/use-can";
import {
  CATEGORY_NAME_MAX,
  INTRO_MAX,
  discountPercent,
  formatGstRate,
  isInStock,
  priceLabel,
  type CatalogCategory,
  type CatalogItem,
  type CatalogSettings,
} from "@/lib/catalog/catalog";
import { formatRupees } from "@/lib/payments/whatsapp-pay";
import { cn } from "@/lib/utils";

import { ItemEditor } from "./item-editor";

const ALL = "__all__";
const NONE = "__none__";

export function CatalogManager() {
  const t = useTranslations("Catalog");
  const tGate = useTranslations("GatedButton");
  const canEdit = useCan("edit-settings");

  const [items, setItems] = useState<CatalogItem[] | null>(null);
  const [categories, setCategories] = useState<CatalogCategory[]>([]);
  const [settings, setSettings] = useState<CatalogSettings | null>(null);
  const [paymentsReady, setPaymentsReady] = useState(true);
  const [filter, setFilter] = useState<string>(ALL);
  const [query, setQuery] = useState("");
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<CatalogItem | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<CatalogItem | null>(null);
  const [categoriesOpen, setCategoriesOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch("/api/catalog", { cache: "no-store" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error(data.error ?? t("loadError"));
      setItems([]);
      return;
    }
    setItems(data.items ?? []);
    setCategories(data.categories ?? []);
    setSettings(data.settings ?? null);
    setPaymentsReady(data.paymentsReady !== false);
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (items ?? []).filter((i) => {
      if (filter === NONE && i.categoryId && categories.some((c) => c.id === i.categoryId)) return false;
      if (filter !== ALL && filter !== NONE && i.categoryId !== filter) return false;
      if (!q) return true;
      return [i.name, i.description, i.sku ?? "", i.hsnSac ?? ""].some((s) => s.toLowerCase().includes(q));
    });
  }, [items, filter, query, categories]);

  const categoryName = (id: string | null) => categories.find((c) => c.id === id)?.name ?? null;

  const openNew = () => {
    setEditing(null);
    setEditorOpen(true);
  };

  const onSaved = (saved: CatalogItem) => {
    setItems((prev) => {
      const list = prev ?? [];
      return list.some((i) => i.id === saved.id)
        ? list.map((i) => (i.id === saved.id ? saved : i))
        : [...list, saved];
    });
  };

  const toggleActive = async (item: CatalogItem) => {
    const res = await fetch(`/api/catalog/${item.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ active: !item.active }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.item) {
      toast.error(data.error ?? t("editor.saveError"));
      return;
    }
    onSaved(data.item);
    toast.success(item.active ? t("hidden") : t("shown"));
  };

  const move = async (item: CatalogItem, dir: -1 | 1) => {
    if (!items) return;
    const idx = items.findIndex((i) => i.id === item.id);
    const target = idx + dir;
    if (idx < 0 || target < 0 || target >= items.length) return;
    const next = [...items];
    [next[idx], next[target]] = [next[target], next[idx]];
    setItems(next);
    const res = await fetch("/api/catalog", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ order: next.map((i) => i.id) }),
    });
    if (!res.ok) {
      toast.error(t("orderError"));
      void load();
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/catalog/${deleteTarget.id}`, { method: "DELETE" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? t("deleteError"));
        return;
      }
      setItems((prev) => (prev ?? []).filter((i) => i.id !== deleteTarget.id));
      setDeleteTarget(null);
      toast.success(t("deleted"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold text-foreground">{t("title")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t("subtitle")}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canEdit && (
            <>
              <Button variant="outline" onClick={() => setCategoriesOpen(true)}>
                <Tags className="h-4 w-4" />
                {t("categories")}
              </Button>
              <Button variant="outline" onClick={() => setSettingsOpen(true)}>
                <Settings2 className="h-4 w-4" />
                {t("browse.button")}
              </Button>
            </>
          )}
          <GatedButton canAct={canEdit} gateReason={tGate("reasons.editCatalog")} onClick={openNew}>
            <Plus className="h-4 w-4" />
            {t("addItem")}
          </GatedButton>
        </div>
      </div>

      {!paymentsReady && (
        <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-700 dark:text-amber-400">
          {t("paymentsMissing")}{" "}
          <Link href="/settings?tab=payments" className="font-medium underline">
            {t("paymentsLink")}
          </Link>
        </div>
      )}

      {items !== null && items.length > 0 && (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <SearchInput
            value={query}
            onChange={setQuery}
            placeholder={t("search")}
            className="sm:max-w-xs"
          />
          <div className="flex flex-wrap gap-1.5">
            {[{ id: ALL, name: t("all") }, ...categories, { id: NONE, name: t("noCategory") }].map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setFilter(c.id)}
                className={cn(
                  "rounded-full border px-3 py-1 text-xs",
                  filter === c.id
                    ? "border-primary bg-primary/10 font-medium text-primary"
                    : "border-border text-muted-foreground hover:text-foreground",
                )}
              >
                {c.name}
              </button>
            ))}
          </div>
        </div>
      )}

      {items === null ? (
        <div className="flex justify-center py-16">
          <Loader2 className="h-6 w-6 animate-spin text-primary" />
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border p-10 text-center">
          <Package className="mx-auto h-8 w-8 text-muted-foreground" />
          <p className="mt-3 font-medium text-foreground">{t("emptyTitle")}</p>
          <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">{t("emptyBody")}</p>
          {canEdit && (
            <Button className="mt-4" onClick={openNew}>
              <Plus className="h-4 w-4" />
              {t("addItem")}
            </Button>
          )}
        </div>
      ) : visible.length === 0 ? (
        <p className="py-10 text-center text-sm text-muted-foreground">{t("noMatches")}</p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {visible.map((item) => {
            const cover = item.media[0];
            const pct = discountPercent(item);
            const cat = categoryName(item.categoryId);
            const index = items.findIndex((i) => i.id === item.id);
            return (
              <div
                key={item.id}
                className={cn(
                  "flex flex-col overflow-hidden rounded-xl border border-border bg-card",
                  !item.active && "opacity-60",
                )}
              >
                <div className="relative aspect-[4/3] bg-muted">
                  {cover ? (
                    cover.type === "video" ? (
                      <video src={cover.url} className="h-full w-full object-cover" muted playsInline preload="metadata" />
                    ) : (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={cover.url} alt="" className="h-full w-full object-cover" loading="lazy" />
                    )
                  ) : (
                    <div className="flex h-full items-center justify-center">
                      <Package className="h-10 w-10 text-muted-foreground/50" />
                    </div>
                  )}
                  {cover?.type === "video" && (
                    <Video className="absolute left-2 top-2 h-5 w-5 text-white drop-shadow" />
                  )}
                  {item.media.length > 1 && (
                    <span className="absolute bottom-2 right-2 rounded bg-black/60 px-1.5 py-0.5 text-[11px] text-white">
                      {t("mediaCount", { count: item.media.length })}
                    </span>
                  )}
                </div>
                <div className="flex flex-1 flex-col gap-2 p-4">
                  <div className="flex flex-wrap gap-1">
                    <Badge variant="outline">{t(`kind.${item.kind}`)}</Badge>
                    {cat && <Badge variant="outline">{cat}</Badge>}
                    {!item.active && <Badge variant="outline">{t("hiddenBadge")}</Badge>}
                    {!isInStock(item) && (
                      <Badge variant="outline" className="border-destructive/40 text-destructive">
                        {t("outOfStock")}
                      </Badge>
                    )}
                  </div>
                  <p className="line-clamp-2 break-words font-medium text-foreground">{item.name}</p>
                  <div className="flex flex-wrap items-baseline gap-x-2">
                    <span className="font-semibold text-foreground">{priceLabel(item)}</span>
                    {pct && item.mrp && (
                      <>
                        <span className="text-xs text-muted-foreground line-through">{formatRupees(item.mrp)}</span>
                        <span className="text-xs font-medium text-emerald-600">{t("off", { pct })}</span>
                      </>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {item.gstRate
                      ? item.priceIncludesGst
                        ? t("gstIncluded", { rate: formatGstRate(item.gstRate) })
                        : t("gstExtra", { rate: formatGstRate(item.gstRate) })
                      : t("gstNone")}
                    {item.hsnSac ? ` · ${item.kind === "service" ? "SAC" : "HSN"} ${item.hsnSac}` : ""}
                    {item.kind === "product" && item.stock !== null ? ` · ${t("inStock", { count: item.stock })}` : ""}
                  </p>
                  {canEdit && (
                    <div className="mt-auto flex flex-wrap gap-1.5 pt-1">
                      <Button size="sm" variant="outline" onClick={() => { setEditing(item); setEditorOpen(true); }}>
                        <Pencil className="h-3.5 w-3.5" />
                        {t("edit")}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => void toggleActive(item)}
                        title={item.active ? t("hide") : t("show")}
                        aria-label={item.active ? t("hide") : t("show")}
                      >
                        {item.active ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={index <= 0 || filter !== ALL || !!query}
                        onClick={() => void move(item, -1)}
                        title={t("moveUp")}
                        aria-label={t("moveUp")}
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={index >= items.length - 1 || filter !== ALL || !!query}
                        onClick={() => void move(item, 1)}
                        title={t("moveDown")}
                        aria-label={t("moveDown")}
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="text-destructive hover:text-destructive"
                        onClick={() => setDeleteTarget(item)}
                        title={t("delete")}
                        aria-label={t("delete")}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <ItemEditor
        open={editorOpen}
        item={editing}
        categories={categories}
        defaultCategoryId={filter !== ALL && filter !== NONE ? filter : ""}
        onOpenChange={setEditorOpen}
        onSaved={onSaved}
      />

      <CategoriesDialog
        open={categoriesOpen}
        onOpenChange={setCategoriesOpen}
        categories={categories}
        onChanged={(next) => {
          setCategories(next);
          if (filter !== ALL && filter !== NONE && !next.some((c) => c.id === filter)) setFilter(ALL);
        }}
      />

      {settings && (
        <BrowseSettingsDialog
          open={settingsOpen}
          onOpenChange={setSettingsOpen}
          settings={settings}
          onSaved={setSettings}
        />
      )}

      <Dialog open={deleteTarget !== null} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("deleteTitle")}</DialogTitle>
            <DialogDescription>{t("deleteBody", { name: deleteTarget?.name ?? "" })}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteTarget(null)} disabled={busy}>
              {t("cancel")}
            </Button>
            <Button variant="destructive" onClick={() => void confirmDelete()} disabled={busy}>
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              {t("delete")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function CategoriesDialog({
  open,
  onOpenChange,
  categories,
  onChanged,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  categories: CatalogCategory[];
  onChanged: (next: CatalogCategory[]) => void;
}) {
  const t = useTranslations("Catalog");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);

  const call = async (method: string, body?: unknown, query = "") => {
    setBusy(true);
    try {
      const res = await fetch(`/api/catalog/categories${query}`, {
        method,
        headers: { "Content-Type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? t("cats.error"));
        return null;
      }
      return data;
    } finally {
      setBusy(false);
    }
  };

  const add = async () => {
    const data = await call("POST", { name });
    if (data?.category) {
      onChanged([...categories, data.category]);
      setName("");
    }
  };

  const rename = async () => {
    if (!renaming) return;
    const data = await call("PATCH", renaming);
    if (data?.category) {
      onChanged(categories.map((c) => (c.id === renaming.id ? data.category : c)));
      setRenaming(null);
    }
  };

  const remove = async (id: string) => {
    const data = await call("DELETE", undefined, `?id=${encodeURIComponent(id)}`);
    if (data) onChanged(categories.filter((c) => c.id !== id));
  };

  const move = async (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= categories.length) return;
    const next = [...categories];
    [next[idx], next[target]] = [next[target], next[idx]];
    onChanged(next);
    await call("PATCH", { order: next.map((c) => c.id) });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("cats.title")}</DialogTitle>
          <DialogDescription>{t("cats.description")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          {categories.length === 0 && <p className="text-sm text-muted-foreground">{t("cats.empty")}</p>}
          <ul className="space-y-1.5">
            {categories.map((c, i) => (
              <li key={c.id} className="flex items-center gap-1.5 rounded-lg border border-border px-2 py-1.5">
                {renaming?.id === c.id ? (
                  <Input
                    autoFocus
                    value={renaming.name}
                    maxLength={CATEGORY_NAME_MAX}
                    className="h-8"
                    onChange={(e) => setRenaming({ id: c.id, name: e.target.value })}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void rename();
                      if (e.key === "Escape") setRenaming(null);
                    }}
                  />
                ) : (
                  <span className="min-w-0 flex-1 truncate text-sm">{c.name}</span>
                )}
                {renaming?.id === c.id ? (
                  <Button size="sm" onClick={() => void rename()} disabled={busy}>
                    {t("cats.save")}
                  </Button>
                ) : (
                  <>
                    <Button size="icon-sm" variant="ghost" disabled={busy || i === 0} onClick={() => void move(i, -1)} aria-label={t("moveUp")}>
                      <ArrowUp className="h-3.5 w-3.5" />
                    </Button>
                    <Button size="icon-sm" variant="ghost" disabled={busy || i === categories.length - 1} onClick={() => void move(i, 1)} aria-label={t("moveDown")}>
                      <ArrowDown className="h-3.5 w-3.5" />
                    </Button>
                    <Button size="icon-sm" variant="ghost" disabled={busy} onClick={() => setRenaming({ id: c.id, name: c.name })} aria-label={t("cats.rename")}>
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>
                    <Button size="icon-sm" variant="ghost" disabled={busy} className="text-destructive" onClick={() => void remove(c.id)} aria-label={t("delete")}>
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </>
                )}
              </li>
            ))}
          </ul>
          <div className="flex gap-2">
            <Input
              value={name}
              maxLength={CATEGORY_NAME_MAX}
              placeholder={t("cats.placeholder")}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && name.trim() && void add()}
            />
            <Button onClick={() => void add()} disabled={busy || !name.trim()}>
              <Plus className="h-4 w-4" />
              {t("cats.add")}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">{t("cats.hint", { max: CATEGORY_NAME_MAX })}</p>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function BrowseSettingsDialog({
  open,
  onOpenChange,
  settings,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  settings: CatalogSettings;
  onSaved: (s: CatalogSettings) => void;
}) {
  const t = useTranslations("Catalog");
  const [enabled, setEnabled] = useState(settings.browseEnabled);
  const [keywords, setKeywords] = useState(settings.keywords.join(", "));
  const [intro, setIntro] = useState(settings.intro);
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setSaving(true);
    try {
      const res = await fetch("/api/catalog/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          browseEnabled: enabled,
          keywords: keywords.split(","),
          intro,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.settings) {
        toast.error(data.error ?? t("browse.error"));
        return;
      }
      onSaved(data.settings);
      toast.success(t("browse.saved"));
      onOpenChange(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("browse.title")}</DialogTitle>
          <DialogDescription>{t("browse.description")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <label className="flex items-start justify-between gap-4">
            <span>
              <span className="block text-sm font-medium text-foreground">{t("browse.enabled")}</span>
              <span className="block text-xs text-muted-foreground">{t("browse.enabledHint")}</span>
            </span>
            <Switch checked={enabled} onCheckedChange={setEnabled} />
          </label>
          <div className="space-y-1.5">
            <Label htmlFor="cat-keywords" className="text-xs">{t("browse.keywords")}</Label>
            <Input id="cat-keywords" value={keywords} onChange={(e) => setKeywords(e.target.value)} placeholder="catalog, price list" />
            <p className="text-xs text-muted-foreground">{t("browse.keywordsHint")}</p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cat-intro" className="text-xs">{t("browse.intro")}</Label>
            <Textarea
              id="cat-intro"
              rows={3}
              value={intro}
              maxLength={INTRO_MAX}
              placeholder={t("browse.introPlaceholder")}
              onChange={(e) => setIntro(e.target.value)}
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
            {t("cancel")}
          </Button>
          <Button onClick={() => void save()} disabled={saving}>
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            {t("browse.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
