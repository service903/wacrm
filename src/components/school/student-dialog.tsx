"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

export interface StudentRow {
  id: string;
  contact_id: string | null;
  second_contact_id: string | null;
  name: string;
  class_name: string;
  section: string;
  roll_no: string;
  admission_no: string | null;
  bus_route: string;
  date_of_birth: string | null;
  status: "active" | "left" | "alumni";
  notes: string;
}

export interface ParentInfo {
  id: string;
  name: string | null;
  phone: string | null;
  email: string | null;
}

export const SELECT_CLASS =
  "h-9 rounded-lg border border-input bg-transparent px-2 text-sm text-foreground outline-none focus-visible:border-ring dark:bg-input/30";

interface Props {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  /** Editing this student; empty for a new one. */
  student?: StudentRow | null;
  parents?: Record<string, ParentInfo>;
  /** A new student for this parent contact (from the contact page). */
  presetContactId?: string | null;
  onSaved: () => void;
}

const EMPTY = {
  name: "", class_name: "", section: "", roll_no: "", admission_no: "", bus_route: "", date_of_birth: "",
  status: "active" as StudentRow["status"], notes: "", parent_name: "", parent_phone: "", second_phone: "",
};

/** Add or edit one student (migration 102). */
export function StudentDialog({ open, onOpenChange, student, parents, presetContactId, onSaved }: Props) {
  const t = useTranslations("School");
  const [f, setF] = useState(EMPTY);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (student) {
      const p = student.contact_id ? parents?.[student.contact_id] : undefined;
      const p2 = student.second_contact_id ? parents?.[student.second_contact_id] : undefined;
      setF({
        name: student.name, class_name: student.class_name, section: student.section, roll_no: student.roll_no,
        admission_no: student.admission_no ?? "", bus_route: student.bus_route, date_of_birth: student.date_of_birth ?? "",
        status: student.status, notes: student.notes,
        parent_name: p?.name ?? "", parent_phone: p?.phone ?? "", second_phone: p2?.phone ?? "",
      });
    } else setF(EMPTY);
  }, [open, student, parents]);

  const set = (k: keyof typeof EMPTY, v: string) => setF((p) => ({ ...p, [k]: v }));
  const fromContact = !student && Boolean(presetContactId);

  async function save() {
    setBusy(true);
    try {
      const body = {
        ...f,
        contact_id: student?.contact_id ?? presetContactId ?? null,
        second_contact_id: student?.second_contact_id ?? null,
        parent_phone: fromContact ? "" : f.parent_phone,
        // Cleared box = no second parent.
        ...(f.second_phone.trim() ? {} : { second_contact_id: null }),
      };
      const res = await fetch(student ? `/api/school/students/${student.id}` : "/api/school/students", {
        method: student ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(d.error ?? t("saveError"));
        return;
      }
      toast.success(t("studentSaved"));
      onOpenChange(false);
      onSaved();
    } finally {
      setBusy(false);
    }
  }

  const field = (k: keyof typeof EMPTY, label: string, props: React.ComponentProps<typeof Input> = {}) => (
    <div className="space-y-1">
      <Label htmlFor={`st-${k}`} className="text-xs">{label}</Label>
      <Input id={`st-${k}`} value={f[k]} onChange={(e) => set(k, e.target.value)} {...props} />
    </div>
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{student ? t("editStudent") : t("addStudent")}</DialogTitle>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">{field("name", t("studentName"), { maxLength: 80, autoFocus: true })}</div>
          {field("class_name", t("className"), { maxLength: 40, placeholder: t("classPlaceholder") })}
          {field("section", t("section"), { maxLength: 10, placeholder: "B" })}
          {field("roll_no", t("rollNo"), { maxLength: 20 })}
          {field("admission_no", t("admissionNo"), { maxLength: 30 })}
          {field("bus_route", t("busRoute"), { maxLength: 40, placeholder: t("routePlaceholder") })}
          {field("date_of_birth", t("dob"), { type: "date" })}
          {!fromContact && (
            <>
              {field("parent_name", t("parentName"), { maxLength: 100 })}
              {field("parent_phone", t("parentPhone"), { maxLength: 20, inputMode: "tel", placeholder: "98470 12345" })}
            </>
          )}
          {field("second_phone", t("secondPhone"), { maxLength: 20, inputMode: "tel" })}
          <div className="space-y-1">
            <Label htmlFor="st-status" className="text-xs">{t("status")}</Label>
            <select id="st-status" className={`${SELECT_CLASS} w-full`} value={f.status} onChange={(e) => set("status", e.target.value)}>
              <option value="active">{t("statusActive")}</option>
              <option value="left">{t("statusLeft")}</option>
              <option value="alumni">{t("statusAlumni")}</option>
            </select>
          </div>
          <div className="space-y-1 sm:col-span-2">
            <Label htmlFor="st-notes" className="text-xs">{t("notes")}</Label>
            <Textarea id="st-notes" rows={2} maxLength={500} value={f.notes} onChange={(e) => set("notes", e.target.value)} />
          </div>
        </div>
        {!fromContact && <p className="text-xs text-muted-foreground">{t("parentHint")}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>{t("cancel")}</Button>
          <Button onClick={save} disabled={busy || !f.name.trim() || !f.class_name.trim()}>
            {busy && <Loader2 className="size-4 animate-spin" />}
            {t("save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
