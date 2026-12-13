"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { BellRing, Check, Loader2, MessageCircle, Monitor, Plus, SkipForward, UserCheck, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type Status = "booked" | "arrived" | "called" | "done" | "skipped" | "cancelled";

interface Token {
  id: string;
  token_no: number;
  name: string | null;
  phone: string | null;
  status: Status;
  source: "whatsapp" | "reception";
  conversation_id: string | null;
  created_at: string;
}

interface Session {
  key: string;
  name: string;
  start: string;
  end: string;
}

interface Data {
  settings: { enabled: boolean; sessions: Session[]; max_tokens: number; display_token: string | null };
  date: string;
  session: string;
  today: string;
  tokens: Token[];
}

const SELECT_CLASS =
  "h-9 rounded-lg border border-input bg-transparent px-2 text-sm text-foreground outline-none focus-visible:border-ring dark:bg-input/30";

const STATUS_STYLE: Record<Status, string> = {
  booked: "bg-sky-500/10 text-sky-700 dark:text-sky-300",
  arrived: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  called: "bg-primary/15 text-primary",
  done: "bg-muted text-muted-foreground",
  skipped: "bg-amber-500/10 text-amber-700 dark:text-amber-300",
  cancelled: "bg-muted text-muted-foreground line-through",
};

