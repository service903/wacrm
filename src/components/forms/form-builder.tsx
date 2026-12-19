"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  CheckCircle2,
  Loader2,
  Plus,
  Rocket,
  Save,
  Trash2,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useCan } from "@/hooks/use-can";
import { createClient } from "@/lib/supabase/client";
import {
  CHOICE_TYPES,
  FIELD_TYPES,
  FORM_CATEGORIES,
  HELPER_TYPES,
  LABEL_MAX,
  DEFAULT_THANK_YOU,
  LIMITS,
  UPLOAD_TYPES,
  allFields,
  newField,
  uniqueKey,
  validateDefinition,
  type FieldType,
  type FormDefinition,
  type FormField,
} from "@/lib/forms/definition";
import { STATUS_CLASSES, formStatus } from "@/lib/forms/status";
import { cn } from "@/lib/utils";

import { FormPreview } from "./form-preview";
import { FormHeaderEditor } from "./form-header-editor";

interface LoadedForm {
  id: string;
  name: string;
  category: string;
  definition: FormDefinition;
  meta_flow_id: string | null;
  meta_status: string | null;
  has_unpublished_changes: boolean;
  last_errors: string[] | null;
}

const selectClass =
  "h-8 w-full rounded-lg border border-input bg-transparent px-2 text-sm text-foreground outline-none focus-visible:border-ring dark:bg-input/30";

