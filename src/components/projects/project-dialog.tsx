"use client";

import { useEffect, useState } from "react";
import { Loader2, Plus, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { SELECT_CLASS } from "@/components/school/student-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  PROJECT_GST_RATES,
  PROJECT_KINDS,
  PROJECT_STATUSES,
  STAGE_PRESETS,
  percentSum,
  stageAmount,
  type ProjectKind,
  type ProjectStatus,
} from "@/lib/projects/plan";
import { createClient } from "@/lib/supabase/client";

import { rupees, type Member, type OwnerContact, type Project, type Stage } from "./types";

interface StageDraft {
  id?: string;
  name: string;
  percent: string;
  locked: boolean;
  person: string;
  due: string;
}

/** What a won deal fills in for a new project. */
export interface ProjectStart {
  dealId: string;
  name: string;
  contactId: string | null;
  ownerName: string;
  ownerPhone: string;
  value: number;
}

const fromPreset = (kind: ProjectKind): StageDraft[] =>
  STAGE_PRESETS[kind].map((s) => ({ name: s.name, percent: String(s.percent), locked: false, person: "", due: "" }));

const DEFAULT_HSN: Record<ProjectKind, string> = { general: "998399", service: "998399", manufacturing: "998898", event: "998596", treatment: "999312", house: "995411", flat: "995411", renovation: "995479", commercial: "995421", other: "995411" };
const DEFAULT_GST: Record<ProjectKind, number> = { general: 18, service: 18, manufacturing: 18, event: 18, treatment: 0, house: 18, flat: 5, renovation: 18, commercial: 18, other: 18 };

