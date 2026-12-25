"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, CheckCircle2, Circle, CircleDot, Loader2, MessageSquare, Pencil, Receipt, RotateCcw, Send, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useCan } from "@/hooks/use-can";
import { currentStageIndex, progressPercent, stageAmount } from "@/lib/projects/plan";

import { ProjectDialog } from "./project-dialog";
import { rupees, type Member, type OwnerContact, type Project, type ProjectFile, type ProjectTask, type Stage, type StageInvoice, type Update } from "./types";
import { ProjectFiles, ProjectTasks } from "./project-work";
import { UpdateComposer, type UpdateDraft } from "./update-composer";
import { showDelivery, type DeliveryResult } from "@/components/documents/delivery-dialog";
import { confirmSend, sendDocumentChecked } from "@/components/send-preview/confirm-send-dialog";
import type { SendPreview } from "@/lib/send-preview/types";

/** Loads the "Check before sending" preview of a project update. */
function updatePreview(projectId: string, body: string, photos: string[]): () => Promise<SendPreview> {
  return async () => {
    const r = await fetch(`/api/projects/${projectId}/updates`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ body, photos, preview: true }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.preview) throw new Error(j.error ?? "Could not load the preview.");
    return j.preview as SendPreview;
  };
}

type Bill = { invoiceId?: string | null; number: string | null; sent: boolean; error: string | null; delivery?: DeliveryResult | null };

interface Detail {
  project: Project;
  stages: Stage[];
  updates: Update[];
  invoices: Record<string, StageInvoice>;
  contact: OwnerContact | null;
  tasks: ProjectTask[];
  files: ProjectFile[];
  members: Member[];
}

const EMPTY: UpdateDraft = { body: "", photos: [] };

