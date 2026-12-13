import type { Metadata } from "next";

import { ProgressCard } from "@/components/school/progress-card";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { loadCard } from "@/lib/school/results";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Progress card",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

/** Public page at /card/<token>, opened from the parent's WhatsApp or email (migration 103). */
export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const data = await loadCard(supabaseAdmin(), token).catch(() => null);
  return <ProgressCard data={data} />;
}
