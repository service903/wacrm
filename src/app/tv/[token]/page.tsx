import type { Metadata } from "next";

import { TvBoard } from "@/components/clinic/tv-board";

export const metadata: Metadata = {
  title: "Now serving",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function TvPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <TvBoard token={token} />;
}
