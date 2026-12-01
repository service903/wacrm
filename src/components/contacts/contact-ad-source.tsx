"use client";

import { useEffect, useState } from "react";
import { ExternalLink, Megaphone } from "lucide-react";
import { useTranslations } from "next-intl";

import { createClient } from "@/lib/supabase/client";
import { adLabel } from "@/lib/ads/referral";

interface Row {
  id: string;
  source_type: string | null;
  source_id: string | null;
  source_url: string | null;
  headline: string | null;
  created_at: string;
}

function safeUrl(url: string | null): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : null;
  } catch {
    return null;
  }
}

/**
 * "Came from an ad" - the Click-to-WhatsApp ads this contact tapped
 * (migration 065), newest first. Renders nothing when there are none.
 */
export function ContactAdSource({ contactId, compact = false }: { contactId: string; compact?: boolean }) {
  const t = useTranslations("AdLeads");
  const [rows, setRows] = useState<Row[]>([]);

  useEffect(() => {
    let cancelled = false;
    createClient()
      .from("ad_referrals")
      .select("id, source_type, source_id, source_url, headline, created_at")
      .eq("contact_id", contactId)
      .order("created_at", { ascending: false })
      .limit(5)
      .then(({ data, error }) => {
        if (!cancelled) setRows(error ? [] : ((data ?? []) as Row[]));
      });
    return () => {
      cancelled = true;
    };
  }, [contactId]);

  if (rows.length === 0) return null;

  return (
    <div className={compact ? "mt-4 space-y-1.5" : "mt-6 space-y-2"}>
      <h3 className="flex items-center gap-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
        <Megaphone className="size-3.5" />
        {t("cameFromAd")}
      </h3>
      {rows.map((r) => {
        const href = safeUrl(r.source_url);
        const label = adLabel({ headline: r.headline, sourceId: r.source_id, sourceType: r.source_type });
        return (
          <div key={r.id} className="rounded-md border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-xs">
            <p className="font-medium text-foreground [overflow-wrap:anywhere]">{label}</p>
            <p className="flex flex-wrap items-center gap-x-2 text-muted-foreground">
              {new Date(r.created_at).toLocaleDateString()}
              {href && (
                <a
                  href={href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-0.5 text-primary hover:underline"
                >
                  {t("viewAd")}
                  <ExternalLink className="size-3" />
                </a>
              )}
            </p>
          </div>
        );
      })}
    </div>
  );
}
