"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Loader2, Send } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { StepInput } from "@/lib/journeys/plan";

/** Sends one campaign message, as it is on the screen, to yourself. */
export function TestSend({ campaignId, step }: { campaignId: string; step: StepInput }) {
  const t = useTranslations("Campaigns");
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState("");
  const [busy, setBusy] = useState(false);
  const email = step.channel === "email";

  async function send() {
    if (busy || !to.trim()) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/journeys/${campaignId}/test`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ step, to }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(body.error || t("testFailed"));
        return;
      }
      toast.success(t("testSent", { to: to.trim() }));
      setOpen(false);
    } catch {
      toast.error(t("testFailed"));
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        <Send className="size-4" />
        {t("testSend")}
      </Button>
    );
  }
  return (
    <form
      className="space-y-1.5 rounded-lg bg-muted p-3"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      <div className="flex flex-wrap gap-2">
        <Input
          autoFocus
          type={email ? "email" : "tel"}
          aria-label={t(email ? "testEmail" : "testPhone")}
          placeholder={t(email ? "testEmail" : "testPhone")}
          className="min-w-48 flex-1 bg-background"
          value={to}
          onChange={(e) => setTo(e.target.value)}
        />
        <Button type="submit" disabled={busy || !to.trim()}>
          {busy ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
          {t("testSend")}
        </Button>
        <Button type="button" variant="ghost" disabled={busy} onClick={() => setOpen(false)}>
          {t("testCancel")}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">{t(email ? "testEmailHint" : "testPhoneHint")}</p>
    </form>
  );
}
