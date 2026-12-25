"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { CheckCircle2, Circle, FileText, FolderOpen, RotateCcw } from "lucide-react";
import { useTranslations } from "next-intl";

import { privateFileUrl } from "@/lib/storage/private-files";
import { createClient } from "@/lib/supabase/client";

interface Item {
  id: string;
  checklist_id: string;
  label: string;
  required: boolean;
  status: "missing" | "received" | "rejected";
  file_url: string | null;
  file_name: string | null;
  received_via: "upload" | "chat" | "manual" | null;
  received_at: string | null;
}

interface List {
  id: string;
  deal_id: string;
  name: string;
  completed_at: string | null;
  items: Item[];
}

interface Deal {
  id: string;
  title: string;
  pipeline_id: string;
}

/** Only http(s) or same-site links are rendered as links. */
function safeHref(url: string | null): string | null {
  if (!url) return null;
  try {
    const u = new URL(url, window.location.origin);
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : null;
  } catch {
    return null;
  }
}

/**
 * Every document checklist on this contact's deals (migration 087): what
 * came in, with a link to the file, and what is still missing.
 */
export function ContactDocuments({ contactId }: { contactId: string }) {
  const t = useTranslations("ContactDocuments");
  const [data, setData] = useState<{ deals: Deal[]; lists: List[] } | null>(null);
  // Files filed under this contact on the Documents page (migration 118).
  const [filed, setFiled] = useState<{ id: string; name: string; path: string; created_at: string }[]>([]);

  useEffect(() => {
    let cancelled = false;
    createClient()
      .from("drive_files")
      .select("id, name, path, created_at")
      .eq("contact_id", contactId)
      .order("created_at", { ascending: false })
      .limit(100)
      .then(({ data: rows }) => {
        if (!cancelled) setFiled((rows ?? []) as { id: string; name: string; path: string; created_at: string }[]);
      });
    return () => {
      cancelled = true;
    };
  }, [contactId]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const db = createClient();
      const { data: deals, error } = await db.from("deals").select("id, title, pipeline_id").eq("contact_id", contactId);
      const dealRows = (deals ?? []) as Deal[];
      if (error || dealRows.length === 0) {
        if (!cancelled) setData({ deals: [], lists: [] });
        return;
      }
      const { data: lists } = await db
        .from("deal_checklists")
        .select("id, deal_id, name, completed_at")
        .in("deal_id", dealRows.map((d) => d.id))
        .order("created_at", { ascending: false });
      const listRows = (lists ?? []) as Omit<List, "items">[];
      let items: Item[] = [];
      if (listRows.length) {
        const { data: it } = await db
          .from("deal_checklist_items")
          .select("id, checklist_id, label, required, status, file_url, file_name, received_via, received_at")
          .in("checklist_id", listRows.map((l) => l.id))
          .order("position");
        items = (it ?? []) as Item[];
      }
      if (cancelled) return;
      setData({
        deals: dealRows,
        lists: listRows.map((l) => ({ ...l, items: items.filter((i) => i.checklist_id === l.id) })),
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [contactId]);

  if (!data || (data.lists.length === 0 && filed.length === 0)) return null;

  return (
    <div className="mt-6 space-y-3">
      <h3 className="flex items-center gap-2 text-sm font-medium text-foreground">
        <FolderOpen className="size-4 text-muted-foreground" />
        {t("title")}
      </h3>
      {filed.length > 0 && (
        <ul className="space-y-1.5 rounded-md border border-border bg-background/50 p-3 text-xs">
          {filed.map((f) => (
            <li key={f.id} className="flex items-center gap-2">
              <FileText className="size-3.5 shrink-0 text-muted-foreground" />
              <a href={privateFileUrl(f.path)} target="_blank" rel="noopener noreferrer" className="min-w-0 flex-1 truncate text-primary hover:underline">{f.name}</a>
              <span className="text-muted-foreground">{new Date(f.created_at).toLocaleDateString()}</span>
            </li>
          ))}
        </ul>
      )}
      {data.lists.map((l) => {
        const deal = data.deals.find((d) => d.id === l.deal_id);
        const required = l.items.filter((i) => i.required);
        const done = required.filter((i) => i.status === "received").length;
        return (
          <div key={l.id} className="rounded-md border border-border bg-background/50 p-3 text-sm">
            <div className="mb-2 flex items-baseline justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate font-medium text-foreground">{l.name}</p>
                {deal && (
                  <Link
                    href={`/pipelines?pipeline=${deal.pipeline_id}&deal=${deal.id}`}
                    className="block truncate text-xs text-muted-foreground hover:underline"
                  >
                    {deal.title}
                  </Link>
                )}
              </div>
              <span className={`shrink-0 text-xs ${l.completed_at ? "text-emerald-600" : "text-muted-foreground"}`}>
                {l.completed_at ? t("complete") : t("progress", { done, total: required.length })}
              </span>
            </div>
            <ul className="space-y-1.5">
              {l.items.map((i) => {
                const href = safeHref(i.file_url);
                return (
                  <li key={i.id} className="flex items-start gap-2 text-xs">
                    {i.status === "received" ? (
                      <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-emerald-600" />
                    ) : i.status === "rejected" ? (
                      <RotateCcw className="mt-0.5 size-3.5 shrink-0 text-amber-600" />
                    ) : (
                      <Circle className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="break-words text-foreground">
                        {i.label}
                        {!i.required && <span className="text-muted-foreground"> {t("optional")}</span>}
                      </p>
                      {i.status === "received" && href ? (
                        <a href={href} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 text-primary hover:underline">
                          <FileText className="size-3" />
                          <span className="truncate">{i.file_name || t("open")}</span>
                        </a>
                      ) : i.status === "rejected" ? (
                        <p className="text-amber-600">{t("askedAgain")}</p>
                      ) : i.status === "missing" ? (
                        <p className="text-muted-foreground">{t("missing")}</p>
                      ) : null}
                      {i.status === "received" && i.received_at && (
                        <p className="text-xs text-muted-foreground">
                          {t(`via_${i.received_via ?? "manual"}`)} · {new Date(i.received_at).toLocaleDateString()}
                        </p>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </div>
  );
}
