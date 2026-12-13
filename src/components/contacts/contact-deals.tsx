"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { DollarSign, Loader2, Plus } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { DealForm } from "@/components/pipelines/deal-form";
import { useAuth } from "@/hooks/use-auth";
import { useFeature } from "@/hooks/use-features";
import { formatCurrency } from "@/lib/currency";
import { createClient } from "@/lib/supabase/client";
import type { Contact, Deal, Pipeline, PipelineStage } from "@/types";

const SELECT_CLASS =
  "h-8 rounded-md border border-input bg-transparent px-2 text-xs text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";

/**
 * The Deals tab on a contact: their deals, a New deal button with the
 * contact already chosen, and a tap on a deal opens it (stage, notes,
 * documents, tasks) without leaving the contact.
 */
export function ContactDeals({
  contact,
  deals,
  loading,
  onChanged,
}: {
  contact: Contact;
  deals: Deal[];
  loading: boolean;
  onChanged: () => void;
}) {
  const t = useTranslations("ContactActions");
  const tc = useTranslations("Contacts.detailView");
  const { defaultCurrency } = useAuth();
  const hasFeature = useFeature();
  const supabase = useMemo(() => createClient(), []);

  const [pipelines, setPipelines] = useState<Pipeline[]>([]);
  const [pipelineId, setPipelineId] = useState("");
  const [stages, setStages] = useState<PipelineStage[]>([]);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Deal | null>(null);
  const [opening, setOpening] = useState(false);

  useEffect(() => {
    let cancelled = false;
    supabase
      .from("pipelines")
      .select("*")
      .order("created_at")
      .then(({ data }) => {
        if (cancelled) return;
        const rows = (data ?? []) as Pipeline[];
        setPipelines(rows);
        setPipelineId((p) => p || rows[0]?.id || "");
      });
    return () => {
      cancelled = true;
    };
  }, [supabase]);

  const loadStages = useCallback(
    async (id: string) => {
      const { data } = await supabase.from("pipeline_stages").select("*").eq("pipeline_id", id).order("position");
      return (data ?? []) as PipelineStage[];
    },
    [supabase],
  );

  const openNew = async () => {
    if (!pipelineId) return;
    setOpening(true);
    setStages(await loadStages(pipelineId));
    setEditing(null);
    setOpening(false);
    setFormOpen(true);
  };

  const openDeal = async (deal: Deal) => {
    setOpening(true);
    setStages(await loadStages(deal.pipeline_id));
    setEditing({ ...deal, contact: deal.contact ?? contact });
    setOpening(false);
    setFormOpen(true);
  };

  const canCreate = hasFeature("pipelines") && pipelines.length > 0;

  return (
    <div className="space-y-3">
      {canCreate && (
        <div className="flex flex-wrap items-center gap-2">
          {pipelines.length > 1 && (
            <select
              aria-label={t("pipeline")}
              className={SELECT_CLASS}
              value={pipelineId}
              onChange={(e) => setPipelineId(e.target.value)}
            >
              {pipelines.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          )}
          <Button size="sm" onClick={openNew} disabled={opening}>
            {opening ? <Loader2 className="size-3.5 animate-spin" /> : <Plus className="size-3.5" />}
            {t("newDeal")}
          </Button>
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center py-8">
          <Loader2 className="size-5 animate-spin text-primary" />
        </div>
      ) : deals.length === 0 ? (
        <p className="text-xs text-muted-foreground">{tc("dealsTab.noDeals")}</p>
      ) : (
        <div className="space-y-2">
          {deals.map((deal) => (
            <button
              key={deal.id}
              type="button"
              onClick={() => openDeal(deal)}
              disabled={opening}
              className="block w-full rounded-lg border border-border bg-muted/50 p-3 text-left transition-colors hover:bg-muted"
            >
              <div className="flex items-start justify-between gap-2">
                <p className="text-sm font-medium text-foreground">{deal.title}</p>
                {deal.stage && (
                  <span
                    className="shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium"
                    style={{ backgroundColor: `${deal.stage.color}20`, color: deal.stage.color }}
                  >
                    {deal.stage.name}
                  </span>
                )}
              </div>
              <div className="mt-1.5 flex items-center justify-between text-xs text-muted-foreground">
                <span className="flex items-center gap-1">
                  <DollarSign className="size-3" />
                  {formatCurrency(deal.value ?? 0, deal.currency || defaultCurrency)}
                </span>
                {deal.status && deal.status !== "open" && (
                  <span className={deal.status === "won" ? "text-primary" : "text-red-400"}>{deal.status}</span>
                )}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">{t("openDealHint")}</p>
            </button>
          ))}
        </div>
      )}

      <DealForm
        open={formOpen}
        onOpenChange={setFormOpen}
        deal={editing}
        pipelineId={editing?.pipeline_id ?? pipelineId}
        stages={stages}
        defaultContact={contact}
        onSaved={() => {
          setFormOpen(false);
          onChanged();
        }}
      />
    </div>
  );
}
