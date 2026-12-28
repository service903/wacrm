"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ClipboardList, Copy, Link2, Loader2, Pencil, Plus, Send, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { GatedButton } from "@/components/ui/gated-button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SendFormDialog } from "@/components/forms/send-form-dialog";
import { WebLinkDialog } from "@/components/forms/web-link-dialog";
import { useCan } from "@/hooks/use-can";
import { FORM_TEMPLATES } from "@/lib/forms/templates";
import { STATUS_CLASSES, formStatus } from "@/lib/forms/status";
import { cn } from "@/lib/utils";

interface FormListRow {
  id: string;
  name: string;
  category: string;
  meta_flow_id: string | null;
  meta_status: string | null;
  has_unpublished_changes: boolean;
  published_at: string | null;
  updated_at: string;
}

export default function FormsPage() {
  const t = useTranslations("FormBuilder");
  const tGate = useTranslations("GatedButton");
  const router = useRouter();
  const canEdit = useCan("edit-settings");
  const canSend = useCan("send-messages");
  const [sendTarget, setSendTarget] = useState<FormListRow | null>(null);
  const [linkTarget, setLinkTarget] = useState<FormListRow | null>(null);

  const [forms, setForms] = useState<FormListRow[] | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  const [templateId, setTemplateId] = useState(FORM_TEMPLATES[0].id);
  const [newName, setNewName] = useState("");
  const [busy, setBusy] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<FormListRow | null>(null);

  const load = useCallback(async () => {
    const res = await fetch("/api/forms", { cache: "no-store" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error(data.error ?? t("loadError"));
      setForms([]);
      return;
    }
    setForms(data.forms ?? []);
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  const createForm = async (name: string, category: string, definition: unknown) => {
    setBusy(true);
    try {
      const res = await fetch("/api/forms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, category, definition }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? t("createError"));
        return;
      }
      router.push(`/forms/${data.id}`);
    } finally {
      setBusy(false);
    }
  };

  const startNew = () => {
    const tpl = FORM_TEMPLATES.find((x) => x.id === templateId) ?? FORM_TEMPLATES[0];
    const name = newName.trim() || (tpl.id === "blank" ? t("untitled") : tpl.name);
    void createForm(name.slice(0, 60), tpl.category, tpl.definition);
  };

  const duplicate = async (row: FormListRow) => {
    const res = await fetch(`/api/forms/${row.id}`, { cache: "no-store" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.form) {
      toast.error(data.error ?? t("loadError"));
      return;
    }
    void createForm(t("copyOf", { name: row.name }).slice(0, 60), data.form.category, data.form.definition);
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/forms/${deleteTarget.id}`, { method: "DELETE" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? t("deleteError"));
        return;
      }
      toast.success(t("deleted"));
      setDeleteTarget(null);
      void load();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold text-foreground">{t("title")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t("subtitle")}</p>
        </div>
        <GatedButton
          canAct={canEdit}
          gateReason={tGate("reasons.createForms")}
          onClick={() => {
            setNewName("");
            setTemplateId(FORM_TEMPLATES[0].id);
            setNewOpen(true);
          }}
        >
          <Plus className="h-4 w-4" />
          {t("newForm")}
        </GatedButton>
      </div>

      {forms === null ? (
        <div className="flex justify-center py-16">
          <Loader2 className="h-6 w-6 animate-spin text-primary" />
        </div>
      ) : forms.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border p-10 text-center">
          <ClipboardList className="mx-auto h-8 w-8 text-muted-foreground" />
          <p className="mt-3 font-medium text-foreground">{t("emptyTitle")}</p>
          <p className="mt-1 text-sm text-muted-foreground">{t("emptyBody")}</p>
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {forms.map((row) => {
            const status = formStatus(row);
            return (
              <div key={row.id} className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
                <div className="flex items-start justify-between gap-2">
                  <Link href={`/forms/${row.id}`} className="min-w-0 font-medium text-foreground hover:underline">
                    <span className="line-clamp-2 break-words">{row.name}</span>
                  </Link>
                  <Badge variant="outline" className={cn("shrink-0", STATUS_CLASSES[status])}>
                    {t(`status.${status}`)}
                  </Badge>
                </div>
                <p className="text-xs text-muted-foreground">
                  {t("updated", { date: new Date(row.updated_at).toLocaleDateString() })}
                </p>
                <div className="mt-auto flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" onClick={() => router.push(`/forms/${row.id}`)}>
                    <Pencil className="h-3.5 w-3.5" />
                    {canEdit ? t("edit") : t("view")}
                  </Button>
                  {canSend && row.meta_flow_id && (
                    <Button size="sm" variant="outline" onClick={() => setSendTarget(row)}>
                      <Send className="h-3.5 w-3.5" />
                      {t("sendForm.open")}
                    </Button>
                  )}
                  {canEdit && (
                    <>
                      <Button size="sm" variant="outline" onClick={() => setLinkTarget(row)}>
                        <Link2 className="h-3.5 w-3.5" />
                        {t("webLink.button")}
                      </Button>
                      <Button size="sm" variant="outline" disabled={busy} onClick={() => void duplicate(row)}>
                        <Copy className="h-3.5 w-3.5" />
                        {t("duplicate")}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="text-destructive hover:text-destructive"
                        onClick={() => setDeleteTarget(row)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        {t("delete")}
                      </Button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {linkTarget && <WebLinkDialog form={linkTarget} onClose={() => setLinkTarget(null)} />}
      <SendFormDialog form={sendTarget} onOpenChange={(o) => !o && setSendTarget(null)} />

      {/* New form: pick a starting point. */}
      <Dialog open={newOpen} onOpenChange={setNewOpen}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{t("newForm")}</DialogTitle>
            <DialogDescription>{t("pickTemplate")}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-2 sm:grid-cols-2">
            {FORM_TEMPLATES.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                onClick={() => setTemplateId(tpl.id)}
                className={cn(
                  "rounded-lg border p-3 text-left transition-colors",
                  templateId === tpl.id ? "border-primary bg-primary/10" : "border-border hover:border-primary/40",
                )}
              >
                <p className="text-sm font-medium text-foreground">{tpl.name}</p>
                <p className="mt-0.5 text-xs text-muted-foreground">{tpl.description}</p>
              </button>
            ))}
          </div>
          <div className="space-y-1">
            <Label className="text-xs">{t("formName")}</Label>
            <Input
              value={newName}
              maxLength={60}
              placeholder={FORM_TEMPLATES.find((x) => x.id === templateId)?.name}
              onChange={(e) => setNewName(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setNewOpen(false)}>
              {t("cancel")}
            </Button>
            <Button onClick={startNew} disabled={busy}>
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              {t("create")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete confirmation. */}
      <Dialog open={deleteTarget !== null} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("deleteTitle")}</DialogTitle>
            <DialogDescription>{t("deleteBody", { name: deleteTarget?.name ?? "" })}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteTarget(null)}>
              {t("cancel")}
            </Button>
            <Button variant="destructive" onClick={() => void confirmDelete()} disabled={busy}>
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              {t("delete")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
