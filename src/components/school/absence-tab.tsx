"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Loader2, Send, Undo2, Upload } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { confirmSend } from "@/components/send-preview/confirm-send-dialog";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { createClient } from "@/lib/supabase/client";
import { ABSENCE_TEMPLATE_NAME, absenceTemplatePayload, todayInIndia } from "@/lib/school/absence-template";

import { SELECT_CLASS, type ParentInfo, type StudentRow } from "./student-dialog";
import { useReadSheet } from "@/hooks/use-read-sheet";
import { SHEET_ACCEPT } from "@/lib/sheets";

interface Alert {
  id: string;
  student_id: string;
  status: "sending" | "sent" | "failed" | "skipped" | null;
  error: string | null;
}

interface Template {
  name: string;
  language: string;
  status: string;
  body_text?: string | null;
  buttons?: { text?: string }[] | null;
}

const daysBack = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

/** School > Absence: tick who is absent; parents get a WhatsApp message. */
export function AbsenceTab() {
  const t = useTranslations("School");
  const tc = useTranslations("SendCheck");
  const readSheet = useReadSheet();
  const today = todayInIndia();
  const [date, setDate] = useState(today);
  const [classes, setClasses] = useState<Record<string, string[]>>({});
  const [cls, setCls] = useState("");
  const [section, setSection] = useState("");
  const [allStudents, setAllStudents] = useState<Record<string, StudentRow>>({});
  const [parents, setParents] = useState<Record<string, ParentInfo>>({});
  const [alerts, setAlerts] = useState<Alert[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [templates, setTemplates] = useState<Template[]>([]);
  const [choice, setChoice] = useState("");
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // Every active student once, for names in the day's list and the class filter.
  useEffect(() => {
    let cancelled = false;
    fetch("/api/school/students", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        if (cancelled || !d.students) return;
        setClasses(d.classes ?? {});
        setParents(d.parents ?? {});
        setAllStudents(Object.fromEntries((d.students as StudentRow[]).map((s) => [s.id, s])));
      })
      .catch(() => {});
    createClient()
      .from("message_templates")
      .select("name, language, status, body_text, buttons")
      .in("status", ["APPROVED", "PENDING", "IN_APPEAL"])
      .order("name")
      .then(({ data }) => {
        if (cancelled) return;
        const list = (data ?? []) as Template[];
        setTemplates(list);
        const ok = list.find((tp) => tp.name === ABSENCE_TEMPLATE_NAME && tp.status === "APPROVED");
        if (ok) setChoice(`${ok.name}|${ok.language}`);
      });
    return () => {
      cancelled = true;
    };
  }, [reload]);

  // The day's alerts; refreshed every 20 seconds while some are waiting.
  useEffect(() => {
    let cancelled = false;
    const load = () =>
      fetch(`/api/school/absence?date=${date}`, { cache: "no-store" })
        .then(async (r) => {
          const d = await r.json().catch(() => ({}));
          if (cancelled) return;
          if (!r.ok) setError(d.error ?? t("loadError"));
          else {
            setError(null);
            setAlerts(d.alerts ?? []);
          }
        })
        .catch(() => {});
    load();
    const h = setInterval(load, 20000);
    return () => {
      cancelled = true;
      clearInterval(h);
    };
  }, [date, reload, t]);

  // Students of the chosen class.
  const students = useMemo(() => {
    const list = Object.values(allStudents).filter((s) => s.class_name === cls && (!section || s.section === section));
    return list.sort((a, b) => a.section.localeCompare(b.section) || (Number(a.roll_no) || 9999) - (Number(b.roll_no) || 9999) || a.name.localeCompare(b.name));
  }, [cls, section, allStudents]);

  const alertFor = new Map((alerts ?? []).map((a) => [a.student_id, a]));
  const approved = templates.filter((tp) => tp.status === "APPROVED");
  const suggested = templates.find((tp) => tp.name === ABSENCE_TEMPLATE_NAME);

  const toggle = (id: string, v: boolean) =>
    setPicked((p) => {
      const n = new Set(p);
      if (v) n.add(id);
      else n.delete(id);
      return n;
    });

  async function send(body: Record<string, unknown>) {
    const tpl = templates.find((tp) => tp.name === choice);
    const count = Array.isArray(body.student_ids) ? body.student_ids.length : undefined;
    if (tpl && !(await confirmSend({
      title: tpl.name,
      recipient: { name: null, whatsapp: null, email: null
        , count },
      parts: [
        {
          channel: "whatsapp",
          kind: "template",
          text: tpl.body_text ?? "",
          buttons: (tpl.buttons ?? []).map((b) => b.text ?? "").filter(Boolean),
        },
      ],
      notes: [tc("schoolValuesNote")],
    }))) {
      if (fileRef.current) fileRef.current.value = "";
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/school/absence", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ date, template: choice, ...body }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(d.error ?? t("saveError"));
        return;
      }
      toast.success(t("absenceQueued", { count: d.added }));
      if (d.unmatched?.length) {
        const first = d.unmatched.slice(0, 4).map((u: { row: number; reason: string }) => t("importRow", { row: u.row, reason: u.reason })).join("\n");
        toast.warning(`${t("unmatched", { count: d.unmatched.length })}\n${first}`, { duration: 15000 });
      }
      setPicked(new Set());
      setReload((n) => n + 1);
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function undo(a: Alert) {
    const r = await fetch(`/api/school/absence?id=${a.id}`, { method: "DELETE" });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) toast.error(d.error ?? t("saveError"));
    setReload((n) => n + 1);
  }

  async function createTemplate() {
    setBusy(true);
    try {
      const res = await fetch("/api/whatsapp/templates/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(absenceTemplatePayload()),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) toast.error(d.error ?? t("saveError"));
      else toast.success(t("templateCreated"));
      setReload((n) => n + 1);
    } finally {
      setBusy(false);
    }
  }

  const statusText = (a: Alert) =>
    a.status === "sent" ? t("waSent") : a.status === "failed" ? t("waFailed") : a.status === "skipped" ? t("waSkipped") : t("waWaiting");
  const sections = cls ? classes[cls] ?? [] : [];

  return (
    <div className="space-y-5">
      <p className="text-sm text-muted-foreground">{t("absenceIntro")}</p>

      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1">
          <Label htmlFor="ab-date" className="text-xs">{t("date")}</Label>
          <Input id="ab-date" type="date" className="h-9 w-40" value={date} min={daysBack(today, 3)} max={today} onChange={(e) => e.target.value && setDate(e.target.value)} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="ab-tpl" className="text-xs">{t("waTemplate")}</Label>
          <select id="ab-tpl" className={SELECT_CLASS} value={choice} onChange={(e) => setChoice(e.target.value)}>
            <option value="">{t("chooseTemplate")}</option>
            {approved.map((tp) => (
              <option key={`${tp.name}|${tp.language}`} value={`${tp.name}|${tp.language}`}>{tp.name} ({tp.language})</option>
            ))}
          </select>
        </div>
        <Button variant="outline" size="sm" disabled={busy || !choice} onClick={() => fileRef.current?.click()}>
          <Upload className="size-4" /> {t("absentUpload")}
        </Button>
        <input ref={fileRef} type="file" accept={SHEET_ACCEPT} className="hidden" onChange={async (e) => { const f = e.target.files?.[0]; const csv = f ? await readSheet(f) : null; if (csv !== null) send({ csv }); e.target.value = ""; }} />
      </div>
      {!suggested ? (
        <div className="rounded-lg border border-dashed border-border p-3 text-xs text-muted-foreground">
          <p>{t("absenceTemplateMissing")}</p>
          <Button variant="outline" size="sm" className="mt-2" disabled={busy} onClick={createTemplate}>{t("createTemplate")}</Button>
        </div>
      ) : suggested.status !== "APPROVED" ? (
        <p className="text-xs text-muted-foreground">{t("templatePending", { name: ABSENCE_TEMPLATE_NAME })}</p>
      ) : null}

      <section className="space-y-3 rounded-xl border border-border p-4">
        <div className="flex flex-wrap items-center gap-2">
          <select className={SELECT_CLASS} value={cls} onChange={(e) => { setCls(e.target.value); setSection(""); setPicked(new Set()); }} aria-label={t("className")}>
            <option value="">{t("pickClass")}</option>
            {Object.keys(classes).map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          {sections.length > 0 && (
            <select className={SELECT_CLASS} value={section} onChange={(e) => { setSection(e.target.value); setPicked(new Set()); }} aria-label={t("section")}>
              <option value="">{t("allSections")}</option>
              {sections.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          )}
          {cls && (
            <Button size="sm" className="ml-auto" disabled={busy || !choice || picked.size === 0} onClick={() => send({ student_ids: [...picked] })}>
              {busy ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />} {t("sendAbsence", { count: picked.size })}
            </Button>
          )}
        </div>
        {cls && (
          students.length === 0 ? (
            <p className="text-xs text-muted-foreground">{t("noStudents")}</p>
          ) : (
            <ul className="grid gap-1 sm:grid-cols-2 lg:grid-cols-3">
              {students.map((s) => {
                const a = alertFor.get(s.id);
                return (
                  <li key={s.id} className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-muted/40">
                    {a ? (
                      <span className="w-4 text-center text-destructive">✕</span>
                    ) : (
                      <Checkbox checked={picked.has(s.id)} onCheckedChange={(v) => toggle(s.id, v === true)} aria-label={s.name} />
                    )}
                    <span className="w-8 text-xs text-muted-foreground">{s.roll_no}</span>
                    <span className={a ? "text-muted-foreground" : "text-foreground"}>{s.name}</span>
                    {s.section && !section && <span className="text-xs text-muted-foreground">{s.section}</span>}
                    {a && <span className="ml-auto text-xs text-muted-foreground">{statusText(a)}</span>}
                  </li>
                );
              })}
            </ul>
          )
        )}
      </section>

      <section className="space-y-2">
        <h3 className="text-sm font-semibold text-foreground">{t("absentToday", { count: alerts?.length ?? 0 })}</h3>
        {error ? (
          <p className="text-sm text-destructive">{error}</p>
        ) : !alerts ? (
          <Loader2 className="size-5 animate-spin text-primary" />
        ) : alerts.length === 0 ? (
          <p className="text-xs text-muted-foreground">{t("noAbsent")}</p>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full text-sm">
              <tbody>
                {alerts.map((a) => {
                  const s = allStudents[a.student_id];
                  const p = s?.contact_id ? parents[s.contact_id] : undefined;
                  return (
                    <tr key={a.id} className="border-t border-border first:border-t-0">
                      <td className="whitespace-nowrap px-3 py-2 text-muted-foreground">{s ? `${s.class_name}${s.section ? ` ${s.section}` : ""}` : ""}</td>
                      <td className="px-3 py-2 font-medium text-foreground">{s?.name ?? "-"}</td>
                      <td className="px-3 py-2 text-xs">{p ? p.name || p.phone : ""}</td>
                      <td className="px-3 py-2 text-xs" title={a.error ?? undefined}>
                        <span className={a.status === "failed" || a.status === "skipped" ? "text-destructive" : ""}>{statusText(a)}</span>
                        {a.error && a.status !== "sent" && <span className="block text-muted-foreground">{a.error}</span>}
                      </td>
                      <td className="px-3 py-2 text-right">
                        {a.status === null && (
                          <Button variant="ghost" size="sm" onClick={() => undo(a)}>
                            <Undo2 className="size-4" /> {t("undo")}
                          </Button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
