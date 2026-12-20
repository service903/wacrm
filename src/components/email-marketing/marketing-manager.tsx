"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";

import { cn } from "@/lib/utils";

import { CampaignList } from "./campaign-list";
import { MailingLists } from "./mailing-lists";
import { SeriesList } from "./series-list";
import { UnsubscribedList } from "./unsubscribed-list";

const TABS = ["campaigns", "series", "lists", "unsubscribed"] as const;
type Tab = (typeof TABS)[number];

/** The Email Marketing page: campaigns, series, mailing lists, unsubscribed addresses. */
export function MarketingManager() {
  const t = useTranslations("EmailMarketing");
  const [tab, setTab] = useState<Tab>("campaigns");

  // "?tab=lists" opens that tab. Read after mount: the URL isn't
  // available while rendering on the server.
  useEffect(() => {
    const v = new URLSearchParams(window.location.search).get("tab");
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if ((TABS as readonly string[]).includes(v ?? "")) setTab(v as Tab);
  }, []);

  const choose = (next: Tab) => {
    setTab(next);
    const url = new URL(window.location.href);
    if (next === "campaigns") url.searchParams.delete("tab");
    else url.searchParams.set("tab", next);
    window.history.replaceState(null, "", url);
  };

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <div>
        <h1 className="text-2xl font-semibold text-foreground">{t("pageTitle")}</h1>
        <p className="text-sm text-muted-foreground">{t("pageDesc")}</p>
      </div>

      <div className="flex w-fit flex-wrap gap-1 rounded-lg bg-muted p-1">
        {TABS.map((v) => (
          <button
            key={v}
            type="button"
            onClick={() => choose(v)}
            className={cn(
              "rounded-md px-3 py-1.5 text-sm",
              tab === v ? "bg-background font-semibold text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {t(`tabs.${v}`)}
          </button>
        ))}
      </div>

      {tab === "campaigns" && <CampaignList />}
      {tab === "series" && <SeriesList />}
      {tab === "lists" && <MailingLists />}
      {tab === "unsubscribed" && <UnsubscribedList />}
    </div>
  );
}
