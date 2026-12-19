// ============================================================
// POST /api/forms/[id]/publish - send the saved form to Meta and publish
// it, so it appears in the inbox "Send form" list (admin+).
//
// Returns { ok, errors } - `errors` are readable problems (ours or
// Meta's validation) to show next to the Publish button. The outcome is
// stored on the row either way, so a half-done publish (Flow created but
// rejected) is retried against the same Flow next time.
// ============================================================

import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from "@/lib/rate-limit";
import { getWabaContext, publishForm, type FormRow } from "@/lib/forms/publish";
import { loadFormImage } from "@/lib/forms/banner";
import { supabaseAdmin } from "@/lib/flows/admin-client";

export async function POST(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    const { supabase, accountId, userId } = await requireRole("admin");

    const limit = checkRateLimit(`forms-publish:${userId}`, RATE_LIMITS.whatsappAdmin);
    if (!limit.success) return rateLimitResponse(limit);

    const { data: form } = await supabase
      .from("crm_forms")
      .select("id, name, category, definition, meta_flow_id, flow_ids, meta_status")
      .eq("id", id)
      .eq("account_id", accountId)
      .maybeSingle();
    if (!form) return NextResponse.json({ error: "Form not found." }, { status: 404 });

    const waba = await getWabaContext(accountId);
    if (!waba.ok) return NextResponse.json({ ok: false, errors: [waba.error] }, { status: 400 });

    const image = await loadFormImage(supabaseAdmin(), accountId).catch(() => null);
    const outcome = await publishForm(form as FormRow, waba.ctx, image);

    const { error } = await supabase
      .from("crm_forms")
      .update({
        meta_flow_id: outcome.metaFlowId,
        flow_ids: outcome.flowIds,
        meta_status: outcome.metaStatus,
        last_errors: outcome.ok ? null : outcome.errors,
        ...(outcome.ok
          ? { has_unpublished_changes: false, published_at: new Date().toISOString(), updated_at: new Date().toISOString() }
          : {}),
      })
      .eq("id", id)
      .eq("account_id", accountId);
    if (error) console.error("[forms] saving publish outcome failed:", error);

    return NextResponse.json({ ok: outcome.ok, errors: outcome.errors, status: outcome.metaStatus });
  } catch (err) {
    return toErrorResponse(err);
  }
}
