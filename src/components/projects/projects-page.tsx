"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { FolderKanban, Loader2, Plus } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { SearchInput } from "@/components/ui/search-input";
import { createClient } from "@/lib/supabase/client";
import { currentStageIndex, progressPercent, stageAmount } from "@/lib/projects/plan";

import { ProjectDialog, type ProjectStart } from "./project-dialog";
import { ProjectView } from "./project-view";
import { rupees, type OwnerContact, type Project, type Stage, type StageInvoice } from "./types";

interface ListData {
  projects: Project[];
  stages: Stage[];
  contacts: Record<string, OwnerContact>;
  invoices: Record<string, StageInvoice>;
  invoicesReady: boolean;
}

type Filter = "active" | "on_hold" | "completed" | "all";

/** The Projects page (migration 107). */
export function ProjectsPage() {
  const t = useTranslations("Projects");
  const router = useRouter();
  const params = useSearchParams();
  const openId = params.get("id");
  // "Start project" on a won deal lands here.
  const dealId = params.get("deal");
  const [start, setStart] = useState<ProjectStart | null>(null);
  const [d, setD] = useState<ListData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [filter, setFilter] = useState<Filter>("active");
  const [q, setQ] = useState("");
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (openId) return;
    let cancelled = false;
    fetch("/api/projects", { cache: "no-store" })
      .then(async (r) => {
        const j = await r.json().catch(() => ({}));
        if (cancelled) return;
        if (!r.ok) setError(j.error ?? t("loadError"));
        else setD(j);
      })
      .catch(() => !cancelled && setError(t("loadError")));
    return () => {
      cancelled = true;
    };
  }, [t, reload, openId]);

  const open = (id: string | null) => router.push(id ? `/projects?id=${id}` : "/projects");

  useEffect(() => {
    if (!dealId || !d) return;
    // A deal that already has a project opens it.
    const existing = d.projects.find((p) => p.deal_id === dealId);
    if (existing) {
      router.replace(`/projects?id=${existing.id}`);
      return;
    }
    let cancelled = false;
    createClient()
      .from("deals")
      .select("id, title, value, currency, contact_id, contact:contacts(name, phone)")
      .eq("id", dealId)
      .maybeSingle()
      .then(({ data }) => {
        if (cancelled || !data) return;
        const deal = data as unknown as { id: string; title: string; value: number | null; currency: string | null; contact_id: string | null; contact: { name: string | null; phone: string | null } | null };
        setStart({
          dealId: deal.id,
          name: deal.title.slice(0, 80),
          contactId: deal.contact_id,
          ownerName: deal.contact?.name ?? "",
          ownerPhone: deal.contact?.phone ?? "",
          // Project values are in rupees; another currency is left blank.
          value: !deal.currency || deal.currency === "INR" ? Number(deal.value) || 0 : 0,
        });
        setCreating(true);
        router.replace("/projects");
      });
    return () => {
      cancelled = true;
    };
  }, [dealId, d, router]);

  const header = (
    <div>
      <h1 className="flex items-center gap-2 text-xl font-semibold text-foreground">
        <FolderKanban className="size-5 text-primary" /> {t("title")}
      </h1>
      <p className="text-sm text-muted-foreground">{t("subtitle")}</p>
    </div>
  );

  if (openId) {
    return (
      <div className="space-y-4">
        {header}
        <ProjectView id={openId} onBack={() => open(null)} onDeleted={() => { open(null); setReload((n) => n + 1); }} />
      </div>
    );
  }

  const needle = q.trim().toLowerCase();
  const list = (d?.projects ?? []).filter((p) => {
    if (filter !== "all" && p.status !== filter) return false;
    if (!needle) return true;
    const c = p.contact_id ? d?.contacts[p.contact_id] : null;
    return [p.name, p.site, c?.name ?? "", c?.phone ?? ""].some((x) => x.toLowerCase().includes(needle));
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        {header}
        <Button size="sm" onClick={() => { setStart(null); setCreating(true); }}><Plus className="size-4" /> {t("newProject")}</Button>
      </div>
      {d && !d.invoicesReady && (
        <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-700 dark:text-amber-300">
          {t("invoicesFirst")} <Link href="/settings?tab=invoices" className="font-medium underline">{t("openInvoiceSettings")}</Link>
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {(["active", "on_hold", "completed", "all"] as Filter[]).map((f) => (
          <Button key={f} variant={filter === f ? "default" : "outline"} size="sm" onClick={() => setFilter(f)}>
            {f === "all" ? t("filterAll") : t(`statuses.${f}`)}
          </Button>
        ))}
        <div className="ml-auto w-full sm:w-64">
          <SearchInput value={q} onChange={setQ} placeholder={t("search")} />
        </div>
      </div>
      {error ? (
        <p className="text-sm text-destructive">{error}</p>
      ) : !d ? (
        <Loader2 className="size-5 animate-spin text-primary" />
      ) : list.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
          <p>{d.projects.length ? t("noMatch") : t("noProjects")}</p>
          {!d.projects.length && <p className="mt-1 text-xs">{t("noProjectsHint")}</p>}
        </div>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {list.map((p) => {
            const stages = d.stages.filter((s) => s.project_id === p.id);
            const progress = progressPercent(stages);
            const ci = currentStageIndex(stages);
            const cur = ci >= 0 ? stages[ci] : null;
            const owner = p.contact_id ? d.contacts[p.contact_id] : null;
            const unpaid = stages.map((s) => (s.invoice_id ? d.invoices[s.invoice_id] : null)).filter((i) => i?.status === "unpaid") as StageInvoice[];
            const nextBill = cur ? stageAmount(Number(p.contract_value), stages, ci) : 0;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => open(p.id)}
                className="space-y-2 rounded-xl border border-border bg-card p-4 text-left transition hover:border-primary/50 hover:shadow-sm"
              >
                <div>
                  <p className="font-semibold text-foreground">{p.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {owner?.name || owner?.phone || t("noOwner")}{p.site ? ` · ${p.site}` : ""}
                  </p>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                  <div className="h-full rounded-full bg-primary" style={{ width: `${progress}%` }} />
                </div>
                <p className="text-xs text-muted-foreground">
                  {t("progress", { percent: progress })}
                  {cur ? ` · ${t("nowAt", { stage: cur.name })}` : p.status === "completed" ? ` · ${t("statuses.completed")}` : ""}
                </p>
                {unpaid.length > 0 ? (
                  <p className="text-xs text-amber-600">{t("unpaidBills", { count: unpaid.length, amount: rupees(unpaid.reduce((s, i) => s + Number(i.total), 0)) })}</p>
                ) : nextBill > 0 ? (
                  <p className="text-xs text-muted-foreground">{t("nextBill", { amount: rupees(nextBill) })}</p>
                ) : null}
              </button>
            );
          })}
        </div>
      )}
      {creating && (
        <ProjectDialog
          project={null}
          stages={[]}
          owner={null}
          start={start}
          onClose={() => {
            setCreating(false);
            setStart(null);
          }}
          onSaved={(id) => {
            setCreating(false);
            open(id);
          }}
        />
      )}
    </div>
  );
}
