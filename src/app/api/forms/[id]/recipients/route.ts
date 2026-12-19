// ============================================================
// POST /api/forms/[id]/recipients - before sending a form from the Forms
// page: for the ticked contacts, who can get it now as a free chat
// message (wrote to us in the last 24 hours) and who needs a template,
// plus the approved templates that open this form.
//
// Body: { contact_ids: string[] } (at most FORM_SEND_MAX).
// Sending itself goes through POST /api/whatsapp/send, one contact at a
// time, so every message lands in that contact's chat as usual.
// ============================================================

import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from "@/lib/rate-limit";
import { FORM_SEND_MAX, formTemplates, windowOpen } from "@/lib/forms/send-audience";
import type { MessageTemplate } from "@/types";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    const { supabase, accountId, userId } = await requireRole("agent");

    const limit = checkRateLimit(`form-recipients:${userId}`, RATE_LIMITS.whatsappAdmin);
    if (!limit.success) return rateLimitResponse(limit);

    const body = (await request.json().catch(() => null)) as { contact_ids?: unknown } | null;
    const ids = Array.isArray(body?.contact_ids)
      ? [...new Set(body!.contact_ids.filter((x): x is string => typeof x === "string"))]
      : [];
    if (ids.length === 0) return NextResponse.json({ error: "Tick at least one contact." }, { status: 400 });
    if (ids.length > FORM_SEND_MAX) {
      return NextResponse.json(
        { error: `At most ${FORM_SEND_MAX} contacts at a time. Use Broadcasts for bigger lists.` },
        { status: 400 },
      );
    }

    const { data: form } = await supabase
      .from("crm_forms")
      .select("id, name, meta_flow_id, flow_ids, meta_status")
      .eq("id", id)
      .eq("account_id", accountId)
      .maybeSingle();
    if (!form) return NextResponse.json({ error: "Form not found." }, { status: 404 });
    if (!form.meta_flow_id) {
      return NextResponse.json({ error: "Publish this form first." }, { status: 400 });
    }
    const flowIds = [
      ...new Set([form.meta_flow_id as string, ...(((form.flow_ids as string[] | null) ?? []))]),
    ];

    const [contactsRes, convRes, templatesRes] = await Promise.all([
      supabase
        .from("contacts")
        .select("id, name, phone, email, whatsapp_phone")
        .eq("account_id", accountId)
        .in("id", ids),
      supabase
        .from("conversations")
        .select("contact_id, last_inbound_at")
        .eq("account_id", accountId)
        .in("contact_id", ids),
      supabase
        .from("message_templates")
        .select("name, language, body_text, buttons, header_type, header_content, sample_values, status")
        .eq("account_id", accountId)
        .eq("status", "APPROVED"),
    ]);
    if (contactsRes.error) throw contactsRes.error;

    const lastInbound = new Map<string, string>();
    for (const c of (convRes.data ?? []) as { contact_id: string; last_inbound_at: string | null }[]) {
      if (!c.last_inbound_at) continue;
      const prev = lastInbound.get(c.contact_id);
      if (!prev || prev < c.last_inbound_at) lastInbound.set(c.contact_id, c.last_inbound_at);
    }

    const now = Date.now();
    const recipients = ((contactsRes.data ?? []) as { id: string; name: string | null; phone: string | null; email: string | null; whatsapp_phone: string | null }[])
      .filter((c) => !!(c.whatsapp_phone || c.phone))
      .map((c) => ({
        id: c.id,
        name: c.name,
        phone: c.whatsapp_phone || c.phone,
        email: c.email,
        windowOpen: windowOpen(lastInbound.get(c.id), now),
      }));

    return NextResponse.json({
      recipients,
      noPhone: ids.length - recipients.length,
      templates: formTemplates((templatesRes.data ?? []) as MessageTemplate[], flowIds),
      flowId: form.meta_flow_id,
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
