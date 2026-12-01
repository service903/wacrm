/**
 * Click-to-WhatsApp ads: the `referral` object Meta attaches to the
 * first message a customer sends after tapping an ad or boosted post.
 *
 *   { source_url, source_id, source_type: "ad" | "post", headline, body,
 *     media_type, image_url | video_url | thumbnail_url, ctwa_clid }
 *
 * The webhook stores it (ad_referrals, migration 065) and tags the
 * contact "From ad", so leads can be filtered and counted per ad.
 */

import type { SupabaseClient } from "@supabase/supabase-js";

import { addContactTagIfAbsent } from "@/lib/contacts/tag-write";

/** Name of the tag every ad lead gets. */
export const AD_LEAD_TAG = "From ad";
const AD_LEAD_TAG_COLOR = "#f59e0b";

export interface AdReferral {
  sourceType: string | null;
  sourceId: string | null;
  sourceUrl: string | null;
  headline: string | null;
  body: string | null;
  mediaType: string | null;
  mediaUrl: string | null;
  ctwaClid: string | null;
}

function str(v: unknown, max: number): string | null {
  if (typeof v !== "string" && typeof v !== "number") return null;
  const s = String(v).trim();
  return s ? s.slice(0, max) : null;
}

/** Only http(s) links are kept. */
function url(v: unknown): string | null {
  const s = str(v, 2000);
  if (!s) return null;
  try {
    const u = new URL(s);
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : null;
  } catch {
    return null;
  }
}

/** Clean a webhook `referral`; null when it isn't one. */
export function parseReferral(raw: unknown): AdReferral | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const ref: AdReferral = {
    sourceType: str(r.source_type, 20),
    sourceId: str(r.source_id, 100),
    sourceUrl: url(r.source_url),
    headline: str(r.headline, 300),
    body: str(r.body, 2000),
    mediaType: str(r.media_type, 20),
    mediaUrl: url(r.image_url) ?? url(r.video_url) ?? url(r.thumbnail_url),
    ctwaClid: str(r.ctwa_clid, 500),
  };
  if (!ref.sourceId && !ref.sourceUrl && !ref.headline) return null;
  return ref;
}

/** Short human label for an ad, e.g. in a list or a webhook row. */
export function adLabel(ref: Pick<AdReferral, "headline" | "sourceId" | "sourceType">): string {
  if (ref.headline) return ref.headline;
  const kind = ref.sourceType === "post" ? "Post" : "Ad";
  return ref.sourceId ? `${kind} ${ref.sourceId}` : kind;
}

/** The account's "From ad" tag, created on first use. */
function ensureAdTag(db: SupabaseClient, accountId: string, ownerUserId: string): Promise<string | null> {
  return ensureNamedTag(db, { accountId, ownerUserId, name: AD_LEAD_TAG, color: AD_LEAD_TAG_COLOR });
}

/** An account tag by name (case-insensitive), created on first use. */
export async function ensureNamedTag(
  db: SupabaseClient,
  args: { accountId: string; ownerUserId: string; name: string; color: string },
): Promise<string | null> {
  const { accountId, ownerUserId, name: tagName, color } = args;
  const { data: existing } = await db
    .from("tags")
    .select("id")
    .eq("account_id", accountId)
    .ilike("name", tagName)
    .limit(1)
    .maybeSingle();
  if (existing?.id) return existing.id as string;

  const { data: created, error } = await db
    .from("tags")
    .insert({ account_id: accountId, user_id: ownerUserId, name: tagName, color })
    .select("id")
    .single();
  if (error || !created) {
    // A parallel insert may have won; read it back.
    const { data: again } = await db
      .from("tags")
      .select("id")
      .eq("account_id", accountId)
      .ilike("name", tagName)
      .limit(1)
      .maybeSingle();
    return (again?.id as string) ?? null;
  }
  return created.id as string;
}

/**
 * Store the referral and tag the contact. Never throws - the message is
 * already saved, and a failure here must not make Meta retry.
 */
export async function saveAdReferral(
  db: SupabaseClient,
  args: {
    accountId: string;
    contactId: string;
    conversationId: string;
    messageId: string;
    ownerUserId: string;
    referral: AdReferral;
  },
): Promise<void> {
  const { accountId, contactId, conversationId, messageId, ownerUserId, referral } = args;
  try {
    const { error } = await db.from("ad_referrals").insert({
      account_id: accountId,
      contact_id: contactId,
      conversation_id: conversationId,
      message_id: messageId,
      source_type: referral.sourceType,
      source_id: referral.sourceId,
      source_url: referral.sourceUrl,
      headline: referral.headline,
      body: referral.body,
      media_type: referral.mediaType,
      media_url: referral.mediaUrl,
      ctwa_clid: referral.ctwaClid,
    });
    if (error) console.error("[ads] saving referral failed:", error);

    const tagId = await ensureAdTag(db, accountId, ownerUserId);
    if (tagId) await addContactTagIfAbsent(db, { accountId, contactId, tagId });
  } catch (err) {
    console.error("[ads] referral handling failed:", err);
  }
}
