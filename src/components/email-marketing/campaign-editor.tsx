"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  ArrowLeft,
  Bold,
  CalendarClock,
  Copy,
  Heading1,
  Heading2,
  ImageIcon,
  Link2,
  List,
  Loader2,
  Minus,
  MousePointerClick,
  Send,
  Square,
  Trash2,
  Upload,
} from "lucide-react";
import { toast } from "sonner";

import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/hooks/use-auth";
import { useCan } from "@/hooks/use-can";
import {
  DEFAULT_ACCENT,
  GMAIL_CLIP_BYTES,
  PERSONAL_FIELDS,
  hasUnsubscribePlaceholder,
  renderCampaignEmail,
  type BodyFormat,
} from "@/lib/email/campaign-render";
import { cn } from "@/lib/utils";

import { CompanyChoice } from "./company-choice";
import { CampaignStatusBadge, CampaignStatusBar, type CampaignStatus } from "./campaign-status";

interface Audience {
  type: "all" | "tags" | "lists" | "companies";
  tag_ids: string[];
  list_ids: string[];
  company_ids?: string[];
}

interface Campaign {
  id: string;
  name: string;
  subject: string;
  preview_text: string;
  body: string;
  body_format: BodyFormat;
  accent_color: string;
  audience: Audience;
  status: CampaignStatus;
  scheduled_at: string | null;
  started_at: string | null;
  finished_at: string | null;
  total_count: number;
  sent_count: number;
  failed_count: number;
  skipped_count: number;
  delivered_count: number;
  opened_count: number;
  clicked_count: number;
  bounced_count: number;
  complained_count: number;
  error: string | null;
  /** Set when this email is part of a series (migration 112). */
  series_id: string | null;
  series_position: number | null;
}

interface Sender {
  name: string;
  address: string | null;
  fromName: string;
  fromAddress: string;
}

interface Recipient {
  id: string;
  email: string;
  name: string;
  status: "pending" | "sent" | "failed" | "skipped";
  error: string | null;
  sent_at: string | null;
  delivered_at: string | null;
  opened_at: string | null;
  open_count: number;
  clicked_at: string | null;
  click_count: number;
  bounced_at: string | null;
  bounce_reason: string | null;
  complained_at: string | null;
}

interface AudienceInfo {
  total: number;
  unsubscribed: number;
  tags: { id: string; name: string; color: string }[];
  lists: { id: string; name: string }[];
  companies?: { id: string; name: string }[];
}

const EDITABLE: CampaignStatus[] = ["draft", "scheduled", "series"];
const RECIPIENT_FILTERS = ["", "opened", "clicked", "not_opened", "bounced", "failed", "skipped", "pending"] as const;
type RecipientFilter = (typeof RECIPIENT_FILTERS)[number];

interface LinkStat {
  url: string;
  clicks: number;
  people: number;
}

/** "42%" of sent, or "–" before anything was sent. */
function pct(part: number, whole: number): string {
  if (!whole) return "–";
  const v = (part / whole) * 100;
  return `${v >= 10 || v === 0 ? Math.round(v) : v.toFixed(1)}%`;
}

/** What happened to one recipient, most telling first. */
function outcome(r: Recipient): { key: string; tone: "good" | "bad" | "plain" } {
  if (r.complained_at) return { key: "spam", tone: "bad" };
  if (r.bounced_at) return { key: "bounced", tone: "bad" };
  if (r.status === "failed") return { key: "failed", tone: "bad" };
  if (r.clicked_at) return { key: "clicked", tone: "good" };
  if (r.opened_at) return { key: "opened", tone: "good" };
  if (r.delivered_at) return { key: "delivered", tone: "plain" };
  return { key: r.status, tone: "plain" };
}
const COLORS = ["#033249", "#ff8038", "#1d4ed8", "#047857", "#7c3aed", "#b91c1c", "#c2410c", "#111827"];
const SAMPLE = { name: "Ravi Kumar", email: "ravi@example.com", company: "Kumar Traders" };

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: init?.body ? { "Content-Type": "application/json" } : undefined,
    cache: "no-store",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error || "");
  return data as T;
}

