"use client";

// "Ask for a Google review" for any contacts, with no invoice needed.
// Used on the contact page, in the chat header, on the contacts list and
// on the Reviews page. It first shows the exact message (for the first
// customer) and asks to confirm; nothing is sent before that.

import { useState } from "react";
import { AlertTriangle, Loader2, Star } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

interface Result {
  sent: number;
  queued: number;
  skipped: { name: string; reason: string }[];
}
interface Preview {
  forName: string;
  text: string;
  buttons: string[];
  template: string | null;
  warning: string | null;
}

export function AskReviewButton({
  contactIds,
  variant = "button",
  onDone,
}: {
  contactIds: string[];
  variant?: "button" | "icon";
  onDone?: () => void;
}) {
  const t = useTranslations("AskReview");
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);

  const openPreview = async () => {
    if (contactIds.length === 0 || busy) return;
    setBusy(true);
    try {
      const res = await fetch("/api/reviews/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contactId: contactIds[0] }),
      });
      const d = (await res.json().catch(() => ({}))) as Partial<Preview> & { error?: string };
      if (!res.ok) {
        toast.error(d.error ?? t("error"));
        return;
      }
      setPreview(d as Preview);
    } finally {
      setBusy(false);
    }
  };

  const send = async () => {
    setBusy(true);
    try {
      const res = await fetch("/api/reviews/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contactIds }),
      });
      const d = (await res.json().catch(() => ({}))) as Partial<Result> & { error?: string };
      if (!res.ok) {
        toast.error(d.error ?? t("error"));
        return;
      }
      const sent = d.sent ?? 0;
      const queued = d.queued ?? 0;
      const skipped = d.skipped ?? [];
      if (sent) toast.success(t("sent", { count: sent }));
      if (queued) toast.success(t("queued", { count: queued }));
      if (skipped.length === 1) toast.warning(t("skippedOne", { name: skipped[0].name, reason: skipped[0].reason }));
      else if (skipped.length > 1) toast.warning(t("skippedMany", { count: skipped.length, reason: skipped[0].reason }));
      setPreview(null);
      onDone?.();
    } finally {
      setBusy(false);
    }
  };

  const many = contactIds.length > 1;
  const confirm = preview && (
    <Dialog open onOpenChange={(o) => !o && !busy && setPreview(null)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("previewTitle")}</DialogTitle>
          <DialogDescription>
            {many ? t("previewForMany", { name: preview.forName, count: contactIds.length }) : t("previewForOne", { name: preview.forName })}
          </DialogDescription>
        </DialogHeader>
        {preview.text && (
          <div className="rounded-xl bg-[#e7f8e1] p-3 text-sm text-[#111b21] shadow-sm dark:bg-emerald-900/40 dark:text-emerald-50">
            <p className="whitespace-pre-line">{preview.text}</p>
            {preview.buttons.length > 0 && (
              <div className="mt-3 space-y-1 border-t border-black/10 pt-2 dark:border-white/10">
                {preview.buttons.map((b) => (
                  <p key={b} className="text-center text-sm font-medium text-sky-700 dark:text-sky-300">
                    {b}
                  </p>
                ))}
              </div>
            )}
          </div>
        )}
        {preview.template && <p className="text-xs text-muted-foreground">{t("previewTemplate", { name: preview.template })}</p>}
        {preview.warning && (
          <p className="flex items-start gap-2 text-xs text-amber-700 dark:text-amber-400">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
            {preview.warning}
          </p>
        )}
        <p className="text-xs text-muted-foreground">{t("previewRules")}</p>
        <DialogFooter>
          <Button variant="outline" onClick={() => setPreview(null)} disabled={busy}>
            {t("back")}
          </Button>
          <Button onClick={send} disabled={busy}>
            {busy && <Loader2 className="size-4 animate-spin" />}
            {many ? t("sendMany", { count: contactIds.length }) : t("sendOne", { name: preview.forName })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );

  if (variant === "icon") {
    return (
      <>
        <button
          type="button"
          onClick={openPreview}
          disabled={busy}
          aria-label={t("button")}
          title={t("button")}
          className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-amber-500 disabled:opacity-60"
        >
          {busy && !preview ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Star className="h-3.5 w-3.5" />}
        </button>
        {confirm}
      </>
    );
  }
  return (
    <>
      <Button size="sm" variant="outline" onClick={openPreview} disabled={busy || contactIds.length === 0}>
        {busy && !preview ? <Loader2 className="size-4 animate-spin" /> : <Star className="size-4" />}
        {t("button")}
      </Button>
      {confirm}
    </>
  );
}
