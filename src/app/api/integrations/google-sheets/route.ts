// ============================================================
// /api/integrations/google-sheets - connect Google Sheets (admin+).
//
//   GET    - connected sheets (key hidden); ?script=<id> returns the
//            current Apps Script for that sheet, with its own key, so an
//            older copy can be replaced without reconnecting
//   POST   - { url, key, events } connect a deployed Apps Script web
//            app; then sends a test row and reports whether it arrived
//   PATCH  - { id } send another test row
//            { id, addEvents } also send these events to the sheet
//   DELETE - { id } disconnect
//
// A connection is a row in webhook_endpoints whose URL is the web app
// plus `?key=…` (see src/lib/integrations/google-sheets.ts). Rows go
// through the caller's RLS client (webhook_endpoints policies are
// admin-only for writes, migration 028).
// ============================================================

import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import {
  SHEET_EVENTS,
  buildAppsScript,
  deliveryUrl,
  isSheetKey,
  keyFromDeliveryUrl,
  maskedSheetUrl,
  parseWebAppUrl,
} from "@/lib/integrations/google-sheets";
import { deliverTestEvent } from "@/lib/webhooks/deliver";
import { generateWebhookSecret } from "@/lib/webhooks/endpoints";
import { encrypt } from "@/lib/whatsapp/encryption";

const APPS_SCRIPT_PREFIX = "https://script.google.com/macros/s/";

const TEST_ROW = {
  contact_name: "Test contact",
  contact_phone: "+91 00000 00000",
  note: "Legalright CRM is connected to this sheet.",
};

function parseEvents(raw: unknown): string[] | null {
  if (!Array.isArray(raw)) return null;
  const events = [...new Set(raw.filter((e): e is string => (SHEET_EVENTS as readonly string[]).includes(e)))];
  return events.length > 0 && events.length === raw.length ? events : null;
}

export async function GET(request: Request) {
  try {
    const { supabase, accountId } = await requireRole("admin");
    const scriptFor = new URL(request.url).searchParams.get("script");
    if (scriptFor) {
      const { data: row } = await supabase
        .from("webhook_endpoints")
        .select("url")
        .eq("id", scriptFor)
        .eq("account_id", accountId)
        .like("url", `${APPS_SCRIPT_PREFIX}%`)
        .maybeSingle();
      const key = row ? keyFromDeliveryUrl(row.url) : null;
      if (!key) return NextResponse.json({ error: "Sheet not found." }, { status: 404 });
      return NextResponse.json({ script: buildAppsScript(key) });
    }
    const { data, error } = await supabase
      .from("webhook_endpoints")
      .select("id, url, events, is_active, last_delivery_at, failure_count, created_at")
      .eq("account_id", accountId)
      .like("url", `${APPS_SCRIPT_PREFIX}%`)
      .order("created_at", { ascending: false });
    if (error) throw new Error(error.message);
    return NextResponse.json({
      sheets: (data ?? []).map((r) => ({
        id: r.id,
        label: maskedSheetUrl(r.url),
        events: r.events ?? [],
        isActive: r.is_active,
        lastDeliveryAt: r.last_delivery_at,
        failureCount: r.failure_count ?? 0,
        createdAt: r.created_at,
      })),
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole("admin");
    const body = (await request.json().catch(() => null)) as
      | { url?: unknown; key?: unknown; events?: unknown }
      | null;
    const webApp = parseWebAppUrl(body?.url);
    if (!webApp) {
      return NextResponse.json(
        { error: "Paste the Web app URL from Apps Script. It looks like https://script.google.com/macros/s/…/exec" },
        { status: 400 },
      );
    }
    if (!isSheetKey(body?.key)) {
      return NextResponse.json({ error: "Copy the script again from this page and redeploy it." }, { status: 400 });
    }
    const events = parseEvents(body?.events);
    if (!events) return NextResponse.json({ error: "Choose what to send to the sheet." }, { status: 400 });

    const { data, error } = await supabase
      .from("webhook_endpoints")
      .insert({
        account_id: accountId,
        created_by: userId,
        url: deliveryUrl(webApp, body!.key as string),
        secret: encrypt(generateWebhookSecret()),
        events,
      })
      .select("id")
      .single();
    if (error || !data) {
      console.error("[google-sheets] connect failed:", error);
      return NextResponse.json({ error: "Could not connect the sheet." }, { status: 500 });
    }

    const delivered = await deliverTestEvent(supabase, accountId, data.id, TEST_ROW);
    return NextResponse.json({ id: data.id, testDelivered: delivered }, { status: 201 });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function PATCH(request: Request) {
  try {
    const { supabase, accountId } = await requireRole("admin");
    const body = (await request.json().catch(() => null)) as { id?: unknown; addEvents?: unknown } | null;
    if (typeof body?.id !== "string") return NextResponse.json({ error: "Missing id." }, { status: 400 });
    if (body.addEvents !== undefined) {
      const add = parseEvents(body.addEvents);
      if (!add) return NextResponse.json({ error: "Unknown event." }, { status: 400 });
      const { data: row } = await supabase
        .from("webhook_endpoints")
        .select("events")
        .eq("id", body.id)
        .eq("account_id", accountId)
        .like("url", `${APPS_SCRIPT_PREFIX}%`)
        .maybeSingle();
      if (!row) return NextResponse.json({ error: "Sheet not found." }, { status: 404 });
      const events = [...new Set([...((row.events as string[] | null) ?? []), ...add])];
      const { error } = await supabase
        .from("webhook_endpoints")
        .update({ events })
        .eq("id", body.id)
        .eq("account_id", accountId);
      if (error) throw new Error(error.message);
      return NextResponse.json({ events });
    }
    // Re-enable a connection that was switched off after repeated errors,
    // then try a test row.
    await supabase
      .from("webhook_endpoints")
      .update({ is_active: true })
      .eq("id", body.id)
      .eq("account_id", accountId)
      .like("url", `${APPS_SCRIPT_PREFIX}%`);
    const delivered = await deliverTestEvent(supabase, accountId, body.id, TEST_ROW);
    return NextResponse.json({ testDelivered: delivered });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function DELETE(request: Request) {
  try {
    const { supabase, accountId } = await requireRole("admin");
    const body = (await request.json().catch(() => null)) as { id?: unknown } | null;
    if (typeof body?.id !== "string") return NextResponse.json({ error: "Missing id." }, { status: 400 });
    const { error } = await supabase
      .from("webhook_endpoints")
      .delete()
      .eq("id", body.id)
      .eq("account_id", accountId)
      .like("url", `${APPS_SCRIPT_PREFIX}%`);
    if (error) throw new Error(error.message);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
