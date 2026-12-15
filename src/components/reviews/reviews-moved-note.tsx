"use client";

import Link from "next/link";
import { ArrowRight, Star } from "lucide-react";
import { useTranslations } from "next-intl";

/** Settings > Invoices: Google reviews now have their own page. */
export function ReviewsMovedNote() {
  const t = useTranslations("ReviewsPage");
  return (
    <Link
      href="/reviews?tab=settings"
      className="flex items-center gap-3 rounded-xl border border-border bg-card p-4 text-sm transition-colors hover:bg-muted/50"
    >
      <Star className="size-5 shrink-0 text-primary" />
      <span className="flex-1">
        <span className="block font-medium text-foreground">{t("movedTitle")}</span>
        <span className="block text-muted-foreground">{t("movedHint")}</span>
      </span>
      <ArrowRight className="size-4 text-muted-foreground" />
    </Link>
  );
}
