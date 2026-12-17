// ============================================================
// /api/forms/[id]
//
//   GET    - one form with its definition (any member).
//   PATCH  - save name / category / definition (admin+). Marks the form
//            as having unpublished changes; nothing goes to Meta until
//            Publish.
//   DELETE - delete the form (admin+). Its Meta Flow is deleted if it is
//            a draft, or retired if it was published (Meta never deletes
//            published Flows). Past answers stay in form_responses.
// ============================================================

import { NextResponse } from "next/server";

import { getCurrentAccount, requireRole, toErrorResponse } from "@/lib/auth/account";
import { parseCategory, parseDefinitionShape, parseFormName } from "@/lib/forms/input";
import { getWabaContext, retireFormOnMeta, type FormRow } from "@/lib/forms/publish";

const COLUMNS =
  "id, name, category, definition, meta_flow_id, flow_ids, meta_status, has_unpublished_changes, last_errors, published_at, updated_at";

type Ctx = { params: Promise<{ id: string }> };

/** True when two definitions differ at most in thankYouMessage. */
function sameExceptThankYou(a: unknown, b: unknown): boolean {
  const strip = (d: unknown) => {
    if (!d || typeof d !== "object") return JSON.stringify(d);
    const { thankYouMessage: _drop, ...rest } = d as Record<string, unknown>;
    void _drop;
    return JSON.stringify(rest);
  };
  return strip(a) === strip(b);
}

export async function GET(_request: Request, context: Ctx) {
  try {
    const { id } = await context.params;
    const { supabase, accountId } = await getCurrentAccount();
    const { data, error } = await supabase
      .from("crm_forms")
      .select(COLUMNS)
      .eq("id", id)
      .eq("account_id", accountId)
      .maybeSingle();
    if (error || !data) return NextResponse.json({ error: "Form not found." }, { status: 404 });
    return NextResponse.json({ form: data });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function PATCH(request: Request, context: Ctx) {
  try {
    const { id } = await context.params;
    const { supabase, accountId } = await requireRole("admin");
    const body = await request.json().catch(() => null);

    const update: Record<string, unknown> = {
      has_unpublished_changes: true,
      updated_at: new Date().toISOString(),
    };
    if (body?.name !== undefined) {
      const name = parseFormName(body.name);
      if (!name) {
        return NextResponse.json({ error: "Give the form a name (up to 60 characters)." }, { status: 400 });
      }
      update.name = name;
    }
    if (body?.category !== undefined) {
      const category = parseCategory(body.category);
      if (!category) return NextResponse.json({ error: "Unknown category." }, { status: 400 });
      update.category = category;
    }
    if (body?.definition !== undefined) {
      const definition = parseDefinitionShape(body.definition);
      if (!definition) return NextResponse.json({ error: "The form is invalid." }, { status: 400 });
      update.definition = definition;
      // The message after submission is sent by the CRM, not the Meta
      // Flow: changing only that text needs no republish.
      if (body?.name === undefined && body?.category === undefined) {
        const { data: current } = await supabase
          .from("crm_forms")
          .select("definition")
          .eq("id", id)
          .eq("account_id", accountId)
          .maybeSingle();
        if (current?.definition && sameExceptThankYou(current.definition, definition)) {
          delete update.has_unpublished_changes;
        }
      }
    }

    const { data, error } = await supabase
      .from("crm_forms")
      .update(update)
      .eq("id", id)
      .eq("account_id", accountId)
      .select("id")
      .maybeSingle();
    if (error) {
      console.error("[forms] save failed:", error);
      return NextResponse.json({ error: "Could not save the form." }, { status: 500 });
    }
    if (!data) return NextResponse.json({ error: "Form not found." }, { status: 404 });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function DELETE(_request: Request, context: Ctx) {
  try {
    const { id } = await context.params;
    const { supabase, accountId } = await requireRole("admin");
    const { data: form } = await supabase
      .from("crm_forms")
      .select("id, name, category, definition, meta_flow_id, flow_ids, meta_status")
      .eq("id", id)
      .eq("account_id", accountId)
      .maybeSingle();
    if (!form) return NextResponse.json({ error: "Form not found." }, { status: 404 });

    if (form.meta_flow_id) {
      const waba = await getWabaContext(accountId);
      if (waba.ok) await retireFormOnMeta(form as FormRow, waba.ctx);
    }

    const { error } = await supabase.from("crm_forms").delete().eq("id", id).eq("account_id", accountId);
    if (error) {
      console.error("[forms] delete failed:", error);
      return NextResponse.json({ error: "Could not delete the form." }, { status: 500 });
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
