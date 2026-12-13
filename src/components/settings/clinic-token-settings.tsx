"use client";

import { useEffect, useState } from "react";
import { Copy, Loader2, Plus, RefreshCw, Ticket, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useCan } from "@/hooks/use-can";

interface Session {
  key?: string;
  name: string;
  start: string;
  end: string;
}

interface Settings {
  enabled: boolean;
  sessions: Session[];
  closed_days: number[];
  max_tokens: number;
  minutes_per_patient: number;
  alert_ahead: number;
  opens_hours_before: number;
  keywords: string[];
  display_token: string | null;
}

const DAYS = [0, 1, 2, 3, 4, 5, 6];

/** Settings > Clinic tokens (migration 101). */
export function ClinicTokenSettings() {
  const t = useTranslations("ClinicTokens");
  const canEdit = useCan("edit-settings");
  const [s, setS] = useState<Settings | null>(null);
  const [keywords, setKeywords] = useState("");
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/clinic-tokens", { cache: "no-store" })
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (cancelled) return;
        if (!r.ok) {
          setLoadError(d.error ?? t("loadError"));
          return;
        }
        setS(d.settings);
        setKeywords((d.settings.keywords ?? []).join(", "));
      })
      .catch(() => !cancelled && setLoadError(t("loadError")));
    return () => {
      cancelled = true;
    };
  }, [t]);

  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setS((p) => (p ? { ...p, [k]: v } : p));
  const setSession = (i: number, patch: Partial<Session>) =>
    setS((p) => (p ? { ...p, sessions: p.sessions.map((x, j) => (j === i ? { ...x, ...patch } : x)) } : p));

  async function save(newTvLink = false) {
    if (!s) return;
    setBusy(true);
    try {
      const res = await fetch("/api/clinic-tokens/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...s, keywords, new_tv_link: newTvLink }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(d.error ?? t("saveError"));
        return;
      }
      setS(d.settings);
      setKeywords(d.settings.keywords.join(", "));
      toast.success(t("saved"));
    } finally {
      setBusy(false);
    }
  }

  const tvUrl = s?.display_token && typeof window !== "undefined" ? `${window.location.origin}/tv/${s.display_token}` : "";

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Ticket className="size-5 text-primary" />
          {t("settingsTitle")}
        </CardTitle>
        <CardDescription>{t("settingsDesc")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {loadError ? (
          <p className="text-sm text-destructive">{loadError}</p>
        ) : !s ? (
          <Loader2 className="size-5 animate-spin text-primary" />
        ) : (
          <>
            <div className="flex items-center justify-between gap-4 rounded-lg border border-border p-3">
              <div>
                <p className="text-sm font-medium text-foreground">{t("enabled")}</p>
                <p className="text-xs text-muted-foreground">{t("enabledHint")}</p>
              </div>
              <Switch checked={s.enabled} disabled={!canEdit} onCheckedChange={(v) => set("enabled", v)} aria-label={t("enabled")} />
            </div>

            <section className="space-y-2">
              <Label className="text-xs">{t("sessions")}</Label>
              {s.sessions.map((x, i) => (
                <div key={i} className="flex flex-wrap items-center gap-2">
                  <Input className="w-32" maxLength={20} value={x.name} disabled={!canEdit} onChange={(e) => setSession(i, { name: e.target.value })} aria-label={t("sessionName")} />
                  <Input className="w-28" type="time" value={x.start} disabled={!canEdit} onChange={(e) => setSession(i, { start: e.target.value })} aria-label={t("start")} />
                  <span className="text-xs text-muted-foreground">{t("to")}</span>
                  <Input className="w-28" type="time" value={x.end} disabled={!canEdit} onChange={(e) => setSession(i, { end: e.target.value })} aria-label={t("end")} />
                  {s.sessions.length > 1 && canEdit && (
                    <Button variant="ghost" size="icon" aria-label={t("removeSession")} onClick={() => set("sessions", s.sessions.filter((_, j) => j !== i))}>
                      <Trash2 className="size-4" />
                    </Button>
                  )}
                </div>
              ))}
              {s.sessions.length < 3 && canEdit && (
                <Button variant="ghost" size="sm" onClick={() => set("sessions", [...s.sessions, { name: t("newSessionName"), start: "09:00", end: "13:00" }])}>
                  <Plus className="size-4" />
                  {t("addSession")}
                </Button>
              )}
            </section>

            <section className="space-y-2">
              <Label className="text-xs">{t("closedDays")}</Label>
              <div className="flex flex-wrap gap-2">
                {DAYS.map((d) => {
                  const on = s.closed_days.includes(d);
                  return (
                    <button
                      key={d}
                      type="button"
                      disabled={!canEdit}
                      onClick={() => set("closed_days", on ? s.closed_days.filter((x) => x !== d) : [...s.closed_days, d])}
                      className={`rounded-full border px-3 py-1 text-xs ${on ? "border-destructive bg-destructive/10 text-destructive" : "border-border text-muted-foreground"}`}
                    >
                      {t(`day${d}`)}
                    </button>
                  );
                })}
              </div>
            </section>

            <div className="grid gap-4 sm:grid-cols-2">
              {(
                [
                  ["max_tokens", 1, 300],
                  ["minutes_per_patient", 1, 120],
                  ["alert_ahead", 0, 20],
                  ["opens_hours_before", 1, 20],
                ] as const
              ).map(([k, min, max]) => (
                <div key={k} className="space-y-1.5">
                  <Label htmlFor={`ct-${k}`} className="text-xs">{t(k)}</Label>
                  <Input
                    id={`ct-${k}`}
                    type="number"
                    min={min}
                    max={max}
                    disabled={!canEdit}
                    value={s[k]}
                    onChange={(e) => set(k, Math.max(min, Math.min(max, Number(e.target.value) || min)))}
                  />
                  <p className="text-xs text-muted-foreground">{t(`${k}Hint`)}</p>
                </div>
              ))}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="ct-keywords" className="text-xs">{t("keywords")}</Label>
              <Input id="ct-keywords" value={keywords} disabled={!canEdit} onChange={(e) => setKeywords(e.target.value)} />
              <p className="text-xs text-muted-foreground">{t("keywordsHint")}</p>
            </div>

            {tvUrl && (
              <div className="space-y-1.5 rounded-lg border border-border p-3">
                <Label className="text-xs">{t("tvLink")}</Label>
                <div className="flex items-center gap-2">
                  <Input readOnly value={tvUrl} className="font-mono text-xs" />
                  <Button
                    variant="outline"
                    size="icon"
                    aria-label={t("copy")}
                    onClick={() => navigator.clipboard.writeText(tvUrl).then(() => toast.success(t("copied")))}
                  >
                    <Copy className="size-4" />
                  </Button>
                  {canEdit && (
                    <Button variant="outline" size="icon" aria-label={t("newTvLink")} disabled={busy} onClick={() => save(true)}>
                      <RefreshCw className="size-4" />
                    </Button>
                  )}
                </div>
                <p className="text-xs text-muted-foreground">{t("tvLinkHint")}</p>
              </div>
            )}

            {canEdit ? (
              <Button onClick={() => save(false)} disabled={busy}>
                {busy && <Loader2 className="size-4 animate-spin" />}
                {t("save")}
              </Button>
            ) : (
              <p className="text-xs text-muted-foreground">{t("adminOnly")}</p>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
