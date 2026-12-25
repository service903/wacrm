"use client";

import { useEffect, useState } from "react";
import { Loader2, Plus, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useCan } from "@/hooks/use-can";
import { MAX_HOLIDAYS, MAX_MESSAGE, type ClosedHoursSettings } from "@/lib/closed-hours/rules";

/** Settings > Office hours: the fixed WhatsApp reply while closed. */
export function OfficeHoursSettings() {
  const t = useTranslations("OfficeHoursSettings");
  const canEdit = useCan("edit-settings");
  const [s, setS] = useState<ClosedHoursSettings | null>(null);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [date, setDate] = useState("");
  const [name, setName] = useState("");

  useEffect(() => {
    if (!canEdit) return;
    let cancelled = false;
    fetch("/api/closed-hours", { cache: "no-store" })
      .then(async (r) => {
        const d = await r.json();
        if (cancelled) return;
        if (r.ok) setS(d.settings);
        else setFailed(true);
      })
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
    };
  }, [canEdit]);

  if (!canEdit) return <p className="text-sm text-muted-foreground">{t("adminOnly")}</p>;
  if (failed) return <p className="text-sm text-destructive">{t("loadError")}</p>;
  if (!s) return <Loader2 className="size-5 animate-spin text-muted-foreground" />;

  const patch = (p: Partial<ClosedHoursSettings>) => setS({ ...s, ...p });

  const addHoliday = () => {
    if (!date) return;
    const holidays = [...s.holidays.filter((h) => h.date !== date), { date, name: name.trim() }];
    patch({ holidays: holidays.sort((a, b) => a.date.localeCompare(b.date)) });
    setDate("");
    setName("");
  };

  const save = async () => {
    setSaving(true);
    try {
      const res = await fetch("/api/closed-hours", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(s),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? t("saveError"));
        return;
      }
      setS(data.settings);
      toast.success(t("saved"));
    } catch {
      toast.error(t("saveError"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <label className="flex items-center gap-3 text-sm font-medium text-foreground">
          <Switch checked={s.enabled} onCheckedChange={(enabled) => patch({ enabled })} />
          {t("enabled")}
        </label>

        <div className="space-y-2">
          <Label>{t("days")}</Label>
          <div className="flex flex-wrap gap-2">
            {[1, 2, 3, 4, 5, 6, 7].map((d) => {
              const on = s.days.includes(d);
              return (
                <Button
                  key={d}
                  type="button"
                  size="sm"
                  variant={on ? "default" : "outline"}
                  aria-pressed={on}
                  onClick={() => patch({ days: on ? s.days.filter((x) => x !== d) : [...s.days, d].sort() })}
                >
                  {t(`day.d${d}`)}
                </Button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:max-w-sm">
          <div className="space-y-1.5">
            <Label htmlFor="oh-from">{t("from")}</Label>
            <Input id="oh-from" type="time" value={s.start_time} onChange={(e) => patch({ start_time: e.target.value })} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="oh-to">{t("to")}</Label>
            <Input id="oh-to" type="time" value={s.end_time} onChange={(e) => patch({ end_time: e.target.value })} />
          </div>
          <p className="col-span-2 text-xs text-muted-foreground">{t("zone", { zone: s.time_zone })}</p>
        </div>

        <div className="space-y-2">
          <Label>{t("holidays")}</Label>
          {s.holidays.length === 0 && <p className="text-xs text-muted-foreground">{t("noHolidays")}</p>}
          <ul className="space-y-1">
            {s.holidays.map((h) => (
              <li key={h.date} className="flex items-center gap-3 rounded-md border border-border px-3 py-1.5 text-sm">
                <span className="tabular-nums">{h.date.split("-").reverse().join("/")}</span>
                <span className="min-w-0 flex-1 truncate text-muted-foreground">{h.name}</span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t("remove")}
                  onClick={() => patch({ holidays: s.holidays.filter((x) => x.date !== h.date) })}
                >
                  <Trash2 />
                </Button>
              </li>
            ))}
          </ul>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input type="date" aria-label={t("holidayDate")} className="sm:w-44" value={date} onChange={(e) => setDate(e.target.value)} />
            <Input aria-label={t("holidayName")} placeholder={t("holidayName")} maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
            <Button type="button" variant="outline" disabled={!date || s.holidays.length >= MAX_HOLIDAYS} onClick={addHoliday}>
              <Plus /> {t("add")}
            </Button>
          </div>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="oh-message">{t("message")}</Label>
          <Textarea id="oh-message" rows={5} maxLength={MAX_MESSAGE} value={s.message} onChange={(e) => patch({ message: e.target.value })} />
        </div>

        <label className="flex items-center gap-3 text-sm text-foreground">
          <Switch checked={s.reply_to_calls} onCheckedChange={(reply_to_calls) => patch({ reply_to_calls })} />
          {t("calls")}
        </label>

        <p className="text-xs text-muted-foreground">{t("note")}</p>

        <Button onClick={save} disabled={saving}>
          {saving && <Loader2 className="animate-spin" />}
          {t("save")}
        </Button>
      </CardContent>
    </Card>
  );
}
