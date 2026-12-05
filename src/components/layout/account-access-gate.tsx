"use client";

import { useEffect, useState } from "react";
import { CalendarClock, LogOut, PauseCircle } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button, buttonVariants } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";
import Link from "next/link";

import { BillingPanel } from "@/components/billing/billing-panel";
import { EXPIRY_WARNING_DAYS, type AccessState } from "@/lib/auth/account-access";

interface AccessInfo {
  state: AccessState;
  accessUntil: string | null;
  daysLeft: number | null;
  grace: { pausesOn: string; daysLeft: number } | null;
}

/** Re-check now and then so a pause or renewal shows without a reload. */
const RECHECK_MS = 5 * 60_000;

/**
 * Wraps the dashboard pages. When the operator has paused the account or
 * its access period ended, the pages are replaced by an explanation;
 * shortly before the end date, a reminder banner shows above them. The
 * server enforces the same rule on every API call - this is the
 * friendly face of it.
 */
export function AccountAccessGate({ children }: { children: React.ReactNode }) {
  const t = useTranslations("AccountAccess");
  const { signOut } = useAuth();
  const [info, setInfo] = useState<AccessInfo | null>(null);

  useEffect(() => {
    let cancelled = false;
    const check = () =>
      fetch("/api/account/access", { cache: "no-store" })
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (!cancelled && data?.state) setInfo(data as AccessInfo);
        })
        .catch(() => undefined);
    void check();
    const timer = window.setInterval(check, RECHECK_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  if (info && info.state !== "active") {
    const expired = info.state === "expired";
    return (
      <div className="mx-auto flex max-w-lg flex-col items-center px-4 py-16 text-center">
        <span className="flex h-14 w-14 items-center justify-center rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-300">
          {expired ? <CalendarClock className="h-7 w-7" /> : <PauseCircle className="h-7 w-7" />}
        </span>
        <h1 className="mt-4 text-xl font-semibold text-foreground">
          {expired ? t("expiredTitle") : t("pausedTitle")}
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">{expired ? t("expiredBody") : t("pausedBody")}</p>
        <p className="mt-2 text-sm text-muted-foreground">{t("dataSafe")}</p>
        {expired && (
          <div className="mt-6 w-full">
            <BillingPanel compact />
          </div>
        )}
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <a
            href={t("contactLink")}
            target="_blank"
            rel="noopener noreferrer"
            className={buttonVariants()}
          >
            {t("contact")}
          </a>
          <Button variant="outline" onClick={() => void signOut()}>
            <LogOut className="h-4 w-4" />
            {t("signOut")}
          </Button>
        </div>
      </div>
    );
  }

  const showReminder =
    !info?.grace &&
    info?.daysLeft !== null &&
    info?.daysLeft !== undefined &&
    info.daysLeft <= EXPIRY_WARNING_DAYS;

  return (
    <>
      {info?.grace && info.accessUntil && (
        <div className="mb-4 flex flex-wrap items-center gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-800 dark:text-red-200">
          <CalendarClock className="h-4 w-4 shrink-0" />
          <span className="min-w-0 flex-1">
            {t("graceBanner", {
              date: new Date(info.accessUntil).toLocaleDateString(),
              days: info.grace.daysLeft,
            })}
          </span>
          <Link href="/settings?tab=billing" className="shrink-0 font-medium underline underline-offset-2">
            {t("payNow")}
          </Link>
        </div>
      )}
      {showReminder && info?.accessUntil && (
        <div className="mb-4 flex flex-wrap items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-200">
          <CalendarClock className="h-4 w-4 shrink-0" />
          <span className="min-w-0 flex-1">
            {t("endsSoon", {
              days: info.daysLeft ?? 0,
              date: new Date(info.accessUntil).toLocaleDateString(),
            })}
          </span>
          <Link href="/settings?tab=billing" className="shrink-0 font-medium underline underline-offset-2">
            {t("renew")}
          </Link>
        </div>
      )}
      {children}
    </>
  );
}
