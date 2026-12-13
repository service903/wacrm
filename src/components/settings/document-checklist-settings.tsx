"use client";

import { useEffect, useState } from "react";
import { FileCheck2, Loader2, Pencil, Plus, Sparkles, Trash2, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useCan } from "@/hooks/use-can";
import { DOCS_TEMPLATE_BODY, DOCS_TEMPLATE_NAME, docsTemplatePayload } from "@/lib/documents/request-template";
import { createClient } from "@/lib/supabase/client";

const SELECT_CLASS =
  "h-9 w-full rounded-lg border border-input bg-transparent px-2 text-sm text-foreground outline-none focus-visible:border-ring dark:bg-input/30";

interface ItemDef {
  label: string;
  required: boolean;
}

interface Checklist {
  id: string;
  name: string;
  items: ItemDef[];
}

interface Settings {
  reminders_enabled: boolean;
  gap_days: number;
  max_reminders: number;
  template_name: string | null;
  template_language: string | null;
  ask_on_file?: boolean;
}

interface TemplateOption {
  name: string;
  language: string;
  status: string;
}

const STARTERS: { name: string; items: string[] }[] = [
  { name: "GST registration", items: ["PAN card", "Aadhaar card", "Passport size photo", "Rent agreement or property papers", "Electricity bill", "Bank statement or cancelled cheque"] },
  { name: "Income tax return", items: ["PAN card", "Aadhaar card", "Form 16", "Bank statements", "Investment proofs"] },
];

/**
 * Settings > Deals > Document checklists (migration 087): the lists of
 * documents each service needs, and the reminders that chase them.
 */
