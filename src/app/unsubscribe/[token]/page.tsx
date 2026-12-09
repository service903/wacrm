import type { Metadata } from "next";

import { UnsubscribePage } from "@/components/email-marketing/unsubscribe-page";
import { businessNameFor, recipientForToken } from "@/lib/email/campaigns";
import { supabaseAdmin } from "@/lib/flows/admin-client";

export const metadata: Metadata = {
  title: "Unsubscribe",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

/** Masks the address on screen: pa****@gmail.com. */
function mask(email: string): string {
  const [local, domain] = email.split("@");
  if (!domain) return email;
  return `${local.slice(0, 2)}${"*".repeat(Math.max(2, local.length - 2))}@${domain}`;
}

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const decoded = decodeURIComponent(token);
  if (decoded === "test") {
    return <UnsubscribePage token={decoded} business="" email="" state="test" />;
  }
  const db = supabaseAdmin();
  const recipient = await recipientForToken(db, decoded).catch(() => null);
  if (!recipient) return <UnsubscribePage token={decoded} business="" email="" state="invalid" />;

  const business = await businessNameFor(db, recipient.account_id);
  const { data: already } = await db
    .from("email_unsubscribes")
    .select("email")
    .eq("account_id", recipient.account_id)
    .eq("email", recipient.email)
    .maybeSingle();

  return (
    <UnsubscribePage
      token={decoded}
      business={business}
      email={mask(recipient.email)}
      state={already ? "done" : "ask"}
    />
  );
}
