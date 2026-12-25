"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Loader2, Plus, Send } from "lucide-react";
import { toast } from "sonner";

import { GatedButton } from "@/components/ui/gated-button";
import { useCan } from "@/hooks/use-can";

interface CampaignItem {
  id: string;
  name: string;
  status: "draft" | "running" | "stopped" | "completed";
  step_count: number;
  total: number;
  active: number;
  completed: number;
}

export default function CampaignsPage() {
  const t = useTranslations("Campaigns");
  const router = useRouter();
  const canCreate = useCan("send-messages");
  const [items, setItems] = useState<CampaignItem[] | null>(null);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    void fetch("/api/journeys")
      .then(async (res) => {
        const body = await res.json();
        if (!res.ok) throw new Error(body.error);
        setItems(body.campaigns);
      })
      .catch((err) => {
        toast.error(err.message || t("loadFailed"));
        setItems([]);
      });
  }, [t]);

  async function create() {
    setCreating(true);
    const res = await fetch("/api/journeys", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: t("newName"), time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      setCreating(false);
      toast.error(body.error || t("saveFailed"));
      return;
    }
    router.push(`/campaigns/${body.campaign.id}`);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-foreground">{t("title")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t("subtitle")}</p>
        </div>
        <GatedButton canAct={canCreate} gateReason={t("readOnly")} onClick={create} disabled={creating}>
          {creating ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}
          {t("create")}
        </GatedButton>
      </div>

      {items === null ? (
        <div className="flex justify-center py-16">
          <Loader2 className="size-6 animate-spin text-primary" />
        </div>
      ) : items.length === 0 ? (
        <div className="flex flex-col items-center rounded-xl border border-dashed border-border bg-card/40 px-4 py-12 text-center">
          <Send className="size-6 text-primary" />
          <p className="mt-3 text-sm text-muted-foreground">{t("empty")}</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 items-start gap-4 md:grid-cols-2 xl:grid-cols-4">
          {(["draft", "running", "stopped", "completed"] as const).map((column) => {
            const inColumn = items.filter((c) => c.status === column);
            return (
              <section key={column} className="min-w-0 space-y-3">
                <h2 className="text-lg font-semibold text-foreground">
                  {t(`status.${column}`)} ({inColumn.length})
                </h2>
                <ul className="space-y-3">
                  {inColumn.map((c) => (
                    <li key={c.id}>
                      <Link
                        href={`/campaigns/${c.id}`}
                        className="block rounded-xl border border-border bg-card p-4 hover:border-primary/50"
                      >
                        <span className="font-semibold break-words text-foreground">{c.name}</span>
                        <p className="text-xs text-muted-foreground">{t("messageCount", { n: c.step_count })}</p>
                        <dl className="mt-3 grid grid-cols-3 gap-2 text-center">
                          {(
                            [
                              ["people", c.total],
                              ["inProgress", c.active],
                              ["finished", c.completed],
                            ] as const
                          ).map(([key, value]) => (
                            <div key={key}>
                              <dt className="text-xs text-muted-foreground">{t(key)}</dt>
                              <dd className="text-lg font-bold text-foreground">{value}</dd>
                            </div>
                          ))}
                        </dl>
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
