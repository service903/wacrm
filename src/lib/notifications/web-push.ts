import webpush from "web-push";
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  buildNotificationContent,
  conversationHref,
  pickContactDisplayName,
  type NotifiableMessage,
} from "@/lib/notifications/browser-notify";

/**
 * Web Push for the installable app (phone notifications that arrive
 * even when the CRM is closed).
 *
 * Needs three server env vars, generated once with
 * `npx web-push generate-vapid-keys`:
 *   VAPID_PUBLIC_KEY   - also handed to browsers when they subscribe
 *   VAPID_PRIVATE_KEY  - secret; signs every push
 *   VAPID_SUBJECT      - contact for push services, e.g. https://crm.example.com
 * Without them push is simply off and the rest of the CRM is unaffected.
 */

export interface VapidConfig {
  publicKey: string;
  privateKey: string;
  subject: string;
}

export function getVapidConfig(): VapidConfig | null {
  const publicKey = process.env.VAPID_PUBLIC_KEY?.trim();
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim();
  const subject =
    process.env.VAPID_SUBJECT?.trim() || process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (!publicKey || !privateKey || !subject) return null;
  return { publicKey, privateKey, subject };
}

/** Max subscription fields we accept from a browser. */
const MAX_ENDPOINT_LEN = 2048;
const MAX_KEY_LEN = 256;

export interface PushSubscriptionInput {
  endpoint: string;
  p256dh: string;
  auth: string;
}

/**
 * Validate the JSON a browser's `PushSubscription.toJSON()` produced.
 * Returns null when anything is missing or malformed. The endpoint must
 * be https - every real push service is, and it stops the server being
 * pointed at an internal address.
 */
export function parsePushSubscription(raw: unknown): PushSubscriptionInput | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  const endpoint = obj.endpoint;
  const p256dh = obj.keys?.p256dh;
  const auth = obj.keys?.auth;
  if (typeof endpoint !== "string" || typeof p256dh !== "string" || typeof auth !== "string") {
    return null;
  }
  if (!endpoint || endpoint.length > MAX_ENDPOINT_LEN) return null;
  if (!p256dh || p256dh.length > MAX_KEY_LEN || !auth || auth.length > MAX_KEY_LEN) {
    return null;
  }
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  return { endpoint, p256dh, auth };
}

/** The JSON the service worker (public/sw.js) reads from each push. */
export interface PushPayload {
  title: string;
  body: string;
  url: string;
  conversationId: string;
  /** Chats with unread messages, for the number on the app icon. */
  unread?: number;
}

export function buildInboundPushPayload(
  msg: NotifiableMessage,
  contact: Parameters<typeof pickContactDisplayName>[0],
): PushPayload {
  const { title, body } = buildNotificationContent(msg, pickContactDisplayName(contact));
  return {
    title,
    body,
    url: conversationHref(msg.conversation_id),
    conversationId: msg.conversation_id,
  };
}

interface SubscriptionRow {
  id: string;
  user_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

/**
 * Push a new customer message to the phones of the people who should
 * see it: the assigned agent if the conversation has one, otherwise
 * every member of the account.
 */
export async function sendInboundMessagePush(
  supabase: SupabaseClient,
  args: {
    accountId: string;
    assignedAgentId?: string | null;
    message: NotifiableMessage;
    contact: Parameters<typeof pickContactDisplayName>[0];
  },
): Promise<void> {
  await sendPushToAccount(supabase, {
    accountId: args.accountId,
    userId: args.assignedAgentId,
    payload: {
      ...buildInboundPushPayload(args.message, args.contact),
      unread: await unreadChatsWith(supabase, args.accountId, args.message.conversation_id),
    },
  });
}

/** Unread chats, counting this one. Undefined when it can't be read. */
async function unreadChatsWith(
  supabase: SupabaseClient,
  accountId: string,
  conversationId: string,
): Promise<number | undefined> {
  try {
    const { count, error } = await supabase
      .from("conversations")
      .select("id", { count: "exact", head: true })
      .eq("account_id", accountId)
      .gt("unread_count", 0)
      .neq("id", conversationId);
    return error || count === null ? undefined : count + 1;
  } catch {
    return undefined;
  }
}

/**
 * Push a notification to an account's devices (one member's when
 * `userId` is set). Only devices whose owner is still a member of the
 * account receive it.
 *
 * Never throws - a failed push must not disturb webhook processing.
 * Subscriptions the push service reports as gone (404 / 410) are
 * deleted so they aren't retried forever.
 */
export async function sendPushToAccount(
  supabase: SupabaseClient,
  args: {
    accountId: string;
    userId?: string | null;
    payload: PushPayload;
    /** Seconds the push service may hold it. Default one day. */
    ttl?: number;
  },
): Promise<void> {
  try {
    const vapid = getVapidConfig();
    if (!vapid) return;

    let query = supabase
      .from("push_subscriptions")
      .select("id, user_id, endpoint, p256dh, auth")
      .eq("account_id", args.accountId);
    if (args.userId) query = query.eq("user_id", args.userId);
    const { data: subs, error } = await query;
    if (error) {
      console.error("[web-push] loading subscriptions failed:", error);
      return;
    }
    if (!subs || subs.length === 0) return;

    // Drop devices of people who have since left the account.
    const userIds = [...new Set((subs as SubscriptionRow[]).map((s) => s.user_id))];
    const { data: members, error: membersError } = await supabase
      .from("profiles")
      .select("user_id")
      .eq("account_id", args.accountId)
      .in("user_id", userIds);
    if (membersError) {
      console.error("[web-push] loading members failed:", membersError);
      return;
    }
    const memberIds = new Set((members ?? []).map((m: { user_id: string }) => m.user_id));
    const targets = (subs as SubscriptionRow[]).filter((s) => memberIds.has(s.user_id));
    if (targets.length === 0) return;

    const payload = JSON.stringify(args.payload);
    const options: webpush.RequestOptions = {
      vapidDetails: vapid,
      // A chat alert older than a day is noise.
      TTL: args.ttl ?? 60 * 60 * 24,
      urgency: "high",
      timeout: 5000,
    };

    const results = await Promise.allSettled(
      targets.map((s) =>
        webpush.sendNotification(
          { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
          payload,
          options,
        ),
      ),
    );

    const gone: string[] = [];
    const delivered: string[] = [];
    results.forEach((r, i) => {
      if (r.status === "fulfilled") {
        delivered.push(targets[i].id);
        return;
      }
      const status = (r.reason as { statusCode?: number } | undefined)?.statusCode;
      if (status === 404 || status === 410) {
        gone.push(targets[i].id);
      } else {
        console.error("[web-push] send failed:", status ?? r.reason);
      }
    });

    if (gone.length > 0) {
      await supabase.from("push_subscriptions").delete().in("id", gone);
    }
    if (delivered.length > 0) {
      await supabase
        .from("push_subscriptions")
        .update({ last_success_at: new Date().toISOString() })
        .in("id", delivered);
    }
  } catch (err) {
    console.error("[web-push] unexpected failure:", err);
  }
}
