import { SeriesEditor } from "@/components/email-marketing/series-editor";

export default async function SeriesPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <SeriesEditor id={id} />;
}
