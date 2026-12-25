"use client";

// The Reviews page: Overview (numbers and problems to fix), Requests
// (every request, and "Ask for a review" for any customers) and Settings.

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Loader2, Search, Star, X } from "lucide-react";
import { useTranslations } from "next-intl";

import { QuickChatButton } from "@/components/quick-chat/quick-chat";
import { AskReviewButton } from "@/components/reviews/ask-review-button";
import { ReviewSettings } from "@/components/settings/review-settings";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useCan } from "@/hooks/use-can";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

type Show = "all" | "issue" | "clicked" | "failed" | "waiting";
interface Req {
  id: string;
  status: "queued" | "sent" | "failed" | "skipped";
  due_at: string;
  sent_at: string | null;
  clicked_at: string | null;
  issue_at: string | null;
  error: string | null;
  created_at: string;
  invoice_id: string | null;
  contact: { id: string; name: string | null; phone: string | null } | null;
}
interface Setup {
  enabled: boolean;
  review_url: string | null;
}

const TABS = ["overview", "requests", "settings"] as const;
type Tab = (typeof TABS)[number];

export function ReviewsPage() {
  const t = useTranslations("ReviewsPage");
  const canEdit = useCan("edit-settings");
  const [tab, setTab] = useState<Tab>("overview");
  const [stats, setStats] = useState<{ sent: number; clicked: number; issues: number; queued: number } | null>(null);
  const [setup, setSetup] = useState<Setup | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const want = new URLSearchParams(window.location.search).get("tab");
    // Opened from the Settings note (?tab=settings): read once after mount.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (want && (TABS as readonly string[]).includes(want)) setTab(want as Tab);
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/reviews/settings", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (cancelled || !d) return;
        setStats(d.stats);
        setSetup(d.settings);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [reload, tab]);

  const ready = Boolean(setup?.enabled && setup?.review_url);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-semibold text-foreground">
            <Star className="size-5 text-primary" /> {t("title")}
          </h1>
          <p className="text-sm text-muted-foreground">{t("subtitle")}</p>
        </div>
        {ready && <AskDialogButton onDone={() => setReload((n) => n + 1)} />}
      </div>

      {setup && !ready && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-amber-500/40 bg-amber-500/5 p-3 text-sm">
          <AlertTriangle className="size-4 shrink-0 text-amber-600" />
          <span className="flex-1 text-foreground">{setup.review_url ? t("setupOff") : t("setupNoLink")}</span>
          {canEdit && (
            <Button size="sm" variant="outline" onClick={() => setTab("settings")}>
              {t("openSettings")}
            </Button>
          )}
        </div>
      )}

      <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)}>
        <TabsList>
          <TabsTrigger value="overview">{t("tabOverview")}</TabsTrigger>
          <TabsTrigger value="requests">{t("tabRequests")}</TabsTrigger>
          {canEdit && <TabsTrigger value="settings">{t("tabSettings")}</TabsTrigger>}
        </TabsList>

        <TabsContent value="overview" className="space-y-5 pt-3">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {[
              { label: t("statAsked"), value: stats?.sent },
              { label: t("statClicked"), value: stats?.clicked },
              { label: t("statIssues"), value: stats?.issues },
              { label: t("statWaiting"), value: stats?.queued },
            ].map((x) => (
              <div key={x.label} className="rounded-xl border border-border bg-card p-4 text-center">
                <p className="text-2xl font-semibold text-foreground">{x.value ?? "–"}</p>
                <p className="text-xs text-muted-foreground">{x.label}</p>
              </div>
            ))}
          </div>
          <p className="-mt-3 text-xs text-muted-foreground">{t("statsHint")}</p>
          <section className="space-y-2">
            <h2 className="text-sm font-semibold text-foreground">{t("problemsTitle")}</h2>
            <p className="text-xs text-muted-foreground">{t("problemsHint")}</p>
            <RequestList show="issue" empty={t("noProblems")} reload={reload} />
          </section>
        </TabsContent>

        <TabsContent value="requests" className="pt-3">
          <RequestsTab reload={reload} />
        </TabsContent>

        {canEdit && (
          <TabsContent value="settings" className="pt-3">
            <ReviewSettings activity={false} />
          </TabsContent>
        )}
      </Tabs>
    </div>
  );
}

