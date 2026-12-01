/** Group ad referrals into per-ad totals for the "Ad leads" page. Pure. */

import { adLabel } from "./referral";

export interface AdReferralRow {
  id: string;
  contact_id: string;
  conversation_id: string | null;
  source_type: string | null;
  source_id: string | null;
  source_url: string | null;
  headline: string | null;
  created_at: string;
  contact: { name: string | null; phone: string | null } | null;
}

export interface AdSummary {
  key: string;
  label: string;
  sourceType: string | null;
  sourceId: string | null;
  sourceUrl: string | null;
  /** Distinct customers who messaged from this ad. */
  leads: number;
  /** Messages that carried this ad (a customer can tap it twice). */
  clicks: number;
  lastAt: string;
}

export interface RecentAdLead {
  id: string;
  contactId: string;
  conversationId: string | null;
  name: string | null;
  phone: string | null;
  ad: string;
  at: string;
}

export function summarizeAdLeads(rows: AdReferralRow[], recentLimit = 50) {
  const byAd = new Map<string, AdSummary & { contacts: Set<string> }>();
  for (const r of rows) {
    const key = r.source_id || r.source_url || r.headline || "unknown";
    let s = byAd.get(key);
    if (!s) {
      s = {
        key,
        label: adLabel({ headline: r.headline, sourceId: r.source_id, sourceType: r.source_type }),
        sourceType: r.source_type,
        sourceId: r.source_id,
        sourceUrl: r.source_url,
        leads: 0,
        clicks: 0,
        lastAt: r.created_at,
        contacts: new Set(),
      };
      byAd.set(key, s);
    }
    s.clicks++;
    s.contacts.add(r.contact_id);
    if (r.created_at > s.lastAt) s.lastAt = r.created_at;
    // Prefer the newest non-empty headline as the label.
    if (r.headline && s.label !== r.headline && r.created_at >= s.lastAt) s.label = r.headline;
  }

  const ads: AdSummary[] = [...byAd.values()]
    .map(({ contacts, ...s }) => ({ ...s, leads: contacts.size }))
    .sort((a, b) => b.leads - a.leads || b.lastAt.localeCompare(a.lastAt));

  const recent: RecentAdLead[] = rows.slice(0, recentLimit).map((r) => ({
    id: r.id,
    contactId: r.contact_id,
    conversationId: r.conversation_id,
    name: r.contact?.name ?? null,
    phone: r.contact?.phone ?? null,
    ad: adLabel({ headline: r.headline, sourceId: r.source_id, sourceType: r.source_type }),
    at: r.created_at,
  }));

  const totalLeads = new Set(rows.map((r) => r.contact_id)).size;
  return { totalLeads, ads, recent };
}
