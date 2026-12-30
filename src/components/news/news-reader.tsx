"use client";

import { useTranslations } from "next-intl";

import { DesignedPageFrame } from "@/components/news/designed-page-frame";
import type { NewsReaderData } from "@/lib/news/news";
import { paragraphs } from "@/lib/news/template";

export function NewsReader({ data }: { data: NewsReaderData | null }) {
  const t = useTranslations("NewsRead");
  if (!data) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-muted/30 px-4">
        <p className="text-muted-foreground">{t("notFound")}</p>
      </main>
    );
  }
  if (data.html) {
    return (
      <main className="flex h-dvh flex-col bg-white">
        <DesignedPageFrame html={data.html} title={data.title} className="min-h-0 w-full flex-1 border-0 bg-white" />
        <p className="shrink-0 border-t border-border bg-card px-4 py-2 text-center text-xs text-muted-foreground">
          {t("footer", { business: data.business })}
        </p>
      </main>
    );
  }
  const date = data.date
    ? new Date(data.date).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata" })
    : null;
  return (
    <main className="min-h-screen bg-muted/30 px-4 py-6 md:py-12">
      <article className="mx-auto w-full max-w-2xl overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
        <div className="h-1.5" style={{ backgroundColor: data.brandColor ?? "#033249" }} />
        <div className="space-y-6 p-6 md:p-10">
          <header className="flex items-center gap-3">
            {data.logo && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={data.logo} alt={data.business} className="max-h-12 max-w-36 object-contain" />
            )}
            <div>
              <p className="font-semibold text-foreground">{data.business}</p>
              {date && <p className="text-xs text-muted-foreground">{date}</p>}
            </div>
          </header>
          <h1 className="text-2xl font-bold leading-tight tracking-tight text-foreground md:text-3xl">{data.title}</h1>
          <div className="space-y-4 text-[15px] leading-relaxed text-foreground/90">
            {paragraphs(data.body).map((p, i) => (
              <p key={i} className="whitespace-pre-line">
                {p}
              </p>
            ))}
          </div>
          <p className="border-t border-border pt-4 text-xs text-muted-foreground">{t("footer", { business: data.business })}</p>
        </div>
      </article>
    </main>
  );
}
