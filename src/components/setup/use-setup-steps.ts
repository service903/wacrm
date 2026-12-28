"use client";

import { useEffect, useState } from "react";

import { useFeature } from "@/hooks/use-features";
import { setupSteps, type SetupFacts, type SetupStep } from "@/lib/dashboard/overview";

/** The "Get set up" steps, or null until known (or when `enabled` is false). */
export function useSetupSteps(enabled: boolean): SetupStep[] | null {
  const [facts, setFacts] = useState<SetupFacts | null>(null);
  const has = useFeature();

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    fetch("/api/account/setup", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => !cancelled && d && setFacts(d as SetupFacts))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [enabled]);

  if (!facts) return null;
  // No quotation step for a customer whose quotations are switched off.
  return setupSteps(facts).filter((s) => s.id !== "quotation" || has("quotations"));
}
