"use client";

// "Ask for a Google review" for any contacts, with no invoice needed.
// Used on the contact page, in the chat header and on the contacts list.

import { useState } from "react";
import { Loader2, Star } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";

interface Result {
  sent: number;
  queued: number;
  skipped: { name: string; reason: string }[];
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

  const ask = async () => {
    if (contactIds.length === 0 || busy) return;
    if (contactIds.length > 1 && !window.confirm(t("confirmMany", { count: contactIds.length }))) return;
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
      onDone?.();
    } finally {
      setBusy(false);
    }
  };

  if (variant === "icon") {
    return (
      <button
        type="button"
        onClick={ask}
        disabled={busy}
        aria-label={t("button")}
        title={t("button")}
        className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-amber-500 disabled:opacity-60"
      >
        {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Star className="h-3.5 w-3.5" />}
      </button>
    );
  }
  return (
    <Button size="sm" variant="outline" onClick={ask} disabled={busy || contactIds.length === 0}>
      {busy ? <Loader2 className="size-4 animate-spin" /> : <Star className="size-4" />}
      {t("button")}
    </Button>
  );
}
