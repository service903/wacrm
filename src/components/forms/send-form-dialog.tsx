"use client";

// Send a published form to ticked contacts from the Forms page.
// Step 1: tick contacts (search, or add everyone with a tag).
// Step 2: contacts who wrote in the last 24 hours get the form as a free
// chat message; the rest need an approved template whose button opens
// this form. Every message goes through the normal send route, so it
// shows in that contact's chat.

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Loader2, Send } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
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
import { Textarea } from "@/components/ui/textarea";
import { confirmSend } from "@/components/send-preview/confirm-send-dialog";
import { useAuth } from "@/hooks/use-auth";
import { createClient } from "@/lib/supabase/client";
import { contactSearchFilter } from "@/lib/contacts/search-filter";
import { fillFormText, realName } from "@/lib/forms/placeholders";
import { FORM_SEND_MAX, fieldValues, type FormTemplateOption } from "@/lib/forms/send-audience";
import { FLOW_CTA_MAX_LENGTH, INTERACTIVE_LIMITS } from "@/lib/whatsapp/meta-api";
import type { InteractiveFlowPayload } from "@/lib/whatsapp/interactive";
import { fillTemplate } from "@/lib/send-preview/types";

interface PickedContact {
  id: string;
  name: string | null;
  phone: string | null;
}

interface Recipient extends PickedContact {
  email: string | null;
  windowOpen: boolean;
}

interface Audience {
  recipients: Recipient[];
  noPhone: number;
  templates: FormTemplateOption[];
  flowId: string;
}

