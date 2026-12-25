"use client";

import type { Deal, PipelineStage } from "@/types";
import { Calendar, Check, FileCheck2, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatCurrency } from "@/lib/currency";
import { useTranslations } from "next-intl";
import { heatOf, INACTIVE_DAYS } from "@/lib/deals/insights";
import { QuickChatButton } from "@/components/quick-chat/quick-chat";

interface DealCardProps {
  deal: Deal;
  stage: PipelineStage | null;
  onEdit: (deal: Deal) => void;
  isOverlay?: boolean;
}

function formatDate(dateStr: string) {
  return new Date(dateStr).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function initials(name?: string, fallback?: string) {
  const source = (name || fallback || "?").trim();
  if (!source) return "?";
  return source.charAt(0).toUpperCase();
}

export function DealCard({ deal, stage, onEdit, isOverlay }: DealCardProps) {
  const t = useTranslations("Pipelines.card");
  const tInsights = useTranslations("Insights");
  const heat = deal.score === undefined ? null : heatOf(deal.score);
  const inactive = (deal.idle ?? 0) >= INACTIVE_DAYS;
  const contactLabel = deal.contact?.name || deal.contact?.phone || t("noContact");
  const assigneeLabel = deal.assignee?.full_name || null;

  return (
    <button
      type="button"
      onClick={(e) => {
        // `onClick` still fires after a non-drag tap because the PointerSensor
        // requires 5px movement before it counts as a drag.
        if (isOverlay) return;
        e.stopPropagation();
        onEdit(deal);
      }}
      className={`group relative w-full cursor-pointer rounded-xl border border-border/50 bg-muted/70 pl-4 pr-3 py-3 text-left shadow-sm transition-all ${
        isOverlay
          ? "shadow-xl"
          : "hover:-translate-y-0.5 hover:border-border hover:bg-muted hover:shadow-lg"
      }`}
    >
      {/* 4px left accent bar using stage color */}
      <span
        aria-hidden
        className="absolute left-0 top-0 h-full w-1 rounded-l-xl"
        style={{ backgroundColor: stage?.color ?? "#94a3b8" }}
      />

      <div className="flex items-start justify-between gap-2">
        <h4 className="flex-1 text-sm font-semibold leading-snug text-foreground break-words">
          {deal.title}
        </h4>
        {deal.status === "won" && (
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-primary/15 px-2 py-0.5 text-xs font-semibold text-primary">
            <Check className="h-3 w-3" />
            {t("won")}
          </span>
        )}
        {deal.status === "lost" && (
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-red-500/15 px-2 py-0.5 text-xs font-semibold text-red-400">
            <X className="h-3 w-3" />
            {t("lost")}
          </span>
        )}
      </div>

      {/* Contact row */}
      <div className="mt-2 flex items-center gap-2">
        <span className="flex h-5 w-5 items-center justify-center rounded-full bg-muted text-[10px] font-semibold text-foreground">
          {initials(deal.contact?.name, deal.contact?.phone)}
        </span>
        <span className="flex-1 truncate text-[13px] text-muted-foreground">{contactLabel}</span>
        {!isOverlay && deal.contact_id && (
          <QuickChatButton
            nested
            className="-my-1 size-6"
            target={{ contactId: deal.contact_id }}
            label={t("chatWith", { name: contactLabel })}
          />
        )}
      </div>

      <div className="mt-2 flex items-center justify-between">
        <span className="text-sm font-bold text-primary">
          {formatCurrency(deal.value, deal.currency)}
        </span>
        {deal.expected_close_date && (
          <span className="flex items-center gap-1 text-xs text-muted-foreground">
            <Calendar className="h-3 w-3" />
            {formatDate(deal.expected_close_date)}
          </span>
        )}
      </div>

      {(heat || inactive) && (
        <div className="mt-2 flex flex-wrap items-center gap-1">
          {heat && (
            <span
              title={tInsights("scoreHint")}
              className={cn(
                "rounded-full px-2 py-0.5 text-xs font-medium",
                heat === "hot" && "bg-red-500/10 text-red-700 dark:text-red-400",
                heat === "warm" && "bg-amber-500/10 text-amber-700 dark:text-amber-400",
                heat === "cold" && "bg-sky-500/10 text-sky-700 dark:text-sky-400",
              )}
            >
              {tInsights(`heat.${heat}`, { score: deal.score ?? 0 })}
            </span>
          )}
          {inactive && (
            <span className="rounded-full border border-amber-500/40 px-2 py-0.5 text-xs font-medium text-amber-700 dark:text-amber-400">
              {tInsights("idle", { days: deal.idle ?? 0 })}
            </span>
          )}
        </div>
      )}

      {deal.docs && (
        <div
          className={cn(
            "mt-2 flex w-fit items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium",
            deal.docs.done === deal.docs.total
              ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
              : "bg-amber-500/10 text-amber-700 dark:text-amber-400",
          )}
        >
          <FileCheck2 className="h-3 w-3" />
          {t("docs", { done: deal.docs.done, total: deal.docs.total })}
        </div>
      )}

      {assigneeLabel && (
        <div className="mt-2 flex items-center justify-end">
          <span
            title={assigneeLabel}
            className="flex h-5 w-5 items-center justify-center rounded-full bg-primary/15 text-[10px] font-semibold text-primary"
          >
            {initials(assigneeLabel)}
          </span>
        </div>
      )}
    </button>
  );
}
