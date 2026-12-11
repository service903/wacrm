import type { Metadata } from "next";

import { SignPage } from "@/components/sign/sign-page";
import { loadSignRequest, signPageData } from "@/lib/esign/esign";
import { supabaseAdmin } from "@/lib/flows/admin-client";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Review and sign",
  robots: { index: false, follow: false },
  // The link itself is the key: never pass it on to other sites.
  referrer: "no-referrer",
};

/** Public page at /sign/<token>, linked from signing requests (migration 089). */
export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const db = supabaseAdmin();
  const req = await loadSignRequest(db, token);
  return <SignPage token={token} data={req ? await signPageData(db, req) : null} />;
}
