"use client";

import { useEffect, useState } from "react";
import { ClipboardList, Paperclip } from "lucide-react";
import { useTranslations } from "next-intl";

import { createClient } from "@/lib/supabase/client";

interface FormResponseRow {
  id: string;
  form_name: string | null;
  answers: Array<{ key: string; label: string; value: string }>;
  files: Array<{ key: string; label: string; file_name: string | null; url: string | null }>;
  created_at: string;
}

/** Only http(s) links are rendered as links — never javascript: or data:. */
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
 * WhatsApp forms this contact submitted, newest first. Read-only; rows
 * come from the webhook (migration 062).
 */
export function ContactFormResponses({ contactId }: { contactId: string }) {
  const t = useTranslations("WhatsAppForms");
  const [rows, setRows] = useState<FormResponseRow[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    createClient()
      .from("form_responses")
      .select("id, form_name, answers, files, created_at")
      .eq("contact_id", contactId)
      .order("created_at", { ascending: false })
      .limit(20)
      .then(({ data, error }) => {
        if (cancelled) return;
        // A missing table (migration not run yet) just hides the section.
        setRows(error ? [] : ((data ?? []) as FormResponseRow[]));
      });
    return () => {
      cancelled = true;
    };
  }, [contactId]);

  if (!rows || rows.length === 0) return null;

  return (
    <div className="mt-6 space-y-3">
      <h3 className="flex items-center gap-2 text-sm font-medium text-foreground">
        <ClipboardList className="size-4 text-muted-foreground" />
        {t("responsesTitle")}
      </h3>
      {rows.map((r) => (
        <div key={r.id} className="rounded-md border border-border bg-background/50 p-3 text-sm">
          <div className="mb-2 flex items-baseline justify-between gap-2">
            <span className="min-w-0 truncate font-medium text-foreground">
              {r.form_name || t("responsesTitle")}
            </span>
            <span className="shrink-0 text-[11px] text-muted-foreground">
              {new Date(r.created_at).toLocaleString()}
            </span>
          </div>
          <dl className="space-y-1">
            {r.answers.map((a) => (
              <div key={a.key} className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-2">
                <dt className="break-words text-xs text-muted-foreground">{a.label}</dt>
                <dd className="whitespace-pre-wrap break-words text-xs text-foreground">{a.value}</dd>
              </div>
            ))}
          </dl>
          {r.files.length > 0 && (
            <div className="mt-2 space-y-1 border-t border-border pt-2">
              {r.files.map((f, i) => {
                const href = safeHref(f.url);
                const name = f.file_name || f.label;
                return (
                  <div key={`${f.key}-${i}`} className="flex items-center gap-1.5 text-xs">
                    <Paperclip className="size-3 shrink-0 text-muted-foreground" />
                    <span className="shrink-0 text-muted-foreground">{f.label}:</span>
                    {href ? (
                      <a
                        href={href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-w-0 truncate text-primary underline-offset-2 hover:underline"
                      >
                        {name}
                      </a>
                    ) : (
                      <span className="min-w-0 truncate text-foreground">{name}</span>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