/** /tokens: the clinic's queue for one session (migration 101). */
export function ClinicTokens() {
  const t = useTranslations("ClinicTokens");
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [date, setDate] = useState<string>("");
  const [session, setSession] = useState<string>("");
  const [busy, setBusy] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");

  const load = useCallback(async () => {
    const q = new URLSearchParams();
    if (date) q.set("date", date);
    if (session) q.set("session", session);
    const res = await fetch(`/api/clinic-tokens?${q.toString()}`, { cache: "no-store" });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(d.error ?? t("loadError"));
      return;
    }
    setError(null);
    setData(d);
  }, [date, session, t]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
    const timer = setInterval(load, 15_000);
    return () => clearInterval(timer);
  }, [load]);

  async function act(path: string, body: Record<string, unknown>, method = "POST", key = path) {
    setBusy(key);
    try {
      const res = await fetch(path, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) toast.error(d.error ?? t("actionError"));
      await load();
      return res.ok ? d : null;
    } finally {
      setBusy(null);
    }
  }

  if (error) return <p className="text-sm text-destructive">{error}</p>;
  if (!data) return <Loader2 className="size-5 animate-spin text-primary" />;

  const { settings, tokens } = data;
  const serving = tokens.find((x) => x.status === "called");
  const waiting = tokens.filter((x) => x.status === "booked" || x.status === "arrived");
  const used = tokens.filter((x) => x.status !== "cancelled").length;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">{t("pageTitle")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t("pageDesc")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Input type="date" className="w-40" value={data.date} onChange={(e) => setDate(e.target.value)} aria-label={t("date")} />
          <select className={SELECT_CLASS} value={data.session} onChange={(e) => setSession(e.target.value)} aria-label={t("session")}>
            {settings.sessions.map((s) => (
              <option key={s.key} value={s.key}>
                {s.name} ({s.start} to {s.end})
              </option>
            ))}
          </select>
          {settings.display_token && (
            <Button variant="outline" size="sm" render={<a href={`/tv/${settings.display_token}`} target="_blank" rel="noopener noreferrer" />}>
              <Monitor className="size-4" />
              {t("openTv")}
            </Button>
          )}
        </div>
      </div>

      {!settings.enabled && (
        <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-800 dark:text-amber-200">
          {t("offNotice")}{" "}
          <Link href="/settings?tab=clinic-tokens" className="underline">
            {t("openSettings")}
          </Link>
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="flex items-center justify-between gap-4 rounded-xl border border-border bg-card p-5">
          <div>
            <p className="text-xs uppercase tracking-wide text-muted-foreground">{t("nowServing")}</p>
            <p className="text-5xl font-bold text-primary">{serving ? serving.token_no : "–"}</p>
            {serving?.name && <p className="mt-1 text-sm text-foreground">{serving.name}</p>}
            <p className="mt-1 text-xs text-muted-foreground">
              {t("counts", { waiting: waiting.length, used, max: settings.max_tokens })}
            </p>
          </div>
          <Button
            size="lg"
            className="h-14 px-6 text-base"
            disabled={busy !== null}
            onClick={() => act("/api/clinic-tokens/call-next", { date: data.date, session: data.session })}
          >
            {busy === "/api/clinic-tokens/call-next" ? <Loader2 className="size-5 animate-spin" /> : <BellRing className="size-5" />}
            {t("callNext")}
          </Button>
        </div>

        <form
          className="space-y-2 rounded-xl border border-border bg-card p-5"
          onSubmit={async (e) => {
            e.preventDefault();
            const d = await act("/api/clinic-tokens", { name, phone, date: data.date, session: data.session }, "POST", "walk-in");
            if (d?.token) {
              toast.success(t("walkInDone", { no: d.token.token_no }));
              setName("");
              setPhone("");
            }
          }}
        >
          <p className="text-sm font-medium text-foreground">{t("walkIn")}</p>
          <div className="flex flex-wrap gap-2">
            <Input className="min-w-40 flex-1" placeholder={t("patientName")} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
            <Input className="w-40" placeholder={t("phoneOptional")} value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={30} />
            <Button type="submit" disabled={busy !== null || !name.trim()}>
              {busy === "walk-in" ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}
              {t("giveToken")}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">{t("walkInHint")}</p>
        </form>
      </div>

      {tokens.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">{t("empty")}</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2">{t("colToken")}</th>
                <th className="px-3 py-2">{t("colPatient")}</th>
                <th className="px-3 py-2">{t("colStatus")}</th>
                <th className="px-3 py-2 text-right">{t("colActions")}</th>
              </tr>
            </thead>
            <tbody>
              {tokens.map((x) => {
                const row = (action: string) => act(`/api/clinic-tokens/${x.id}`, { action }, "PATCH", `${x.id}:${action}`);
                const spin = (action: string) => busy === `${x.id}:${action}`;
                return (
                  <tr key={x.id} className={`border-t border-border ${x.status === "called" ? "bg-primary/5" : ""}`}>
                    <td className="px-3 py-2 text-lg font-semibold text-foreground">{x.token_no}</td>
                    <td className="px-3 py-2">
                      <p className="text-foreground">{x.name || t("noName")}</p>
                      <p className="flex items-center gap-1 text-xs text-muted-foreground">
                        {x.source === "whatsapp" && <MessageCircle className="size-3 text-emerald-600" />}
                        {x.phone || (x.source === "reception" ? t("walkInLabel") : "")}
                      </p>
                    </td>
                    <td className="px-3 py-2">
                      <span className={`rounded-full px-2 py-0.5 text-xs ${STATUS_STYLE[x.status]}`}>{t(`status_${x.status}`)}</span>
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex flex-wrap justify-end gap-1">
                        {(x.status === "booked" || x.status === "skipped") && (
                          <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => row("arrived")}>
                            {spin("arrived") ? <Loader2 className="size-3.5 animate-spin" /> : <UserCheck className="size-3.5" />}
                            {t("arrived")}
                          </Button>
                        )}
                        {(x.status === "booked" || x.status === "arrived" || x.status === "skipped") && (
                          <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => row("call")}>
                            {spin("call") ? <Loader2 className="size-3.5 animate-spin" /> : <BellRing className="size-3.5" />}
                            {t("call")}
                          </Button>
                        )}
                        {x.status === "called" && (
                          <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => row("done")}>
                            {spin("done") ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />}
                            {t("done")}
                          </Button>
                        )}
                        {(x.status === "booked" || x.status === "arrived" || x.status === "called") && (
                          <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => row("skip")} aria-label={t("skip")}>
                            <SkipForward className="size-3.5" />
                            {t("skip")}
                          </Button>
                        )}
                        {(x.status === "booked" || x.status === "arrived" || x.status === "skipped") && (
                          <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => row("cancel")} aria-label={t("cancel")}>
                            <X className="size-3.5" />
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
