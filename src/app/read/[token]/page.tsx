import type { Metadata } from "next";

import { NewsReader } from "@/components/news/news-reader";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { loadNewsForReader } from "@/lib/news/news";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Update",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

/** Public page at /read/<token>, opened from a news update's button (migration 098). */
export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const data = await loadNewsForReader(supabaseAdmin(), token).catch(() => null);
  return <NewsReader data={data} />;
}
