// ============================================================
// /api/forms - the CRM form builder's forms.
//
//   GET  - list this account's forms (any member).
//   POST - create a form from a name, category and definition (admin+).
//
// Rows go through the caller's RLS client; crm_forms policies (migration
// 063) mirror the role checks here.
// ============================================================

import { NextResponse } from "next/server";

import { getCurrentAccount, requireRole, toErrorResponse } from "@/lib/auth/account";
import { parseCategory, parseDefinitionShape, parseFormName } from "@/lib/forms/input";

const LIST_COLUMNS =
  "id, name, category, meta_flow_id, meta_status, has_unpublished_changes, published_at, updated_at";

export async function GET() {
  try {
    const { supabase, accountId } = await getCurrentAccount();
    const { data, error } = await supabase
      .from("crm_forms")
      .select(LIST_COLUMNS)
      .eq("account_id", accountId)
      .order("updated_at", { ascending: false });
    if (error) {
      console.error("[forms] list failed:", error);
      return NextResponse.json({ error: "Could not load forms." }, { status: 500 });
    }
    return NextResponse.json({ forms: data ?? [] });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole("admin");
    const body = await request.json().catch(() => null);
    const name = parseFormName(body?.name);
    const category = parseCategory(body?.category) ?? "LEAD_GENERATION";
    const definition = parseDefinitionShape(body?.definition);
    if (!name) {
      return NextResponse.json({ error: "Give the form a name (up to 60 characters)." }, { status: 400 });
    }
    if (!definition) return NextResponse.json({ error: "The form is invalid." }, { status: 400 });

    const { data, error } = await supabase
      .from("crm_forms")
      .insert({ account_id: accountId, name, category, definition, created_by: userId })
      .select("id")
      .single();
    if (error || !data) {
      console.error("[forms] create failed:", error);
      return NextResponse.json({ error: "Could not create the form." }, { status: 500 });
    }
    return NextResponse.json({ id: data.id }, { status: 201 });
  } catch (err) {
    return toErrorResponse(err);
  }
}
