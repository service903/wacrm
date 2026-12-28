import type { Metadata } from "next";

import { WebForm } from "@/components/forms/web-form";

export const metadata: Metadata = {
  title: "Form",
  robots: { index: false, follow: false },
};

export default async function WebFormPage({ params }: { params: Promise<{ token: string }> }) {
  return <WebForm token={(await params).token} />;
}
