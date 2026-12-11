"use client";

import { useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { AlertCircle, CheckCircle2, FileUp, Loader2, ShieldCheck } from "lucide-react";

import { buttonVariants } from "@/components/ui/button";
import type { UploadPageData } from "@/lib/documents/upload-page";
import { cn } from "@/lib/utils";

const MAX_BYTES = 10 * 1024 * 1024;

/** The customer's page: each document still needed, with an upload button. */
export function UploadPage({ token, data }: { token: string; data: UploadPageData | null }) {
  const t = useTranslations("DocsPage");
  const [items, setItems] = useState(data?.items ?? []);
  const [busy, setBusy] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const inputs = useRef<Record<string, HTMLInputElement | null>>({});

  if (!data) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-muted/30 p-6 text-center">
        <p className="text-muted-foreground">{t("notFound")}</p>
      </main>
    );
  }

  const required = items.filter((i) => i.required);
  const done = required.filter((i) => i.status === "received").length;
  const allDone = required.length > 0 && done === required.length;

  async function upload(itemId: string, file: File) {
    setErrors((e) => ({ ...e, [itemId]: "" }));
    if (file.size > MAX_BYTES) {
      setErrors((e) => ({ ...e, [itemId]: t("tooLarge") }));
      return;
    }
    setBusy(itemId);
    try {
      const form = new FormData();
      form.set("item_id", itemId);
      form.set("file", file);
      const res = await fetch(`/api/docs/${encodeURIComponent(token)}`, { method: "POST", body: form });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrors((e) => ({ ...e, [itemId]: d.error ?? t("failed") }));
        return;
      }
      setItems((list) => list.map((i) => (i.id === itemId ? { ...i, status: "received", note: null } : i)));
    } catch {
      setErrors((e) => ({ ...e, [itemId]: t("failed") }));
    } finally {
      setBusy(null);
      const input = inputs.current[itemId];
      if (input) input.value = "";
    }
  }

  return (
    <main className="min-h-screen bg-muted/30 px-4 py-8 sm:py-12">
      <div className="mx-auto max-w-lg space-y-5">
        <header className="space-y-1 text-center">
          {data.business && <p className="text-sm font-semibold text-primary">{data.business}</p>}
          <h1 className="text-xl font-semibold text-foreground">{t("title")}</h1>
          <p className="text-sm text-muted-foreground">
            {data.customerName ? t("introNamed", { name: data.customerName, deal: data.dealTitle }) : t("intro", { deal: data.dealTitle })}
          </p>
        </header>

        <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
          <div className="mb-3 flex items-center justify-between text-sm">
            <span className="font-medium text-foreground">{data.listName}</span>
            <span className="text-muted-foreground">{t("progress", { done, total: required.length })}</span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-muted">
            <div
              className="h-full rounded-full bg-primary transition-all"
              style={{ width: `${required.length ? (done / required.length) * 100 : 0}%` }}
            />
          </div>
        </div>

        {allDone && (
          <div className="flex items-start gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-sm text-emerald-800 dark:text-emerald-300">
            <CheckCircle2 className="mt-0.5 size-5 shrink-0" />
            <p>{t("allDone", { business: data.business || t("theTeam") })}</p>
          </div>
        )}

        <ul className="space-y-2.5">
          {items.map((it) => {
            const received = it.status === "received";
            return (
              <li key={it.id} className="rounded-xl border border-border bg-card p-4 shadow-sm">
                <div className="flex items-center gap-3">
                  {received ? (
                    <CheckCircle2 className="size-5 shrink-0 text-emerald-600" />
                  ) : it.status === "rejected" ? (
                    <AlertCircle className="size-5 shrink-0 text-amber-600" />
                  ) : (
                    <span className="size-5 shrink-0 rounded-full border-2 border-muted-foreground/40" />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-foreground">
                      {it.label}
                      {!it.required && <span className="ml-1.5 text-xs font-normal text-muted-foreground">{t("optional")}</span>}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {received ? t("received") : it.status === "rejected" ? t("again") : t("needed")}
                    </p>
                  </div>
                  <label
                    className={cn(
                      buttonVariants({ variant: received ? "outline" : "default", size: "sm" }),
                      "cursor-pointer",
                      busy && "pointer-events-none opacity-60",
                    )}
                  >
                    {busy === it.id ? <Loader2 className="size-4 animate-spin" /> : <FileUp className="size-4" />}
                    {received ? t("replace") : t("upload")}
                    <input
                      ref={(el) => {
                        inputs.current[it.id] = el;
                      }}
                      type="file"
                      accept="application/pdf,image/*"
                      className="sr-only"
                      disabled={Boolean(busy)}
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) void upload(it.id, f);
                      }}
                    />
                  </label>
                </div>
                {it.status === "rejected" && it.note && (
                  <p className="mt-2 rounded-md bg-amber-500/10 px-2.5 py-1.5 text-xs text-amber-800 dark:text-amber-300">{it.note}</p>
                )}
                {errors[it.id] && <p className="mt-2 text-xs text-destructive">{errors[it.id]}</p>}
              </li>
            );
          })}
        </ul>

        <p className="flex items-center justify-center gap-1.5 text-center text-xs text-muted-foreground">
          <ShieldCheck className="size-4" />
          {t("privacy")}
        </p>
      </div>
    </main>
  );
}
