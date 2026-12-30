"use client";

import { useCallback, useDeferredValue, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { ExternalLink, Loader2, Newspaper, Pencil, Plus, Send, Sparkles, Trash2, Undo2, Upload } from "lucide-react";
import { toast } from "sonner";

import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { DesignedPageFrame } from "@/components/news/designed-page-frame";
import { NewsLibrary } from "@/components/news/news-library";
import { useCan } from "@/hooks/use-can";
import { designWarnings, HTML_MAX } from "@/lib/news/designed-page";
import { BODY_MAX, NEWS_TEMPLATE_NAME, newsTemplatePayload, TITLE_MAX } from "@/lib/news/template";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

const SELECT_CLASS =
  "h-9 w-full rounded-lg border border-input bg-transparent px-2 text-sm text-foreground outline-none focus-visible:border-ring dark:bg-input/30";

type Status = "draft" | "scheduled" | "sending" | "sent" | "cancelled";

interface Post {
  id: string;
  title: string;
  body: string;
  tag_ids: string[];
  template_name: string | null;
  template_language: string | null;
  status: Status;
  scheduled_at: string | null;
  sent_at: string | null;
  sent_count: number;
  failed_count: number;
  last_error: string | null;
  read_url: string | null;
  recipients: number | null;
  library_id: string | null;
  has_html?: boolean;
}

interface Tag {
  id: string;
  name: string;
}

interface TemplateOption {
  name: string;
  language: string;
  status: string;
}

type When = "draft" | "schedule" | "send_now";

export interface NewsDraft {
  id: string | null;
  topic: string;
  title: string;
  body: string;
  /** "html": a pasted design is shown to the client instead of the text. */
  kind: "text" | "html";
  html: string;
  tagIds: string[];
  template: string;
  when: When;
  at: string;
  libraryId: string | null;
}

/** A value for <input type="datetime-local">, in this browser's time. */
function localInput(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function tomorrowAt10(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(10, 0, 0, 0);
  return localInput(d);
}

const when = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "";

/**
 * /news (migration 098). Short updates (tax news, notices, offers) sent
 * by WhatsApp template to tagged clients, now or at a set time, with a
 * "Read update" button to the full text.
 */
export function NewsManager() {
  const t = useTranslations("News");
  const canEdit = useCan("edit-settings");
  const [posts, setPosts] = useState<Post[] | null>(null);
  const [failed, setFailed] = useState("");
  const [tags, setTags] = useState<Tag[]>([]);
  const [templates, setTemplates] = useState<TemplateOption[]>([]);
  const [draft, setDraft] = useState<NewsDraft | null>(null);
  const [saving, setSaving] = useState(false);
  const [writing, setWriting] = useState(false);
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/news", { cache: "no-store" });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFailed(d.error ?? t("loadError"));
        return;
      }
      setPosts(d.posts ?? []);
    } catch {
      setFailed(t("loadError"));
    }
  }, [t]);

  const loadTemplates = async () => {
    const { data } = await createClient()
      .from("message_templates")
      .select("name, language, status")
      .in("status", ["APPROVED", "PENDING", "IN_APPEAL"])
      .order("name");
    setTemplates((data ?? []) as TemplateOption[]);
  };

  useEffect(() => {
    void load();
    void loadTemplates();
    void createClient()
      .from("tags")
      .select("id, name")
      .order("name")
      .then(({ data }) => setTags((data ?? []) as Tag[]));
  }, [load]);

  const approved = templates.filter((tp) => tp.status === "APPROVED");
  const suggested = templates.find((tp) => tp.name === NEWS_TEMPLATE_NAME);
  const deferredHtml = useDeferredValue(draft?.html ?? "");
  const warnings = designWarnings(deferredHtml);
  const hasContent = !!(draft?.kind === "html" ? draft.html : draft?.body)?.trim();
  const tagName = (id: string) => tags.find((tg) => tg.id === id)?.name;

  async function createTemplate() {
    setCreating(true);
    try {
      const res = await fetch("/api/whatsapp/templates/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(newsTemplatePayload(`${window.location.origin}/read/`, t("readButton"))),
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

  const defaultTemplate = () => {
    const ok = approved.find((tp) => tp.name === NEWS_TEMPLATE_NAME);
    return ok ? `${ok.name}|${ok.language}` : "";
  };

  const openNew = (from?: { title: string; body: string; libraryId: string | null }) =>
    setDraft({
      id: null,
      topic: "",
      title: from?.title ?? "",
      body: from?.body ?? "",
      kind: "text",
      html: "",
      tagIds: [],
      template: defaultTemplate(),
      when: "send_now",
      at: tomorrowAt10(),
      libraryId: from?.libraryId ?? null,
    });

  async function openEdit(p: Post) {
    let html = "";
    if (p.has_html) {
      const res = await fetch(`/api/news/${p.id}`, { cache: "no-store" }).catch(() => null);
      const out = await res?.json().catch(() => null);
      // Opening it without the design would wipe the design on save.
      if (!res?.ok || !out?.body_html) {
        toast.error(t("loadError"));
        return;
      }
      html = out.body_html;
    }
    setDraft({
      id: p.id,
      topic: "",
      title: p.title,
      body: p.body,
      kind: html ? "html" : "text",
      html,
      tagIds: p.tag_ids,
      template: p.template_name ? `${p.template_name}|${p.template_language ?? "en"}` : "",
      when: p.status === "scheduled" ? "schedule" : "send_now",
      at: p.scheduled_at ? localInput(new Date(p.scheduled_at)) : tomorrowAt10(),
      libraryId: p.library_id,
    });
  }

  async function pickFile(file: File | undefined) {
    if (!file) return;
    const html = file.size <= HTML_MAX * 4 ? await file.text() : null;
    if (html === null || html.length > HTML_MAX) {
      toast.error(t("htmlTooLarge"));
      return;
    }
    setDraft((cur) => (cur ? { ...cur, html } : cur));
  }

  async function writeWithAi(d: NewsDraft) {
    setWriting(true);
    try {
      const res = await fetch("/api/news/draft", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ topic: d.topic }),
      });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(out.error ?? t("aiError"));
        return;
      }
      setDraft((cur) => (cur ? { ...cur, title: out.title || cur.title, body: out.body || cur.body } : cur));
      toast.success(t("aiDone"));
    } finally {
      setWriting(false);
    }
  }

  async function save(d: NewsDraft, action: When): Promise<boolean> {
    if (action === "send_now" && !window.confirm(t("sendNowConfirm"))) return false;
    const [templateName, templateLanguage] = d.template ? d.template.split("|") : [null, null];
    setSaving(true);
    try {
      const res = await fetch(d.id ? `/api/news/${d.id}` : "/api/news", {
        method: d.id ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: d.title,
          body: d.body,
          body_html: d.kind === "html" ? d.html : null,
          tag_ids: d.tagIds,
          template_name: templateName || null,
          template_language: templateLanguage || null,
          action,
          scheduled_at: action === "schedule" ? new Date(d.at).toISOString() : null,
          library_id: d.libraryId,
        }),
      });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(out.error ?? t("saveError"));
        return false;
      }
      toast.success(action === "draft" ? t("savedDraft") : action === "schedule" ? t("savedScheduled") : t("savedSending"));
      await load();
      return true;
    } finally {
      setSaving(false);
    }
  }

  async function cancel(p: Post) {
    const res = await fetch(`/api/news/${p.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "cancel" }),
    });
    if (!res.ok) toast.error(t("saveError"));
    else toast.success(t("cancelled"));
    await load();
  }

  async function remove(p: Post) {
    if (!window.confirm(t("removeConfirm"))) return;
    const res = await fetch(`/api/news/${p.id}`, { method: "DELETE" });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) toast.error(out.error ?? t("saveError"));
    await load();
  }

  const statusText = (p: Post) => {
    switch (p.status) {
      case "scheduled":
        return t("statusScheduled", { when: when(p.scheduled_at) });
      case "sending":
        return t("statusSending");
      case "sent":
        return t("statusSent", { sent: p.sent_count, failed: p.failed_count, when: when(p.sent_at) });
      default:
        return t("statusDraft");
    }
  };

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-foreground">{t("pageTitle")}</h1>
          <p className="text-sm text-muted-foreground">{t("pageDesc")}</p>
        </div>
        <Button onClick={() => openNew()} disabled={!canEdit}>
          <Plus className="size-4" />
          {t("add")}
        </Button>
      </div>

      {(!suggested || suggested.status !== "APPROVED") && (
        <div className="rounded-xl border border-border bg-card p-4">
          <p className="text-sm font-medium text-foreground">{t("templateTitle")}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {suggested ? t("templatePending", { name: NEWS_TEMPLATE_NAME }) : t("templateHint")}
          </p>
          {!suggested && canEdit && (
            <Button size="sm" variant="outline" className="mt-3" onClick={() => void createTemplate()} disabled={creating}>
              {creating ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
              {t("createTemplate")}
            </Button>
          )}
        </div>
      )}

      <NewsLibrary canEdit={canEdit} onUse={(it) => openNew(it)} />

      {failed ? (
        <p className="text-sm text-destructive">{failed}</p>
      ) : !posts ? (
        <Loader2 className="size-5 animate-spin text-primary" />
      ) : posts.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border p-8 text-center">
          <Newspaper className="mx-auto size-8 text-muted-foreground" />
          <p className="mt-2 text-sm font-medium text-foreground">{t("emptyTitle")}</p>
          <p className="text-sm text-muted-foreground">{t("emptyDesc")}</p>
        </div>
      ) : (
        <div className="space-y-3">
          {posts.map((p) => (
            <div key={p.id} className="rounded-xl border border-border bg-card p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-medium text-foreground">{p.title}</p>
                  <p className="line-clamp-2 text-xs text-muted-foreground">{p.has_html ? t("kindHtml") : p.body}</p>
                </div>
                <span
                  className={cn(
                    "shrink-0 rounded-full px-2 py-0.5 text-xs",
                    p.status === "sent" && "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
                    p.status === "scheduled" && "bg-sky-500/15 text-sky-700 dark:text-sky-400",
                    p.status === "sending" && "bg-amber-500/15 text-amber-700 dark:text-amber-400",
                    (p.status === "draft" || p.status === "cancelled") && "bg-muted text-muted-foreground",
                  )}
                >
                  {t(`badge_${p.status}`)}
                </span>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-1.5 text-xs">
                {p.tag_ids.map((id) => (
                  <span key={id} className="rounded-full border border-border px-2 py-0.5 text-foreground">
                    {tagName(id) ?? t("deletedTag")}
                  </span>
                ))}
                {p.recipients !== null && <span className="text-muted-foreground">{t("clients", { count: p.recipients })}</span>}
              </div>
              <p className="mt-2 text-xs text-muted-foreground">{statusText(p)}</p>
              {p.last_error && <p className="mt-1 text-xs text-destructive">{p.last_error}</p>}
              <div className="mt-3 flex flex-wrap gap-2">
                {canEdit && (p.status === "draft" || p.status === "scheduled") && (
                  <Button size="sm" variant="outline" onClick={() => void openEdit(p)}>
                    <Pencil className="size-3.5" />
                    {t("edit")}
                  </Button>
                )}
                {canEdit && p.status === "scheduled" && (
                  <Button size="sm" variant="ghost" onClick={() => void cancel(p)}>
                    <Undo2 className="size-3.5" />
                    {t("cancelSend")}
                  </Button>
                )}
                {p.read_url && p.status !== "draft" && (
                  <a href={p.read_url} target="_blank" rel="noreferrer" className={buttonVariants({ size: "sm", variant: "ghost" })}>
                    <ExternalLink className="size-3.5" />
                    {t("openPage")}
                  </a>
                )}
                {canEdit && p.status !== "sending" && (
                  <Button size="sm" variant="ghost" onClick={() => void remove(p)}>
                    <Trash2 className="size-3.5" />
                    {t("remove")}
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      <Dialog open={!!draft} onOpenChange={(o) => !o && setDraft(null)}>
        <DialogContent className="bg-popover border-border text-popover-foreground sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{draft?.id ? t("editTitle") : t("addTitle")}</DialogTitle>
          </DialogHeader>
          {draft && (
            <div className="space-y-4">
              <div className="flex gap-1 rounded-lg bg-muted p-1">
                {(["text", "html"] as const).map((k) => (
                  <button
                    key={k}
                    type="button"
                    aria-pressed={draft.kind === k}
                    onClick={() => setDraft({ ...draft, kind: k })}
                    className={cn(
                      "flex-1 rounded-md px-3 py-1.5 text-sm",
                      draft.kind === k ? "bg-background font-medium text-foreground shadow-sm" : "text-muted-foreground",
                    )}
                  >
                    {k === "text" ? t("kindText") : t("kindHtml")}
                  </button>
                ))}
              </div>

              {draft.kind === "text" && (
              <div className="space-y-1.5 rounded-lg border border-dashed border-border p-3">
                <Label htmlFor="nw-topic" className="text-xs">{t("aiTopic")}</Label>
                <div className="flex gap-2">
                  <Input
                    id="nw-topic"
                    value={draft.topic}
                    maxLength={2000}
                    placeholder={t("aiTopicPlaceholder")}
                    onChange={(e) => setDraft({ ...draft, topic: e.target.value })}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    disabled={writing || draft.topic.trim().length < 5}
                    onClick={() => void writeWithAi(draft)}
                  >
                    {writing ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
                    {t("aiWrite")}
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground">{t("aiHint")}</p>
              </div>
              )}

              <div className="space-y-1.5">
                <Label htmlFor="nw-title" className="text-xs">{t("title")}</Label>
                <Input
                  id="nw-title"
                  value={draft.title}
                  maxLength={TITLE_MAX}
                  placeholder={t("titlePlaceholder")}
                  onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                />
                <p className="text-xs text-muted-foreground">{t("titleHint")}</p>
              </div>

              {draft.kind === "html" ? (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor="nw-html" className="text-xs">{t("html")}</Label>
                  <label className={cn(buttonVariants({ size: "sm", variant: "outline" }), "cursor-pointer")}>
                    <Upload className="size-3.5" />
                    {t("htmlFile")}
                    <input
                      type="file"
                      accept=".html,.htm,text/html"
                      className="sr-only"
                      onChange={(e) => {
                        void pickFile(e.target.files?.[0]);
                        e.target.value = "";
                      }}
                    />
                  </label>
                </div>
                <Textarea
                  id="nw-html"
                  rows={8}
                  value={draft.html}
                  maxLength={HTML_MAX}
                  spellCheck={false}
                  placeholder={t("htmlPlaceholder")}
                  className="field-sizing-fixed max-h-60 resize-y font-mono text-xs"
                  onChange={(e) => setDraft({ ...draft, html: e.target.value })}
                />
                <p className="text-xs text-muted-foreground">{t("htmlHint")}</p>
                {warnings.scripts && <p className="text-xs font-medium text-destructive">{t("htmlScripts")}</p>}
                {warnings.localFiles && <p className="text-xs font-medium text-destructive">{t("htmlLocalFiles")}</p>}
                {deferredHtml.trim() && (
                  <div className="space-y-1.5 pt-2">
                    <p className="text-xs font-medium text-foreground">{t("htmlPreview")}</p>
                    <DesignedPageFrame
                      html={deferredHtml}
                      title={t("htmlPreview")}
                      className="h-96 w-full rounded-lg border border-border bg-white"
                    />
                  </div>
                )}
              </div>
              ) : (
              <div className="space-y-1.5">
                <Label htmlFor="nw-body" className="text-xs">{t("body")}</Label>
                <Textarea
                  id="nw-body"
                  rows={9}
                  value={draft.body}
                  maxLength={BODY_MAX}
                  onChange={(e) => setDraft({ ...draft, body: e.target.value })}
                />
                <p className="text-xs text-muted-foreground">{t("bodyHint")}</p>
              </div>
              )}

              <div className="space-y-1.5">
                <Label className="text-xs">{t("clientTags")}</Label>
                {tags.length === 0 ? (
                  <p className="text-xs text-muted-foreground">{t("noTags")}</p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {tags.map((tg) => {
                      const on = draft.tagIds.includes(tg.id);
                      return (
                        <button
                          key={tg.id}
                          type="button"
                          onClick={() =>
                            setDraft({
                              ...draft,
                              tagIds: on ? draft.tagIds.filter((x) => x !== tg.id) : [...draft.tagIds, tg.id],
                            })
                          }
                          className={cn(
                            "rounded-full border px-2.5 py-1 text-xs",
                            on ? "border-primary bg-primary text-primary-foreground" : "border-border text-foreground",
                          )}
                        >
                          {tg.name}
                        </button>
                      );
                    })}
                  </div>
                )}
                <p className="text-xs text-muted-foreground">{t("clientTagsHint")}</p>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="nw-template" className="text-xs">{t("template")}</Label>
                <select
                  id="nw-template"
                  className={SELECT_CLASS}
                  value={draft.template}
                  onChange={(e) => setDraft({ ...draft, template: e.target.value })}
                >
                  <option value="">{t("noTemplate")}</option>
                  {approved.map((tp) => (
                    <option key={`${tp.name}|${tp.language}`} value={`${tp.name}|${tp.language}`}>
                      {tp.name} ({tp.language})
                    </option>
                  ))}
                </select>
                <p className="text-xs text-muted-foreground">{t("costHint")}</p>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs">{t("whenLabel")}</Label>
                <div className="flex gap-1 rounded-lg bg-muted p-1">
                  {(["send_now", "schedule"] as const).map((w) => (
                    <button
                      key={w}
                      type="button"
                      onClick={() => setDraft({ ...draft, when: w })}
                      className={cn(
                        "flex-1 rounded-md px-3 py-1.5 text-sm",
                        draft.when === w ? "bg-background font-medium text-foreground shadow-sm" : "text-muted-foreground",
                      )}
                    >
                      {w === "send_now" ? t("whenNow") : t("whenLater")}
                    </button>
                  ))}
                </div>
                {draft.when === "schedule" && (
                  <Input type="datetime-local" value={draft.at} onChange={(e) => setDraft({ ...draft, at: e.target.value })} />
                )}
              </div>
            </div>
          )}
          <DialogFooter className="gap-2">
            <Button
              variant="outline"
              disabled={saving || !draft?.title.trim()}
              onClick={async () => {
                if (draft && (await save(draft, "draft"))) setDraft(null);
              }}
            >
              {t("saveDraft")}
            </Button>
            <Button
              disabled={saving || !draft?.title.trim() || !hasContent}
              onClick={async () => {
                if (draft && (await save(draft, draft.when))) setDraft(null);
              }}
            >
              {saving ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
              {draft?.when === "schedule" ? t("schedule") : t("sendNow")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