export function SendFormDialog({
  form,
  onOpenChange,
}: {
  form: { id: string; name: string } | null;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations("FormBuilder.sendForm");
  const open = !!form;
  const supabase = useMemo(() => createClient(), []);
  const { accountId } = useAuth();

  const [step, setStep] = useState<"pick" | "review">("pick");
  const [search, setSearch] = useState("");
  const [results, setResults] = useState<PickedContact[]>([]);
  const [picked, setPicked] = useState<Map<string, PickedContact>>(new Map());
  const [tags, setTags] = useState<{ id: string; name: string }[]>([]);
  const [audience, setAudience] = useState<Audience | null>(null);
  const [message, setMessage] = useState("");
  const [button, setButton] = useState("");
  const [templateName, setTemplateName] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const seq = useRef(0);

  // Fresh start each time the window opens; load the form's own message.
  useEffect(() => {
    if (!form) return;
    setStep("pick");
    setSearch("");
    setPicked(new Map());
    setAudience(null);
    setTemplateName("");
    setProgress(null);
    setMessage(t.raw("defaultMessage") as string);
    setButton(t("defaultButton"));
    let cancelled = false;
    void fetch(`/api/forms/${form.id}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        if (cancelled) return;
        const def = d?.form?.definition ?? {};
        if (typeof def.sendMessage === "string" && def.sendMessage.trim()) setMessage(def.sendMessage);
        if (typeof def.sendButton === "string" && def.sendButton.trim()) setButton(def.sendButton);
      })
      .catch(() => {});
    void supabase
      .from("tags")
      .select("id, name")
      .order("name")
      .then(({ data }) => {
        if (!cancelled) setTags((data ?? []) as { id: string; name: string }[]);
      });
    return () => {
      cancelled = true;
    };
  }, [form, supabase, t]);

  // Contact search.
  useEffect(() => {
    if (!open || !accountId || step !== "pick") return;
    const mine = ++seq.current;
    const timer = setTimeout(async () => {
      let q = supabase
        .from("contacts")
        .select("id, name, phone")
        .eq("account_id", accountId)
        .order("name")
        .limit(FORM_SEND_MAX);
      const filter = contactSearchFilter(search);
      if (filter) q = q.or(filter);
      const { data, error } = await q;
      if (mine !== seq.current || error) return;
      setResults((data ?? []) as PickedContact[]);
    }, search ? 250 : 0);
    return () => clearTimeout(timer);
  }, [open, accountId, search, step, supabase]);

  const toggle = (c: PickedContact) => {
    setPicked((prev) => {
      const next = new Map(prev);
      if (next.has(c.id)) next.delete(c.id);
      else if (next.size < FORM_SEND_MAX) next.set(c.id, c);
      else toast.error(t("tooMany", { max: FORM_SEND_MAX }));
      return next;
    });
  };

  const addTag = async (tagId: string) => {
    if (!tagId || !accountId) return;
    const { data: links } = await supabase.from("contact_tags").select("contact_id").eq("tag_id", tagId);
    const ids = [...new Set(((links ?? []) as { contact_id: string }[]).map((l) => l.contact_id))];
    if (ids.length === 0) {
      toast.info(t("tagEmpty"));
      return;
    }
    const { data } = await supabase
      .from("contacts")
      .select("id, name, phone")
      .eq("account_id", accountId)
      .in("id", ids.slice(0, 500))
      .order("name");
    setPicked((prev) => {
      const next = new Map(prev);
      let skipped = 0;
      for (const c of (data ?? []) as PickedContact[]) {
        if (next.has(c.id)) continue;
        if (next.size >= FORM_SEND_MAX) {
          skipped++;
          continue;
        }
        next.set(c.id, c);
      }
      if (skipped > 0) toast.error(t("tagTooBig", { max: FORM_SEND_MAX, skipped }));
      return next;
    });
  };

  const goReview = async () => {
    if (!form || picked.size === 0) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/forms/${form.id}/recipients`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contact_ids: [...picked.keys()] }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? t("loadError"));
        return;
      }
      setAudience(data as Audience);
      setTemplateName((data as Audience).templates[0]?.name ?? "");
      setStep("review");
    } finally {
      setBusy(false);
    }
  };

  const nowList = audience?.recipients.filter((r) => r.windowOpen) ?? [];
  const laterList = audience?.recipients.filter((r) => !r.windowOpen) ?? [];
  const template = audience?.templates.find((x) => x.name === templateName) ?? null;
  const viaTemplate = template ? laterList : [];
  const total = nowList.length + viaTemplate.length;

  const send = async () => {
    if (!form || !audience || total === 0) return;
    if (nowList.length > 0 && (!message.trim() || !button.trim())) {
      toast.error(t("needMessage"));
      return;
    }
    const sample = nowList[0] ?? viaTemplate[0];
    const parts = [];
    if (nowList.length > 0) {
      parts.push({
        channel: "whatsapp" as const,
        kind: "buttons" as const,
        text: fillFormText(message, { contactName: sample.name, formName: form.name }),
        buttons: [button],
      });
    }
    if (template && viaTemplate.length > 0) {
      parts.push({
        channel: "whatsapp" as const,
        kind: "template" as const,
        text: fillTemplate(template.body, fieldValues(template.fields, viaTemplate[0], realName)),
        buttons: [template.buttonText],
      });
    }
    const notes: string[] = [t("previewNote", { name: realName(sample.name) ?? sample.phone ?? "" })];
    if (laterList.length > 0 && !template) notes.push(t("skippedNote", { count: laterList.length }));
    if (template && viaTemplate.length > 0) notes.push(t("templateCostNote", { count: viaTemplate.length }));
    const ok = await confirmSend({
      title: form.name,
      recipient: { name: null, whatsapp: null, email: null, count: total },
      parts,
      notes,
    });
    if (!ok) return;

    setBusy(true);
    setProgress({ done: 0, total });
    let sent = 0;
    const failed: string[] = [];
    const jobs: Array<{ r: Recipient; body: Record<string, unknown> }> = [
      ...nowList.map((r) => {
        const payload: InteractiveFlowPayload = {
          kind: "flow",
          body: fillFormText(message, { contactName: r.name, formName: form.name }).slice(
            0,
            INTERACTIVE_LIMITS.bodyMaxLength,
          ),
          flow_id: audience.flowId,
          flow_name: form.name,
          cta: button.trim(),
          mode: "published",
        };
        return { r, body: { contact_id: r.id, message_type: "interactive", interactive_payload: payload } };
      }),
      ...viaTemplate.map((r) => {
        const values = fieldValues(template!.fields, r, realName);
        return {
          r,
          body: {
            contact_id: r.id,
            message_type: "template",
            template_name: template!.name,
            template_language: template!.language,
            template_message_params: { body: values },
            template_params: values,
          },
        };
      }),
    ];
    for (const job of jobs) {
      try {
        const res = await fetch("/api/whatsapp/send", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(job.body),
        });
        if (res.ok) sent++;
        else failed.push(realName(job.r.name) ?? job.r.phone ?? "?");
      } catch {
        failed.push(realName(job.r.name) ?? job.r.phone ?? "?");
      }
      setProgress((p) => (p ? { ...p, done: p.done + 1 } : p));
    }
    setBusy(false);
    setProgress(null);
    if (sent > 0) toast.success(t("sentCount", { count: sent }));
    if (failed.length > 0) toast.error(t("failedList", { names: failed.slice(0, 5).join(", "), count: failed.length }));
    if (failed.length === 0) onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("title", { name: form?.name ?? "" })}</DialogTitle>
          <DialogDescription>{step === "pick" ? t("pickDesc", { max: FORM_SEND_MAX }) : t("reviewDesc")}</DialogDescription>
        </DialogHeader>

        {step === "pick" ? (
          <div className="space-y-3">
            <div className="flex gap-2">
              <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t("search")} />
              {tags.length > 0 && (
                <select
                  className="border-input bg-background h-9 shrink-0 rounded-md border px-2 text-sm"
                  value=""
                  onChange={(e) => void addTag(e.target.value)}
                  aria-label={t("addTag")}
                >
                  <option value="">{t("addTag")}</option>
                  {tags.map((tag) => (
                    <option key={tag.id} value={tag.id}>
                      {tag.name}
                    </option>
                  ))}
                </select>
              )}
            </div>
            <div className="border-border max-h-64 divide-y overflow-y-auto rounded-md border">
              {[...picked.values(), ...results.filter((r) => !picked.has(r.id))].map((c) => (
                <label key={c.id} className="hover:bg-muted/50 flex cursor-pointer items-center gap-3 px-3 py-2 text-sm">
                  <input
                    type="checkbox"
                    className="accent-primary h-4 w-4"
                    checked={picked.has(c.id)}
                    onChange={() => toggle(c)}
                  />
                  <span className="text-foreground min-w-0 flex-1 truncate">{c.name || c.phone}</span>
                  <span className="text-muted-foreground shrink-0 text-xs">{c.phone}</span>
                </label>
              ))}
              {results.length === 0 && picked.size === 0 && (
                <p className="text-muted-foreground px-3 py-6 text-center text-sm">{t("noContacts")}</p>
              )}
            </div>
            <p className="text-muted-foreground text-xs">
              {t("pickedCount", { count: picked.size })}{" "}
              <Link href="/broadcasts" className="text-primary underline-offset-2 hover:underline">
                {t("bigListHint")}
              </Link>
            </p>
          </div>
        ) : audience ? (
          <div className="space-y-4 text-sm">
            <div className="space-y-2 rounded-md border border-emerald-500/30 bg-emerald-500/5 p-3">
              <p className="font-medium text-emerald-700 dark:text-emerald-300">
                {t("nowTitle", { count: nowList.length })}
              </p>
              {nowList.length > 0 ? (
                <>
                  <p className="text-muted-foreground text-xs">{names(nowList)}</p>
                  <div className="space-y-1">
                    <Label className="text-xs">{t("messageLabel")}</Label>
                    <Textarea
                      value={message}
                      maxLength={INTERACTIVE_LIMITS.bodyMaxLength}
                      onChange={(e) => setMessage(e.target.value)}
                      rows={4}
                    />
                    <p className="text-muted-foreground text-xs">{t.raw("messageHint") as string}</p>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">
                      {t("buttonLabel")} ({button.length}/{FLOW_CTA_MAX_LENGTH})
                    </Label>
                    <Input value={button} maxLength={FLOW_CTA_MAX_LENGTH} onChange={(e) => setButton(e.target.value)} />
                  </div>
                </>
              ) : (
                <p className="text-muted-foreground text-xs">{t("nowNone")}</p>
              )}
            </div>

            {laterList.length > 0 && (
              <div className="space-y-2 rounded-md border border-amber-500/30 bg-amber-500/5 p-3">
                <p className="font-medium text-amber-700 dark:text-amber-300">
                  {t("laterTitle", { count: laterList.length })}
                </p>
                <p className="text-muted-foreground text-xs">{names(laterList)}</p>
                {audience.templates.length > 0 ? (
                  <div className="space-y-1">
                    <Label className="text-xs">{t("templateLabel")}</Label>
                    <select
                      className="border-input bg-background h-9 w-full rounded-md border px-2 text-sm"
                      value={templateName}
                      onChange={(e) => setTemplateName(e.target.value)}
                    >
                      {audience.templates.map((tpl) => (
                        <option key={tpl.name} value={tpl.name}>
                          {tpl.name}
                        </option>
                      ))}
                      <option value="">{t("skipThem")}</option>
                    </select>
                    {template && <p className="text-muted-foreground text-xs whitespace-pre-line">{template.body}</p>}
                    <p className="text-muted-foreground text-xs">{t("templateCost")}</p>
                  </div>
                ) : (
                  <p className="text-muted-foreground text-xs">
                    {t("noTemplate")}{" "}
                    <Link href="/settings?tab=templates" className="text-primary underline-offset-2 hover:underline">
                      {t("openTemplates")}
                    </Link>
                  </p>
                )}
              </div>
            )}

            {audience.noPhone > 0 && (
              <p className="text-muted-foreground text-xs">{t("noPhone", { count: audience.noPhone })}</p>
            )}
          </div>
        ) : null}

        <DialogFooter>
          {step === "review" && !busy && (
            <Button variant="outline" onClick={() => setStep("pick")}>
              {t("back")}
            </Button>
          )}
          {step === "pick" ? (
            <Button onClick={() => void goReview()} disabled={busy || picked.size === 0}>
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              {t("next")}
            </Button>
          ) : (
            <Button onClick={() => void send()} disabled={busy || total === 0}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              {progress ? t("sending", { done: progress.done, total: progress.total }) : t("sendTo", { count: total })}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function names(list: { name: string | null; phone: string | null }[]): string {
  const shown = list.slice(0, 6).map((r) => realName(r.name) ?? r.phone ?? "");
  return list.length > 6 ? `${shown.join(", ")} +${list.length - 6}` : shown.join(", ");
}
