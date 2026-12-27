"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { ArrowLeft, Loader2, Mail, MessageSquare, Play, Plus, Square, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { TestSend } from "@/components/campaigns/test-send";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useCan } from "@/hooks/use-can";
import { GMAIL_CLIP_BYTES, renderCampaignEmail } from "@/lib/email/campaign-render";
import { countAudience, isOptOutTagName } from "@/lib/broadcast-audience";
import {
  CONDITIONS,
  MAX_HTML,
  MAX_PEOPLE,
  MAX_STEPS,
  MAX_TEXT,
  conditionFits,
  type Condition,
  type JourneyAudience,
  type JourneyStatus,
  type StepInput,
} from "@/lib/journeys/plan";
import type { StepResult } from "@/lib/journeys/results";
import { createClient } from "@/lib/supabase/client";
import { extractTemplateVariables } from "@/lib/whatsapp/template-validators";

interface Detail {
  campaign: {
    name: string;
    status: JourneyStatus;
    audience: JourneyAudience;
    stop_on_reply: boolean;
    auto_join: boolean;
    send_hour: number;
    time_zone: string;
  };
  steps: (StepInput & { id: string })[];
  results: Record<string, StepResult>;
  people: { total: number; active: number; completed: number; stopped: number };
}

interface Template {
  name: string;
  language: string | null;
  body_text: string;
  category: string;
}

type Step = StepInput & { id?: string };

const SELECT_CLASS =
  "h-9 w-full rounded-lg border border-input bg-transparent px-2 text-sm text-foreground outline-none focus-visible:border-ring disabled:opacity-60 dark:bg-input/30";

const blankStep = (day: number, channel: "whatsapp" | "email"): Step => ({
  condition: "always",
  condition_position: null,
  day_offset: day,
  channel,
  template_name: null,
  template_language: null,
  template_params: [],
  subject: "",
  body: "",
  body_format: "markup",
});

