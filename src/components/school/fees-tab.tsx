"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Loader2, Pencil, Plus, Trash2, Zap } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useCan } from "@/hooks/use-can";
import { createClient } from "@/lib/supabase/client";
import { FEE_TEMPLATE_NAME, GST_RATES, feeTemplatePayload, planTotal, type FeeItem } from "@/lib/school/fee-plan";

import { SELECT_CLASS } from "./student-dialog";

interface Plan {
  id: string;
  name: string;
  class_names: string[];
  bus_only: boolean;
  items: FeeItem[];
  active: boolean;
  notice_template_name: string | null;
  notice_template_language: string | null;
}

interface Term {
  id: string;
  plan_id: string;
  label: string;
  percent: number;
  issue_on: string;
  due_on: string;
  done_at: string | null;
  last_error: string | null;
}

interface Data {
  plans: Plan[];
  terms: Term[];
  billed: Record<string, { invoices: number; notices: number; skipped: number }>;
  students: Record<string, { total: number; noParent: number }>;
  invoicesReady: boolean;
}

const rupees = (paise: number) => new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 }).format(paise / 100);

/** School > Fees: fee plans that bill every student on each term's date. */
export function FeesTab() {
  const t = useTranslations("School");
  const canEdit = useCan("edit-settings");
  const [d, setD] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Plan | null | "new">(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/school/fees", { cache: "no-store" })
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
  }, [t, reload]);

  async function billNow(plan: Plan, term: Term) {
    if (!window.confirm(t("billNowConfirm", { term: term.label }))) return;
    const r = await fetch(`/api/school/fees/${plan.id}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "bill_now", term_id: term.id }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) toast.error(j.error ?? t("saveError"));
    else toast.success(t("billNowDone"));
    setReload((n) => n + 1);
  }

  async function remove(plan: Plan) {
    if (!window.confirm(t("deletePlanConfirm", { name: plan.name }))) return;
    const r = await fetch(`/api/school/fees/${plan.id}`, { method: "DELETE" });
    if (!r.ok) toast.error(t("saveError"));
    setReload((n) => n + 1);
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="max-w-2xl text-sm text-muted-foreground">{t("feesIntro")}</p>
        {canEdit && (
          <Button size="sm" onClick={() => setEditing("new")}>
            <Plus className="size-4" /> {t("newPlan")}
          </Button>
        )}
      </div>
      {d && !d.invoicesReady && (
        <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-700 dark:text-amber-300">
          {t("invoicesFirst")}{" "}
          <Link href="/settings?tab=invoices" className="font-medium underline">{t("openInvoiceSettings")}</Link>
        </p>
      )}
      {error ? (
        <p className="text-sm text-destructive">{error}</p>
      ) : !d ? (
        <Loader2 className="size-5 animate-spin text-primary" />
      ) : d.plans.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
          <p>{t("noPlans")}</p>
          <p className="mt-1 text-xs">{t("noPlansHint")}</p>
        </div>
      ) : (
        d.plans.map((p) => {
          const terms = d.terms.filter((x) => x.plan_id === p.id);
          const st = d.students[p.id] ?? { total: 0, noParent: 0 };
          return (
            <section key={p.id} className="space-y-3 rounded-xl border border-border bg-card p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h3 className="font-semibold text-foreground">
                    {p.name} {!p.active && <span className="text-xs font-normal text-muted-foreground">({t("paused")})</span>}
                  </h3>
                  <p className="text-xs text-muted-foreground">
                    {p.class_names.length ? p.class_names.join(", ") : t("allClasses")}
                    {p.bus_only ? ` · ${t("busOnly")}` : ""} · {t("planStudents", { count: st.total })}
                    {st.noParent > 0 && <span className="text-amber-600"> · {t("planNoParent", { count: st.noParent })}</span>}
                  </p>
                  <p className="mt-1 text-sm text-foreground">
                    {p.items.map((i) => `${i.name} ₹${rupees(i.amount)}`).join(" + ")} = <b>₹{rupees(planTotal(p.items))}</b> {t("perStudent")}
                  </p>
                </div>
                {canEdit && (
                  <div className="flex gap-1">
                    <Button variant="ghost" size="icon-sm" aria-label={t("editPlan")} onClick={() => setEditing(p)}><Pencil className="size-4" /></Button>
                    <Button variant="ghost" size="icon-sm" aria-label={t("delete")} onClick={() => remove(p)}><Trash2 className="size-4" /></Button>
                  </div>
                )}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="text-left text-xs text-muted-foreground">
                    <tr>
                      <th className="py-1 pr-3 font-medium">{t("term")}</th>
                      <th className="py-1 pr-3 font-medium">{t("share")}</th>
                      <th className="py-1 pr-3 font-medium">{t("billOn")}</th>
                      <th className="py-1 pr-3 font-medium">{t("dueOn")}</th>
                      <th className="py-1 pr-3 font-medium">{t("status")}</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {terms.map((term) => {
                      const b = d.billed[term.id];
                      return (
                        <tr key={term.id} className="border-t border-border">
                          <td className="py-2 pr-3 font-medium text-foreground">{term.label}</td>
                          <td className="py-2 pr-3">{Number(term.percent)}% · ₹{rupees((planTotal(p.items) * Number(term.percent)) / 100)}</td>
                          <td className="py-2 pr-3">{term.issue_on}</td>
                          <td className="py-2 pr-3">{term.due_on}</td>
                          <td className="py-2 pr-3 text-xs">
                            {b ? t("termBilled", { invoices: b.invoices, notices: b.notices }) : term.done_at ? t("termDone") : t("termScheduled")}
                            {term.last_error && <span className="block text-destructive">{term.last_error}</span>}
                          </td>
                          <td className="py-2 text-right">
                            {canEdit && p.active && (
                              <Button variant="ghost" size="sm" onClick={() => billNow(p, term)}>
                                <Zap className="size-4" /> {b ? t("billNewStudents") : t("billNow")}
                              </Button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <p className="text-xs text-muted-foreground">
                {p.notice_template_name ? t("noticeWith", { name: p.notice_template_name }) : t("noticeNone")}{" "}
                <Link href="/invoices" className="text-primary hover:underline">{t("seeInvoices")}</Link>
              </p>
            </section>
          );
        })
      )}
      {editing && (
        <PlanDialog
          plan={editing === "new" ? null : editing}
          terms={editing === "new" || !d ? [] : d.terms.filter((x) => x.plan_id === editing.id)}
          billedTerms={new Set(Object.keys(d?.billed ?? {}))}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); setReload((n) => n + 1); }}
        />
      )}
    </div>
  );
}

interface ItemDraft { name: string; amount: string; gst_rate: number; hsn: string }
interface TermDraft { id?: string; label: string; percent: string; issue_on: string; due_on: string }

function PlanDialog({ plan, terms, billedTerms, onClose, onSaved }: { plan: Plan | null; terms: Term[]; billedTerms: Set<string>; onClose: () => void; onSaved: () => void }) {
  const t = useTranslations("School");
  const [name, setName] = useState(plan?.name ?? "");
  const [classes, setClasses] = useState<string[]>(plan?.class_names ?? []);
  const [allClasses, setAllClasses] = useState<string[]>([]);
  const [busOnly, setBusOnly] = useState(plan?.bus_only ?? false);
  const [active, setActive] = useState(plan?.active ?? true);
  const [items, setItems] = useState<ItemDraft[]>(
    plan?.items.map((i) => ({ name: i.name, amount: String(i.amount / 100), gst_rate: i.gst_rate, hsn: i.hsn })) ?? [{ name: "Tuition fee", amount: "", gst_rate: 0, hsn: "" }]
  );
  const [termRows, setTermRows] = useState<TermDraft[]>(
    terms.length
      ? terms.map((x) => ({ id: x.id, label: x.label, percent: String(Number(x.percent)), issue_on: x.issue_on, due_on: x.due_on }))
      : [{ label: "Term 1", percent: "100", issue_on: "", due_on: "" }]
  );
  const [template, setTemplate] = useState(plan?.notice_template_name ? `${plan.notice_template_name}|${plan.notice_template_language ?? ""}` : "");
  const [templates, setTemplates] = useState<{ name: string; language: string; status: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/school/students", { cache: "no-store" })
      .then((r) => r.json())
      .then((j) => !cancelled && setAllClasses(Object.keys(j.classes ?? {})))
      .catch(() => {});
    createClient()
      .from("message_templates")
      .select("name, language, status")
      .in("status", ["APPROVED", "PENDING", "IN_APPEAL"])
      .order("name")
      .then(({ data }) => {
        if (cancelled) return;
        const list = (data ?? []) as { name: string; language: string; status: string }[];
        setTemplates(list);
        const ok = list.find((x) => x.name === FEE_TEMPLATE_NAME && x.status === "APPROVED");
        if (ok) setTemplate((cur) => cur || `${ok.name}|${ok.language}`);
      });
    return () => {
      cancelled = true;
    };
  }, [reload]);

  const setItem = (i: number, patch: Partial<ItemDraft>) => setItems((p) => p.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const setTerm = (i: number, patch: Partial<TermDraft>) => setTermRows((p) => p.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const toggleClass = (c: string, v: boolean) => setClasses((p) => (v ? [...p, c] : p.filter((x) => x !== c)));
  const sum = termRows.reduce((s, x) => s + (Number(x.percent) || 0), 0);
  const suggested = templates.find((x) => x.name === FEE_TEMPLATE_NAME);

  async function createTemplate() {
    setBusy(true);
    try {
      const res = await fetch("/api/whatsapp/templates/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(feeTemplatePayload(`${window.location.origin}/pay/`, t("payButton"))),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) toast.error(j.error ?? t("saveError"));
      else toast.success(t("templateCreated"));
      setReload((n) => n + 1);
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    setBusy(true);
    try {
      const body = {
        name,
        class_names: classes,
        bus_only: busOnly,
        active,
        notice_template: template,
        items: items.map((i) => ({ name: i.name, amount: Math.round(Number(i.amount) * 100), gst_rate: i.gst_rate, hsn: i.hsn })),
        terms: termRows.map((x) => ({ ...x, percent: Number(x.percent) })),
      };
      const res = await fetch(plan ? `/api/school/fees/${plan.id}` : "/api/school/fees", {
        method: plan ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(j.error ?? t("saveError"));
        return;
      }
      toast.success(t("planSaved"));
      onSaved();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{plan ? t("editPlan") : t("newPlan")}</DialogTitle>
        </DialogHeader>
        <div className="space-y-5 text-sm">
          <div className="space-y-1">
            <Label htmlFor="fp-name" className="text-xs">{t("planName")}</Label>
            <Input id="fp-name" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} placeholder={t("planPlaceholder")} />
          </div>

          <section className="space-y-2">
            <Label className="text-xs">{t("whoPays")}</Label>
            <div className="flex flex-wrap gap-x-4 gap-y-2">
              {allClasses.map((c) => (
                <label key={c} className="flex items-center gap-1.5">
                  <Checkbox checked={classes.includes(c)} onCheckedChange={(v) => toggleClass(c, v === true)} /> {c}
                </label>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">{t("noClassMeansAll")}</p>
            <label className="flex items-center gap-2">
              <Checkbox checked={busOnly} onCheckedChange={(v) => setBusOnly(v === true)} /> {t("busOnlyLabel")}
            </label>
          </section>

          <section className="space-y-2">
            <Label className="text-xs">{t("feeHeads")}</Label>
            {items.map((it, i) => (
              <div key={i} className="flex flex-wrap items-center gap-2">
                <Input className="h-9 w-48" maxLength={60} value={it.name} onChange={(e) => setItem(i, { name: e.target.value })} placeholder={t("feeName")} aria-label={t("feeName")} />
                <Input className="h-9 w-32" type="number" min={1} value={it.amount} onChange={(e) => setItem(i, { amount: e.target.value })} placeholder="₹ 48000" aria-label={t("yearAmount")} />
                <select className={SELECT_CLASS} value={it.gst_rate} onChange={(e) => setItem(i, { gst_rate: Number(e.target.value) })} aria-label="GST">
                  {GST_RATES.map((r) => <option key={r} value={r}>GST {r}%</option>)}
                </select>
                <Button variant="ghost" size="icon-sm" aria-label={t("delete")} onClick={() => setItems((p) => p.filter((_, j) => j !== i))}><Trash2 className="size-4" /></Button>
              </div>
            ))}
            <Button variant="ghost" size="sm" onClick={() => setItems((p) => [...p, { name: "", amount: "", gst_rate: 0, hsn: "" }])}><Plus className="size-4" /> {t("addFee")}</Button>
            <p className="text-xs text-muted-foreground">{t("feeHeadsHint")}</p>
          </section>

          <section className="space-y-2">
            <Label className="text-xs">{t("termsLabel")}</Label>
            {termRows.map((x, i) => {
              const locked = Boolean(x.id && billedTerms.has(x.id));
              return (
                <div key={x.id ?? `n${i}`} className="flex flex-wrap items-center gap-2">
                  <Input className="h-9 w-32" maxLength={40} value={x.label} onChange={(e) => setTerm(i, { label: e.target.value })} aria-label={t("term")} />
                  <Input className="h-9 w-20" type="number" min={1} max={100} disabled={locked} value={x.percent} onChange={(e) => setTerm(i, { percent: e.target.value })} aria-label={t("share")} />
                  <span className="text-xs text-muted-foreground">%</span>
                  <Input className="h-9 w-40" type="date" disabled={locked} value={x.issue_on} onChange={(e) => setTerm(i, { issue_on: e.target.value })} aria-label={t("billOn")} />
                  <Input className="h-9 w-40" type="date" disabled={locked} value={x.due_on} onChange={(e) => setTerm(i, { due_on: e.target.value })} aria-label={t("dueOn")} />
                  {!locked && (
                    <Button variant="ghost" size="icon-sm" aria-label={t("delete")} onClick={() => setTermRows((p) => p.filter((_, j) => j !== i))}><Trash2 className="size-4" /></Button>
                  )}
                </div>
              );
            })}
            <Button variant="ghost" size="sm" onClick={() => setTermRows((p) => [...p, { label: `Term ${p.length + 1}`, percent: "", issue_on: "", due_on: "" }])}><Plus className="size-4" /> {t("addTerm")}</Button>
            <p className={`text-xs ${sum === 100 ? "text-muted-foreground" : "text-destructive"}`}>{t("termsSum", { sum })}</p>
          </section>

          <section className="space-y-2">
            <Label htmlFor="fp-tpl" className="text-xs">{t("noticeTemplate")}</Label>
            <select id="fp-tpl" className={`${SELECT_CLASS} w-full`} value={template} onChange={(e) => setTemplate(e.target.value)}>
              <option value="">{t("noNotice")}</option>
              {templates.filter((x) => x.status === "APPROVED").map((x) => (
                <option key={`${x.name}|${x.language}`} value={`${x.name}|${x.language}`}>{x.name} ({x.language})</option>
              ))}
            </select>
            {!suggested ? (
              <div className="rounded-lg border border-dashed border-border p-3 text-xs text-muted-foreground">
                <p>{t("feeTemplateMissing")}</p>
                <Button variant="outline" size="sm" className="mt-2" disabled={busy} onClick={createTemplate}>{t("createTemplate")}</Button>
              </div>
            ) : suggested.status !== "APPROVED" ? (
              <p className="text-xs text-muted-foreground">{t("templatePending", { name: FEE_TEMPLATE_NAME })}</p>
            ) : null}
          </section>

          <label className="flex items-center gap-2">
            <Checkbox checked={active} onCheckedChange={(v) => setActive(v === true)} /> {t("planActive")}
          </label>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{t("cancel")}</Button>
          <Button onClick={save} disabled={busy || !name.trim()}>
            {busy && <Loader2 className="size-4 animate-spin" />} {t("save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