export function FormBuilder({ formId }: { formId: string }) {
  const t = useTranslations("FormBuilder");
  const canEdit = useCan("edit-settings");

  const [form, setForm] = useState<LoadedForm | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [category, setCategory] = useState("LEAD_GENERATION");
  const [def, setDef] = useState<FormDefinition | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [publishErrors, setPublishErrors] = useState<string[]>([]);
  const [previewPage, setPreviewPage] = useState(0);
  // Banner (or logo) for the preview, loaded by the header editor.
  const [bannerUrl, setBannerUrl] = useState<string | null>(null);
  const [customFields, setCustomFields] = useState<Array<{ id: string; field_name: string }>>([]);
  // Keys already sent to Meta stay fixed so old answers keep their labels.
  const lockedKeys = useRef<Set<string>>(new Set());

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/forms/${formId}`, { cache: "no-store" })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (!res.ok || !data.form) {
          setLoadError(data.error ?? t("loadError"));
          return;
        }
        const f = data.form as LoadedForm;
        lockedKeys.current = new Set(f.meta_flow_id ? allFields(f.definition).map((x) => x.key) : []);
        setForm(f);
        setName(f.name);
        setCategory(f.category);
        setDef(f.definition);
        setPublishErrors(f.last_errors ?? []);
      })
      .catch(() => !cancelled && setLoadError(t("loadError")));
    createClient()
      .from("custom_fields")
      .select("id, field_name")
      .order("field_name")
      .then(({ data }) => {
        if (!cancelled) setCustomFields(data ?? []);
      });
    return () => {
      cancelled = true;
    };
  }, [formId, t]);

  // Warn before leaving with unsaved edits.
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty]);

  const validation = useMemo(() => (def ? validateDefinition(def) : null), [def]);

  const update = useCallback((next: FormDefinition) => {
    setDef(next);
    setDirty(true);
  }, []);

  const updatePage = (pi: number, patch: Partial<FormDefinition["pages"][number]>) => {
    if (!def) return;
    update({ ...def, pages: def.pages.map((p, i) => (i === pi ? { ...p, ...patch } : p)) });
  };

  const updateField = (pi: number, fi: number, patch: Partial<FormField>) => {
    if (!def) return;
    const page = def.pages[pi];
    const current = page.fields[fi];
    const next = { ...current, ...patch };
    // New questions take their key from the wording until first publish.
    if (patch.label !== undefined && current.type !== "paragraph" && !lockedKeys.current.has(current.key)) {
      const others = allFields(def).filter((f) => f !== current).map((f) => f.key);
      next.key = uniqueKey(patch.label || "field", others);
    }
    updatePage(pi, { fields: page.fields.map((f, i) => (i === fi ? next : f)) });
  };

  const moveField = (pi: number, fi: number, dir: -1 | 1) => {
    if (!def) return;
    const fields = [...def.pages[pi].fields];
    const to = fi + dir;
    if (to < 0 || to >= fields.length) return;
    [fields[fi], fields[to]] = [fields[to], fields[fi]];
    updatePage(pi, { fields });
  };

  const removeField = (pi: number, fi: number) => {
    if (!def) return;
    updatePage(pi, { fields: def.pages[pi].fields.filter((_, i) => i !== fi) });
  };

  const addField = (pi: number, type: FieldType) => {
    if (!def) return;
    updatePage(pi, { fields: [...def.pages[pi].fields, newField(type, def)] });
    setPreviewPage(pi);
  };

  const addPage = () => {
    if (!def || def.pages.length >= LIMITS.maxPages) return;
    update({ ...def, pages: [...def.pages, { title: t("pageN", { n: def.pages.length + 1 }), fields: [] }] });
    setPreviewPage(def.pages.length);
  };

  const movePage = (pi: number, dir: -1 | 1) => {
    if (!def) return;
    const pages = [...def.pages];
    const to = pi + dir;
    if (to < 0 || to >= pages.length) return;
    [pages[pi], pages[to]] = [pages[to], pages[pi]];
    update({ ...def, pages });
    setPreviewPage(to);
  };

  const removePage = (pi: number) => {
    if (!def || def.pages.length <= 1) return;
    update({ ...def, pages: def.pages.filter((_, i) => i !== pi) });
    setPreviewPage(0);
  };

  const save = async (): Promise<boolean> => {
    if (!def) return false;
    setSaving(true);
    try {
      const res = await fetch(`/api/forms/${formId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, category, definition: def }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? t("saveError"));
        return false;
      }
      setDirty(false);
      setForm((f) => (f ? { ...f, name, category, has_unpublished_changes: true } : f));
      return true;
    } finally {
      setSaving(false);
    }
  };

  const publish = async () => {
    if (!validation?.ok) {
      setPublishErrors(validation && !validation.ok ? validation.errors : []);
      toast.error(t("fixFirst"));
      return;
    }
    if (dirty && !(await save())) return;
    setPublishing(true);
    try {
      const res = await fetch(`/api/forms/${formId}/publish`, { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setPublishErrors(data.errors ?? [data.error ?? t("publishError")]);
        toast.error(t("publishError"));
        setForm((f) => (f ? { ...f, meta_status: data.status ?? f.meta_status } : f));
        return;
      }
      setPublishErrors([]);
      lockedKeys.current = new Set(def ? allFields(def).map((x) => x.key) : []);
      setForm((f) => (f ? { ...f, meta_status: "PUBLISHED", has_unpublished_changes: false, meta_flow_id: f.meta_flow_id ?? "set" } : f));
      toast.success(t("published"));
    } finally {
      setPublishing(false);
    }
  };

  if (loadError) {
    return (
      <div className="mx-auto max-w-xl py-16 text-center">
        <p className="text-foreground">{loadError}</p>
        <Link href="/forms" className="mt-3 inline-block text-sm text-primary hover:underline">
          {t("backToForms")}
        </Link>
      </div>
    );
  }
  if (!form || !def) {
    return (
      <div className="flex justify-center py-16">
        <Loader2 className="h-6 w-6 animate-spin text-primary" />
      </div>
    );
  }

  const status = formStatus({ ...form, has_unpublished_changes: form.has_unpublished_changes || dirty });
  const safePreview = Math.min(previewPage, def.pages.length - 1);
  const readOnly = !canEdit;

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      {/* Top bar */}
      <div className="flex flex-wrap items-center gap-2">
        <Link
          href="/forms"
          className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
          aria-label={t("backToForms")}
        >
          <ArrowLeft className="h-4 w-4" />
        </Link>
        <Input
          value={name}
          maxLength={LIMITS.formName}
          disabled={readOnly}
          onChange={(e) => {
            setName(e.target.value);
            setDirty(true);
          }}
          className="h-9 min-w-0 flex-1 basis-56 text-base font-semibold"
          aria-label={t("formName")}
        />
        <Badge variant="outline" className={cn("shrink-0", STATUS_CLASSES[status])}>
          {t(`status.${status}`)}
        </Badge>
        {canEdit && (
          <div className="ml-auto flex shrink-0 gap-2">
            <Button variant="outline" onClick={() => void save()} disabled={saving || !dirty}>
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              {t("save")}
            </Button>
            <Button onClick={() => void publish()} disabled={publishing}>
              {publishing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Rocket className="h-4 w-4" />}
              {form.meta_status === "PUBLISHED" ? t("publishChanges") : t("publish")}
            </Button>
          </div>
        )}
      </div>

      {publishErrors.length > 0 && (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-800 dark:text-amber-200">
          <p className="flex items-center gap-2 font-medium">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            {t("fixBeforePublishing")}
          </p>
          <ul className="mt-2 list-disc space-y-1 pl-6 text-xs">
            {publishErrors.map((e, i) => (
              <li key={i} className="break-words">{e}</li>
            ))}
          </ul>
        </div>
      )}
      {status === "live" && publishErrors.length === 0 && (
        <p className="flex items-center gap-2 text-xs text-emerald-700 dark:text-emerald-300">
          <CheckCircle2 className="h-4 w-4" />
          {t("liveHint")}
        </p>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        {/* Editor */}
        <div className="min-w-0 space-y-4">
          <div className="grid gap-3 rounded-xl border border-border bg-card p-4 sm:grid-cols-2">
            <div className="space-y-1">
              <Label className="text-xs">{t("category")}</Label>
              <select
                className={selectClass}
                value={category}
                disabled={readOnly}
                onChange={(e) => {
                  setCategory(e.target.value);
                  setDirty(true);
                }}
              >
                {FORM_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {t(`categories.${c}`)}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">
                {t("submitLabel")}{" "}
                <span className="text-muted-foreground">
                  ({def.submitLabel.length}/{LIMITS.submitLabel})
                </span>
              </Label>
              <Input
                value={def.submitLabel}
                maxLength={LIMITS.submitLabel}
                disabled={readOnly}
                onChange={(e) => update({ ...def, submitLabel: e.target.value })}
              />
            </div>
            <div className="space-y-1 sm:col-span-2">
              <Label className="text-xs">{t("sendMessage")}</Label>
              <Textarea
                rows={4}
                value={def.sendMessage ?? ""}
                maxLength={LIMITS.sendMessage}
                disabled={readOnly}
                placeholder={t("sendMessagePlaceholder")}
                onChange={(e) => update({ ...def, sendMessage: e.target.value })}
              />
              <p className="text-xs text-muted-foreground">{t.raw("sendMessageHint") as string}</p>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">
                {t("sendButton")}{" "}
                <span className="text-muted-foreground">
                  ({(def.sendButton ?? "").length}/{LIMITS.sendButton})
                </span>
              </Label>
              <Input
                value={def.sendButton ?? ""}
                maxLength={LIMITS.sendButton}
                disabled={readOnly}
                placeholder={t("sendButtonPlaceholder")}
                onChange={(e) => update({ ...def, sendButton: e.target.value })}
              />
            </div>
            <p className="self-end text-xs text-muted-foreground">{t("sendHint")}</p>
            <div className="space-y-1 sm:col-span-2">
              <Label className="text-xs">
                {t("thankYouMessage")}{" "}
                <span className="text-muted-foreground">
                  ({(def.thankYouMessage ?? "").length}/{LIMITS.thankYouMessage})
                </span>
              </Label>
              <Textarea
                rows={4}
                value={def.thankYouMessage ?? ""}
                maxLength={LIMITS.thankYouMessage}
                disabled={readOnly}
                placeholder={DEFAULT_THANK_YOU}
                onChange={(e) => update({ ...def, thankYouMessage: e.target.value })}
              />
              <p className="text-xs text-muted-foreground">{t.raw("thankYouHint") as string}</p>
            </div>
          </div>

          <FormHeaderEditor
            def={def}
            readOnly={readOnly}
            canEditBanner={canEdit}
            onChange={update}
            onImage={setBannerUrl}
          />

          {def.pages.map((page, pi) => (
            <section
              key={pi}
              className={cn(
                "space-y-3 rounded-xl border bg-card p-4",
                safePreview === pi ? "border-primary/50" : "border-border",
              )}
              onFocusCapture={() => setPreviewPage(pi)}
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="shrink-0 rounded-md bg-muted px-2 py-1 text-xs font-medium text-muted-foreground">
                  {t("pageN", { n: pi + 1 })}
                </span>
                <Input
                  value={page.title}
                  maxLength={LIMITS.pageTitle}
                  disabled={readOnly}
                  onChange={(e) => updatePage(pi, { title: e.target.value })}
                  className="h-8 min-w-0 flex-1 basis-40"
                  aria-label={t("pageTitle")}
                />
                {canEdit && (
                  <div className="flex shrink-0 items-center">
                    <IconBtn label={t("moveUp")} disabled={pi === 0} onClick={() => movePage(pi, -1)}>
                      <ArrowUp className="h-3.5 w-3.5" />
                    </IconBtn>
                    <IconBtn
                      label={t("moveDown")}
                      disabled={pi === def.pages.length - 1}
                      onClick={() => movePage(pi, 1)}
                    >
                      <ArrowDown className="h-3.5 w-3.5" />
                    </IconBtn>
                    <IconBtn label={t("deletePage")} disabled={def.pages.length <= 1} onClick={() => removePage(pi)}>
                      <Trash2 className="h-3.5 w-3.5" />
                    </IconBtn>
                  </div>
                )}
              </div>

              {page.fields.length === 0 && (
                <p className="rounded-md border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
                  {t("noQuestions")}
                </p>
              )}

              {page.fields.map((field, fi) => (
                <FieldEditor
                  key={`${pi}-${fi}`}
                  field={field}
                  readOnly={readOnly}
                  customFields={customFields}
                  isFirst={fi === 0}
                  isLast={fi === page.fields.length - 1}
                  onChange={(patch) => updateField(pi, fi, patch)}
                  onMove={(dir) => moveField(pi, fi, dir)}
                  onRemove={() => removeField(pi, fi)}
                />
              ))}

              {canEdit && (
                <DropdownMenu>
                  <DropdownMenuTrigger className="inline-flex h-8 items-center gap-1.5 rounded-md border border-dashed border-border px-3 text-sm text-muted-foreground hover:border-primary/50 hover:text-foreground">
                    <Plus className="h-4 w-4" />
                    {t("addQuestion")}
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" className="max-h-80 overflow-y-auto">
                    {FIELD_TYPES.map((type) => {
                      const blocked =
                        UPLOAD_TYPES.has(type) && page.fields.some((f) => UPLOAD_TYPES.has(f.type));
                      return (
                        <DropdownMenuItem key={type} disabled={blocked} onClick={() => addField(pi, type)}>
                          {t(`types.${type}`)}
                          {blocked && <span className="ml-2 text-[10px] text-muted-foreground">{t("oneUploadPerPage")}</span>}
                        </DropdownMenuItem>
                      );
                    })}
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </section>
          ))}

          {canEdit && def.pages.length < LIMITS.maxPages && (
            <Button variant="outline" onClick={addPage}>
              <Plus className="h-4 w-4" />
              {t("addPage")}
            </Button>
          )}

          {validation && !validation.ok && (
            <div className="rounded-lg border border-border bg-muted/40 p-3 text-xs text-muted-foreground">
              <p className="font-medium text-foreground">{t("toFix")}</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-5">
                {validation.errors.map((e, i) => (
                  <li key={i} className="break-words">{e}</li>
                ))}
              </ul>
            </div>
          )}
        </div>

        {/* Preview */}
        <aside className="space-y-3 lg:sticky lg:top-0 lg:self-start">
          <div className="flex flex-wrap items-center justify-center gap-1">
            {def.pages.map((p, i) => (
              <button
                key={i}
                type="button"
                onClick={() => setPreviewPage(i)}
                className={cn(
                  "rounded-full px-2.5 py-1 text-xs",
                  safePreview === i ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground",
                )}
              >
                {i + 1}
              </button>
            ))}
          </div>
          <FormPreview definition={def} pageIndex={safePreview} formName={name} bannerUrl={bannerUrl} />
          <p className="text-center text-[11px] text-muted-foreground">{t("previewHint")}</p>
        </aside>
      </div>
    </div>
  );
}

function IconBtn({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30"
    >
      {children}
    </button>
  );
}

function FieldEditor({
  field: f,
  readOnly,
  customFields,
  isFirst,
  isLast,
  onChange,
  onMove,
  onRemove,
}: {
  field: FormField;
  readOnly: boolean;
  customFields: Array<{ id: string; field_name: string }>;
  isFirst: boolean;
  isLast: boolean;
  onChange: (patch: Partial<FormField>) => void;
  onMove: (dir: -1 | 1) => void;
  onRemove: () => void;
}) {
  const t = useTranslations("FormBuilder");
  const max = LABEL_MAX[f.type];
  const tooLong = f.label.length > max;
  const isParagraph = f.type === "paragraph";
  const canLink = !isParagraph && !UPLOAD_TYPES.has(f.type) && f.type !== "consent";

  return (
    <div className="space-y-2 rounded-lg border border-border bg-background/50 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="rounded bg-primary/10 px-1.5 py-0.5 text-[11px] font-medium text-primary">
          {t(`types.${f.type}`)}
        </span>
        {!isParagraph && (
          <label className="ml-auto flex items-center gap-1.5 text-xs text-muted-foreground">
            {t("required")}
            <Switch
              checked={f.required}
              disabled={readOnly}
              onCheckedChange={(v) => onChange({ required: v })}
              aria-label={t("required")}
            />
          </label>
        )}
        {!readOnly && (
          <div className={cn("flex items-center", isParagraph && "ml-auto")}>
            <IconBtn label={t("moveUp")} disabled={isFirst} onClick={() => onMove(-1)}>
              <ArrowUp className="h-3.5 w-3.5" />
            </IconBtn>
            <IconBtn label={t("moveDown")} disabled={isLast} onClick={() => onMove(1)}>
              <ArrowDown className="h-3.5 w-3.5" />
            </IconBtn>
            <IconBtn label={t("deleteQuestion")} onClick={onRemove}>
              <Trash2 className="h-3.5 w-3.5" />
            </IconBtn>
          </div>
        )}
      </div>

      <div className="space-y-1">
        <Label className="flex justify-between text-xs">
          <span>{isParagraph ? t("text") : t("question")}</span>
          <span className={cn("text-muted-foreground", tooLong && "text-destructive")}>
            {f.label.length}/{max}
          </span>
        </Label>
        {isParagraph ? (
          <Textarea value={f.label} disabled={readOnly} rows={2} onChange={(e) => onChange({ label: e.target.value })} />
        ) : (
          <Input
            value={f.label}
            disabled={readOnly}
            onChange={(e) => onChange({ label: e.target.value })}
            aria-invalid={tooLong}
          />
        )}
        {tooLong && <p className="text-[11px] text-destructive">{t("labelTooLong", { max })}</p>}
      </div>

      {HELPER_TYPES.has(f.type) && (
        <div className="space-y-1">
          <Label className="text-xs">{t("hint")}</Label>
          <Input
            value={f.helper ?? ""}
            maxLength={LIMITS.helper}
            disabled={readOnly}
            placeholder={t("hintPlaceholder")}
            onChange={(e) => onChange({ helper: e.target.value })}
          />
        </div>
      )}

      {CHOICE_TYPES.has(f.type) && (
        <div className="space-y-1">
          <Label className="text-xs">{t("options")}</Label>
          <Textarea
            value={(f.options ?? []).join("\n")}
            disabled={readOnly}
            rows={Math.min(8, Math.max(3, (f.options ?? []).length + 1))}
            onChange={(e) => onChange({ options: e.target.value.split("\n") })}
          />
          <p className="text-[11px] text-muted-foreground">{t("optionsHint")}</p>
        </div>
      )}

      {canLink && (
        <div className="space-y-1">
          <Label className="text-xs">{t("saveTo")}</Label>
          <select
            className={selectClass}
            value={f.customFieldId ?? ""}
            disabled={readOnly}
            onChange={(e) => onChange({ customFieldId: e.target.value || null })}
          >
            <option value="">{t("saveToNone")}</option>
            {customFields.map((cf) => (
              <option key={cf.id} value={cf.id}>
                {cf.field_name}
              </option>
            ))}
          </select>
        </div>
      )}
    </div>
  );
}
