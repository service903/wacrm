"use client";

import { useEffect, useState } from "react";
import { GraduationCap, Pencil, Plus } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";

import { StudentDialog, type ParentInfo, type StudentRow } from "./student-dialog";

/**
 * The children of this parent contact (migration 102). Shows only when the
 * account has school tools on.
 */
export function ContactStudents({ contactId }: { contactId: string }) {
  const t = useTranslations("School");
  const [students, setStudents] = useState<StudentRow[] | null>(null);
  const [parents, setParents] = useState<Record<string, ParentInfo>>({});
  const [on, setOn] = useState(false);
  const [editing, setEditing] = useState<StudentRow | null>(null);
  const [open, setOpen] = useState(false);

  const [reload, setReload] = useState(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const s = await fetch("/api/school/settings", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
      if (cancelled) return;
      if (!s?.enabled) {
        setOn(false);
        return;
      }
      const d = await fetch(`/api/school/students?contact=${contactId}`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
      if (cancelled) return;
      setOn(true);
      setStudents(d?.students ?? []);
      setParents(d?.parents ?? {});
    })();
    return () => {
      cancelled = true;
    };
  }, [contactId, reload]);

  if (!on) return null;

  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <div className="mb-2 flex items-center justify-between">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
          <GraduationCap className="size-4 text-primary" /> {t("tabStudents")}
        </h3>
        <Button variant="ghost" size="sm" onClick={() => { setEditing(null); setOpen(true); }}>
          <Plus className="size-4" /> {t("addChild")}
        </Button>
      </div>
      {students === null ? null : students.length === 0 ? (
        <p className="text-xs text-muted-foreground">{t("noChildren")}</p>
      ) : (
        <ul className="space-y-2">
          {students.map((s) => (
            <li key={s.id} className="flex items-center justify-between gap-2 text-sm">
              <div>
                <p className="font-medium text-foreground">{s.name}</p>
                <p className="text-xs text-muted-foreground">
                  {[s.section ? `${s.class_name} ${s.section}` : s.class_name, s.roll_no && t("rollShort", { roll: s.roll_no }), s.bus_route].filter(Boolean).join(" · ")}
                  {s.status !== "active" && ` · ${s.status === "left" ? t("statusLeft") : t("statusAlumni")}`}
                </p>
              </div>
              <Button variant="ghost" size="icon-sm" aria-label={t("editStudent")} onClick={() => { setEditing(s); setOpen(true); }}>
                <Pencil className="size-4" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <StudentDialog open={open} onOpenChange={setOpen} student={editing} parents={parents} presetContactId={contactId} onSaved={() => setReload((n) => n + 1)} />
    </div>
  );
}
