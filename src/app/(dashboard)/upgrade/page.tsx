"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { Lock } from "lucide-react";
import { useTranslations } from "next-intl";

import { buttonVariants } from "@/components/ui/button";
import { isFeatureKey } from "@/lib/features/features";

/** Shown when a page's feature is switched off for this customer. */
function UpgradeInner() {
  const t = useTranslations("Upgrade");
  const raw = useSearchParams().get("feature");
  const feature = isFeatureKey(raw) ? t(`features.${raw}`) : t("thisFeature");
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-4 py-20 text-center">
      <div className="flex size-12 items-center justify-center rounded-full bg-primary/10">
        <Lock className="size-6 text-primary" />
      </div>
      <h1 className="text-xl font-semibold text-foreground">{t("title", { feature })}</h1>
      <p className="text-sm text-muted-foreground">{t("body")}</p>
      <div className="flex gap-2">
        <Link href="/dashboard" className={buttonVariants({ variant: "outline" })}>
          {t("back")}
        </Link>
        <a
          href="https://wa.me/919074511603?text=I%20would%20like%20to%20upgrade%20my%20Legalright%20CRM%20plan"
          target="_blank"
          rel="noopener noreferrer"
          className={buttonVariants()}
        >
          {t("contact")}
        </a>
      </div>
    </div>
  );
}

export default function UpgradePage() {
  return (
    <Suspense>
      <UpgradeInner />
    </Suspense>
  );
}