export function DocumentChecklistSettings() {
  const t = useTranslations("DocumentSettings");
  const canEdit = useCan("edit-settings");
  const [lists, setLists] = useState<Checklist[] | null>(null);
  const [s, setS] = useState<Settings | null>(null);
  const [docsBase, setDocsBase] = useState<string | null>(null);
  const [templates, setTemplates] = useState<TemplateOption[]>([]);
  const [failed, setFailed] = useState("");
  const [editing, setEditing] = useState<{ id: string | null; name: string; items: ItemDef[] } | null>(null);
  const [newLabel, setNewLabel] = useState("");
  const [saving, setSaving] = useState(false);
  const [creating, setCreating] = useState(false);

  const loadTemplates = async () => {
    const { data } = await createClient()
      .from("message_templates")
      .select("name, language, status")
      .in("status", ["APPROVED", "PENDING", "IN_APPEAL"])
      .order("name");
    setTemplates((data ?? []) as TemplateOption[]);
  };

  useEffect(() => {
    let cancelled = false;
    fetch("/api/checklists", { cache: "no-store" })
      .then((r) => r.json().then((d) => ({ ok: r.ok, d })))
      .then(({ ok, d }) => {
        if (cancelled) return;
        if (!ok) {
          setFailed(d.error ?? t("loadError"));
          return;
        }
        setLists(d.checklists);
        setS(d.settings);
        setDocsBase(d.docsBase ?? null);
      })
      .catch(() => !cancelled && setFailed(t("loadError")));
    void loadTemplates();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!canEdit) return null;

  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setS((p) => (p ? { ...p, [k]: v } : p));
  const approved = templates.filter((tp) => tp.status === "APPROVED");
  const suggested = templates.find((tp) => tp.name === DOCS_TEMPLATE_NAME);
  const tplValue = s?.template_name ? `${s.template_name}|${s.template_language ?? ""}` : "";

  async function saveList() {
    if (!editing) return;
    const items = [...editing.items];
    if (newLabel.trim()) items.push({ label: newLabel.trim(), required: true });
    setSaving(true);
    try {
      const res = await fetch(editing.id ? `/api/checklists/${editing.id}` : "/api/checklists", {
        method: editing.id ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: editing.name, items }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(d.error ?? t("saveError"));
        return;
      }
      setLists((all) => {
        const rest = (all ?? []).filter((l) => l.id !== d.checklist.id);
        return [...rest, d.checklist].sort((a, b) => a.name.localeCompare(b.name));
      });
      setEditing(null);
      setNewLabel("");
      toast.success(t("listSaved"));
    } finally {
      setSaving(false);
    }
  }

  async function deleteList(l: Checklist) {
    if (!window.confirm(t("deleteConfirm", { name: l.name }))) return;
    const res = await fetch(`/api/checklists/${l.id}`, { method: "DELETE" });
    if (!res.ok) {
      toast.error(t("saveError"));
      return;
    }
    setLists((all) => (all ?? []).filter((x) => x.id !== l.id));
  }

  async function saveSettings() {
    if (!s) return;
    setSaving(true);
    try {
      const res = await fetch("/api/checklists/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(s),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(d.error ?? t("saveError"));
        return;
      }
      setS(d.settings);
      toast.success(t("settingsSaved"));
    } finally {
      setSaving(false);
    }
  }

  async function createTemplate() {
    if (!docsBase || !docsBase.startsWith("https://")) {
      toast.error(t("noSiteUrl"));
      return;
    }
    setCreating(true);
    try {
      const res = await fetch("/api/whatsapp/templates/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(docsTemplatePayload(docsBase, t("buttonText"))),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(d.error ?? t("createError"));
        return;
      }
      toast.success(t("created"));
      await loadTemplates();
    } finally {
      setCreating(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <FileCheck2 className="size-5 text-primary" />
          {t("title")}
        </CardTitle>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {failed ? (
          <p className="text-sm text-destructive">{failed}</p>
        ) : !lists || !s ? (
          <Loader2 className="size-5 animate-spin text-primary" />
        ) : (
          <>
            {/* The lists */}
            <section className="space-y-3">
              <p className="text-sm font-medium text-foreground">{t("listsTitle")}</p>
              {lists.length === 0 && !editing && <p className="text-xs text-muted-foreground">{t("noLists")}</p>}
              <ul className="space-y-2">
                {lists.map((l) => (
                  <li key={l.id} className="flex items-start gap-3 rounded-lg border border-border p-3">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-foreground">{l.name}</p>
                      <p className="text-xs text-muted-foreground">{l.items.map((i) => i.label).join(", ")}</p>
                    </div>
                    <Button variant="ghost" size="icon-sm" aria-label={t("edit")} onClick={() => setEditing({ id: l.id, name: l.name, items: l.items })}>
                      <Pencil className="size-4" />
                    </Button>
                    <Button variant="ghost" size="icon-sm" aria-label={t("delete")} onClick={() => deleteList(l)}>
                      <Trash2 className="size-4" />
                    </Button>
                  </li>
                ))}
              </ul>

              {editing ? (
                <div className="space-y-3 rounded-lg border border-primary/40 bg-primary/5 p-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="dc-name" className="text-xs">{t("listName")}</Label>
                    <Input id="dc-name" value={editing.name} maxLength={80} placeholder={t("listNamePlaceholder")} onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs">{t("documents")}</Label>
                    <ul className="space-y-1.5">
                      {editing.items.map((it, i) => (
                        <li key={i} className="flex items-center gap-2">
                          <Input
                            value={it.label}
                            maxLength={80}
                            className="h-8"
                            onChange={(e) => setEditing({ ...editing, items: editing.items.map((x, k) => (k === i ? { ...x, label: e.target.value } : x)) })}
                          />
                          <label className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
                            <Switch
                              checked={it.required}
                              onCheckedChange={(v) => setEditing({ ...editing, items: editing.items.map((x, k) => (k === i ? { ...x, required: v } : x)) })}
                            />
                            {t("required")}
                          </label>
                          <Button variant="ghost" size="icon-sm" aria-label={t("delete")} onClick={() => setEditing({ ...editing, items: editing.items.filter((_, k) => k !== i) })}>
                            <X className="size-4" />
                          </Button>
                        </li>
                      ))}
                    </ul>
                    <div className="flex items-center gap-2">
                      <Input
                        value={newLabel}
                        maxLength={80}
                        className="h-8"
                        placeholder={t("addDocumentPlaceholder")}
                        onChange={(e) => setNewLabel(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && newLabel.trim()) {
                            e.preventDefault();
                            setEditing({ ...editing, items: [...editing.items, { label: newLabel.trim(), required: true }] });
                            setNewLabel("");
                          }
                        }}
                      />
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={!newLabel.trim()}
                        onClick={() => {
                          setEditing({ ...editing, items: [...editing.items, { label: newLabel.trim(), required: true }] });
                          setNewLabel("");
                        }}
                      >
                        <Plus className="size-4" />
                        {t("add")}
                      </Button>
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <Button size="sm" onClick={saveList} disabled={saving}>
                      {saving && <Loader2 className="size-4 animate-spin" />}
                      {t("saveList")}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => { setEditing(null); setNewLabel(""); }}>
                      {t("cancel")}
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <Button variant="outline" size="sm" onClick={() => setEditing({ id: null, name: "", items: [] })}>
                    <Plus className="size-4" />
                    {t("newList")}
                  </Button>
                  {STARTERS.filter((st) => !lists.some((l) => l.name.toLowerCase() === st.name.toLowerCase())).map((st) => (
                    <Button
                      key={st.name}
                      variant="ghost"
                      size="sm"
                      onClick={() => setEditing({ id: null, name: st.name, items: st.items.map((label) => ({ label, required: true })) })}
                    >
                      <Sparkles className="size-4" />
                      {t("startFrom", { name: st.name })}
                    </Button>
                  ))}
                </div>
              )}
            </section>

            {/* Files sent in the chat */}
            <section className="space-y-3 border-t border-border pt-5">
              <div className="flex items-center justify-between gap-4 rounded-lg border border-border p-3">
                <div>
                  <p className="text-sm font-medium text-foreground">{t("askOnFile")}</p>
                  <p className="text-xs text-muted-foreground">{t("askOnFileHint")}</p>
                </div>
                <Switch checked={s.ask_on_file !== false} onCheckedChange={(v) => set("ask_on_file", v)} aria-label={t("askOnFile")} />
              </div>
            </section>

            {/* Reminders */}
            <section className="space-y-3 border-t border-border pt-5">
              <div className="flex items-center justify-between gap-4 rounded-lg border border-border p-3">
                <div>
                  <p className="text-sm font-medium text-foreground">{t("remindersEnabled")}</p>
                  <p className="text-xs text-muted-foreground">{t("remindersHint")}</p>
                </div>
                <Switch checked={s.reminders_enabled} onCheckedChange={(v) => set("reminders_enabled", v)} aria-label={t("remindersEnabled")} />
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="dc-gap" className="text-xs">{t("gapDays")}</Label>
                  <Input id="dc-gap" type="number" min={1} max={30} value={s.gap_days} onChange={(e) => set("gap_days", Math.max(1, Math.min(30, Number(e.target.value) || 1)))} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="dc-max" className="text-xs">{t("maxReminders")}</Label>
                  <Input id="dc-max" type="number" min={1} max={10} value={s.max_reminders} onChange={(e) => set("max_reminders", Math.max(1, Math.min(10, Number(e.target.value) || 1)))} />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="dc-template" className="text-xs">{t("template")}</Label>
                <select
                  id="dc-template"
                  className={SELECT_CLASS}
                  value={tplValue}
                  onChange={(e) => {
                    const [name, lang] = e.target.value ? e.target.value.split("|") : [null, null];
                    setS((p) => (p ? { ...p, template_name: name || null, template_language: lang || null } : p));
                  }}
                >
                  <option value="">{t("noTemplate")}</option>
                  {approved.map((tp) => (
                    <option key={`${tp.name}|${tp.language}`} value={`${tp.name}|${tp.language}`}>
                      {tp.name} ({tp.language})
                    </option>
                  ))}
                </select>
                <p className="text-xs text-muted-foreground">{t("templateHint")}</p>
                {!suggested ? (
                  <div className="space-y-2 rounded-lg border border-dashed border-border p-3">
                    <p className="text-xs text-muted-foreground">{t("suggestIntro")}</p>
                    <p className="whitespace-pre-line rounded-md bg-muted/60 p-2 text-xs text-foreground">
                      {DOCS_TEMPLATE_BODY}
                      {"\n"}[{t("buttonText")}]
                    </p>
                    <Button variant="outline" size="sm" onClick={createTemplate} disabled={creating}>
                      {creating ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
                      {t("createTemplate")}
                    </Button>
                  </div>
                ) : suggested.status !== "APPROVED" ? (
                  <p className="text-xs text-amber-700 dark:text-amber-400">{t("waitingApproval", { name: DOCS_TEMPLATE_NAME })}</p>
                ) : null}
              </div>
              <Button onClick={saveSettings} disabled={saving}>
                {saving && <Loader2 className="size-4 animate-spin" />}
                {t("saveSettings")}
              </Button>
            </section>
          </>
        )}
      </CardContent>
    </Card>
  );
}
