"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, Download, ExternalLink, Loader2, Plus, Send, Trash2, Upload } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { confirmSend } from "@/components/send-preview/confirm-send-dialog";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useCan } from "@/hooks/use-can";
import { createClient } from "@/lib/supabase/client";
import { EXAM_SAMPLE_CSV, EXAM_TEMPLATE_NAME, examTemplatePayload } from "@/lib/school/marks";

import { SELECT_CLASS } from "./student-dialog";
import { useReadSheet } from "@/hooks/use-read-sheet";
import { downloadCsvAsXlsx, SHEET_ACCEPT } from "@/lib/sheets";

interface Exam {
  id: string;
  name: string;
  exam_date: string | null;
  status: "draft" | "sending" | "sent";
  sent_count: number;
  failed_count: number;
  last_error: string | null;
  created_at: string;
}

interface Result {
  id: string;
  student_id: string;
  total: number;
  max_total: number;
  percent: number;
  grade: string;
  token: string;
  wa_status: "sending" | "sent" | "failed" | "skipped" | null;
  wa_error: string | null;
  email_status: "sent" | "failed" | "skipped" | null;
  viewed_at: string | null;
}

interface StudentInfo {
  id: string;
  name: string;
  class_name: string;
  section: string;
  roll_no: string;
  contact_id: string | null;
}

interface Template {
  name: string;
  language: string;
  status: string;
  buttons: { type?: string; url?: string; text?: string }[] | null;
  body_text?: string | null;
}

type Unmatched = { row: number; reason: string }[];

const num = (n: number) => (Number.isInteger(Number(n)) ? String(Number(n)) : Number(n).toFixed(1));

function downloadSample() {
  downloadCsvAsXlsx(EXAM_SAMPLE_CSV, "marks-sample.xlsx", "Marks");
}

function showUnmatched(t: ReturnType<typeof useTranslations>, list: Unmatched | undefined) {
  if (!list?.length) return;
  const first = list.slice(0, 4).map((u) => t("importRow", { row: u.row, reason: u.reason })).join("\n");
  toast.warning(`${t("unmatched", { count: list.length })}\n${first}`, { duration: 15000 });
}

