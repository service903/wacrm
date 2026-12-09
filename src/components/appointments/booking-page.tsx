"use client";

import { useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { CalendarCheck, Clock, Loader2, MapPin, Video } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

interface PageData {
  business: string;
  title: string;
  description: string;
  timezone: string;
  slotMinutes: number;
  location: string;
  online: boolean;
  countryCode: string;
  days: { date: string; slots: string[] }[];
}

function fmt(iso: string, tz: string, opts: Intl.DateTimeFormatOptions) {
  return new Date(iso).toLocaleString("en-IN", { timeZone: tz, ...opts });
}

/** The public page at /book/<slug>: pick a free time, leave details. */
export function BookingPage({ slug }: { slug: string }) {
  const t = useTranslations("Booking");
  const [data, setData] = useState<PageData | null>(null);
  const [missing, setMissing] = useState(false);
  const [date, setDate] = useState<string | null>(null);
  const [slot, setSlot] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [note, setNote] = useState("");
  const [company, setCompany] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [booked, setBooked] = useState<{ startsAt: string; whatsapp: boolean } | null>(null);

  async function load() {
    const res = await fetch(`/api/book/${encodeURIComponent(slug)}`, { cache: "no-store" });
    if (!res.ok) {
      setMissing(true);
      return;
    }
    const d = (await res.json()) as PageData;
    setData(d);
    setDate((cur) => (cur && d.days.some((x) => x.date === cur && x.slots.length) ? cur : d.days.find((x) => x.slots.length)?.date ?? null));
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug]);

  const day = useMemo(() => data?.days.find((d) => d.date === date) ?? null, [data, date]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!slot) return;
    setSending(true);
    setError("");
    try {
      const res = await fetch(`/api/book/${encodeURIComponent(slug)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ starts_at: slot, name, phone, email, note, company }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(d?.error || t("failed"));
        if (res.status === 409) {
          setSlot(null);
          void load();
        }
        return;
      }
      setBooked({ startsAt: d.startsAt ?? slot, whatsapp: Boolean(d.whatsapp) });
    } catch {
      setError(t("failed"));
    } finally {
      setSending(false);
    }
  }

  if (missing) {
    return (
      <main className="flex min-h-screen items-center justify-center p-6 text-center">
        <p className="text-muted-foreground">{t("notAvailable")}</p>
      </main>
    );
  }
  if (!data) {
    return (
      <main className="flex min-h-screen items-center justify-center">
        <Loader2 className="size-6 animate-spin text-primary" />
      </main>
    );
  }

  const tz = data.timezone;

  if (booked) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-muted/30 p-4">
        <div className="w-full max-w-md space-y-3 rounded-2xl border border-border bg-card p-8 text-center shadow-sm">
          <CalendarCheck className="mx-auto size-10 text-primary" />
          <h1 className="text-xl font-semibold">{t("bookedHeading")}</h1>
          <p className="text-sm">
            {fmt(booked.startsAt, tz, { weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit", hour12: true })}
          </p>
          <p className="text-sm text-muted-foreground">{data.business}</p>
          <p className="text-sm text-muted-foreground">{booked.whatsapp ? t("whatsappSent") : t("weWillConfirm")}</p>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-muted/30 p-4 md:py-10">
      <div className="mx-auto max-w-3xl overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
        <div className="space-y-2 border-b border-border p-6">
          <p className="text-sm text-muted-foreground">{data.business}</p>
          <h1 className="text-2xl font-semibold">{data.title || t("defaultTitle")}</h1>
          {data.description && <p className="whitespace-pre-line text-sm text-muted-foreground">{data.description}</p>}
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
            <span className="flex items-center gap-1">
              <Clock className="size-4" />
              {t("minutes", { n: data.slotMinutes })}
            </span>
            {data.online && (
              <span className="flex items-center gap-1">
                <Video className="size-4" />
                {t("online")}
              </span>
            )}
            {data.location && (
              <span className="flex items-center gap-1">
                <MapPin className="size-4" />
                {data.location}
              </span>
            )}
          </div>
        </div>

        <div className="space-y-5 p-6">
          {!data.days.some((d) => d.slots.length) ? (
            <p className="py-8 text-center text-sm text-muted-foreground">{t("noSlots")}</p>
          ) : (
            <>
              <div className="space-y-2">
                <h2 className="text-sm font-semibold">{t("pickDay")}</h2>
                <div className="flex gap-2 overflow-x-auto pb-1">
                  {data.days
                    .filter((d) => d.slots.length)
                    .map((d) => {
                      const iso = `${d.date}T12:00:00Z`;
                      const active = d.date === date;
                      return (
                        <button
                          key={d.date}
                          type="button"
                          onClick={() => {
                            setDate(d.date);
                            setSlot(null);
                          }}
                          className={`min-w-16 shrink-0 rounded-lg border px-3 py-2 text-center ${
                            active ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-muted"
                          }`}
                        >
                          <div className="text-xs">{fmt(iso, "UTC", { weekday: "short" })}</div>
                          <div className="text-lg font-semibold leading-tight">{fmt(iso, "UTC", { day: "numeric" })}</div>
                          <div className="text-xs">{fmt(iso, "UTC", { month: "short" })}</div>
                        </button>
                      );
                    })}
                </div>
              </div>

              {day && (
                <div className="space-y-2">
                  <h2 className="text-sm font-semibold">{t("pickTime")}</h2>
                  <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
                    {day.slots.map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => setSlot(s)}
                        className={`rounded-md border px-2 py-2 text-sm ${
                          s === slot ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-muted"
                        }`}
                      >
                        {fmt(s, tz, { hour: "numeric", minute: "2-digit", hour12: true })}
                      </button>
                    ))}
                  </div>
                  <p className="text-xs text-muted-foreground">{t("timezone", { tz })}</p>
                </div>
              )}

              {slot && (
                <form onSubmit={submit} className="space-y-3 border-t border-border pt-5">
                  <p className="text-sm font-medium">
                    {fmt(slot, tz, { weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit", hour12: true })}
                  </p>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor="bk-name">{t("name")}</Label>
                      <Input id="bk-name" required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="bk-phone">{t("phone")}</Label>
                      <Input
                        id="bk-phone"
                        required
                        type="tel"
                        maxLength={30}
                        placeholder={`+${data.countryCode} ...`}
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        autoComplete="tel"
                      />
                    </div>
                    <div className="space-y-1.5 sm:col-span-2">
                      <Label htmlFor="bk-email">{t("email")}</Label>
                      <Input id="bk-email" type="email" maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
                    </div>
                    <div className="space-y-1.5 sm:col-span-2">
                      <Label htmlFor="bk-note">{t("note")}</Label>
                      <Textarea id="bk-note" maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
                    </div>
                    <div className="hidden" aria-hidden="true">
                      <label htmlFor="bk-company">Company</label>
                      <input id="bk-company" tabIndex={-1} autoComplete="off" value={company} onChange={(e) => setCompany(e.target.value)} />
                    </div>
                  </div>
                  <p className="text-xs text-muted-foreground">{t("consent", { business: data.business })}</p>
                  {error && <p className="text-sm text-destructive">{error}</p>}
                  <Button type="submit" disabled={sending} className="w-full sm:w-auto">
                    {sending && <Loader2 className="mr-2 size-4 animate-spin" />}
                    {t("confirm")}
                  </Button>
                </form>
              )}
            </>
          )}
        </div>
      </div>
      <p className="mt-4 text-center text-xs text-muted-foreground">{t("poweredBy")}</p>
    </main>
  );
}
