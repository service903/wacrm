"use client";

import { useState } from "react";
import { Loader2, Star } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { EASE_OPTIONS, PAY_OPTIONS } from "@/lib/feedback/feedback";

/** The feedback box. With `preview` nothing is sent or saved. */
export function FeedbackDialog({
  open,
  onClose,
  preview = false,
}: {
  open: boolean;
  onClose: () => void;
  preview?: boolean;
}) {
  const t = useTranslations("AppFeedback");
  const [rating, setRating] = useState(0);
  const [ease, setEase] = useState("");
  const [wouldPay, setWouldPay] = useState("");
  const [liked, setLiked] = useState("");
  const [improve, setImprove] = useState("");
  const [canQuote, setCanQuote] = useState(false);
  const [busy, setBusy] = useState(false);

  const post = (body: object) =>
    fetch("/api/feedback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

  const later = () => {
    if (!preview) void post({ action: "later" }).catch(() => {});
    onClose();
  };

  const send = async () => {
    if (preview) return onClose();
    setBusy(true);
    try {
      const res = await post({ action: "send", rating, ease, wouldPay, liked, improve, canQuote });
      if (!res.ok) throw new Error();
      toast.success(t("thanks"));
      onClose();
    } catch {
      toast.error(t("failed"));
    } finally {
      setBusy(false);
    }
  };

  const choices = (values: readonly string[], value: string, pick: (v: string) => void) => (
    <div className="flex flex-wrap gap-2">
      {values.map((v) => (
        <Button key={v} type="button" size="sm" variant={value === v ? "default" : "outline"} aria-pressed={value === v} onClick={() => pick(v)}>
          {t(`options.${v}`)}
        </Button>
      ))}
    </div>
  );

  return (
    <Dialog open={open} onOpenChange={(next) => !next && later()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>{t("intro")}</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <p className="font-semibold">{t("rating")}</p>
            <div className="flex gap-1">
              {[1, 2, 3, 4, 5].map((n) => (
                <button key={n} type="button" aria-label={t("stars", { count: n })} aria-pressed={rating === n} onClick={() => setRating(n)} className="rounded-md p-1">
                  <Star className={n <= rating ? "h-8 w-8 fill-amber-400 text-amber-500" : "h-8 w-8 text-muted-foreground"} />
                </button>
              ))}
            </div>
          </div>
          <div className="space-y-1.5">
            <p className="font-semibold">{t("ease")}</p>
            {choices(EASE_OPTIONS, ease, setEase)}
          </div>
          <label className="block space-y-1.5">
            <span className="font-semibold">{t("liked")}</span>
            <Textarea value={liked} maxLength={2000} rows={2} onChange={(e) => setLiked(e.target.value)} />
          </label>
          <label className="block space-y-1.5">
            <span className="font-semibold">{t("improve")}</span>
            <Textarea value={improve} maxLength={2000} rows={2} onChange={(e) => setImprove(e.target.value)} />
          </label>
          <div className="space-y-1.5">
            <p className="font-semibold">{t("pay")}</p>
            {choices(PAY_OPTIONS, wouldPay, setWouldPay)}
          </div>
          <label className="flex items-start gap-2">
            <input type="checkbox" checked={canQuote} onChange={(e) => setCanQuote(e.target.checked)} className="mt-1 h-4 w-4" />
            <span>{t("quote")}</span>
          </label>
        </div>

        <div data-slot="dialog-actions" className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={later} disabled={busy}>
            {t("later")}
          </Button>
          <Button type="button" onClick={send} disabled={busy || !rating || !ease || !wouldPay}>
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            {t("send")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
