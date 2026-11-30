/**
 * Browser side of Web Push (phone notifications that arrive while the
 * app is closed). Pairs with public/sw.js and /api/push/subscription.
 *
 * Everything here is best-effort and SSR-guarded: when push isn't
 * available (old browser, iPhone Safari outside the installed app, or
 * the server has no VAPID keys) the in-tab notifications keep working.
 */

/** localStorage flag: this device has an active push subscription. */
export const PUSH_ACTIVE_STORAGE_KEY = "wacrm:push-active";

const SW_URL = "/sw.js";
const API_URL = "/api/push/subscription";

export function isPushSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

/** True on iPhone / iPad when the CRM is NOT running as the installed app. */
export function isIosBrowserTab(): boolean {
  if (typeof window === "undefined") return false;
  const ua = navigator.userAgent;
  const isIos =
    /iPad|iPhone|iPod/.test(ua) ||
    // iPadOS reports itself as a Mac with touch.
    (ua.includes("Macintosh") && navigator.maxTouchPoints > 1);
  if (!isIos) return false;
  const standalone =
    window.matchMedia?.("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return !standalone;
}

export function readPushActive(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(PUSH_ACTIVE_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function writePushActive(active: boolean): void {
  try {
    if (active) window.localStorage.setItem(PUSH_ACTIVE_STORAGE_KEY, "1");
    else window.localStorage.removeItem(PUSH_ACTIVE_STORAGE_KEY);
  } catch {
    // Best-effort.
  }
}

export async function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === "undefined" || !("serviceWorker" in navigator)) return null;
  try {
    return await navigator.serviceWorker.register(SW_URL, { scope: "/" });
  } catch (err) {
    console.error("[push] service worker registration failed:", err);
    return null;
  }
}

/** VAPID public keys are URL-safe base64; PushManager wants raw bytes. */
export function urlBase64ToUint8Array(base64Url: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64Url.length % 4)) % 4);
  const base64 = (base64Url + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

export type EnablePushResult = "enabled" | "unsupported" | "not_configured" | "failed";

/**
 * Subscribe this device and register it with the server. Call only
 * after notification permission is granted.
 */
export async function enablePush(): Promise<EnablePushResult> {
  if (!isPushSupported()) return "unsupported";
  try {
    const keyRes = await fetch(API_URL, { cache: "no-store" });
    if (!keyRes.ok) return "failed";
    const { publicKey } = (await keyRes.json()) as { publicKey: string | null };
    if (!publicKey) return "not_configured";

    const reg = await registerServiceWorker();
    if (!reg) return "failed";
    await navigator.serviceWorker.ready;

    let sub = await reg.pushManager.getSubscription();
    if (sub) {
      // A subscription made with a different (old) key can't receive
      // our pushes; replace it.
      const current = sub.options.applicationServerKey;
      const wanted = urlBase64ToUint8Array(publicKey);
      const same =
        current &&
        new Uint8Array(current).length === wanted.length &&
        new Uint8Array(current).every((b, i) => b === wanted[i]);
      if (!same) {
        await sub.unsubscribe();
        sub = null;
      }
    }
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      });
    }

    const saveRes = await fetch(API_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(sub.toJSON()),
    });
    if (!saveRes.ok) return "failed";
    writePushActive(true);
    return "enabled";
  } catch (err) {
    console.error("[push] enabling failed:", err);
    return "failed";
  }
}

/** Unsubscribe this device and forget it on the server. */
export async function disablePush(): Promise<void> {
  writePushActive(false);
  if (!isPushSupported()) return;
  try {
    const reg = await navigator.serviceWorker.getRegistration("/");
    const sub = await reg?.pushManager.getSubscription();
    if (!sub) return;
    await fetch(API_URL, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ endpoint: sub.endpoint }),
    }).catch(() => undefined);
    await sub.unsubscribe();
  } catch (err) {
    console.error("[push] disabling failed:", err);
  }
}
