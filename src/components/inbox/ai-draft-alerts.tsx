"use client";

// Alerts on every dashboard page when the AI has a reply waiting for
// approval (migration 111): a sound, a browser notification (when allowed)
// and a message that stays until opened or closed, with "Open chat".

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

/** Fired when a draft is sent or discarded, so the alerts refresh at once. */
export const AI_DRAFTS_CHANGED = "crm:ai-drafts-changed";

interface PendingDraft {
  id: string;
  conversation_id: string;
  text: string;
  contact_name?: string | null;
}

/** Every 20 seconds while approval is on; every 5 minutes otherwise. */
const POLL_MS = 20_000;
const IDLE_MS = 300_000;

/** A short two note chime, made in the browser (no sound file needed). */
function chime() {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    [880, 1175].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = freq;
      const start = ctx.currentTime + i * 0.18;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.25, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.3);
      osc.connect(gain).connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.32);
    });
    window.setTimeout(() => void ctx.close(), 1000);
  } catch {
    // Sound is a nice to have.
  }
}

export function AiDraftAlerts() {
  const t = useTranslations("AiDrafts");
  const router = useRouter();
  const seen = useRef<Set<string>>(new Set());
  const stopped = useRef(false);

  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    let active = true;

    const schedule = () => {
      window.clearTimeout(timer);
      if (!cancelled && !stopped.current) timer = window.setTimeout(() => void check(), active ? POLL_MS : IDLE_MS);
    };

    const check = async () => {
      if (stopped.current) return;
      const res = await fetch("/api/ai/reply-drafts", { cache: "no-store" }).catch(() => null);
      if (cancelled) return;
      if (!res) return schedule();
      // Viewers cannot approve, and older databases have no drafts table.
      if (res.status === 401 || res.status === 403) {
        stopped.current = true;
        return;
      }
      if (!res.ok) return schedule();
      const data = await res.json().catch(() => ({}));
      const drafts = (data.drafts ?? []) as PendingDraft[];
      active = data.active === true || drafts.length > 0;
      schedule();
      const fresh = drafts.filter((d) => !seen.current.has(d.id));
      // Forget ones that were handled, and close their alerts.
      const live = new Set(drafts.map((d) => d.id));
      for (const id of seen.current) {
        if (!live.has(id)) {
          seen.current.delete(id);
          toast.dismiss(`ai-draft-${id}`);
        }
      }
      if (fresh.length === 0) return;
      fresh.forEach((d) => seen.current.add(d.id));
      chime();
      for (const d of fresh.slice(0, 3)) {
        const who = d.contact_name || t("aCustomer");
        const open = () => {
          toast.dismiss(`ai-draft-${d.id}`);
          router.push(`/inbox?c=${encodeURIComponent(d.conversation_id)}`);
        };
        toast.warning(t("alertTitle", { name: who }), {
          id: `ai-draft-${d.id}`,
          description: d.text.length > 140 ? `${d.text.slice(0, 140)}...` : d.text,
          duration: Infinity,
          action: { label: t("openChat"), onClick: open },
        });
        if (typeof Notification !== "undefined" && Notification.permission === "granted" && document.visibilityState === "hidden") {
          try {
            const n = new Notification(t("alertTitle", { name: who }), { body: d.text.slice(0, 120), tag: `ai-draft-${d.id}` });
            n.onclick = () => {
              window.focus();
              open();
              n.close();
            };
          } catch {
            // Some browsers only allow notifications from a service worker.
          }
        }
      }
      if (fresh.length > 3) toast.warning(t("moreWaiting", { count: fresh.length - 3 }), { duration: Infinity });
    };

    void check();
    const onChange = () => void check();
    window.addEventListener(AI_DRAFTS_CHANGED, onChange);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      window.removeEventListener(AI_DRAFTS_CHANGED, onChange);
    };
  }, [router, t]);

  return null;
}