function localInputValue(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function when(iso: string | null): string {
  if (!iso) return "";
  return new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

/** One campaign: write it, pick who gets it, test, send; then its results. */
export function CampaignEditor({ id }: { id: string }) {
  const t = useTranslations("EmailMarketing");
  const router = useRouter();
  const { user } = useAuth();
  const canEdit = useCan("send-messages");

  const [campaign, setCampaign] = useState<Campaign | null>(null);
  const [draft, setDraft] = useState<Campaign | null>(null);
  const [sender, setSender] = useState<Sender | null>(null);
  const [setupProblem, setSetupProblem] = useState<string | null>(null);
  const [recipients, setRecipients] = useState<Recipient[]>([]);
  const [recipientsTotal, setRecipientsTotal] = useState(0);
  const [recipientFilter, setRecipientFilter] = useState<RecipientFilter>("");
  const [links, setLinks] = useState<LinkStat[]>([]);
  const [unsubscribedCount, setUnsubscribedCount] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [missing, setMissing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [audienceInfo, setAudienceInfo] = useState<AudienceInfo | null>(null);
  const [testOpen, setTestOpen] = useState(false);
  const [testTo, setTestTo] = useState("");
  const [sendOpen, setSendOpen] = useState(false);
  const [scheduleAt, setScheduleAt] = useState("");
  const [later, setLater] = useState(false);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  // What was typed in the other format, so switching back and forth loses nothing.
  const otherBody = useRef<Partial<Record<BodyFormat, string>>>({});

  const load = useCallback(async () => {
    try {
      const q = recipientFilter ? `?status=${recipientFilter}` : "";
      const data = await call<{
        campaign: Campaign;
        sender: Sender | null;
        setup_problem: string | null;
        recipients: Recipient[];
        recipients_total: number;
        links: LinkStat[];
        unsubscribed_count: number;
      }>(`/api/email/campaigns/${id}${q}`);
      setCampaign(data.campaign);
      setDraft((cur) => (cur && cur.id === data.campaign.id && EDITABLE.includes(data.campaign.status) ? cur : data.campaign));
      setSender(data.sender);
      setSetupProblem(data.setup_problem);
      setRecipients(data.recipients);
      setRecipientsTotal(data.recipients_total);
      setLinks(data.links ?? []);
      setUnsubscribedCount(data.unsubscribed_count ?? 0);
    } catch {
      setMissing(true);
    }
  }, [id, recipientFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const editable = Boolean(campaign && EDITABLE.includes(campaign.status) && canEdit);
  const dirty = useMemo(() => {
    if (!campaign || !draft) return false;
    const keys: (keyof Campaign)[] = ["name", "subject", "preview_text", "body", "body_format", "accent_color"];
    return keys.some((k) => campaign[k] !== draft[k]) || JSON.stringify(campaign.audience) !== JSON.stringify(draft.audience);
  }, [campaign, draft]);

  // While sending, keep the batches going and the numbers fresh.
  useEffect(() => {
    if (campaign?.status !== "sending") return;
    let stop = false;
    const tick = async () => {
      if (canEdit) await fetch(`/api/email/campaigns/${id}/process`, { method: "POST" }).catch(() => undefined);
      if (!stop) await load();
    };
    const timer = setInterval(() => void tick(), 8000);
    void tick();
    return () => {
      stop = true;
      clearInterval(timer);
    };
  }, [campaign?.status, canEdit, id, load]);

  // Audience count, refreshed when the choice changes.
  const audienceKey = draft ? JSON.stringify(draft.audience) : "";
  useEffect(() => {
    if (!draft || !EDITABLE.includes(draft.status) || draft.status === "series") return;
    const timer = setTimeout(() => {
      call<AudienceInfo>("/api/email/campaigns/audience", { method: "POST", body: JSON.stringify({ audience: draft.audience }) })
        .then(setAudienceInfo)
        .catch(() => undefined);
    }, 300);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [audienceKey, draft?.status]);

  const preview = useMemo(() => {
    const c = draft ?? campaign;
    if (!c) return "";
    return renderCampaignEmail({
      subject: c.subject,
      previewText: c.preview_text,
      body: c.body,
      bodyFormat: c.body_format,
      accentColor: c.accent_color,
      sender: { name: sender?.name || "Your business", address: sender?.address },
      recipient: SAMPLE,
      unsubscribeUrl: "#",
    }).html;
  }, [draft, campaign, sender]);

  const previewBytes = useMemo(() => new Blob([preview]).size, [preview]);

  function switchFormat(next: BodyFormat) {
    if (!draft || draft.body_format === next) return;
    otherBody.current[draft.body_format] = draft.body;
    setDraft({ ...draft, body_format: next, body: otherBody.current[next] ?? "" });
  }

  async function openHtmlFile(file: File) {
    if (file.size > 200_000) {
      toast.error(t("html.fileTooBig"));
      return;
    }
    set("body", await file.text());
  }

  const set = <K extends keyof Campaign>(key: K, value: Campaign[K]) => setDraft((d) => (d ? { ...d, [key]: value } : d));

  async function save(quiet = false): Promise<boolean> {
    if (!draft || !dirty) return true;
    setSaving(true);
    try {
      const data = await call<{ campaign: Campaign }>(`/api/email/campaigns/${id}`, {
        method: "PATCH",
        body: JSON.stringify({
          name: draft.name,
          subject: draft.subject,
          preview_text: draft.preview_text,
          body: draft.body,
          body_format: draft.body_format,
          accent_color: draft.accent_color,
          audience: draft.audience,
        }),
      });
      setCampaign(data.campaign);
      setDraft(data.campaign);
      if (!quiet) toast.success(t("saved"));
      return true;
    } catch (err) {
      toast.error((err as Error).message || t("saveFailed"));
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function action(name: string, run: () => Promise<void>) {
    setBusy(name);
    try {
      await run();
    } catch (err) {
      toast.error((err as Error).message || t("saveFailed"));
    } finally {
      setBusy(null);
    }
  }

  const sendTest = () =>
    action("test", async () => {
      if (!(await save(true))) return;
      const r = await call<{ sent_to: string[] }>(`/api/email/campaigns/${id}/test`, {
        method: "POST",
        body: JSON.stringify({ emails: testTo }),
      });
      toast.success(t("testSent", { to: r.sent_to.join(", ") }));
      setTestOpen(false);
    });

  const sendNow = () =>
    action("send", async () => {
      if (!(await save(true))) return;
      const scheduled = later && scheduleAt ? new Date(scheduleAt).toISOString() : null;
      const r = await call<{ campaign: Campaign }>(`/api/email/campaigns/${id}/send`, {
        method: "POST",
        body: JSON.stringify({ scheduled_at: scheduled }),
      });
      setSendOpen(false);
      setCampaign(r.campaign);
      setDraft(r.campaign);
      toast.success(r.campaign.status === "scheduled" ? t("scheduledToast", { when: when(r.campaign.scheduled_at) }) : t("sendingToast"));
      await load();
    });

  const simple = (name: string, path: string, message: string) =>
    action(name, async () => {
      const r = await call<{ campaign: Campaign }>(`/api/email/campaigns/${id}/${path}`, { method: "POST" });
      setCampaign(r.campaign);
      setDraft(r.campaign);
      toast.success(message);
    });

  const duplicate = () =>
    action("duplicate", async () => {
      const r = await call<{ campaign: Campaign }>("/api/email/campaigns", {
        method: "POST",
        body: JSON.stringify({ duplicate_of: id }),
      });
      router.push(`/email-marketing/${r.campaign.id}`);
    });

  const remove = () =>
    action("delete", async () => {
      if (!window.confirm(t("deleteConfirm"))) return;
      await call(`/api/email/campaigns/${id}`, { method: "DELETE" });
      router.push("/email-marketing");
    });

  /** Wraps the selection (or inserts a snippet) in the body box. */
  function insert(before: string, after = "", placeholder = "", block = false) {
    const el = bodyRef.current;
    if (!el || !draft) return;
    const { selectionStart: s, selectionEnd: e, value } = el;
    const selected = value.slice(s, e) || placeholder;
    let pre = value.slice(0, s);
    let post = value.slice(e);
    if (block) {
      if (pre && !pre.endsWith("\n\n")) pre += pre.endsWith("\n") ? "\n" : "\n\n";
      if (post && !post.startsWith("\n\n")) post = (post.startsWith("\n") ? "\n" : "\n\n") + post;
    }
    const next = `${pre}${before}${selected}${after}${post}`;
    set("body", next);
    requestAnimationFrame(() => {
      el.focus();
      const start = pre.length + before.length;
      el.setSelectionRange(start, start + selected.length);
    });
  }

  if (missing) {
    return (
      <div className="mx-auto max-w-md py-24 text-center">
        <p className="font-medium text-foreground">{t("notFound")}</p>
        <Link href="/email-marketing" className="mt-3 inline-block text-sm text-primary hover:underline">
          {t("backToCampaigns")}
        </Link>
      </div>
    );
  }
  if (!campaign || !draft) {
    return (
      <div className="flex justify-center py-24">
        <Loader2 className="size-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  const c = editable ? draft : campaign;
  // An email in a series: no audience or send buttons; it goes out from its series.
  const isStep = campaign.status === "series" && Boolean(campaign.series_id);
  const backHref = isStep ? `/email-marketing/series/${campaign.series_id}` : "/email-marketing";
  const done = campaign.sent_count + campaign.failed_count;
  const progress = campaign.total_count ? Math.round((done / campaign.total_count) * 100) : 0;
  const audience = draft.audience;

  return (
    <div className="mx-auto max-w-7xl space-y-4">
      {/* Top bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <Link
            href={backHref}
            aria-label={isStep ? t("seriesStep.back") : t("backToCampaigns")}
            className={buttonVariants({ variant: "ghost", size: "icon" })}
          >
            <ArrowLeft className="size-4" />
          </Link>
          <div className="min-w-0">
            <p className="text-xs text-muted-foreground">
              {isStep ? t("seriesStep.label", { position: campaign.series_position ?? 1 }) : t("pageTitle")}
            </p>
            <p className="truncate font-semibold text-foreground">{c.name || c.subject || t("untitled")}</p>
          </div>
        </div>
        {isStep ? <CampaignStatusBadge status="series" /> : <CampaignStatusBar status={campaign.status} />}
      </div>

      {/* Actions */}
      <div className="flex flex-wrap items-center gap-2">
        {editable && (
          <>
            <Button variant="outline" onClick={() => save()} disabled={!dirty || saving}>
              {saving && <Loader2 className="size-4 animate-spin" />}
              {dirty ? t("save") : t("savedState")}
            </Button>
            <Button
              variant="outline"
              onClick={() => {
                setTestTo((v) => v || user?.email || "");
                setTestOpen(true);
              }}
            >
              {t("sendTest")}
            </Button>
            {!isStep && (
            <Button
              onClick={() => {
                setLater(campaign.status === "scheduled");
                setScheduleAt(
                  campaign.scheduled_at
                    ? localInputValue(new Date(campaign.scheduled_at))
                    : localInputValue(new Date(Date.now() + 60 * 60 * 1000)),
                );
                setSendOpen(true);
              }}
              disabled={Boolean(setupProblem)}
            >
              <Send className="size-4" />
              {campaign.status === "scheduled" ? t("changeSchedule") : t("send")}
            </Button>
            )}
            {campaign.status === "scheduled" && (
              <Button variant="outline" onClick={() => simple("unschedule", "unschedule", t("unscheduledToast"))} disabled={busy !== null}>
                {t("unschedule")}
              </Button>
            )}
          </>
        )}
        {canEdit && campaign.status === "sending" && (
          <Button variant="outline" onClick={() => simple("stop", "stop", t("stoppedToast"))} disabled={busy !== null}>
            <Square className="size-4" />
            {t("stop")}
          </Button>
        )}
        {canEdit && !isStep && (
          <Button variant="outline" onClick={duplicate} disabled={busy !== null}>
            <Copy className="size-4" />
            {t("duplicate")}
          </Button>
        )}
        {canEdit && campaign.status !== "sending" && !isStep && (
          <Button variant="ghost" onClick={remove} disabled={busy !== null} className="text-muted-foreground">
            <Trash2 className="size-4" />
            {t("delete")}
          </Button>
        )}
      </div>

      {isStep && (
        <p className="rounded-lg bg-violet-50 px-4 py-2.5 text-sm text-violet-900 dark:bg-violet-500/10 dark:text-violet-200">
          {t("seriesStep.note")}{" "}
          <Link href={backHref} className="font-medium underline">
            {t("seriesStep.open")}
          </Link>
        </p>
      )}
      {setupProblem && editable && (
        <p className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-2.5 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
          {setupProblem}
        </p>
      )}
      {campaign.status === "scheduled" && (
        <p className="rounded-lg bg-amber-50 px-4 py-2.5 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
          <CalendarClock className="mr-1.5 inline size-4" />
          {t("scheduledFor", { when: when(campaign.scheduled_at) })}
        </p>
      )}
      {campaign.error && campaign.status !== "draft" && (
        <p className="rounded-lg bg-red-50 px-4 py-2.5 text-sm text-red-800 dark:bg-red-500/10 dark:text-red-300">{campaign.error}</p>
      )}

      {/* Results */}
      {!EDITABLE.includes(campaign.status) && (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
            {[
              { key: "delivered", value: campaign.delivered_count },
              { key: "opened", value: campaign.opened_count },
              { key: "clicked", value: campaign.clicked_count },
              { key: "bounced", value: campaign.bounced_count },
              { key: "unsubscribed", value: unsubscribedCount },
            ].map((s) => (
              <button
                key={s.key}
                type="button"
                onClick={() =>
                  setRecipientFilter(s.key === "opened" || s.key === "clicked" || s.key === "bounced" ? s.key : "")
                }
                className="rounded-xl border border-border bg-card p-4 text-left transition-colors hover:bg-muted/40"
              >
                <p className="text-xs text-muted-foreground">{t(`track.${s.key}`)}</p>
                <p className="mt-1 text-2xl font-semibold tabular-nums text-foreground">{pct(s.value, campaign.sent_count)}</p>
                <p className="text-xs tabular-nums text-muted-foreground">{t("track.people", { count: s.value })}</p>
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <p>
              {t("track.summary", {
                total: campaign.total_count,
                sent: campaign.sent_count,
                failed: campaign.failed_count,
                skipped: campaign.skipped_count,
              })}
              {campaign.complained_count > 0 && ` · ${t("track.spam", { count: campaign.complained_count })}`}
            </p>
            <Button
              variant="ghost"
              size="sm"
              disabled={refreshing}
              onClick={async () => {
                setRefreshing(true);
                await load();
                setRefreshing(false);
              }}
            >
              {refreshing && <Loader2 className="size-4 animate-spin" />}
              {t("track.refresh")}
            </Button>
          </div>
          {campaign.status === "sending" && (
            <div>
              <div className="h-2 overflow-hidden rounded-full bg-muted">
                <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${progress}%` }} />
              </div>
              <p className="mt-1 text-xs text-muted-foreground">{t("progress", { done, total: campaign.total_count })}</p>
            </div>
          )}
          <p className="text-xs text-muted-foreground">
            {campaign.started_at && t("startedAt", { when: when(campaign.started_at) })}
            {campaign.finished_at && ` · ${t("finishedAt", { when: when(campaign.finished_at) })}`}
          </p>
          {campaign.sent_count > 0 &&
            campaign.delivered_count === 0 &&
            campaign.opened_count === 0 &&
            campaign.started_at &&
            Date.now() - new Date(campaign.started_at).getTime() > 30 * 60_000 && (
              <p className="rounded-lg bg-muted px-4 py-2.5 text-sm text-muted-foreground">{t("track.noData")}</p>
            )}
          {links.length > 0 && (
            <div className="overflow-hidden rounded-xl border border-border bg-card">
              <p className="border-b border-border px-4 py-2.5 text-sm font-medium text-foreground">{t("track.links")}</p>
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2 font-medium">{t("track.link")}</th>
                    <th className="px-4 py-2 text-right font-medium">{t("track.clicks")}</th>
                    <th className="px-4 py-2 text-right font-medium">{t("track.peopleCol")}</th>
                  </tr>
                </thead>
                <tbody>
                  {links.map((l) => (
                    <tr key={l.url} className="border-t border-border">
                      <td className="max-w-0 px-4 py-2">
                        <a href={l.url} target="_blank" rel="noreferrer noopener" className="block truncate text-primary hover:underline">
                          {l.url}
                        </a>
                      </td>
                      <td className="px-4 py-2 text-right tabular-nums">{Number(l.clicks).toLocaleString()}</td>
                      <td className="px-4 py-2 text-right tabular-nums">{Number(l.people).toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        {/* Left: the form, or the recipients once sent */}
        {editable ? (
          <div className="space-y-5 rounded-xl border border-border bg-card p-4 sm:p-5">
            <div className="space-y-1.5">
              <Label htmlFor="c-name">{t("field.name")}</Label>
              <Input id="c-name" value={draft.name} maxLength={150} placeholder={t("field.namePlaceholder")} onChange={(e) => set("name", e.target.value)} />
              <p className="text-xs text-muted-foreground">{t("field.nameHint")}</p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="c-subject">{t("field.subject")}</Label>
              <Input
                id="c-subject"
                value={draft.subject}
                maxLength={200}
                placeholder={t("field.subjectPlaceholder")}
                onChange={(e) => set("subject", e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="c-preview">{t("field.preview")}</Label>
              <Input
                id="c-preview"
                value={draft.preview_text}
                maxLength={200}
                placeholder={t("field.previewPlaceholder")}
                onChange={(e) => set("preview_text", e.target.value)}
              />
              <p className="text-xs text-muted-foreground">{t("field.previewHint")}</p>
            </div>

            {/* Audience (not for an email in a series: the series has its list) */}
            {!isStep && (
            <div className="space-y-2">
              <Label>{t("audience.title")}</Label>
              <div className="flex flex-wrap gap-1 rounded-lg bg-muted p-1">
                {(["lists", "tags", "companies", "all"] as const).map((type) => (
                  <button
                    key={type}
                    type="button"
                    onClick={() => set("audience", { ...audience, type })}
                    className={cn(
                      "rounded-md px-3 py-1.5 text-sm",
                      audience.type === type ? "bg-background font-semibold text-foreground shadow-sm" : "text-muted-foreground",
                    )}
                  >
                    {t(`audience.${type}`)}
                  </button>
                ))}
              </div>
              {audience.type === "lists" &&
                (audienceInfo && audienceInfo.lists.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    {t("audience.noLists")}{" "}
                    <Link href="/email-marketing?tab=lists" className="text-primary hover:underline">
                      {t("audience.makeList")}
                    </Link>
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {(audienceInfo?.lists ?? []).map((l) => {
                      const on = audience.list_ids.includes(l.id);
                      return (
                        <button
                          key={l.id}
                          type="button"
                          onClick={() =>
                            set("audience", {
                              ...audience,
                              list_ids: on ? audience.list_ids.filter((x) => x !== l.id) : [...audience.list_ids, l.id],
                            })
                          }
                          className={cn(
                            "rounded-full border px-3 py-1 text-sm",
                            on ? "border-primary bg-primary/10 font-medium text-foreground" : "border-border text-muted-foreground",
                          )}
                        >
                          {l.name}
                        </button>
                      );
                    })}
                  </div>
                ))}
              {audience.type === "tags" &&
                (audienceInfo && audienceInfo.tags.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{t("audience.noTags")}</p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {(audienceInfo?.tags ?? []).map((tag) => {
                      const on = audience.tag_ids.includes(tag.id);
                      return (
                        <button
                          key={tag.id}
                          type="button"
                          onClick={() =>
                            set("audience", {
                              ...audience,
                              tag_ids: on ? audience.tag_ids.filter((x) => x !== tag.id) : [...audience.tag_ids, tag.id],
                            })
                          }
                          className={cn(
                            "rounded-full border px-3 py-1 text-sm",
                            on ? "border-primary bg-primary/10 font-medium text-foreground" : "border-border text-muted-foreground",
                          )}
                        >
                          <span className="mr-1.5 inline-block size-2 rounded-full" style={{ background: tag.color }} />
                          {tag.name}
                        </button>
                      );
                    })}
                  </div>
                ))}
              {audience.type === "companies" && (
                <CompanyChoice
                  companies={audienceInfo?.companies ?? null}
                  chosen={audience.company_ids ?? []}
                  onChange={(company_ids) => set("audience", { ...audience, company_ids })}
                />
              )}
              {audience.type === "all" && <p className="text-sm text-muted-foreground">{t("audience.allHint")}</p>}
              {audienceInfo && (
                <p className="text-sm font-medium text-foreground">
                  {t("audience.count", { count: audienceInfo.total })}
                  {audienceInfo.unsubscribed > 0 && (
                    <span className="font-normal text-muted-foreground"> · {t("audience.unsubscribed", { count: audienceInfo.unsubscribed })}</span>
                  )}
                </p>
              )}
            </div>
            )}

            {/* Format */}
            <div className="space-y-2">
              <Label>{t("html.format")}</Label>
              <div className="flex w-fit flex-wrap gap-1 rounded-lg bg-muted p-1">
                {(["markup", "html"] as BodyFormat[]).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => switchFormat(f)}
                    className={cn(
                      "rounded-md px-3 py-1.5 text-sm",
                      draft.body_format === f ? "bg-background font-semibold text-foreground shadow-sm" : "text-muted-foreground",
                    )}
                  >
                    {t(`html.${f}`)}
                  </button>
                ))}
              </div>
            </div>

            {draft.body_format === "markup" && (
              <>
                {/* Colour */}
                <div className="space-y-2">
                  <Label>{t("field.color")}</Label>
                  <div className="flex flex-wrap items-center gap-2">
                    {COLORS.map((col) => (
                      <button
                        key={col}
                        type="button"
                        onClick={() => set("accent_color", col)}
                        className={cn(
                          "size-7 rounded-full border-2",
                          draft.accent_color.toLowerCase() === col ? "border-foreground" : "border-transparent",
                        )}
                        style={{ background: col }}
                        aria-label={col}
                      />
                    ))}
                    <input
                      type="color"
                      value={/^#[0-9a-f]{6}$/i.test(draft.accent_color) ? draft.accent_color : DEFAULT_ACCENT}
                      onChange={(e) => set("accent_color", e.target.value)}
                      className="h-7 w-10 cursor-pointer rounded border border-border bg-transparent"
                      aria-label={t("field.customColor")}
                    />
                  </div>
                </div>

                {/* Body */}
                <div className="space-y-2">
                  <Label htmlFor="c-body">{t("field.body")}</Label>
                  <div className="flex flex-wrap items-center gap-1 rounded-t-lg border border-b-0 border-border bg-muted/40 p-1">
                    {[
                      { icon: Heading1, label: t("tool.heading"), run: () => insert("# ", "", t("tool.headingText"), true) },
                      { icon: Heading2, label: t("tool.subheading"), run: () => insert("## ", "", t("tool.headingText"), true) },
                      { icon: Bold, label: t("tool.bold"), run: () => insert("**", "**", t("tool.boldText")) },
                      { icon: Link2, label: t("tool.link"), run: () => insert("[", "](https://)", t("tool.linkText")) },
                      { icon: List, label: t("tool.list"), run: () => insert("- ", "", t("tool.listText"), true) },
                      { icon: MousePointerClick, label: t("tool.button"), run: () => insert("[button: ", "](https://)", t("tool.buttonText"), true) },
                      { icon: ImageIcon, label: t("tool.image"), run: () => insert("![", "](https://)", t("tool.imageText"), true) },
                      { icon: Minus, label: t("tool.divider"), run: () => insert("---", "", "", true) },
                    ].map((b) => (
                      <Button key={b.label} type="button" variant="ghost" size="icon" className="size-8" onClick={b.run} title={b.label} aria-label={b.label}>
                        <b.icon className="size-4" />
                      </Button>
                    ))}
                    <select
                      className="ml-auto h-8 rounded-md border border-border bg-background px-2 text-xs"
                      value=""
                      onChange={(e) => {
                        if (e.target.value) insert(`{${e.target.value}}`);
                        e.target.value = "";
                      }}
                      aria-label={t("tool.field")}
                    >
                      <option value="">{t("tool.field")}</option>
                      {PERSONAL_FIELDS.map((f) => (
                        <option key={f} value={f === "first_name" ? "first_name|there" : f}>
                          {t(`personal.${f}`)}
                        </option>
                      ))}
                    </select>
                  </div>
                  <Textarea
                    id="c-body"
                    ref={bodyRef}
                    value={draft.body}
                    onChange={(e) => set("body", e.target.value)}
                    rows={18}
                    maxLength={50000}
                    className="-mt-2 rounded-t-none font-mono text-sm"
                  />
                  <p className="text-xs text-muted-foreground">{t.raw("field.bodyHint") as string}</p>
                </div>
              </>
            )}

            {draft.body_format === "html" && (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Label htmlFor="c-html">{t("html.label")}</Label>
                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-sm font-medium text-primary hover:underline">
                    <Upload className="size-4" />
                    {t("html.openFile")}
                    <input
                      type="file"
                      accept=".html,.htm,text/html"
                      className="sr-only"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) void openHtmlFile(f);
                        e.target.value = "";
                      }}
                    />
                  </label>
                </div>
                <Textarea
                  id="c-html"
                  value={draft.body}
                  onChange={(e) => set("body", e.target.value)}
                  rows={22}
                  maxLength={200000}
                  spellCheck={false}
                  placeholder={"<!DOCTYPE html>\n<html>\n<body>\n  ...\n</body>\n</html>"}
                  className="font-mono text-xs"
                />
                <p className="text-xs text-muted-foreground">{t.raw("html.hint") as string}</p>
                {draft.body.trim() && !hasUnsubscribePlaceholder(draft.body) && (
                  <p className="text-xs text-muted-foreground">{t.raw("html.footerAdded") as string}</p>
                )}
                {previewBytes > GMAIL_CLIP_BYTES && (
                  <p className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
                    {t("html.tooBig", { kb: Math.round(previewBytes / 1024) })}
                  </p>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="rounded-xl border border-border bg-card">
            <div className="flex flex-wrap items-center gap-1 border-b border-border p-2">
              {RECIPIENT_FILTERS.map((f) => (
                <button
                  key={f || "all"}
                  type="button"
                  onClick={() => setRecipientFilter(f)}
                  className={cn(
                    "rounded-md px-3 py-1 text-sm",
                    recipientFilter === f ? "bg-muted font-semibold text-foreground" : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {t(`recipients.${f || "all"}`)}
                </button>
              ))}
            </div>
            {recipients.length === 0 ? (
              <p className="py-12 text-center text-sm text-muted-foreground">{t("recipients.none")}</p>
            ) : (
              <ul className="max-h-[640px] divide-y divide-border overflow-y-auto">
                {recipients.map((r) => {
                  const o = outcome(r);
                  const detail =
                    r.error ||
                    r.bounce_reason ||
                    [
                      r.name,
                      r.opened_at ? t("track.opens", { count: r.open_count || 1 }) : "",
                      r.clicked_at ? t("track.clicksCount", { count: r.click_count || 1 }) : "",
                    ]
                      .filter(Boolean)
                      .join(" · ") ||
                    (r.sent_at ? when(r.sent_at) : "");
                  return (
                    <li key={r.id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-foreground">{r.email}</p>
                        <p className="truncate text-xs text-muted-foreground">{detail}</p>
                      </div>
                      <span
                        className={cn(
                          "shrink-0 rounded-full px-2 py-0.5 text-xs",
                          o.tone === "good" && "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300",
                          o.tone === "bad" && "bg-red-100 text-red-800 dark:bg-red-500/15 dark:text-red-300",
                          o.tone === "plain" && "bg-muted text-muted-foreground",
                        )}
                      >
                        {t(`recipients.${o.key}`)}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
            {recipientsTotal > recipients.length && (
              <p className="border-t border-border px-4 py-2 text-xs text-muted-foreground">
                {t("lists.showing", { shown: recipients.length, total: recipientsTotal })}
              </p>
            )}
          </div>
        )}

        {/* Right: live preview */}
        <div className="space-y-2 lg:sticky lg:top-4 lg:self-start">
          <div className="rounded-xl border border-border bg-card p-3 text-sm">
            <div className="flex items-center justify-between gap-2">
              <p className="truncate font-semibold text-foreground">{sender?.fromName || "—"}</p>
              <CampaignStatusBadge status={campaign.status} />
            </div>
            <p className="truncate text-xs text-muted-foreground">{sender?.fromAddress}</p>
            <p className="mt-2 truncate font-medium text-foreground">{c.subject || t("noSubject")}</p>
            {c.preview_text && <p className="truncate text-xs text-muted-foreground">{c.preview_text}</p>}
          </div>
          <iframe
            title={t("previewTitle")}
            srcDoc={preview}
            sandbox=""
            className="h-[720px] w-full rounded-xl border border-border bg-[#f3f4f6]"
          />
          <p className="text-xs text-muted-foreground">{t("previewHint", { name: SAMPLE.name })}</p>
        </div>
      </div>

      {/* Test dialog */}
      <Dialog open={testOpen} onOpenChange={setTestOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("sendTest")}</DialogTitle>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="test-to">{t("testTo")}</Label>
            <Input id="test-to" value={testTo} onChange={(e) => setTestTo(e.target.value)} placeholder="you@example.com" />
            <p className="text-xs text-muted-foreground">{t("testHint")}</p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setTestOpen(false)}>
              {t("cancel")}
            </Button>
            <Button onClick={sendTest} disabled={busy === "test" || !testTo.trim()}>
              {busy === "test" && <Loader2 className="size-4 animate-spin" />}
              {t("sendTestButton")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Send dialog */}
      <Dialog open={sendOpen} onOpenChange={setSendOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("sendTitle")}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 text-sm">
            <p className="text-muted-foreground">
              {t("sendSummary", { count: audienceInfo?.total ?? 0, subject: draft.subject || t("noSubject") })}
            </p>
            <div className="space-y-2">
              <label className="flex items-center gap-2">
                <input type="radio" name="when" checked={!later} onChange={() => setLater(false)} className="accent-primary" />
                {t("sendNow")}
              </label>
              <label className="flex items-center gap-2">
                <input type="radio" name="when" checked={later} onChange={() => setLater(true)} className="accent-primary" />
                {t("sendLater")}
              </label>
              {later && (
                <Input
                  type="datetime-local"
                  value={scheduleAt}
                  min={localInputValue(new Date())}
                  onChange={(e) => setScheduleAt(e.target.value)}
                />
              )}
            </div>
            <p className="text-xs text-muted-foreground">{t("sendHint")}</p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSendOpen(false)}>
              {t("cancel")}
            </Button>
            <Button onClick={sendNow} disabled={busy === "send" || (later && !scheduleAt) || (audienceInfo?.total ?? 0) === 0}>
              {busy === "send" && <Loader2 className="size-4 animate-spin" />}
              {later ? t("scheduleButton") : t("sendButton", { count: audienceInfo?.total ?? 0 })}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