/** One project: the stage payment plan, the bills, and the updates sent. */
export function ProjectView({ id, onBack, onDeleted }: { id: string; onBack: () => void; onDeleted: () => void }) {
  const t = useTranslations("Projects");
  const tc = useTranslations("SendCheck");
  const canDelete = useCan("edit-settings");
  const [d, setD] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [editing, setEditing] = useState(false);
  const [finishing, setFinishing] = useState<Stage | null>(null);
  const [draft, setDraft] = useState<UpdateDraft>(EMPTY);
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(() => setReload((n) => n + 1), []);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/projects/${id}`, { cache: "no-store" })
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
  }, [id, t, reload]);

  async function stageAction(stage: Stage, action: "start" | "reopen" | "bill") {
    setBusy(true);
    try {
      const r = await fetch(`/api/projects/${id}/stages/${stage.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, send_bill: false }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) toast.error(j.error ?? t("saveError"));
      else if (action === "bill") await billToast(j.bill);
      refresh();
    } finally {
      setBusy(false);
    }
  }

  async function billToast(bill: Bill | null) {
    if (!bill) return;
    // Made but held back: send it only after "Check before sending".
    if (bill.invoiceId && bill.number && !bill.delivery && !bill.sent && !bill.error) {
      const result = await sendDocumentChecked("invoice", bill.invoiceId);
      if (!result) toast.info(tc("notSentYet", { number: bill.number }));
      else if (result.data.invoice?.delivery) showDelivery("invoice", { id: bill.invoiceId, number: bill.number }, result.data.invoice.delivery);
      else if (!result.ok) toast.error(result.data.error ?? t("saveError"));
      refresh();
      return;
    }
    if (bill.invoiceId && bill.number && bill.delivery) {
      showDelivery("invoice", { id: bill.invoiceId, number: bill.number }, bill.delivery);
      return;
    }
    if (bill.number && bill.sent) toast.success(t("billSent", { number: bill.number }));
    else if (bill.number) toast.warning(t("billMadeNotSent", { number: bill.number, error: bill.error ?? "" }));
    else if (bill.error) toast.error(bill.error);
  }

  async function sendUpdate() {
    const photos = draft.photos.map((p) => p.url);
    if (!(await confirmSend(updatePreview(id, draft.body, photos)))) return;
    setBusy(true);
    try {
      const r = await fetch(`/api/projects/${id}/updates`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body: draft.body, photos: draft.photos.map((p) => p.url), send: true }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) {
        toast.error(j.error ?? t("saveError"));
        return;
      }
      if (j.send_status === "sent") toast.success(t("updateSent"));
      else toast.warning(j.error ?? t("updateNotSent"));
      setDraft(EMPTY);
      refresh();
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!d || !window.confirm(t("deleteConfirm", { name: d.project.name }))) return;
    const r = await fetch(`/api/projects/${id}`, { method: "DELETE" });
    if (!r.ok) toast.error(t("saveError"));
    else onDeleted();
  }

  if (error) return <p className="text-sm text-destructive">{error}</p>;
  if (!d) return <Loader2 className="size-5 animate-spin text-primary" />;

  const { project, stages } = d;
  const progress = progressPercent(stages);
  const current = currentStageIndex(stages);
  const billed = stages.reduce((s, st) => s + (st.invoice_id ? Number(d.invoices[st.invoice_id]?.total ?? 0) : 0), 0);
  const paid = stages.reduce((s, st) => {
    const inv = st.invoice_id ? d.invoices[st.invoice_id] : null;
    return s + (inv?.status === "paid" ? Number(inv.total) : 0);
  }, 0);

  return (
    <div className="space-y-4">
      <Button variant="ghost" size="sm" onClick={onBack}><ArrowLeft className="size-4" /> {t("allProjects")}</Button>

      <section className="space-y-3 rounded-xl border border-border bg-card p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-lg font-semibold text-foreground">{project.name}</h2>
            <p className="text-xs text-muted-foreground">
              {t(`kinds.${project.kind}`)}{project.site ? ` · ${project.site}` : ""} · {t(`statuses.${project.status}`)}
            </p>
            {d.contact && (
              <p className="mt-1 text-sm">
                {t("owner")}: <Link href={`/contacts/${d.contact.id}`} className="text-primary hover:underline">{d.contact.name || d.contact.phone}</Link>
                {d.contact.phone ? <span className="text-muted-foreground"> · {d.contact.phone}</span> : null}
              </p>
            )}
          </div>
          <div className="flex gap-1">
            <Button variant="ghost" size="icon-sm" aria-label={t("editProject")} onClick={() => setEditing(true)}><Pencil className="size-4" /></Button>
            {canDelete && <Button variant="ghost" size="icon-sm" aria-label={t("delete")} onClick={remove}><Trash2 className="size-4" /></Button>}
          </div>
        </div>
        <div>
          <div className="mb-1 flex justify-between text-xs text-muted-foreground">
            <span>{t("progress", { percent: progress })}</span>
            {Number(project.contract_value) > 0 && (
              <span>{t("moneySummary", { contract: rupees(project.contract_value), billed: rupees(billed), paid: rupees(paid) })}</span>
            )}
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-muted">
            <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${progress}%` }} />
          </div>
        </div>
        {project.notes && <p className="whitespace-pre-wrap text-sm text-muted-foreground">{project.notes}</p>}
      </section>

      <section className="space-y-2 rounded-xl border border-border bg-card p-4">
        <h3 className="font-semibold text-foreground">{t("stagesTitle")}</h3>
        <ol className="space-y-1">
          {stages.map((s, i) => {
            const amount = stageAmount(Number(project.contract_value), stages, i);
            const inv = s.invoice_id ? d.invoices[s.invoice_id] : null;
            const Icon = s.status === "done" ? CheckCircle2 : s.status === "in_progress" ? CircleDot : Circle;
            return (
              <li key={s.id} className={`flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg px-2 py-2 ${i === current ? "bg-primary/5" : ""}`}>
                <Icon className={`size-4 shrink-0 ${s.status === "done" ? "text-emerald-600" : s.status === "in_progress" ? "text-primary" : "text-muted-foreground"}`} />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-foreground">{s.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {amount > 0 ? `${Number(s.percent)}% · ₹${rupees(amount)}` : t("noBill")}
                    {s.assigned_to ? ` · ${d.members.find((m) => m.user_id === s.assigned_to)?.full_name ?? ""}` : ""}
                    {s.due_date && s.status !== "done" ? ` · ${t("dueOn", { date: new Date(`${s.due_date}T00:00:00`).toLocaleDateString("en-IN") })}` : ""}
                    {s.done_at ? ` · ${t("doneOn", { date: new Date(s.done_at).toLocaleDateString("en-IN") })}` : ""}
                  </p>
                  {inv && (
                    <p className="text-xs">
                      <Link href="/invoices" className="text-primary hover:underline">{inv.number}</Link>{" "}
                      <span className={inv.status === "paid" ? "text-emerald-600" : "text-amber-600"}>{t(`invoiceStatus.${inv.status === "paid" ? "paid" : inv.status === "cancelled" ? "cancelled" : "unpaid"}`)}</span>
                      {inv.status === "unpaid" && inv.due_date ? <span className="text-muted-foreground"> · {t("dueOn", { date: inv.due_date })}</span> : null}
                      {inv.send_error ? <span className="block text-destructive">{inv.send_error}</span> : null}
                    </p>
                  )}
                  {!inv && s.billed_at && s.status === "done" && amount > 0 && <p className="text-xs text-muted-foreground">{t("billedOutside")}</p>}
                  {s.bill_error && !inv && <p className="text-xs text-destructive">{s.bill_error}</p>}
                </div>
                <div className="flex flex-wrap gap-1">
                  {s.status === "pending" && (
                    <Button variant="ghost" size="sm" disabled={busy} onClick={() => stageAction(s, "start")}>{t("startStage")}</Button>
                  )}
                  {s.status !== "done" && (
                    <Button variant="outline" size="sm" disabled={busy} onClick={() => setFinishing(s)}><CheckCircle2 className="size-4" /> {t("markDone")}</Button>
                  )}
                  {s.status === "done" && amount > 0 && !s.invoice_id && !s.billed_at && (
                    <Button variant="outline" size="sm" disabled={busy} onClick={() => stageAction(s, "bill")}><Receipt className="size-4" /> {t("billStage")}</Button>
                  )}
                  {s.status === "done" && (
                    <Button variant="ghost" size="icon-sm" disabled={busy} aria-label={t("reopen")} title={t("reopen")} onClick={() => stageAction(s, "reopen")}><RotateCcw className="size-4" /></Button>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      </section>

      <ProjectTasks projectId={id} contactId={project.contact_id} tasks={d.tasks ?? []} members={d.members ?? []} onChanged={refresh} />
      <ProjectFiles projectId={id} files={d.files ?? []} onChanged={refresh} />

      <section className="space-y-3 rounded-xl border border-border bg-card p-4">
        <h3 className="flex items-center gap-2 font-semibold text-foreground"><MessageSquare className="size-4" /> {t("updatesTitle")}</h3>
        <UpdateComposer value={draft} onChange={setDraft} placeholder={t("updatePlaceholder")} disabled={busy} />
        <div className="flex justify-end">
          <Button size="sm" disabled={busy || !draft.body.trim()} onClick={sendUpdate}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />} {t("sendUpdate")}
          </Button>
        </div>
        {d.updates.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("noUpdates")}</p>
        ) : (
          <ul className="space-y-3">
            {d.updates.map((u) => (
              <li key={u.id} className="rounded-lg border border-border p-3">
                <p className="whitespace-pre-wrap text-sm text-foreground">{u.body}</p>
                {u.photos.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {u.photos.map((p) => (
                      <a key={p} href={p} target="_blank" rel="noreferrer">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={p} alt="" className="size-16 rounded-md border border-border object-cover" />
                      </a>
                    ))}
                  </div>
                )}
                <p className="mt-1 text-xs text-muted-foreground">
                  {new Date(u.created_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })} ·{" "}
                  <span className={u.send_status === "sent" ? "text-emerald-600" : u.send_status === "not_sent" ? "" : "text-amber-600"}>{t(`sendStatus.${u.send_status}`)}</span>
                  {u.error ? <span className="block text-destructive">{u.error}</span> : null}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>

      {editing && (
        <ProjectDialog
          project={project}
          stages={stages}
          owner={d.contact}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            refresh();
          }}
        />
      )}
      {finishing && (
        <FinishDialog
          projectId={id}
          stage={finishing}
          amount={stageAmount(Number(project.contract_value), stages, stages.findIndex((s) => s.id === finishing.id))}
          onClose={() => setFinishing(null)}
          onDone={(bill) => {
            setFinishing(null);
            refresh();
            void billToast(bill);
          }}
        />
      )}
    </div>
  );
}

function FinishDialog({
  projectId,
  stage,
  amount,
  onClose,
  onDone,
}: {
  projectId: string;
  stage: Stage;
  amount: number;
  onClose: () => void;
  onDone: (bill: Bill | null) => void;
}) {
  const t = useTranslations("Projects");
  const [bill, setBill] = useState(amount > 0 && !stage.invoice_id);
  const [tell, setTell] = useState(true);
  const [draft, setDraft] = useState<UpdateDraft>({ body: t("stageDoneText", { stage: stage.name }), photos: [] });
  const [busy, setBusy] = useState(false);

  async function finish() {
    // The update goes only if its "Check before sending" is confirmed;
    // otherwise it is saved without sending.
    const tellNow = tell && draft.body.trim() ? await confirmSend(updatePreview(projectId, draft.body, draft.photos.map((p) => p.url))) : false;
    setBusy(true);
    try {
      const r = await fetch(`/api/projects/${projectId}/stages/${stage.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "done",
          bill,
          send_bill: false,
          update: tell && draft.body.trim() ? { body: draft.body, photos: draft.photos.map((p) => p.url), send: tellNow } : null,
        }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) {
        toast.error(j.error ?? t("saveError"));
        return;
      }
      if (j.update && tellNow && j.update.send_status !== "sent") toast.warning(j.update.error ?? t("updateNotSent"));
      onDone(j.bill ?? null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("finishTitle", { stage: stage.name })}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4 text-sm">
          {amount > 0 && !stage.invoice_id && (
            <label className="flex items-start gap-2">
              <Checkbox checked={bill} onCheckedChange={(v) => setBill(v === true)} className="mt-0.5" />
              <span>
                {t("finishBill", { amount: rupees(amount) })}
                <span className="block text-xs text-muted-foreground">{t("finishBillHint")}</span>
              </span>
            </label>
          )}
          <label className="flex items-start gap-2">
            <Checkbox checked={tell} onCheckedChange={(v) => setTell(v === true)} className="mt-0.5" />
            <span>{t("finishTell")}</span>
          </label>
          {tell && <UpdateComposer value={draft} onChange={setDraft} placeholder={t("updatePlaceholder")} disabled={busy} />}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{t("cancel")}</Button>
          <Button onClick={finish} disabled={busy}>
            {busy && <Loader2 className="size-4 animate-spin" />} {t("markDone")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
