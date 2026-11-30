// ============================================================
// /api/push/subscription — phone (Web Push) notifications.
//
//   GET    — the VAPID public key browsers need to subscribe, or
//            { publicKey: null } when push isn't configured.
//   POST   — save this device's push subscription for the caller.
//   DELETE — remove this device's subscription (body: { endpoint }).
//
// Authenticated with the normal cookie session. Writes go through the
// service role because a device's endpoint is unique: when a second
// person signs in on the same phone, the row has to move to them,
// which the first person's RLS-scoped row would otherwise block.
// The caller's identity and account come from the session, never the
// body.
// ============================================================

import { NextResponse } from "next/server";

import { getCurrentAccount, toErrorResponse } from "@/lib/auth/account";
import { supabaseServiceRole } from "@/lib/supabase/admin";
import { getVapidConfig, parsePushSubscription } from "@/lib/notifications/web-push";

export async function GET() {
  try {
    await getCurrentAccount();
    return NextResponse.json({ publicKey: getVapidConfig()?.publicKey ?? null });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await getCurrentAccount();
    if (!getVapidConfig()) {
      return NextResponse.json(
        { error: "Phone notifications are not set up on this server." },
        { status: 503 },
      );
    }

    const body = await request.json().catch(() => null);
    const sub = parsePushSubscription(body);
    if (!sub) {
      return NextResponse.json({ error: "Invalid push subscription." }, { status: 400 });
    }

    const userAgent = request.headers.get("user-agent")?.slice(0, 300) ?? null;
    const { error } = await supabaseServiceRole()
      .from("push_subscriptions")
      .upsert(
        {
          user_id: ctx.userId,
          account_id: ctx.accountId,
          endpoint: sub.endpoint,
          p256dh: sub.p256dh,
          auth: sub.auth,
          user_agent: userAgent,
        },
        { onConflict: "endpoint" },
      );
    if (error) {
      console.error("[push/subscription] save failed:", error);
      return NextResponse.json({ error: "Could not save subscription." }, { status: 500 });
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function DELETE(request: Request) {
  try {
    const ctx = await getCurrentAccount();
    const body = (await request.json().catch(() => null)) as { endpoint?: unknown } | null;
    const endpoint = typeof body?.endpoint === "string" ? body.endpoint : null;
    if (!endpoint) {
      return NextResponse.json({ error: "Missing endpoint." }, { status: 400 });
    }
    const { error } = await supabaseServiceRole()
      .from("push_subscriptions")
      .delete()
      .eq("endpoint", endpoint)
      .eq("user_id", ctx.userId);
    if (error) {
      console.error("[push/subscription] delete failed:", error);
      return NextResponse.json({ error: "Could not remove subscription." }, { status: 500 });
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
