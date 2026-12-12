"use client";

import { useEffect, useState } from "react";

import type { FeatureKey } from "@/lib/features/features";

// One request per page load, shared by every component that asks.
let cache: Promise<FeatureKey[]> | null = null;

function load(): Promise<FeatureKey[]> {
  cache ??= fetch("/api/account/features", { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : { disabled: [] }))
    .then((d) => (Array.isArray(d?.disabled) ? (d.disabled as FeatureKey[]) : []))
    .catch(() => []);
  return cache;
}

/** True while unknown, so nothing flickers away for most customers. */
export function useFeature(): (key: FeatureKey) => boolean {
  const [off, setOff] = useState<FeatureKey[]>([]);
  useEffect(() => {
    let cancelled = false;
    void load().then((d) => {
      if (!cancelled) setOff(d);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return (key) => !off.includes(key);
}
