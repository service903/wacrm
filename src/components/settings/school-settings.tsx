"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { GraduationCap, Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { useCan } from "@/hooks/use-can";

/** Settings > School tools (migration 102). */
export function SchoolSettings() {
  const t = useTranslations("School");
  const canEdit = useCan("edit-settings");
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/school/settings", { cache: "no-store" })
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (cancelled) return;
        if (!r.ok) setLoadError(d.error ?? t("loadError"));
        else setEnabled(Boolean(d.enabled));
      })
      .catch(() => !cancelled && setLoadError(t("loadError")));
    return () => {
      cancelled = true;
    };
  }, [t]);

  async function toggle(v: boolean) {
    setBusy(true);
    try {
      const res = await fetch("/api/school/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: v }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(d.error ?? t("saveError"));
        return;
      }
      setEnabled(Boolean(d.enabled));
      toast.success(v ? t("turnedOn") : t("turnedOff"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <GraduationCap className="size-5 text-primary" />
          {t("settingsTitle")}
        </CardTitle>
        <CardDescription>{t("settingsDesc")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {loadError ? (
          <p className="text-sm text-destructive">{loadError}</p>
        ) : enabled === null ? (
          <Loader2 className="size-5 animate-spin text-primary" />
        ) : (
          <>
            <div className="flex items-center justify-between gap-4 rounded-lg border border-border p-3">
              <div>
                <p className="text-sm font-medium text-foreground">{t("enabled")}</p>
                <p className="text-xs text-muted-foreground">{t("enabledHint")}</p>
              </div>
              <Switch checked={enabled} disabled={!canEdit || busy} onCheckedChange={toggle} aria-label={t("enabled")} />
            </div>
            {enabled && (
              <Link href="/school" className="text-sm font-medium text-primary hover:underline">
                {t("openSchool")}
              </Link>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
