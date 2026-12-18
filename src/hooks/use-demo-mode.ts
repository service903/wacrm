"use client";

import { useEffect, useState } from "react";

import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { isDemoPhoneNumberId } from "@/lib/whatsapp/demo-whatsapp";

// One lookup per account per page load.
const cache = new Map<string, Promise<boolean>>();

function load(accountId: string): Promise<boolean> {
  let hit = cache.get(accountId);
  if (!hit) {
    hit = Promise.resolve(
      createClient()
        .from("whatsapp_config")
        .select("phone_number_id")
        .eq("account_id", accountId)
        .maybeSingle(),
    )
      .then(({ data }) => isDemoPhoneNumberId(data?.phone_number_id as string | undefined))
      .catch(() => false);
    cache.set(accountId, hit);
  }
  return hit;
}

/**
 * True for a demo company (pretend WhatsApp switched on by the platform
 * admin). Demo chats keep the 24-hour window open so sales demos and
 * product videos never show "Expired".
 */
export function useDemoMode(): boolean {
  const { profile } = useAuth();
  const accountId = profile?.account_id ?? null;
  const [demo, setDemo] = useState(false);
  useEffect(() => {
    if (!accountId) return;
    let cancelled = false;
    void load(accountId).then((d) => {
      if (!cancelled) setDemo(d);
    });
    return () => {
      cancelled = true;
    };
  }, [accountId]);
  return demo;
}
