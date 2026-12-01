"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Loader2, Mic, MicOff, Phone, PhoneIncoming, PhoneOff } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";
import { createClient } from "@/lib/supabase/client";
import {
  FINAL_CALL_STATUSES,
  createPeer,
  formatElapsed,
  getMicrophone,
  isFreshIncoming,
  onCallRequest,
  startRingtone,
  waitForIceGathering,
  type CallRow,
} from "@/lib/calls/call-client";
import { cn } from "@/lib/utils";

type Phase = "preparing" | "connecting" | "ringing" | "live";

interface ActiveCall {
  id: string | null;
  label: string;
  conversationId: string | null;
  direction: "inbound" | "outbound";
  phase: Phase;
  liveSince: number | null;
  muted: boolean;
}

/**
 * WhatsApp voice calls in the browser. Mounted once in the dashboard:
 * rings for customer calls (realtime on the `calls` table), answers
 * them over WebRTC, and places calls the chat header asks for.
 */
export function CallManager() {
  const t = useTranslations("Calls");
  const { user } = useAuth();
  const userId = user?.id ?? null;

  const [incoming, setIncoming] = useState<CallRow | null>(null);
  const [active, setActive] = useState<ActiveCall | null>(null);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const activeRef = useRef<ActiveCall | null>(null);
  const answerAppliedRef = useRef(false);
  const stopRingRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    activeRef.current = active;
  }, [active]);

  const cleanup = useCallback(() => {
    pcRef.current?.close();
    pcRef.current = null;
    streamRef.current?.getTracks().forEach((tr) => tr.stop());
    streamRef.current = null;
    answerAppliedRef.current = false;
    if (audioRef.current) audioRef.current.srcObject = null;
    setActive(null);
  }, []);

  const attachRemoteAudio = (pc: RTCPeerConnection) => {
    pc.ontrack = (e) => {
      const el = audioRef.current;
      if (!el) return;
      el.srcObject = e.streams[0] ?? new MediaStream([e.track]);
      void el.play().catch(() => undefined);
    };
  };

  // Apply a row update to the call on screen.
  const applyRow = useCallback(
    async (row: CallRow) => {
      const current = activeRef.current;
      if (current && current.id === row.id) {
        if (FINAL_CALL_STATUSES.has(row.status)) {
          if (row.status === "rejected" && row.direction === "outbound") toast.info(t("declined"));
          else if (row.status === "missed" && row.direction === "outbound") toast.info(t("noAnswer"));
          else if (row.status === "failed") toast.error(t("failed"));
          cleanup();
          return;
        }
        if (row.direction === "outbound" && row.sdp_answer && !answerAppliedRef.current && pcRef.current) {
          answerAppliedRef.current = true;
          try {
            await pcRef.current.setRemoteDescription({ type: "answer", sdp: row.sdp_answer });
          } catch (err) {
            console.error("[calls] applying answer failed:", err);
          }
        }
        if (row.status === "in_progress") {
          setActive((a) => (a && a.id === row.id && a.phase !== "live" ? { ...a, phase: "live", liveSince: Date.now() } : a));
        }
      }
    },
    [cleanup, t],
  );

  // Realtime: ring for new customer calls, follow the active one.
  useEffect(() => {
    if (!userId) return;
    const supabase = createClient();
    let cancelled = false;

    fetch("/api/calls", { cache: "no-store" })
      .then((r) => r.json())
      .then((d: { calls?: CallRow[] }) => {
        if (cancelled) return;
        const ringing = (d.calls ?? []).find((c) => isFreshIncoming(c));
        if (ringing) setIncoming((cur) => cur ?? ringing);
      })
      .catch(() => undefined);

    const channel = supabase
      .channel("whatsapp-calls")
      .on("postgres_changes", { event: "*", schema: "public", table: "calls" }, (payload) => {
        const row = payload.new as CallRow | undefined;
        if (!row?.id) return;
        if (isFreshIncoming(row) && !activeRef.current) {
          setIncoming((cur) => cur ?? row);
        } else {
          setIncoming((cur) => (cur && cur.id === row.id && row.status !== "ringing" ? null : cur));
        }
        void applyRow(row);
      })
      .subscribe();

    return () => {
      cancelled = true;
      void supabase.removeChannel(channel);
    };
  }, [userId, applyRow]);

  // Ringtone while a call is waiting; drop it after Meta's timeout.
  useEffect(() => {
    if (!incoming) return;
    stopRingRef.current = startRingtone();
    const left = 75_000 - (Date.now() - Date.parse(incoming.created_at));
    const timer = setTimeout(() => setIncoming(null), Math.max(1000, left));
    return () => {
      clearTimeout(timer);
      stopRingRef.current?.();
      stopRingRef.current = null;
    };
  }, [incoming]);

  // Clock for the live timer, plus a status poll in case realtime drops.
  useEffect(() => {
    if (!active) return;
    const tick = setInterval(() => setNow(Date.now()), 1000);
    const poll = setInterval(() => {
      const id = activeRef.current?.id;
      if (!id) return;
      fetch(`/api/calls/${id}`, { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => d?.call && void applyRow(d.call as CallRow))
        .catch(() => undefined);
    }, 2000);
    return () => {
      clearInterval(tick);
      clearInterval(poll);
    };
  }, [active, applyRow]);

  const answer = async () => {
    if (!incoming || busy) return;
    const call = incoming;
    setBusy(true);
    setIncoming(null);
    setActive({
      id: call.id,
      label: call.contact_label ?? t("customer"),
      conversationId: call.conversation_id,
      direction: "inbound",
      phase: "connecting",
      liveSince: null,
      muted: false,
    });
    try {
      if (!call.sdp_offer) throw new Error("no offer");
      const stream = await getMicrophone().catch(() => {
        throw new Error("mic");
      });
      streamRef.current = stream;
      const pc = createPeer();
      pcRef.current = pc;
      attachRemoteAudio(pc);
      stream.getTracks().forEach((tr) => pc.addTrack(tr, stream));
      await pc.setRemoteDescription({ type: "offer", sdp: call.sdp_offer });
      await pc.setLocalDescription(await pc.createAnswer());
      await waitForIceGathering(pc);
      const res = await fetch(`/api/calls/${call.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "answer", sdp: pc.localDescription?.sdp }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? t("answerFailed"));
        cleanup();
        return;
      }
      setActive((a) => (a ? { ...a, phase: "live", liveSince: Date.now() } : a));
    } catch (err) {
      toast.error(err instanceof Error && err.message === "mic" ? t("micBlocked") : t("answerFailed"));
      cleanup();
    } finally {
      setBusy(false);
    }
  };

  const decline = async () => {
    if (!incoming) return;
    const id = incoming.id;
    setIncoming(null);
    await fetch(`/api/calls/${id}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "reject" }),
    }).catch(() => undefined);
  };

  const hangUp = async () => {
    const id = activeRef.current?.id;
    cleanup();
    if (!id) return;
    await fetch(`/api/calls/${id}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "hangup" }),
    }).catch(() => undefined);
  };

  const toggleMute = () => {
    const stream = streamRef.current;
    if (!stream) return;
    setActive((a) => {
      if (!a) return a;
      const muted = !a.muted;
      stream.getAudioTracks().forEach((tr) => (tr.enabled = !muted));
      return { ...a, muted };
    });
  };

  const askPermission = useCallback(
    async (conversationId: string) => {
      const res = await fetch("/api/calls/permission", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conversationId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) toast.error(data.error ?? t("permissionFailed"));
      else toast.success(t("permissionSent"));
    },
    [t],
  );

  // Outgoing calls requested from a chat header.
  useEffect(() => {
    return onCallRequest(async ({ conversationId, label }) => {
      if (activeRef.current) {
        toast.info(t("alreadyOnCall"));
        return;
      }
      setActive({
        id: null,
        label,
        conversationId,
        direction: "outbound",
        phase: "preparing",
        liveSince: null,
        muted: false,
      });
      try {
        const stream = await getMicrophone().catch(() => {
          throw new Error("mic");
        });
        streamRef.current = stream;
        const pc = createPeer();
        pcRef.current = pc;
        attachRemoteAudio(pc);
        stream.getTracks().forEach((tr) => pc.addTrack(tr, stream));
        await pc.setLocalDescription(await pc.createOffer());
        await waitForIceGathering(pc);
        const res = await fetch("/api/calls", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ conversationId, sdp: pc.localDescription?.sdp }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          cleanup();
          if (data.needsPermission) {
            toast.warning(t("needsPermission"), {
              action: { label: t("askPermission"), onClick: () => void askPermission(conversationId) },
              duration: 12000,
            });
          } else {
            toast.error(data.error ?? t("callFailed"));
          }
          return;
        }
        const row = data.call as CallRow;
        setActive((a) => (a ? { ...a, id: row.id ?? null, phase: "ringing" } : a));
        if (row.id) {
          // (Read through a fresh alias: TS still thinks it is null from
          // the guard at the top, but setActive above may have filled it.)
          const ref: { current: ActiveCall | null } = activeRef;
          if (ref.current) ref.current = { ...ref.current, id: row.id };
          void applyRow(row);
        }
      } catch (err) {
        cleanup();
        toast.error(err instanceof Error && err.message === "mic" ? t("micBlocked") : t("callFailed"));
      }
    });
  }, [applyRow, askPermission, cleanup, t]);

  // Hang up if the tab closes mid-call.
  useEffect(() => {
    const onUnload = () => {
      const id = activeRef.current?.id;
      if (id) navigator.sendBeacon?.(`/api/calls/${id}`, new Blob([JSON.stringify({ action: "hangup" })], { type: "application/json" }));
    };
    window.addEventListener("pagehide", onUnload);
    return () => window.removeEventListener("pagehide", onUnload);
  }, []);

  const statusText = (a: ActiveCall) =>
    a.phase === "live" && a.liveSince
      ? formatElapsed(now - a.liveSince)
      : a.phase === "ringing"
        ? t("ringing")
        : a.phase === "preparing"
          ? t("preparing")
          : t("connecting");

  return (
    <>
      <audio ref={audioRef} autoPlay playsInline className="hidden" />

      {incoming && !active && (
        <div
          role="alertdialog"
          aria-label={t("incomingTitle")}
          className="fixed inset-x-3 bottom-3 z-[60] rounded-2xl border border-border bg-card p-4 shadow-2xl sm:inset-x-auto sm:right-5 sm:bottom-5 sm:w-80"
        >
          <div className="flex items-center gap-3">
            <span className="relative flex size-11 shrink-0 items-center justify-center rounded-full bg-emerald-600/15 text-emerald-600">
              <span className="absolute inset-0 animate-ping rounded-full bg-emerald-500/20" />
              <PhoneIncoming className="size-5" />
            </span>
            <div className="min-w-0">
              <p className="text-xs font-medium text-muted-foreground">{t("incomingTitle")}</p>
              <p className="truncate font-semibold text-foreground">{incoming.contact_label ?? t("customer")}</p>
            </div>
          </div>
          <div className="mt-4 grid grid-cols-2 gap-2">
            <Button variant="outline" className="border-destructive/40 text-destructive hover:bg-destructive/10" onClick={() => void decline()}>
              <PhoneOff className="size-4" />
              {t("decline")}
            </Button>
            <Button className="bg-emerald-600 text-white hover:bg-emerald-700" onClick={() => void answer()} disabled={busy}>
              {busy ? <Loader2 className="size-4 animate-spin" /> : <Phone className="size-4" />}
              {t("answer")}
            </Button>
          </div>
        </div>
      )}

      {active && (
        <div className="fixed inset-x-3 bottom-3 z-[60] rounded-2xl border border-border bg-card p-4 shadow-2xl sm:inset-x-auto sm:right-5 sm:bottom-5 sm:w-80">
          <div className="flex items-center gap-3">
            <span
              className={cn(
                "flex size-11 shrink-0 items-center justify-center rounded-full",
                active.phase === "live" ? "bg-emerald-600 text-white" : "bg-muted text-muted-foreground",
              )}
            >
              {active.phase === "live" ? <Phone className="size-5" /> : <Loader2 className="size-5 animate-spin" />}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate font-semibold text-foreground">{active.label}</p>
              <p className="text-xs tabular-nums text-muted-foreground">
                {active.direction === "inbound" ? t("whatsappCall") : t("outgoingCall")} · {statusText(active)}
              </p>
            </div>
          </div>
          <div className="mt-4 flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={toggleMute} aria-pressed={active.muted}>
              {active.muted ? <MicOff className="size-4" /> : <Mic className="size-4" />}
              {active.muted ? t("unmute") : t("mute")}
            </Button>
            {active.conversationId && (
              <Link
                href={`/inbox?c=${encodeURIComponent(active.conversationId)}`}
                className="px-2 text-xs font-medium text-primary hover:underline"
              >
                {t("openChat")}
              </Link>
            )}
            <Button size="sm" className="ml-auto bg-destructive text-white hover:bg-destructive/90" onClick={() => void hangUp()}>
              <PhoneOff className="size-4" />
              {t("hangUp")}
            </Button>
          </div>
        </div>
      )}
    </>
  );
}
