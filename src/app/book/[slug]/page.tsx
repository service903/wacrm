import type { Metadata } from "next";

import { BookingPage } from "@/components/appointments/booking-page";

export const metadata: Metadata = {
  title: "Book a meeting",
  robots: { index: false, follow: false },
};

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return <BookingPage slug={slug} />;
}
