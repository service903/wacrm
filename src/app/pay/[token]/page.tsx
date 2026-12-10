import type { Metadata } from "next";
import QRCode from "qrcode";

import { PayPage } from "@/components/pay/pay-page";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { loadPayInvoice, payPageData } from "@/lib/invoices/pay-page";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Pay invoice",
  robots: { index: false, follow: false },
  // The link itself is the key: never pass it on to other sites.
  referrer: "no-referrer",
};

/** Public page at /pay/<token>, linked from payment reminders (migration 085). */
export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const db = supabaseAdmin();
  const inv = await loadPayInvoice(db, token);
  if (!inv) return <PayPage token={token} data={null} qr={null} />;
  const data = await payPageData(db, inv);
  const qr = data.upiLink
    ? await QRCode.toDataURL(data.upiLink, { width: 440, margin: 1, errorCorrectionLevel: "M" }).catch(() => null)
    : null;
  return <PayPage token={token} data={data} qr={qr} />;
}
