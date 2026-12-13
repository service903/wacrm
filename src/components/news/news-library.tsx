"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { BookOpen, Send } from "lucide-react";

import { Button } from "@/components/ui/button";

interface LibraryItem {
  id: string;
  title: string;
  body: string;
  topic: string;
  published_at: string | null;
}

/** Ready updates from Legalright, shown on the News page (part B). */
export function NewsLibrary({ onUse, canEdit }: { onUse: (item: { title: string; body: string; libraryId: string }) => void; canEdit: boolean }) {
  const t = useTranslations("News");
  const [items, setItems] = useState<LibraryItem[]>([]);
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    void fetch("/api/news/library", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : { items: [] }))
      .then((d) => setItems(d.items ?? []))
      .catch(() => setItems([]));
  }, []);

  if (!items.length) return null;
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <BookOpen className="size-4 text-primary" />
        <h2 className="text-sm font-semibold text-foreground">{t("libraryTitle")}</h2>
      </div>
      <p className="text-xs text-muted-foreground">{t("libraryDesc")}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {items.slice(0, 6).map((it) => (
          <div key={it.id} className="flex flex-col rounded-xl border border-primary/30 bg-primary/5 p-4">
            {it.published_at && (
              <p className="text-[11px] text-muted-foreground">
                {new Date(it.published_at).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}
              </p>
            )}
            <p className="font-medium text-foreground">{it.title}</p>
            <p className={open === it.id ? "mt-1 whitespace-pre-line text-xs text-muted-foreground" : "mt-1 line-clamp-3 text-xs text-muted-foreground"}>
              {it.body}
            </p>
            <div className="mt-auto flex gap-2 pt-3">
              {canEdit && (
                <Button size="sm" onClick={() => onUse({ title: it.title, body: it.body, libraryId: it.id })}>
                  <Send className="size-3.5" />
                  {t("libraryUse")}
                </Button>
              )}
              <Button size="sm" variant="ghost" onClick={() => setOpen(open === it.id ? null : it.id)}>
                {open === it.id ? t("libraryLess") : t("libraryMore")}
              </Button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