function RequestsTab({ reload }: { reload: number }) {
  const t = useTranslations("ReviewsPage");
  const [show, setShow] = useState<Show>("all");
  const shows: Show[] = ["all", "clicked", "issue", "waiting", "failed"];
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1.5">
        {shows.map((s) => (
          <Button key={s} size="sm" variant={show === s ? "default" : "outline"} onClick={() => setShow(s)}>
            {t(`show.${s}`)}
          </Button>
        ))}
      </div>
      <RequestList show={show} empty={t("noRequests")} reload={reload} />
    </div>
  );
}

function RequestList({ show, empty, reload }: { show: Show; empty: string; reload: number }) {
  const t = useTranslations("ReviewsPage");
  const tr = useTranslations("Reviews");
  const [rows, setRows] = useState<Req[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    // Show the spinner while the new filter loads.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setRows(null);
    fetch(`/api/reviews/requests?show=${show}`, { cache: "no-store" })
      .then((r) => r.json().then((d) => ({ ok: r.ok, d })))
      .then(({ ok, d }) => {
        if (cancelled) return;
        if (!ok) setError(d.error ?? t("loadError"));
        else setRows(d.requests ?? []);
      })
      .catch(() => !cancelled && setError(t("loadError")));
    return () => {
      cancelled = true;
    };
  }, [show, reload, t]);

  if (error) return <p className="text-sm text-destructive">{error}</p>;
  if (!rows) return <Loader2 className="size-5 animate-spin text-primary" />;
  if (rows.length === 0) return <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">{empty}</p>;

  const when = (iso: string) => new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
  return (
    <div className="overflow-x-auto rounded-xl border border-border">
      <table className="w-full text-sm">
        <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
          <tr>
            <th className="px-3 py-2 font-medium">{t("colCustomer")}</th>
            <th className="px-3 py-2 font-medium">{t("colAsked")}</th>
            <th className="px-3 py-2 font-medium">{t("colStatus")}</th>
            <th className="px-3 py-2" />
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const st = r.issue_at ? "issue" : r.clicked_at ? "clicked" : r.status;
            return (
              <tr key={r.id} className="border-t border-border align-top">
                <td className="px-3 py-2">
                  <p className="font-medium text-foreground">{r.contact?.name || r.contact?.phone || "–"}</p>
                  {r.contact?.name && r.contact.phone && <p className="text-xs text-muted-foreground">{r.contact.phone}</p>}
                </td>
                <td className="px-3 py-2 text-xs text-muted-foreground">
                  {when(r.sent_at ?? r.due_at)}
                  <p>{r.invoice_id ? t("fromInvoice") : t("byHand")}</p>
                </td>
                <td className="px-3 py-2">
                  <span
                    className={cn(
                      "rounded px-1.5 py-0.5 text-xs font-medium",
                      st === "clicked" && "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
                      st === "issue" && "bg-amber-500/10 text-amber-700 dark:text-amber-400",
                      st === "failed" && "bg-destructive/10 text-destructive",
                      (st === "sent" || st === "queued" || st === "skipped") && "bg-muted text-muted-foreground",
                    )}
                  >
                    {tr(`state.${st}`)}
                  </span>
                  {r.issue_at && <p className="mt-1 text-xs text-muted-foreground">{when(r.issue_at)}</p>}
                  {r.error && <p className="mt-1 max-w-xs text-xs text-muted-foreground">{r.error}</p>}
                </td>
                <td className="px-3 py-2 text-right">
                  {r.contact && (
                    <QuickChatButton
                      target={{ contactId: r.contact.id, phone: r.contact.phone, name: r.contact.name }}
                      label={t("openChat")}
                    />
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Contacts with a paid invoice or a won deal: people who really used the service. */
async function realCustomers(ids: string[]): Promise<Set<string>> {
  const db = createClient();
  const out = new Set<string>();
  for (let i = 0; i < ids.length; i += 100) {
    const chunk = ids.slice(i, i + 100);
    const [inv, deals] = await Promise.all([
      db.from("invoices").select("contact_id").in("contact_id", chunk).eq("status", "paid"),
      db.from("deals").select("contact_id").in("contact_id", chunk).eq("status", "won"),
    ]);
    for (const r of [...(inv.data ?? []), ...(deals.data ?? [])] as { contact_id: string | null }[]) {
      if (r.contact_id) out.add(r.contact_id);
    }
  }
  return out;
}

interface Pick {
  id: string;
  name: string | null;
  phone: string | null;
}

/** "Ask for a review": search and pick customers, or everyone with a tag. */
type Found = Pick & { company?: string | null; contact_tags?: { tags: { name: string } | null }[] };

function AskDialogButton({ onDone }: { onDone: () => void }) {
  const t = useTranslations("ReviewsPage");
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [found, setFound] = useState<Found[]>([]);
  /** The text the list above answers, so "nobody found" never shows early. */
  const [searched, setSearched] = useState("");
  const [leftOut, setLeftOut] = useState<Pick[]>([]);
  const [picked, setPicked] = useState<Pick[]>([]);
  const [tags, setTags] = useState<{ id: string; name: string }[]>([]);
  const [tagBusy, setTagBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    void createClient()
      .from("tags")
      .select("id, name")
      .order("name")
      .then(({ data }) => setTags((data ?? []) as { id: string; name: string }[]));
  }, [open]);

  const search = useCallback(async (text: string) => {
    const s = text.trim().replace(/[%,()]/g, "");
    if (s.length < 2) {
      setFound([]);
      setSearched("");
      return;
    }
    const { data } = await createClient()
      .from("contacts")
      .select("id, name, phone, company, contact_tags(tags(name))")
      .or(`name.ilike.%${s}%,company.ilike.%${s}%,phone.ilike.%${s}%`)
      .order("name")
      .limit(15);
    setFound((data ?? []) as unknown as Found[]);
    setSearched(text);
  }, []);

  useEffect(() => {
    const h = setTimeout(() => void search(q), 250);
    return () => clearTimeout(h);
  }, [q, search]);

  const add = (list: Pick[]) =>
    setPicked((p) => {
      const have = new Set(p.map((x) => x.id));
      return [...p, ...list.filter((x) => !have.has(x.id))].slice(0, 200);
    });

  const addTag = async (tagId: string) => {
    if (!tagId) return;
    setTagBusy(true);
    setNote(null);
    setLeftOut([]);
    const tag = tags.find((x) => x.id === tagId)?.name ?? "";
    try {
      const { data } = await createClient()
        .from("contact_tags")
        .select("contact:contacts(id, name, phone)")
        .eq("tag_id", tagId)
        .limit(500);
      const all = ((data ?? []) as unknown as { contact: Pick | Pick[] | null }[])
        .flatMap((r) => (Array.isArray(r.contact) ? r.contact : r.contact ? [r.contact] : []))
        .filter((c) => c.phone);
      // Google counts reviews from people who never used the service as
      // fake, so a whole tag adds only real customers: a paid invoice or
      // a won deal in the CRM. Single customers can still be picked by hand.
      const real = await realCustomers(all.map((c) => c.id));
      const list = all.filter((c) => real.has(c.id));
      add(list);
      const notes: string[] = [];
      const out = all.filter((c) => !real.has(c.id));
      setLeftOut(out);
      notes.push(t("tagAdded", { tag, added: list.length, total: all.length }));
      if (out.length) notes.push(t("notCustomers", { count: out.length }));
      if (list.length + picked.length > 200) notes.push(t("max200"));
      setNote(notes.length ? notes.join(" ") : null);
    } finally {
      setTagBusy(false);
    }
  };

  const close = () => {
    setOpen(false);
    setQ("");
    setFound([]);
    setPicked([]);
    setNote(null);
    setLeftOut([]);
  };

  const isPicked = (id: string) => picked.some((p) => p.id === id);
  const waiting = leftOut.filter((c) => !isPicked(c.id));

  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <Star className="size-4" /> {t("ask")}
      </Button>
      <Dialog open={open} onOpenChange={(o) => !o && close()}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t("ask")}</DialogTitle>
            <DialogDescription>{t("askHint")}</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="relative">
              <Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
              <Input className="pl-8" placeholder={t("searchPlaceholder")} value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
            {found.length > 0 && (
              <ul className="max-h-56 divide-y divide-border overflow-y-auto rounded-lg border border-border">
                {found.map((c) => {
                  const tagNames = (c.contact_tags ?? []).flatMap((x) => (x.tags?.name ? [x.tags.name] : []));
                  return (
                    <li key={c.id}>
                      <button
                        type="button"
                        onClick={() => add([c])}
                        disabled={!c.phone || isPicked(c.id)}
                        className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-muted disabled:cursor-default disabled:hover:bg-transparent"
                      >
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-semibold text-foreground">{c.name || c.phone}</span>
                          <span className="block truncate text-xs text-muted-foreground">
                            {[c.company, c.phone || t("noPhone")].filter(Boolean).join(" · ")}
                          </span>
                          {tagNames.length > 0 && (
                            <span className="block truncate text-xs text-muted-foreground">{tagNames.join(", ")}</span>
                          )}
                        </span>
                        {isPicked(c.id) ? (
                          <span className="shrink-0 text-xs font-medium text-emerald-700 dark:text-emerald-400">{t("added")}</span>
                        ) : c.phone ? (
                          <span className="shrink-0 rounded-md border border-border px-2 py-1 text-xs font-semibold text-foreground">
                            {t("add")}
                          </span>
                        ) : null}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            {searched === q && searched !== "" && found.length === 0 && (
              <p className="rounded-lg border border-dashed border-border px-3 py-3 text-sm text-muted-foreground">
                {t("noMatch", { text: q.trim() })}
              </p>
            )}
            {tags.length > 0 && (
              <div className="flex items-center gap-2">
                <select
                  className="h-9 flex-1 rounded-lg border border-input bg-transparent px-2 text-sm text-foreground dark:bg-input/30"
                  value=""
                  onChange={(e) => void addTag(e.target.value)}
                  disabled={tagBusy}
                >
                  <option value="">{t("addTag")}</option>
                  {tags.map((tg) => (
                    <option key={tg.id} value={tg.id}>
                      {tg.name}
                    </option>
                  ))}
                </select>
                {tagBusy && <Loader2 className="size-4 animate-spin text-primary" />}
              </div>
            )}
            <div className="space-y-2">
              <p className="text-sm font-semibold text-foreground">{t("picked", { count: picked.length })}</p>
              {picked.length === 0 && <p className="text-xs text-muted-foreground">{t("pickFirst")}</p>}
              <div className="flex max-h-32 flex-wrap gap-1.5 overflow-y-auto">
                {picked.map((c) => (
                  <span key={c.id} className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-xs text-foreground">
                    {c.name || c.phone}
                    <button type="button" aria-label={t("remove")} onClick={() => setPicked((p) => p.filter((x) => x.id !== c.id))}>
                      <X className="size-3" />
                    </button>
                  </span>
                ))}
              </div>
              {note && <p className="text-xs text-amber-700 dark:text-amber-400">{note}</p>}
              {waiting.length > 0 && (
                <ul className="max-h-28 space-y-1 overflow-y-auto">
                  {waiting.map((c) => (
                    <li key={c.id} className="flex items-center justify-between gap-2 text-xs text-foreground">
                      <span className="truncate">{c.name || c.phone}</span>
                      <button type="button" className="shrink-0 font-semibold underline" onClick={() => add([c])}>
                        {t("addAnyway")}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <p className="text-xs text-muted-foreground">{t("rules")}</p>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={close}>
              {t("cancel")}
            </Button>
            <AskReviewButton
              contactIds={picked.map((c) => c.id)}
              onDone={() => {
                close();
                onDone();
              }}
            />
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

