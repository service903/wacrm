"use client";

import { useState, useSyncExternalStore } from "react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";
import { setupComplete } from "@/lib/dashboard/overview";

import { SetupList } from "./setup-list";
import { useSetupSteps } from "./use-setup-steps";

const key = (accountId: string) => `setup-hidden:${accountId}`;
const never = () => () => {};

/** "Get set up" above the apps, for owners and admins, until done or hidden. */
export function AppsSetupCard() {
  const t = useTranslations("Dashboard.overview.setup");
  const { accountId, canEditSettings } = useAuth();
  const [hiddenNow, setHiddenNow] = useState(false);
  // Hidden on this device earlier. True while rendering on the server.
  const hiddenBefore = useSyncExternalStore(
    never,
    () => Boolean(accountId && localStorage.getItem(key(accountId))),
    () => true,
  );
  const show = Boolean(accountId) && canEditSettings && !hiddenBefore && !hiddenNow;
  const steps = useSetupSteps(show);
  if (!show || !steps || setupComplete(steps)) return null;

  const required = steps.filter((s) => !s.optional);
  return (
    <section className="rounded-xl border border-border bg-card p-4">
      <div className="mb-2 flex items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold text-foreground">{t("title")}</h2>
          <p className="text-sm text-muted-foreground">
            {t("progress", { done: required.filter((s) => s.done).length, total: required.length })}
          </p>
        </div>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            localStorage.setItem(key(accountId!), "1");
            setHiddenNow(true);
          }}
        >
          {t("hide")}
        </Button>
      </div>
      <SetupList steps={steps} />
    </section>
  );
}
