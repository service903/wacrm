// Browser-side helpers for WhatsApp calls (WebRTC). No server imports.

export interface CallRow {
  id: string;
  wa_call_id: string;
  direction: "inbound" | "outbound";
  status: "ringing" | "answering" | "in_progress" | "completed" | "missed" | "rejected" | "failed";
  contact_id: string | null;
  conversation_id: string | null;
  contact_label: string | null;
  sdp_offer: string | null;
  sdp_answer: string | null;
  answered_by: string | null;
  created_by: string | null;
  started_at: string | null;
  ended_at: string | null;
  duration_seconds: number | null;
  created_at: string;
}

export const FINAL_CALL_STATUSES: ReadonlySet<CallRow["status"]> = new Set([
  "completed",
  "missed",
  "rejected",
  "failed",
]);

/** A customer call still worth ringing for (Meta gives up after ~60s). */
export function isFreshIncoming(row: Pick<CallRow, "direction" | "status" | "created_at">, now = Date.now()): boolean {
  return row.direction === "inbound" && row.status === "ringing" && now - Date.parse(row.created_at) < 75_000;
}

const START_EVENT = "lrcrm:start-call";

/** Ask the call manager to call a chat's customer. */
export function requestCall(conversationId: string, label: string): void {
  window.dispatchEvent(new CustomEvent(START_EVENT, { detail: { conversationId, label } }));
}

export function onCallRequest(handler: (d: { conversationId: string; label: string }) => void): () => void {
  const listener = (e: Event) => handler((e as CustomEvent).detail);
  window.addEventListener(START_EVENT, listener);
  return () => window.removeEventListener(START_EVENT, listener);
}

export function createPeer(): RTCPeerConnection {
  return new RTCPeerConnection({
    iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
    bundlePolicy: "max-bundle",
  });
}

export async function getMicrophone(): Promise<MediaStream> {
  return navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  });
}

/**
 * Meta takes the whole SDP in one go (no trickle), so wait until the
 * browser has gathered its candidates - or a short timeout.
 */
export function waitForIceGathering(pc: RTCPeerConnection, timeoutMs = 2500): Promise<void> {
  if (pc.iceGatheringState === "complete") return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      pc.removeEventListener("icegatheringstatechange", check);
      clearTimeout(timer);
      resolve();
    };
    const check = () => {
      if (pc.iceGatheringState === "complete") done();
    };
    const timer = setTimeout(done, timeoutMs);
    pc.addEventListener("icegatheringstatechange", check);
  });
}

/** A soft two-tone ring, repeated until stopped. */
export function startRingtone(): () => void {
  let ctx: AudioContext | null = null;
  try {
    ctx = new AudioContext();
  } catch {
    return () => undefined;
  }
  const audio = ctx;
  const ring = () => {
    const t0 = audio.currentTime;
    for (const [offset, freq] of [
      [0, 880],
      [0.25, 660],
      [0.6, 880],
      [0.85, 660],
    ] as const) {
      const osc = audio.createOscillator();
      const gain = audio.createGain();
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t0 + offset);
      gain.gain.exponentialRampToValueAtTime(0.12, t0 + offset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + offset + 0.22);
      osc.connect(gain).connect(audio.destination);
      osc.start(t0 + offset);
      osc.stop(t0 + offset + 0.25);
    }
  };
  ring();
  const timer = setInterval(ring, 2500);
  return () => {
    clearInterval(timer);
    void audio.close().catch(() => undefined);
  };
}

/** "0:07", "12:30". */
export function formatElapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
