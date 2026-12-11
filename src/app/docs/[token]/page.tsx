import type { Metadata } from "next";

import { UploadPage } from "@/components/docs/upload-page";
import { loadUploadList, uploadPageData } from "@/lib/documents/upload-page";
import { supabaseAdmin } from "@/lib/flows/admin-client";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Upload documents",
  robots: { index: false, follow: false },
  // The link itself is the key: never pass it on to other sites.
  referrer: "no-referrer",
};

/** Public page at /docs/<token>, linked from document requests (migration 087). */
export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const db = supabaseAdmin();
  const list = await loadUploadList(db, token);
  return <UploadPage token={token} data={list ? await uploadPageData(db, list) : null} />;
}