/** New or edit a project and its stage payment plan. */
export function ProjectDialog({
  project,
  stages,
  owner,
  start,
  onClose,
  onSaved,
}: {
  project: Project | null;
  stages: Stage[];
  owner: OwnerContact | null;
  start?: ProjectStart | null;
  onClose: () => void;
  onSaved: (id: string) => void;
}) {
  const t = useTranslations("Projects");
  const [name, setName] = useState(project?.name ?? start?.name ?? "");
  const [ownerName, setOwnerName] = useState(owner?.name ?? start?.ownerName ?? "");
  const [ownerPhone, setOwnerPhone] = useState("");
  const [site, setSite] = useState(project?.site ?? "");
  const [kind, setKind] = useState<ProjectKind>(project?.kind ?? "general");
  const [status, setStatus] = useState<ProjectStatus>(project?.status ?? "active");
  const [value, setValue] = useState(project ? String(Number(project.contract_value) / 100) : start?.value ? String(start.value) : "");
  const [gst, setGst] = useState(project?.gst_rate != null ? Number(project.gst_rate) : 18);
  const [hsn, setHsn] = useState(project?.hsn ?? DEFAULT_HSN.general);
  const [dueDays, setDueDays] = useState(String(project?.due_days ?? 7));
  const [startDate, setStartDate] = useState(project?.start_date ?? "");
  const [notes, setNotes] = useState(project?.notes ?? "");
  const [rows, setRows] = useState<StageDraft[]>(
    stages.length
      ? stages.map((s) => ({ id: s.id, name: s.name, percent: String(Number(s.percent)), locked: Boolean(s.billed_at) || s.status === "done", person: s.assigned_to ?? "", due: s.due_date ?? "" }))
      : fromPreset("general"),
  );
  const [members, setMembers] = useState<Member[]>([]);
  const contactId = project?.contact_id ?? start?.contactId ?? null;

  useEffect(() => {
    let cancelled = false;
    createClient()
      .from("profiles")
      .select("user_id, full_name, email")
      .order("full_name")
      .then(({ data }) => {
        if (cancelled) return;
        setMembers(((data ?? []) as { user_id: string; full_name: string | null; email: string | null }[]).map((m) => ({ user_id: m.user_id, full_name: m.full_name || m.email || "" })));
      });
    return () => {
      cancelled = true;
    };
  }, []);
  const [busy, setBusy] = useState(false);

  const contract = Math.round((Number(value) || 0) * 100);
  const sum = percentSum(rows.map((r) => ({ percent: Number(r.percent) || 0 })));
  const asStages = rows.map((r) => ({ percent: Number(r.percent) || 0 }));
  const canPreset = !rows.some((r) => r.locked);

  function pickKind(k: ProjectKind) {
    setKind(k);
    if (!project) {
      setGst(DEFAULT_GST[k]);
      setHsn(DEFAULT_HSN[k]);
    }
    if (canPreset) setRows(fromPreset(k));
  }
  const setRow = (i: number, patch: Partial<StageDraft>) => setRows((p) => p.map((x, j) => (j === i ? { ...x, ...patch } : x)));

  async function save() {
    setBusy(true);
    try {
      const body = {
        name,
        site,
        kind,
        status,
        contract_value: contract,
        gst_rate: gst,
        hsn,
        due_days: Number(dueDays) || 0,
        start_date: startDate || null,
        notes,
        contact_id: contactId,
        // A contact already linked is kept; a number only replaces it on edit.
        owner_phone: !project && contactId ? "" : ownerPhone,
        owner_name: ownerName,
        deal_id: project?.deal_id ?? start?.dealId ?? null,
        stages: rows.map((r) => ({ ...(r.id ? { id: r.id } : {}), name: r.name, percent: Number(r.percent) || 0, assigned_to: r.person || null, due_date: r.due || null })),
      };
      const res = await fetch(project ? `/api/projects/${project.id}` : "/api/projects", {
        method: project ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(j.error ?? t("saveError"));
        return;
      }
      toast.success(t("projectSaved"));
      onSaved(j.id ?? project?.id);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{project ? t("editProject") : t("newProject")}</DialogTitle>
        </DialogHeader>
        <div className="space-y-5 text-sm">
          <section className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1 sm:col-span-2">
              <Label htmlFor="pj-name" className="text-xs">{t("projectName")}</Label>
              <Input id="pj-name" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} placeholder={t("projectNamePlaceholder")} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="pj-owner" className="text-xs">{t("ownerName")}</Label>
              <Input id="pj-owner" maxLength={100} value={ownerName} onChange={(e) => setOwnerName(e.target.value)} disabled={Boolean(contactId) && !ownerPhone} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="pj-phone" className="text-xs">{t("ownerPhone")}</Label>
              <Input id="pj-phone" inputMode="tel" maxLength={20} value={ownerPhone} onChange={(e) => setOwnerPhone(e.target.value)} placeholder={owner?.phone ?? "98470 12345"} disabled={!project && Boolean(contactId)} />
              {project?.contact_id && <p className="text-xs text-muted-foreground">{t("ownerPhoneKeep")}</p>}
              {!project && contactId && <p className="text-xs text-muted-foreground">{start?.ownerPhone || t("fromDeal")}</p>}
            </div>
            <div className="space-y-1">
              <Label htmlFor="pj-site" className="text-xs">{t("site")}</Label>
              <Input id="pj-site" maxLength={120} value={site} onChange={(e) => setSite(e.target.value)} placeholder={t("sitePlaceholder")} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="pj-kind" className="text-xs">{t("kind")}</Label>
              <select id="pj-kind" className={`${SELECT_CLASS} w-full`} value={kind} onChange={(e) => pickKind(e.target.value as ProjectKind)}>
                {PROJECT_KINDS.map((k) => <option key={k} value={k}>{t(`kinds.${k}`)}</option>)}
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="pj-start" className="text-xs">{t("startDate")}</Label>
              <Input id="pj-start" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
            </div>
            {project && (
              <div className="space-y-1">
                <Label htmlFor="pj-status" className="text-xs">{t("status")}</Label>
                <select id="pj-status" className={`${SELECT_CLASS} w-full`} value={status} onChange={(e) => setStatus(e.target.value as ProjectStatus)}>
                  {PROJECT_STATUSES.map((s) => <option key={s} value={s}>{t(`statuses.${s}`)}</option>)}
                </select>
              </div>
            )}
          </section>

          <section className="space-y-2">
            <Label className="text-xs">{t("contract")}</Label>
            <div className="flex flex-wrap items-center gap-2">
              <Input className="h-9 w-40" type="number" min={0} value={value} onChange={(e) => setValue(e.target.value)} placeholder="₹" aria-label={t("contractValue")} />
              <select className={SELECT_CLASS} value={gst} onChange={(e) => setGst(Number(e.target.value))} aria-label="GST">
                {PROJECT_GST_RATES.map((r) => <option key={r} value={r}>GST {r}%</option>)}
              </select>
              <Input className="h-9 w-28" maxLength={8} value={hsn} onChange={(e) => setHsn(e.target.value.replace(/\D/g, ""))} aria-label="HSN/SAC" placeholder="SAC" />
              <Input className="h-9 w-20" type="number" min={0} max={90} value={dueDays} onChange={(e) => setDueDays(e.target.value)} aria-label={t("dueDays")} />
              <span className="text-xs text-muted-foreground">{t("dueDays")}</span>
            </div>
            <p className="text-xs text-muted-foreground">{t("contractHint")}</p>
          </section>

          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <Label className="text-xs">{t("stagesLabel")}</Label>
              {canPreset && (
                <Button variant="ghost" size="sm" onClick={() => pickKind(kind)}>{t("usePreset", { kind: t(`kinds.${kind}`) })}</Button>
              )}
            </div>
            {rows.map((r, i) => (
              <div key={r.id ?? `n${i}`} className="space-y-1 border-b border-border/50 pb-2">
                <div className="flex flex-wrap items-center gap-2">
                <span className="w-5 text-right text-xs text-muted-foreground">{i + 1}.</span>
                <Input className="h-9 min-w-0 flex-1" maxLength={60} value={r.name} onChange={(e) => setRow(i, { name: e.target.value })} aria-label={t("stageName")} />
                <Input className="h-9 w-20" type="number" min={0} max={100} disabled={r.locked} value={r.percent} onChange={(e) => setRow(i, { percent: e.target.value })} aria-label={t("share")} />
                <span className="text-xs text-muted-foreground">%</span>
                <span className="w-24 text-right text-xs tabular-nums text-muted-foreground">
                  {contract > 0 && Number(r.percent) > 0 ? `₹${rupees(stageAmount(contract, asStages, i))}` : ""}
                </span>
                {r.locked ? (
                  <span className="w-8" />
                ) : (
                  <Button variant="ghost" size="icon-sm" aria-label={t("delete")} onClick={() => setRows((p) => p.filter((_, j) => j !== i))}><Trash2 className="size-4" /></Button>
                )}
                </div>
                <div className="flex flex-wrap items-center gap-2 pl-7">
                  <select className={`${SELECT_CLASS} h-8 text-xs`} value={r.person} onChange={(e) => setRow(i, { person: e.target.value })} aria-label={t("person")}>
                    <option value="">{t("noPerson")}</option>
                    {members.map((m) => <option key={m.user_id} value={m.user_id}>{m.full_name}</option>)}
                  </select>
                  <Input className="h-8 w-40 text-xs" type="date" value={r.due} onChange={(e) => setRow(i, { due: e.target.value })} aria-label={t("dueDate")} />
                </div>
              </div>
            ))}
            <Button variant="ghost" size="sm" onClick={() => setRows((p) => [...p, { name: "", percent: "0", locked: false, person: "", due: "" }])}><Plus className="size-4" /> {t("addStage")}</Button>
            <p className={`text-xs ${contract > 0 && sum !== 100 ? "text-destructive" : "text-muted-foreground"}`}>{t("stagesSum", { sum })}</p>
            <p className="text-xs text-muted-foreground">{t("stagesHint")}</p>
          </section>

          <section className="space-y-1">
            <Label htmlFor="pj-notes" className="text-xs">{t("notes")}</Label>
            <Textarea id="pj-notes" rows={2} maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </section>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{t("cancel")}</Button>
          <Button onClick={save} disabled={busy || !name.trim() || (!contactId && !ownerPhone.trim())}>
            {busy && <Loader2 className="size-4 animate-spin" />} {t("save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
