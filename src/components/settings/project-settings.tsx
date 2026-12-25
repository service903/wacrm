"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { FolderKanban, Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { SELECT_CLASS } from "@/components/school/student-dialog";
import { useCan } from "@/hooks/use-can";
import { PROJECT_TEMPLATE_NAME, projectTemplatePayload } from "@/lib/projects/plan";
import { createClient } from "@/lib/supabase/client";

/** Settings > Construction projects (migration 107). */
export function ProjectSettings() {
  const t = useTranslations("Projects");
  const canEdit = useCan("edit-settings");
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [template, setTemplate] = useState("");
  const [templates, setTemplates] = useState<{ name: string; language: string; status: string }[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/projects/settings", { cache: "no-store" })
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (cancelled) return;
        if (!r.ok) setLoadError(d.error ?? t("loadError"));
        else {
          setEnabled(Boolean(d.enabled));
          setTemplate(d.template ?? "");
        }
      })
      .catch(() => !cancelled && setLoadError(t("loadError")));
    createClient()
      .from("message_templates")
      .select("name, language, status")
      .in("status", ["APPROVED", "PENDING", "IN_APPEAL"])
      .order("name")
      .then(({ data }) => !cancelled && setTemplates((data ?? []) as { name: string; language: string; status: string }[]));
    return () => {
      cancelled = true;
    };
  }, [t, reload]);

  async function save(patch: { enabled?: boolean; template?: string }) {
    setBusy(true);
    try {
      const res = await fetch("/api/projects/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(d.error ?? t("saveError"));
        return;
      }
      setEnabled(Boolean(d.enabled));
      setTemplate(d.template ?? "");
      if (patch.enabled !== undefined) toast.success(patch.enabled ? t("turnedOn") : t("turnedOff"));
      else toast.success(t("saved"));
    } finally {
      setBusy(false);
    }
  }

  async function createTemplate() {
    setBusy(true);
    try {
      const res = await fetch("/api/whatsapp/templates/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(projectTemplatePayload()),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) toast.error(j.error ?? t("saveError"));
      else toast.success(t("templateCreated"));
      setReload((n) => n + 1);
    } finally {
      setBusy(false);
    }
  }

  const suggested = templates.find((x) => x.name === PROJECT_TEMPLATE_NAME);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <FolderKanban className="size-5 text-primary" />
          {t("settingsTitle")}
        </CardTitle>
        <CardDescription>{t("settingsDesc")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {loadError ? (
          <p className="text-sm text-destructive">{loadError}</p>
        ) : enabled === null ? (
          <Loader2 className="size-5 animate-spin text-primary" />
        ) : (
          <>
            <div className="flex items-center justify-between gap-4 rounded-lg border border-border p-3">
              <div>
                <p className="text-sm font-medium text-foreground">{t("enabled")}</p>
                <p className="text-xs text-muted-foreground">{t("enabledHint")}</p>
              </div>
              <Switch checked={enabled} disabled={!canEdit || busy} onCheckedChange={(v) => save({ enabled: v })} aria-label={t("enabled")} />
            </div>
            {enabled && (
              <>
                <div className="space-y-2">
                  <Label htmlFor="pj-tpl" className="text-sm">{t("updateTemplate")}</Label>
                  <select
                    id="pj-tpl"
                    className={`${SELECT_CLASS} w-full`}
                    disabled={!canEdit || busy}
                    value={template}
                    onChange={(e) => save({ template: e.target.value })}
                  >
                    <option value="">{t("noTemplate")}</option>
                    {templates.filter((x) => x.status === "APPROVED").map((x) => (
                      <option key={`${x.name}|${x.language}`} value={`${x.name}|${x.language}`}>{x.name} ({x.language})</option>
                    ))}
                  </select>
                  <p className="text-xs text-muted-foreground">{t("updateTemplateHint")}</p>
                  {!suggested ? (
                    <div className="rounded-lg border border-dashed border-border p-3 text-xs text-muted-foreground">
                      <p>{t("templateMissing")}</p>
                      <Button variant="outline" size="sm" className="mt-2" disabled={!canEdit || busy} onClick={createTemplate}>{t("createTemplate")}</Button>
                    </div>
                  ) : suggested.status !== "APPROVED" ? (
                    <p className="text-xs text-muted-foreground">{t("templatePending", { name: PROJECT_TEMPLATE_NAME })}</p>
                  ) : null}
                </div>
                <Link href="/projects" className="text-sm font-medium text-primary hover:underline">
                  {t("openProjects")}
                </Link>
              </>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
