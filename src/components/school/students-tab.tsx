"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Download, Loader2, Pencil, Plus, Trash2, Upload } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useCan } from "@/hooks/use-can";

import { SELECT_CLASS, StudentDialog, type ParentInfo, type StudentRow } from "./student-dialog";
import { useReadSheet } from "@/hooks/use-read-sheet";
import { downloadCsvAsXlsx, SHEET_ACCEPT } from "@/lib/sheets";

interface Data {
  students: StudentRow[];
  parents: Record<string, ParentInfo>;
  classes: Record<string, string[]>;
  routes: string[];
}

const TEMPLATE =
  "Student name,Class,Section,Roll no,Admission no,Bus route,Date of birth,Parent name,Parent phone,Parent email,Second parent phone\n" +
  "Diya Menon,Class 4,B,12,BPS1042,Route 2,14/06/2017,Priya Menon,9847012345,priya@example.com,\n";

/** School > Students: the list, filters, add, edit and CSV import. */
export function StudentsTab() {
  const t = useTranslations("School");
  const readSheet = useReadSheet();
  const canImport = useCan("edit-settings");
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cls, setCls] = useState("");
  const [section, setSection] = useState("");
  const [route, setRoute] = useState("");
  const [status, setStatus] = useState("active");
  const [q, setQ] = useState("");
  const [editing, setEditing] = useState<StudentRow | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [importing, setImporting] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    const p = new URLSearchParams({ status });
    if (cls) p.set("class", cls);
    if (cls && section) p.set("section", section);
    if (route) p.set("route", route);
    if (q.trim()) p.set("q", q.trim());
    const r = await fetch(`/api/school/students?${p}`, { cache: "no-store" });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) {
      setError(d.error ?? t("loadError"));
      return;
    }
    setError(null);
    setData(d);
  }, [cls, section, route, status, q, t]);

  useEffect(() => {
    const h = setTimeout(load, 200);
    return () => clearTimeout(h);
  }, [load]);

  async function remove(s: StudentRow) {
    if (!window.confirm(t("deleteConfirm", { name: s.name }))) return;
    const r = await fetch(`/api/school/students/${s.id}`, { method: "DELETE" });
    if (!r.ok) toast.error(t("saveError"));
    else load();
  }

  async function importFile(file: File) {
    setImporting(true);
    try {
      const csv = await readSheet(file);
      if (csv === null) return;
      const r = await fetch("/api/school/students/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ csv }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) {
        toast.error(d.error ?? t("importError"));
        return;
      }
      toast.success(t("importDone", { added: d.added, updated: d.updated, parents: d.parentsCreated }));
      if (d.skipped?.length) {
        const first = d.skipped.slice(0, 3).map((s: { row: number; reason: string }) => t("importRow", { row: s.row, reason: s.reason })).join("\n");
        toast.warning(`${t("importSkipped", { count: d.skipped.length })}\n${first}`, { duration: 12000 });
      }
      load();
    } finally {
      setImporting(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  function downloadTemplate() {
    downloadCsvAsXlsx(TEMPLATE, "students-template.xlsx", "Students");
  }

  const classNames = data ? Object.keys(data.classes) : [];
  const sections = cls && data ? data.classes[cls] ?? [] : [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Input className="h-9 w-48" placeholder={t("search")} value={q} onChange={(e) => setQ(e.target.value)} aria-label={t("search")} />
        <select className={SELECT_CLASS} value={cls} onChange={(e) => { setCls(e.target.value); setSection(""); }} aria-label={t("className")}>
          <option value="">{t("allClasses")}</option>
          {classNames.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        {sections.length > 0 && (
          <select className={SELECT_CLASS} value={section} onChange={(e) => setSection(e.target.value)} aria-label={t("section")}>
            <option value="">{t("allSections")}</option>
            {sections.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        )}
        {data && data.routes.length > 0 && (
          <select className={SELECT_CLASS} value={route} onChange={(e) => setRoute(e.target.value)} aria-label={t("busRoute")}>
            <option value="">{t("allRoutes")}</option>
            {data.routes.map((r) => <option key={r} value={r}>{r}</option>)}
          </select>
        )}
        <select className={SELECT_CLASS} value={status} onChange={(e) => setStatus(e.target.value)} aria-label={t("status")}>
          <option value="active">{t("statusActive")}</option>
          <option value="left">{t("statusLeft")}</option>
          <option value="alumni">{t("statusAlumni")}</option>
          <option value="all">{t("statusAll")}</option>
        </select>
        <div className="ml-auto flex flex-wrap gap-2">
          {canImport && (
            <>
              <Button variant="ghost" size="sm" onClick={downloadTemplate}>
                <Download className="size-4" /> {t("template")}
              </Button>
              <Button variant="outline" size="sm" disabled={importing} onClick={() => fileRef.current?.click()}>
                {importing ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />} {t("importCsv")}
              </Button>
              <input ref={fileRef} type="file" accept={SHEET_ACCEPT} className="hidden" onChange={(e) => e.target.files?.[0] && importFile(e.target.files[0])} />
            </>
          )}
          <Button size="sm" onClick={() => { setEditing(null); setDialogOpen(true); }}>
            <Plus className="size-4" /> {t("addStudent")}
          </Button>
        </div>
      </div>

      {error ? (
        <p className="text-sm text-destructive">{error}</p>
      ) : !data ? (
        <Loader2 className="size-5 animate-spin text-primary" />
      ) : data.students.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
          <p>{t("noStudents")}</p>
          <p className="mt-1 text-xs">{t("noStudentsHint")}</p>
        </div>
      ) : (
        <>
          <p className="text-xs text-muted-foreground">{t("studentCount", { count: data.students.length })}</p>
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-medium">{t("className")}</th>
                  <th className="px-3 py-2 font-medium">{t("rollNo")}</th>
                  <th className="px-3 py-2 font-medium">{t("studentName")}</th>
                  <th className="px-3 py-2 font-medium">{t("admissionNo")}</th>
                  <th className="px-3 py-2 font-medium">{t("parent")}</th>
                  <th className="px-3 py-2 font-medium">{t("busRoute")}</th>
                  <th className="px-3 py-2" />
                </tr>
              </thead>
              <tbody>
                {data.students.map((s) => {
                  const p = s.contact_id ? data.parents[s.contact_id] : undefined;
                  return (
                    <tr key={s.id} className="border-t border-border">
                      <td className="whitespace-nowrap px-3 py-2">{s.section ? `${s.class_name} ${s.section}` : s.class_name}</td>
                      <td className="px-3 py-2 text-muted-foreground">{s.roll_no}</td>
                      <td className="px-3 py-2 font-medium text-foreground">
                        {s.name}
                        {s.status !== "active" && <span className="ml-2 text-xs text-muted-foreground">({s.status === "left" ? t("statusLeft") : t("statusAlumni")})</span>}
                      </td>
                      <td className="px-3 py-2 text-muted-foreground">{s.admission_no}</td>
                      <td className="px-3 py-2">
                        {p ? (
                          <Link href={`/contacts/${p.id}`} className="hover:underline">
                            {p.name || p.phone}
                            {p.name && p.phone && <span className="block text-xs text-muted-foreground">{p.phone}</span>}
                          </Link>
                        ) : (
                          <span className="text-xs text-amber-600">{t("noParent")}</span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-muted-foreground">{s.bus_route}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-right">
                        <Button variant="ghost" size="icon-sm" aria-label={t("editStudent")} onClick={() => { setEditing(s); setDialogOpen(true); }}>
                          <Pencil className="size-4" />
                        </Button>
                        <Button variant="ghost" size="icon-sm" aria-label={t("delete")} onClick={() => remove(s)}>
                          <Trash2 className="size-4" />
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}

      <StudentDialog open={dialogOpen} onOpenChange={setDialogOpen} student={editing} parents={data?.parents} onSaved={load} />
    </div>
  );
}
