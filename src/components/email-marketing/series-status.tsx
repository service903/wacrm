"use client";

import { useTranslations } from "next-intl";

import { cn } from "@/lib/utils";

export type SeriesStatus = "draft" | "active" | "paused";

const STYLES: Record<SeriesStatus, string> = {
  draft: "bg-muted text-muted-foreground",
  active: "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300",
  paused: "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300",
};

export function SeriesStatusBadge({ status }: { status: SeriesStatus }) {
  const t = useTranslations("EmailMarketing.series");
  return (
    <span className={cn("inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium", STYLES[status])}>
      {t(`status.${status}`)}
    </span>
  );
}