/** School > Results: exams, marks upload, progress cards, sending. */
export function ResultsTab() {
  const t = useTranslations("School");
  const [exams, setExams] = useState<Exam[] | null>(null);
  const [counts, setCounts] = useState<Record<string, { students: number; viewed: number }>>({});
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/school/exams", { cache: "no-store" })
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (cancelled) return;
        if (!r.ok) setError(d.error ?? t("loadError"));
        else {
          setExams(d.exams ?? []);
          setCounts(d.counts ?? {});
        }
      })
      .catch(() => !cancelled && setError(t("loadError")));
    return () => {
      cancelled = true;
    };
  }, [t, reload]);

  if (openId) return <ExamDetail id={openId} onBack={() => { setOpenId(null); setReload((n) => n + 1); }} />;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">{t("resultsIntro")}</p>
        <Button size="sm" onClick={() => setNewOpen(true)}>
          <Plus className="size-4" /> {t("newExam")}
        </Button>
      </div>
      {error ? (
        <p className="text-sm text-destructive">{error}</p>
      ) : !exams ? (
        <Loader2 className="size-5 animate-spin text-primary" />
      ) : exams.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
          <p>{t("noExams")}</p>
          <p className="mt-1 text-xs">{t("noExamsHint")}</p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">{t("examName")}</th>
                <th className="px-3 py-2 font-medium">{t("students")}</th>
                <th className="px-3 py-2 font-medium">{t("status")}</th>
                <th className="px-3 py-2 font-medium">{t("viewed")}</th>
              </tr>
            </thead>
            <tbody>
              {exams.map((e) => (
                <tr key={e.id} className="cursor-pointer border-t border-border hover:bg-muted/30" onClick={() => setOpenId(e.id)}>
                  <td className="px-3 py-2">
                    <p className="font-medium text-foreground">{e.name}</p>
                    {e.exam_date && <p className="text-xs text-muted-foreground">{e.exam_date}</p>}
                  </td>
                  <td className="px-3 py-2">{counts[e.id]?.students ?? 0}</td>
                  <td className="px-3 py-2">
                    {e.status === "draft" ? t("examDraft") : e.status === "sending" ? t("examSending") : t("examSent", { sent: e.sent_count, failed: e.failed_count })}
                  </td>
                  <td className="px-3 py-2">{e.status === "draft" ? "-" : counts[e.id]?.viewed ?? 0}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <NewExamDialog open={newOpen} onOpenChange={setNewOpen} onCreated={(id) => setOpenId(id)} />
    </div>
  );
}

function NewExamDialog({ open, onOpenChange, onCreated }: { open: boolean; onOpenChange: (v: boolean) => void; onCreated: (id: string) => void }) {
  const t = useTranslations("School");
  const readSheet = useReadSheet();
  const [name, setName] = useState("");
  const [date, setDate] = useState("");
  const [max, setMax] = useState("100");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);

  async function create() {
    if (!file) return;
    setBusy(true);
    try {
      const csv = await readSheet(file);
      if (csv === null) return;
      const res = await fetch("/api/school/exams", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, exam_date: date, default_max: Number(max), csv }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(d.error ?? t("saveError"));
        showUnmatched(t, d.unmatched);
        return;
      }
      toast.success(t("examCreated", { count: d.matched }));
      showUnmatched(t, d.unmatched);
      onOpenChange(false);
      setName("");
      setDate("");
      setFile(null);
      onCreated(d.id);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("newExam")}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1">
            <Label htmlFor="ex-name" className="text-xs">{t("examName")}</Label>
            <Input id="ex-name" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} placeholder={t("examPlaceholder")} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor="ex-date" className="text-xs">{t("examDate")}</Label>
              <Input id="ex-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="ex-max" className="text-xs">{t("defaultMax")}</Label>
              <Input id="ex-max" type="number" min={1} max={1000} value={max} onChange={(e) => setMax(e.target.value)} />
            </div>
          </div>
          <div className="space-y-1">
            <Label htmlFor="ex-file" className="text-xs">{t("marksFile")}</Label>
            <Input id="ex-file" type="file" accept={SHEET_ACCEPT} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </div>
          <p className="text-xs text-muted-foreground">{t("marksHint")}</p>
          <Button variant="ghost" size="sm" onClick={downloadSample}>
            <Download className="size-4" /> {t("marksSample")}
          </Button>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>{t("cancel")}</Button>
          <Button onClick={create} disabled={busy || !name.trim() || !file}>
            {busy && <Loader2 className="size-4 animate-spin" />} {t("uploadMarks")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ExamDetail({ id, onBack }: { id: string; onBack: () => void }) {
  const t = useTranslations("School");
  const readSheet = useReadSheet();
  const canSend = useCan("edit-settings");
  const [d, setD] = useState<{ exam: Exam; results: Result[]; students: Record<string, StudentInfo>; parents: Record<string, { name: string | null; phone: string | null; email: string | null }> } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sendOpen, setSendOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    const r = await fetch(`/api/school/exams/${id}`, { cache: "no-store" });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) setError(j.error ?? t("loadError"));
    else setD(j);
  }, [id, t]);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/school/exams/${id}`, { cache: "no-store" })
      .then(async (r) => {
        const j = await r.json().catch(() => ({}));
        if (cancelled) return;
        if (!r.ok) setError(j.error ?? t("loadError"));
        else setD(j);
      })
      .catch(() => !cancelled && setError(t("loadError")));
    return () => {
      cancelled = true;
    };
  }, [id, t]);

  // While sending, refresh every 20 seconds.
  useEffect(() => {
    if (d?.exam.status !== "sending") return;
    const h = setInterval(load, 20000);
    return () => clearInterval(h);
  }, [d?.exam.status, load]);

  async function replace(file: File) {
    setBusy(true);
    try {
      const csv = await readSheet(file);
      if (csv === null) return;
      const r = await fetch(`/api/school/exams/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ csv }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) toast.error(j.error ?? t("saveError"));
      else toast.success(t("examCreated", { count: j.matched }));
      showUnmatched(t, j.unmatched);
      load();
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function remove() {
    if (!window.confirm(t("deleteExamConfirm"))) return;
    const r = await fetch(`/api/school/exams/${id}`, { method: "DELETE" });
    if (r.ok) onBack();
    else toast.error(t("saveError"));
  }

  const statusText = (r: Result) => {
    if (!r.wa_status) return d?.exam.status === "draft" ? "" : t("waWaiting");
    if (r.wa_status === "sent") return t("waSent");
    if (r.wa_status === "sending") return t("examSending");
    if (r.wa_status === "skipped") return t("waSkipped");
    return t("waFailed");
  };

  return (
    <div className="space-y-4">
      <Button variant="ghost" size="sm" onClick={onBack}>
        <ArrowLeft className="size-4" /> {t("allExams")}
      </Button>
      {error ? (
        <p className="text-sm text-destructive">{error}</p>
      ) : !d ? (
        <Loader2 className="size-5 animate-spin text-primary" />
      ) : (
        <>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold text-foreground">{d.exam.name}</h2>
              <p className="text-xs text-muted-foreground">
                {d.exam.status === "draft"
                  ? t("examDraftHint", { count: d.results.length })
                  : d.exam.status === "sending"
                    ? t("examSendingHint")
                    : t("examSent", { sent: d.exam.sent_count, failed: d.exam.failed_count })}
              </p>
              {d.exam.last_error && <p className="mt-1 text-xs text-destructive">{d.exam.last_error}</p>}
            </div>
            {canSend && (
              <div className="flex flex-wrap gap-2">
                {d.exam.status === "draft" && (
                  <>
                    <Button variant="outline" size="sm" disabled={busy} onClick={() => fileRef.current?.click()}>
                      {busy ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />} {t("replaceMarks")}
                    </Button>
                    <input ref={fileRef} type="file" accept={SHEET_ACCEPT} className="hidden" onChange={(e) => e.target.files?.[0] && replace(e.target.files[0])} />
                    <Button size="sm" onClick={() => setSendOpen(true)}>
                      <Send className="size-4" /> {t("sendToParents")}
                    </Button>
                  </>
                )}
                <Button variant="ghost" size="icon-sm" aria-label={t("delete")} onClick={remove}>
                  <Trash2 className="size-4" />
                </Button>
              </div>
            )}
          </div>

          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-medium">{t("className")}</th>
                  <th className="px-3 py-2 font-medium">{t("studentName")}</th>
                  <th className="px-3 py-2 text-right font-medium">{t("total")}</th>
                  <th className="px-3 py-2 text-right font-medium">%</th>
                  <th className="px-3 py-2 font-medium">{t("grade")}</th>
                  <th className="px-3 py-2 font-medium">{t("parent")}</th>
                  <th className="px-3 py-2 font-medium">WhatsApp</th>
                  <th className="px-3 py-2 font-medium">{t("viewed")}</th>
                  <th className="px-3 py-2" />
                </tr>
              </thead>
              <tbody>
                {d.results.map((r) => {
                  const s = d.students[r.student_id];
                  const p = s?.contact_id ? d.parents[s.contact_id] : undefined;
                  return (
                    <tr key={r.id} className="border-t border-border">
                      <td className="whitespace-nowrap px-3 py-2 text-muted-foreground">
                        {s ? `${s.class_name}${s.section ? ` ${s.section}` : ""}${s.roll_no ? ` · ${s.roll_no}` : ""}` : ""}
                      </td>
                      <td className="px-3 py-2 font-medium text-foreground">{s?.name}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-right">{num(r.total)} / {num(r.max_total)}</td>
                      <td className="px-3 py-2 text-right">{num(r.percent)}</td>
                      <td className="px-3 py-2">{r.grade}</td>
                      <td className="px-3 py-2 text-xs">{p ? p.name || p.phone : <span className="text-amber-600">{t("noParent")}</span>}</td>
                      <td className="px-3 py-2 text-xs" title={r.wa_error ?? undefined}>
                        <span className={r.wa_status === "failed" || r.wa_status === "skipped" ? "text-destructive" : ""}>{statusText(r)}</span>
                        {r.email_status === "sent" && <span className="block text-muted-foreground">{t("emailSent")}</span>}
                      </td>
                      <td className="px-3 py-2 text-xs">{r.viewed_at ? t("yes") : ""}</td>
                      <td className="px-3 py-2 text-right">
                        <a href={`/card/${r.token}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-primary hover:underline">
                          {t("card")} <ExternalLink className="size-3" />
                        </a>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <SendDialog open={sendOpen} onOpenChange={setSendOpen} examId={id} count={d.results.length} onSent={load} />
        </>
      )}
    </div>
  );
}

function SendDialog({ open, onOpenChange, examId, count, onSent }: { open: boolean; onOpenChange: (v: boolean) => void; examId: string; count: number; onSent: () => void }) {
  const t = useTranslations("School");
  const tc = useTranslations("SendCheck");
  const [templates, setTemplates] = useState<Template[]>([]);
  const [choice, setChoice] = useState("");
  const [email, setEmail] = useState(true);
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    createClient()
      .from("message_templates")
      .select("name, language, status, buttons, body_text")
      .in("status", ["APPROVED", "PENDING", "IN_APPEAL"])
      .order("name")
      .then(({ data }) => {
        if (cancelled) return;
        const list = (data ?? []) as Template[];
        setTemplates(list);
        const ok = list.find((tp) => tp.name === EXAM_TEMPLATE_NAME && tp.status === "APPROVED");
        if (ok) setChoice(`${ok.name}|${ok.language}`);
      });
    return () => {
      cancelled = true;
    };
  }, [open, reload]);

  const usable = templates.filter(
    (tp) => tp.status === "APPROVED" && (tp.buttons ?? []).some((b) => String(b?.type).toUpperCase() === "URL" && /\{\{1\}\}/.test(b?.url ?? ""))
  );
  const suggested = templates.find((tp) => tp.name === EXAM_TEMPLATE_NAME);

  async function createTemplate() {
    setBusy(true);
    try {
      const res = await fetch("/api/whatsapp/templates/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(examTemplatePayload(`${window.location.origin}/card/`, t("cardButton"))),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) toast.error(d.error ?? t("saveError"));
      else toast.success(t("templateCreated"));
      setReload((n) => n + 1);
    } finally {
      setBusy(false);
    }
  }

  async function send() {
    const tpl = templates.find((tp) => tp.name === choice);
    if (tpl && !(await confirmSend({
      title: tpl.name,
      recipient: { name: null, whatsapp: null, email: null, count },
      parts: [
        {
          channel: "whatsapp",
          kind: "template",
          text: tpl.body_text ?? "",
          buttons: (tpl.buttons ?? []).map((b) => b.text ?? "").filter(Boolean),
        },
      ],
      notes: [tc("schoolValuesNote")],
    }))) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/school/exams/${examId}/send`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ template: choice, send_email: email }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(d.error ?? t("saveError"));
        return;
      }
      toast.success(t("sendingStarted"));
      onOpenChange(false);
      onSent();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("sendToParents")}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3 text-sm">
          <p className="text-muted-foreground">{t("sendIntro", { count })}</p>
          <div className="space-y-1">
            <Label htmlFor="ex-tpl" className="text-xs">{t("waTemplate")}</Label>
            <select id="ex-tpl" className={`${SELECT_CLASS} w-full`} value={choice} onChange={(e) => setChoice(e.target.value)}>
              <option value="">{t("chooseTemplate")}</option>
              {usable.map((tp) => (
                <option key={`${tp.name}|${tp.language}`} value={`${tp.name}|${tp.language}`}>
                  {tp.name} ({tp.language})
                </option>
              ))}
            </select>
          </div>
          {!suggested ? (
            <div className="rounded-lg border border-dashed border-border p-3 text-xs text-muted-foreground">
              <p>{t("templateMissing")}</p>
              <Button variant="outline" size="sm" className="mt-2" disabled={busy} onClick={createTemplate}>
                {t("createTemplate")}
              </Button>
            </div>
          ) : suggested.status !== "APPROVED" ? (
            <p className="text-xs text-muted-foreground">{t("templatePending", { name: EXAM_TEMPLATE_NAME })}</p>
          ) : null}
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={email} onCheckedChange={(v) => setEmail(v === true)} />
            {t("alsoEmail")}
          </label>
          <p className="text-xs text-muted-foreground">{t("sendCost")}</p>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>{t("cancel")}</Button>
          <Button onClick={send} disabled={busy || !choice}>
            {busy && <Loader2 className="size-4 animate-spin" />} {t("sendNow")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
