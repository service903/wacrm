"use client";

import { useEffect, useState } from "react";
import { Loader2, Mic, PhoneCall } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useCan } from "@/hooks/use-can";

/**
 * Settings > Voice calls. Turns WhatsApp calling on for the connected
 * number (a Meta setting). Calls ring in every open CRM tab.
 */
export function CallsSettings() {
  const t = useTranslations("CallsSettings");
  const canEdit = useCan("edit-settings");
  const [state, setState] = useState<{ connected: boolean; enabled: boolean; error?: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [mic, setMic] = useState<"unknown" | "granted" | "denied">("unknown");

  useEffect(() => {
    if (!canEdit) return;
    let cancelled = false;
    fetch("/api/calls/settings", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => !cancelled && setState({ connected: !!d.connected, enabled: !!d.enabled, error: d.error }))
      .catch(() => !cancelled && setState({ connected: false, enabled: false, error: t("loadError") }));
    return () => {
      cancelled = true;
    };
  }, [canEdit, t]);

  const toggle = async (enabled: boolean) => {
    setSaving(true);
    try {
      const res = await fetch("/api/calls/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? t("saveError"));
        return;
      }
      setState((s) => (s ? { ...s, enabled, error: undefined } : s));
      toast.success(enabled ? t("turnedOn") : t("turnedOff"));
    } finally {
      setSaving(false);
    }
  };

  const testMic = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((tr) => tr.stop());
      setMic("granted");
    } catch {
      setMic("denied");
    }
  };

  if (!canEdit) {
    return (
      <Card>
        <CardContent className="py-6 text-sm text-muted-foreground">{t("adminOnly")}</CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <PhoneCall className="size-4 text-emerald-600" />
            {t("title")}
          </CardTitle>
          <CardDescription>{t("description")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          {state === null ? (
            <Loader2 className="size-5 animate-spin text-primary" />
          ) : !state.connected ? (
            <p className="text-sm text-muted-foreground">{t("connectFirst")}</p>
          ) : (
            <label className="flex items-start justify-between gap-4">
              <span>
                <span className="block text-sm font-medium text-foreground">{t("toggleLabel")}</span>
                <span className="block text-xs text-muted-foreground">{t("toggleHint")}</span>
                {state.error && (
                  <span className="mt-1 block text-xs text-destructive [overflow-wrap:anywhere]">{state.error}</span>
                )}
              </span>
              <Switch checked={state.enabled} disabled={saving} onCheckedChange={(v) => void toggle(v)} />
            </label>
          )}

          <div className="space-y-2 rounded-lg border border-border bg-muted/30 p-3 text-sm">
            <p className="font-medium text-foreground">{t("howTitle")}</p>
            <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
              <li>{t("how1")}</li>
              <li>{t("how2")}</li>
              <li>{t("how3")}</li>
              <li>{t("how4")}</li>
            </ul>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <Button variant="outline" size="sm" onClick={() => void testMic()}>
              <Mic className="size-4" />
              {t("testMic")}
            </Button>
            {mic === "granted" && <span className="text-xs text-emerald-600">{t("micOk")}</span>}
            {mic === "denied" && <span className="text-xs text-destructive">{t("micDenied")}</span>}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
