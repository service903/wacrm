"use client";

import { Printer } from "lucide-react";
import { useTranslations } from "next-intl";

import { gradeFor } from "@/lib/school/marks";
import type { CardData } from "@/lib/school/results";

const num = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/\.?0+$/, ""));

/** The printable progress card a parent opens (migration 103). */
export function ProgressCard({ data }: { data: CardData | null }) {
  const t = useTranslations("ProgressCard");
  if (!data) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-muted/30 px-4">
        <p className="text-muted-foreground">{t("notFound")}</p>
      </main>
    );
  }
  const brand = data.brandColor ?? "#033249";
  const date = data.examDate
    ? new Date(`${data.examDate}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })
    : null;
  return (
    <main className="min-h-screen bg-muted/30 px-3 py-6 print:bg-white print:p-0 md:py-12">
      <article className="mx-auto w-full max-w-2xl overflow-hidden rounded-2xl border border-border bg-card shadow-sm print:max-w-none print:rounded-none print:border-0 print:shadow-none">
        <div className="h-2" style={{ backgroundColor: brand, printColorAdjust: "exact", WebkitPrintColorAdjust: "exact" }} />
        <div className="space-y-6 p-5 md:p-8">
          <header className="flex items-center gap-3 border-b border-border pb-4">
            {data.logo && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={data.logo} alt={data.school} className="max-h-14 max-w-36 object-contain" />
            )}
            <div className="min-w-0">
              <p className="text-lg font-bold text-foreground">{data.school}</p>
              {data.address && <p className="truncate text-xs text-muted-foreground">{data.address}</p>}
            </div>
          </header>

          <div>
            <p className="text-xs font-semibold uppercase tracking-wide" style={{ color: brand }}>{t("title")}</p>
            <h1 className="text-xl font-bold text-foreground md:text-2xl">{data.exam}</h1>
            {date && <p className="text-sm text-muted-foreground">{date}</p>}
          </div>

          <dl className="grid grid-cols-2 gap-3 rounded-xl bg-muted/40 p-4 text-sm sm:grid-cols-4">
            <div className="col-span-2">
              <dt className="text-xs text-muted-foreground">{t("student")}</dt>
              <dd className="font-semibold text-foreground">{data.student}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">{t("class")}</dt>
              <dd className="font-medium text-foreground">{data.className}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">{data.rollNo ? t("roll") : t("admission")}</dt>
              <dd className="font-medium text-foreground">{data.rollNo || data.admissionNo || "-"}</dd>
            </div>
          </dl>

          <table className="w-full text-sm">
            <thead>
              <tr className="border-b-2 text-left text-xs text-muted-foreground" style={{ borderColor: brand }}>
                <th className="py-2 font-medium">{t("subject")}</th>
                <th className="py-2 text-right font-medium">{t("marks")}</th>
                <th className="py-2 text-right font-medium">{t("outOf")}</th>
                <th className="py-2 text-right font-medium">{t("grade")}</th>
              </tr>
            </thead>
            <tbody>
              {data.marks.map((m) => (
                <tr key={m.name} className="border-b border-border">
                  <td className="py-2 text-foreground">{m.name}</td>
                  <td className="py-2 text-right font-medium text-foreground">{m.marks === null ? t("absent") : num(m.marks)}</td>
                  <td className="py-2 text-right text-muted-foreground">{num(m.max)}</td>
                  <td className="py-2 text-right text-foreground">{m.marks === null ? "-" : gradeFor((m.marks / m.max) * 100)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="font-semibold text-foreground">
                <td className="pt-3">{t("total")}</td>
                <td className="pt-3 text-right">{num(data.total)}</td>
                <td className="pt-3 text-right text-muted-foreground">{num(data.maxTotal)}</td>
                <td className="pt-3 text-right" />
              </tr>
            </tfoot>
          </table>

          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-xl p-4 text-center" style={{ backgroundColor: `${brand}14` }}>
              <p className="text-xs text-muted-foreground">{t("percentage")}</p>
              <p className="text-2xl font-bold" style={{ color: brand }}>{num(data.percent)}%</p>
            </div>
            <div className="rounded-xl p-4 text-center" style={{ backgroundColor: `${brand}14` }}>
              <p className="text-xs text-muted-foreground">{t("overallGrade")}</p>
              <p className="text-2xl font-bold" style={{ color: brand }}>{data.grade || "-"}</p>
            </div>
          </div>

          {data.remarks && (
            <div>
              <p className="text-xs font-medium text-muted-foreground">{t("remarks")}</p>
              <p className="mt-1 whitespace-pre-line text-sm text-foreground">{data.remarks}</p>
            </div>
          )}

          <div className="flex items-center justify-between gap-3 border-t border-border pt-4">
            <p className="text-xs text-muted-foreground">{t("gradeScale")}</p>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium text-white print:hidden"
              style={{ backgroundColor: brand }}
            >
              <Printer className="size-4" /> {t("print")}
            </button>
          </div>
        </div>
      </article>
    </main>
  );
}
