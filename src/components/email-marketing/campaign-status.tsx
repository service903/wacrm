"use client";

import { useTranslations } from "next-intl";

import { cn } from "@/lib/utils";

export type CampaignStatus = "draft" | "scheduled" | "sending" | "sent" | "cancelled" | "failed" | "series";

const STYLES: Record<CampaignStatus, string> = {
  draft: "bg-muted text-muted-foreground",
  scheduled: "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300",
  sending: "bg-sky-100 text-sky-800 dark:bg-sky-500/15 dark:text-sky-300",
  sent: "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300",
  cancelled: "bg-muted text-muted-foreground",
  failed: "bg-red-100 text-red-800 dark:bg-red-500/15 dark:text-red-300",
  series: "bg-violet-100 text-violet-800 dark:bg-violet-500/15 dark:text-violet-300",
};

export function CampaignStatusBadge({ status }: { status: CampaignStatus }) {
  const t = useTranslations("EmailMarketing");
  return (
    <span className={cn("inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium", STYLES[status])}>
      {t(`status.${status}`)}
    </span>
  );
}

const STEPS: CampaignStatus[] = ["draft", "scheduled", "sending", "sent"];

/** Draft > Scheduled > Sending > Sent, with the current step marked. */
export function CampaignStatusBar({ status }: { status: CampaignStatus }) {
  const t = useTranslations("EmailMarketing");
  const steps = status === "cancelled" || status === "failed" ? [...STEPS.slice(0, 3), status] : STEPS;
  const current = steps.indexOf(status);
  return (
    <ol className="flex overflow-hidden rounded-lg border border-border text-xs sm:text-sm">
      {steps.map((s, i) => (
        <li
          key={s}
          className={cn(
            "px-2.5 py-1.5 sm:px-3",
            i > 0 && "border-l border-border",
            i === current
              ? s === "failed"
                ? "bg-red-50 font-semibold text-red-700 dark:bg-red-500/10 dark:text-red-300"
                : "bg-primary/10 font-semibold text-foreground"
              : i < current
                ? "text-muted-foreground"
                : "text-muted-foreground/60",
          )}
          aria-current={i === current ? "step" : undefined}
        >
          {t(`status.${s}`)}
        </li>
      ))}
    </ol>
  );
}