export default function CampaignPage() {
  const t = useTranslations("Campaigns");
  const router = useRouter();
  const { id } = useParams<{ id: string }>();
  const canEdit = useCan("send-messages");

  const [detail, setDetail] = useState<Detail | null>(null);
  const [name, setName] = useState("");
  const [audience, setAudience] = useState<JourneyAudience>({ type: "tags", tagIds: [] });
  const [sendHour, setSendHour] = useState(10);
  const [stopOnReply, setStopOnReply] = useState(true);
  const [autoJoin, setAutoJoin] = useState(false);
  const [steps, setSteps] = useState<Step[]>([]);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [tags, setTags] = useState<{ id: string; name: string }[]>([]);
  const [count, setCount] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch(`/api/journeys/${id}`);
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error(body.error || t("loadFailed"));
      router.replace("/campaigns");
      return;
    }
    const d = body as Detail;
    setDetail(d);
    setName(d.campaign.name);
    setAudience(d.campaign.audience);
    setSendHour(d.campaign.send_hour);
    setStopOnReply(d.campaign.stop_on_reply);
    setAutoJoin(Boolean(d.campaign.auto_join));
    setSteps(d.steps);
  }, [id, router, t]);

  useEffect(() => {
    void (async () => {
      await load();
    })();
  }, [load]);

  useEffect(() => {
    const db = createClient();
    void db
      .from("message_templates")
      .select("name, language, body_text, category")
      .eq("status", "APPROVED")
      .neq("category", "Authentication")
      .order("name")
      .then(({ data }) => setTemplates((data as Template[] | null) ?? []));
    void db
      .from("tags")
      .select("id, name")
      .order("name")
      .then(({ data }) => setTags((data as { id: string; name: string }[] | null) ?? []));
  }, []);

  useEffect(() => {
    let cancelled = false;
    void countAudience(createClient(), {
      ...audience,
      excludeTagIds: tags.filter((x) => isOptOutTagName(x.name)).map((x) => x.id),
    })
      .then((n) => !cancelled && setCount(n))
      .catch(() => !cancelled && setCount(null));
    return () => {
      cancelled = true;
    };
  }, [audience, tags]);

  if (!detail) {
    return (
      <div className="flex justify-center py-16">
        <Loader2 className="size-6 animate-spin text-primary" />
      </div>
    );
  }

  const { status, time_zone: timeZone } = detail.campaign;
  const draft = status === "draft" && canEdit;

  const setStep = (i: number, patch: Partial<Step>) =>
    setSteps((list) => list.map((s, n) => (n === i ? { ...s, ...patch } : s)));

  function addStep(channel: "whatsapp" | "email") {
    const last = steps[steps.length - 1];
    setSteps([...steps, blankStep(last ? Math.min(365, last.day_offset + 3) : 0, channel)]);
  }

  /** Removes a message and keeps the conditions pointing at the right one. */
  const removeStep = (i: number) =>
    setSteps((list) =>
      list
        .filter((_, n) => n !== i)
        .map((s) => {
          const p = s.condition_position;
          if (p === null || p < i + 1) return s;
          if (p === i + 1) return { ...s, condition: "always", condition_position: null };
          return { ...s, condition_position: p - 1 };
        }),
    );

  async function call(method: string, payload?: unknown): Promise<boolean> {
    const res = await fetch(`/api/journeys/${id}`, {
      method,
      headers: { "Content-Type": "application/json" },
      body: payload ? JSON.stringify(payload) : undefined,
    });
    if (res.ok) return true;
    const body = await res.json().catch(() => ({}));
    toast.error(body.error || t("saveFailed"));
    return false;
  }

  const saveDraft = () => call("PATCH", { name, audience, send_hour: sendHour, stop_on_reply: stopOnReply, auto_join: autoJoin, steps });

  async function run(work: () => Promise<void>) {
    setBusy(true);
    try {
      await work();
    } finally {
      setBusy(false);
    }
  }

  const save = () =>
    run(async () => {
      if (await saveDraft()) {
        toast.success(t("saved"));
        await load();
      }
    });

  const start = () =>
    run(async () => {
      if (draft && !(await saveDraft())) return;
      const n = draft ? (count ?? 0) : detail.people.active;
      if (!window.confirm(t(autoJoin ? "startConfirmJoin" : "startConfirm", { n }))) return;
      if (await call("POST", { action: "start" })) toast.success(t("started"));
      await load();
    });

  const stop = () =>
    run(async () => {
      if (await call("POST", { action: "stop" })) toast.success(t("stopped"));
      await load();
    });

  /** Before the start it is saved with the rest; after it, at once. */
  const changeAutoJoin = (on: boolean) => {
    if (draft) return setAutoJoin(on);
    void run(async () => {
      if (on && !window.confirm(t("autoJoinConfirm"))) return;
      if (await call("PATCH", { auto_join: on })) toast.success(t("saved"));
      await load();
    });
  };

  const remove = () =>
    run(async () => {
      if (!window.confirm(t("deleteConfirm"))) return;
      if (await call("DELETE")) router.replace("/campaigns");
    });

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <Link href="/campaigns" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" />
        {t("title")}
      </Link>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="rounded-full border border-border px-3 py-1 text-sm text-foreground">{t(`status.${status}`)}</span>
        {canEdit && (
          <div className="flex flex-wrap gap-2">
            {status !== "running" && (
              <Button variant="outline" onClick={remove} disabled={busy}>
                <Trash2 className="size-4" />
                {t("delete")}
              </Button>
            )}
            {draft && (
              <Button variant="outline" onClick={save} disabled={busy}>
                {t("save")}
              </Button>
            )}
            {(status === "draft" || status === "stopped") && (
              <Button onClick={start} disabled={busy}>
                <Play className="size-4" />
                {t("start")}
              </Button>
            )}
            {status === "running" && (
              <Button onClick={stop} disabled={busy}>
                <Square className="size-4" />
                {t("stop")}
              </Button>
            )}
          </div>
        )}
      </div>

      {status !== "draft" && (
        <dl className="grid grid-cols-4 gap-2 rounded-xl border border-border bg-card p-4 text-center">
          {(
            [
              ["people", detail.people.total],
              ["inProgress", detail.people.active],
              ["finished", detail.people.completed],
              ["left", detail.people.stopped],
            ] as const
          ).map(([key, value]) => (
            <div key={key}>
              <dt className="text-xs text-muted-foreground">{t(key)}</dt>
              <dd className="text-lg font-bold text-foreground">{value}</dd>
            </div>
          ))}
        </dl>
      )}

      <section className="space-y-3 rounded-xl border border-border bg-card p-4">
        <div className="space-y-1.5">
          <Label htmlFor="c-name">{t("name")}</Label>
          <Input id="c-name" maxLength={150} value={name} disabled={!draft} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="c-who">{t("who")}</Label>
          <select
            id="c-who"
            className={SELECT_CLASS}
            disabled={!draft}
            value={audience.type}
            onChange={(e) => setAudience({ type: e.target.value === "all" ? "all" : "tags", tagIds: audience.tagIds })}
          >
            <option value="tags">{t("whoTags")}</option>
            <option value="all">{t("whoAll")}</option>
          </select>
          {audience.type === "tags" && (
            <div className="flex flex-wrap gap-2 pt-1">
              {tags
                .filter((x) => !isOptOutTagName(x.name))
                .map((tag) => {
                  const on = audience.tagIds.includes(tag.id);
                  return (
                    <button
                      key={tag.id}
                      type="button"
                      disabled={!draft}
                      aria-pressed={on}
                      onClick={() =>
                        setAudience({
                          type: "tags",
                          tagIds: on ? audience.tagIds.filter((x) => x !== tag.id) : [...audience.tagIds, tag.id],
                        })
                      }
                      className={`rounded-full border px-3 py-1 text-sm ${
                        on ? "border-primary bg-primary text-primary-foreground" : "border-border text-foreground"
                      }`}
                    >
                      {tag.name}
                    </button>
                  );
                })}
              {tags.length === 0 && <p className="text-sm text-muted-foreground">{t("noTags")}</p>}
            </div>
          )}
          {status === "draft" && count !== null && (
            <p className="text-sm text-muted-foreground">{t("matches", { n: count })}</p>
          )}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="c-hour">{t("sendHour")}</Label>
          <select
            id="c-hour"
            className={SELECT_CLASS}
            disabled={!draft}
            value={sendHour}
            onChange={(e) => setSendHour(Number(e.target.value))}
          >
            {Array.from({ length: 24 }, (_, h) => (
              <option key={h} value={h}>
                {String(h).padStart(2, "0")}:00
              </option>
            ))}
          </select>
          <p className="text-xs text-muted-foreground">{t("hourHint", { zone: timeZone })}</p>
        </div>
        <label className="flex items-start gap-2 text-sm text-foreground">
          <input
            type="checkbox"
            className="mt-0.5 size-4"
            disabled={!draft}
            checked={stopOnReply}
            onChange={(e) => setStopOnReply(e.target.checked)}
          />
          <span>
            {t("stopOnReply")}
            <span className="block text-xs text-muted-foreground">{t("stopOnReplyHint")}</span>
          </span>
        </label>
        <label className="flex items-start gap-2 text-sm text-foreground">
          <input
            type="checkbox"
            className="mt-0.5 size-4"
            disabled={!canEdit || busy || status === "completed"}
            checked={autoJoin}
            onChange={(e) => changeAutoJoin(e.target.checked)}
          />
          <span>
            {t("autoJoin")}
            <span className="block text-xs text-muted-foreground">
              {t(audience.type === "all" ? "autoJoinHintAll" : "autoJoinHint")}
            </span>
            {autoJoin && detail.people.total >= MAX_PEOPLE && (
              <span className="block text-xs text-destructive">{t("autoJoinFull", { n: MAX_PEOPLE })}</span>
            )}
          </span>
        </label>
      </section>

      <h2 className="text-lg font-semibold text-foreground">{t("messages")}</h2>
      <ol className="space-y-3">
        {steps.map((s, i) => {
          const template = templates.find((x) => x.name === s.template_name && x.language === s.template_language);
          const blanks = template ? extractTemplateVariables(template.body_text) : [];
          const result = s.id ? detail.results[s.id] : undefined;
          const Icon = s.channel === "email" ? Mail : MessageSquare;
          return (
            <li key={s.id ?? `new-${i}`} className="space-y-3 rounded-xl border border-border bg-card p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 font-semibold text-foreground">
                  <Icon className="size-4" />
                  {i + 1}. {s.channel === "email" ? t("email") : t("whatsapp")}
                </span>
                {draft && (
                  <button
                    type="button"
                    aria-label={t("removeMessage")}
                    onClick={() => removeStep(i)}
                    className="p-1 text-muted-foreground hover:text-destructive"
                  >
                    <Trash2 className="size-4" />
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2 text-sm text-foreground">
                <Label htmlFor={`c-day-${i}`}>{t("day")}</Label>
                <Input
                  id={`c-day-${i}`}
                  inputMode="numeric"
                  className="w-20"
                  disabled={!draft}
                  value={String(s.day_offset)}
                  onChange={(e) =>
                    setStep(i, { day_offset: Math.min(365, Number(e.target.value.replace(/\D/g, "")) || 0) })
                  }
                />
                <span className="text-muted-foreground">{t(s.day_offset === 0 ? (autoJoin ? "dayZeroJoin" : "dayZero") : autoJoin ? "dayAfterJoin" : "dayAfter")}</span>
              </div>

              {i > 0 && (
                <div className="grid gap-2 sm:grid-cols-2">
                  <select
                    aria-label={t("conditionLabel")}
                    className={SELECT_CLASS}
                    disabled={!draft}
                    value={s.condition}
                    onChange={(e) => {
                      const condition = e.target.value as Condition;
                      // Keep the message it looks at, or move to one that fits.
                      const now = steps[(s.condition_position ?? 1) - 1];
                      const fits = now && conditionFits(condition, now.channel);
                      const other = steps.slice(0, i).findIndex((x) => conditionFits(condition, x.channel)) + 1;
                      setStep(i, {
                        condition,
                        condition_position: condition === "always" ? null : fits ? (s.condition_position ?? 1) : other,
                      });
                    }}
                  >
                    {CONDITIONS.map((c) => (
                      <option
                        key={c}
                        value={c}
                        disabled={
                          !steps.slice(0, i).some((x) => conditionFits(c, x.channel)) ||
                          (c === "replied" && stopOnReply)
                        }
                      >
                        {t(`condition.${c}`)}
                      </option>
                    ))}
                  </select>
                  {s.condition !== "always" && (
                    <select
                      aria-label={t("conditionWhich")}
                      className={SELECT_CLASS}
                      disabled={!draft}
                      value={s.condition_position ?? 1}
                      onChange={(e) => setStep(i, { condition_position: Number(e.target.value) })}
                    >
                      {steps.slice(0, i).map((earlier, n) => (
                        <option key={n} value={n + 1} disabled={!conditionFits(s.condition, earlier.channel)}>
                          {t("message", { n: n + 1 })}:{" "}
                          {earlier.channel === "email" ? t("email") : t("whatsapp")}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              )}

              {s.channel === "whatsapp" ? (
                <>
                  <select
                    aria-label={t("template")}
                    className={SELECT_CLASS}
                    disabled={!draft}
                    value={s.template_name ? `${s.template_name}|${s.template_language ?? ""}` : ""}
                    onChange={(e) => {
                      const [template_name, language] = e.target.value.split("|");
                      const next = templates.find((x) => x.name === template_name && (x.language ?? "") === language);
                      setStep(i, {
                        template_name: template_name || null,
                        template_language: language || null,
                        template_params: next ? extractTemplateVariables(next.body_text).map(() => "") : [],
                      });
                    }}
                  >
                    <option value="">{t("chooseTemplate")}</option>
                    {templates.map((x) => (
                      <option key={`${x.name}|${x.language}`} value={`${x.name}|${x.language ?? ""}`}>
                        {x.name} ({x.language})
                      </option>
                    ))}
                  </select>
                  {template && (
                    <p className="rounded-lg bg-muted p-3 text-sm whitespace-pre-wrap text-foreground">{template.body_text}</p>
                  )}
                  {blanks.map((key, n) => (
                    <Input
                      key={key}
                      aria-label={t("blank", { key })}
                      placeholder={t("blank", { key })}
                      disabled={!draft}
                      value={s.template_params[n] ?? ""}
                      onChange={(e) =>
                        setStep(i, {
                          template_params: blanks.map((_, m) => (m === n ? e.target.value : (s.template_params[m] ?? ""))),
                        })
                      }
                    />
                  ))}
                </>
              ) : (
                <>
                  <Input
                    aria-label={t("subject")}
                    placeholder={t("subject")}
                    maxLength={250}
                    disabled={!draft}
                    value={s.subject}
                    onChange={(e) => setStep(i, { subject: e.target.value })}
                  />
                  <div className="inline-flex rounded-lg bg-muted p-1 text-sm">
                    {(["markup", "html"] as const).map((f) => (
                      <button
                        key={f}
                        type="button"
                        disabled={!draft}
                        aria-pressed={s.body_format === f}
                        onClick={() => setStep(i, { body_format: f })}
                        className={`rounded-md px-3 py-1 ${
                          s.body_format === f ? "bg-background font-semibold text-foreground shadow-sm" : "text-muted-foreground"
                        }`}
                      >
                        {t(`format.${f}`)}
                      </button>
                    ))}
                  </div>
                  <Textarea
                    aria-label={t("body")}
                    placeholder={s.body_format === "html" ? t("htmlPlaceholder") : t("body")}
                    rows={s.body_format === "html" ? 8 : 5}
                    maxLength={s.body_format === "html" ? MAX_HTML : MAX_TEXT}
                    disabled={!draft}
                    className={s.body_format === "html" ? "max-h-72 font-mono text-xs" : undefined}
                    value={s.body}
                    onChange={(e) => setStep(i, { body: e.target.value })}
                    onPaste={(e) => {
                      // A design pasted into an empty box switches to HTML by itself.
                      const pasted = e.clipboardData.getData("text/plain");
                      if (!s.body && /^\s*<(!doctype|html|head|body|table|div|center|style)\b/i.test(pasted)) {
                        e.preventDefault();
                        setStep(i, { body_format: "html", body: pasted.slice(0, MAX_HTML) });
                      }
                    }}
                  />
                  {s.body_format === "html" && (
                    <>
                      <p className="text-xs text-muted-foreground">{t("htmlHint")}</p>
                      {new Blob([s.body]).size > GMAIL_CLIP_BYTES && (
                        <p className="text-xs text-destructive">{t("htmlTooBig")}</p>
                      )}
                      {s.body.trim() && (
                        <iframe
                          title={t("preview")}
                          sandbox=""
                          className="h-96 w-full rounded-lg border border-border bg-white"
                          srcDoc={
                            renderCampaignEmail({
                              subject: s.subject,
                              body: s.body,
                              bodyFormat: "html",
                              sender: { name: "" },
                              recipient: {},
                              unsubscribeUrl: "#",
                            }).html
                          }
                        />
                      )}
                    </>
                  )}
                </>
              )}

              {canEdit && <TestSend campaignId={id} step={s} />}

              {status !== "draft" && (
                <div className="space-y-1 border-t border-border pt-3">
                  <dl className="grid grid-cols-3 gap-2 text-center sm:grid-cols-5">
                    {(s.channel === "email"
                      ? (["sent", "delivered", "opened", "clicked", "not_sent"] as const)
                      : (["sent", "delivered", "read", "replied", "not_sent"] as const)
                    ).map((key) => (
                      <div key={key}>
                        <dt className="text-xs text-muted-foreground">{t(`result.${key}`)}</dt>
                        <dd className="text-lg font-bold text-foreground">{result?.[key] ?? 0}</dd>
                      </div>
                    ))}
                  </dl>
                  {Boolean(result?.filtered) && (
                    <p className="text-xs text-muted-foreground">{t("filtered", { n: result?.filtered ?? 0 })}</p>
                  )}
                  {result?.reason && <p className="text-xs text-muted-foreground">{result.reason}</p>}
                </div>
              )}
            </li>
          );
        })}
      </ol>

      {draft && steps.length < MAX_STEPS && (
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => addStep("whatsapp")}>
            <Plus className="size-4" />
            {t("addWhatsapp")}
          </Button>
          <Button variant="outline" onClick={() => addStep("email")}>
            <Plus className="size-4" />
            {t("addEmail")}
          </Button>
        </div>
      )}
      {draft && <p className="text-xs text-muted-foreground">{t("blankHint")}</p>}
      {draft && steps.length > 1 && <p className="text-xs text-muted-foreground">{t("conditionHint")}</p>}
    </div>
  );
}
