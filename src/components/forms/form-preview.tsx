"use client";

import { Calendar, ChevronDown, FileUp, ImagePlus } from "lucide-react";
import { useTranslations } from "next-intl";

import type { FormDefinition, FormField } from "@/lib/forms/definition";
import { cn } from "@/lib/utils";

/**
 * Approximate WhatsApp rendering of one page of a form, for the builder.
 * Not interactive - it shows layout and wording, not behaviour.
 */
export function FormPreview({
  definition,
  pageIndex,
  formName,
  bannerUrl = null,
}: {
  definition: FormDefinition;
  pageIndex: number;
  formName: string;
  /** Banner (or logo) shown at the top of the first page. */
  bannerUrl?: string | null;
}) {
  const t = useTranslations("FormBuilder.preview");
  const page = definition.pages[pageIndex];
  const isLast = pageIndex === definition.pages.length - 1;
  const showHeader = pageIndex === 0 && definition.showHeader !== false;
  const intro = definition.intro?.trim();

  return (
    <div className="mx-auto w-full max-w-[320px] overflow-hidden rounded-[28px] border-[6px] border-zinc-800 bg-white text-zinc-900 shadow-xl">
      <div className="flex items-center justify-between border-b border-zinc-200 px-4 py-3">
        <span className="text-lg leading-none text-zinc-500">×</span>
        <span className="min-w-0 truncate px-2 text-sm font-semibold">{page?.title || formName}</span>
        <span className="text-lg leading-none text-zinc-500">⋮</span>
      </div>
      <div className="max-h-[460px] min-h-[300px] space-y-4 overflow-y-auto px-4 py-4">
        {showHeader && (
          <div className="space-y-2">
            {bannerUrl && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={bannerUrl} alt="" className="mx-auto max-h-28 w-full object-contain" />
            )}
            {formName.trim() && <p className="text-lg font-bold leading-snug">{formName}</p>}
            {intro && <p className="whitespace-pre-wrap text-sm">{intro}</p>}
          </div>
        )}
        {page?.fields.length ? (
          page.fields.map((f, i) => <PreviewField key={`${f.key}-${i}`} field={f} />)
        ) : (
          <p className="py-10 text-center text-xs text-zinc-400">{t("empty")}</p>
        )}
      </div>
      <div className="border-t border-zinc-200 px-4 py-3">
        <div className="rounded-full bg-[#1fa855] py-2.5 text-center text-sm font-medium text-white">
          {isLast ? definition.submitLabel || t("submit") : t("continue")}
        </div>
        <p className="mt-2 text-center text-[10px] text-zinc-400">{t("managedBy")}</p>
      </div>
    </div>
  );
}

function Req({ on }: { on: boolean }) {
  const t = useTranslations("FormBuilder.preview");
  return on ? null : <span className="ml-1 text-[11px] font-normal text-zinc-400">{t("optional")}</span>;
}

function PreviewField({ field: f }: { field: FormField }) {
  const t = useTranslations("FormBuilder.preview");
  const label = f.label || "…";
  const hint = f.helper?.trim() ? <p className="mt-1 text-[11px] text-zinc-500">{f.helper}</p> : null;
  const box = "rounded-md border border-zinc-300 px-3 py-2.5 text-xs text-zinc-400";

  switch (f.type) {
    case "paragraph":
      return <p className="whitespace-pre-wrap text-sm">{label}</p>;
    case "short_text":
    case "email":
    case "phone":
    case "number":
    case "long_text":
      return (
        <div>
          <div className={cn(box, f.type === "long_text" && "h-16")}>
            {label}
            <Req on={f.required} />
          </div>
          {hint}
        </div>
      );
    case "date":
      return (
        <div>
          <div className={cn(box, "flex items-center justify-between")}>
            <span>
              {label}
              <Req on={f.required} />
            </span>
            <Calendar className="h-4 w-4" />
          </div>
          {hint}
        </div>
      );
    case "dropdown":
      return (
        <div className={cn(box, "flex items-center justify-between")}>
          <span>
            {label}
            <Req on={f.required} />
          </span>
          <ChevronDown className="h-4 w-4" />
        </div>
      );
    case "single_choice":
    case "multi_choice":
      return (
        <div>
          <p className="text-sm font-medium">
            {label}
            <Req on={f.required} />
          </p>
          <div className="mt-2 space-y-2">
            {(f.options ?? []).map((o, i) => (
              <div key={i} className="flex items-center justify-between text-sm">
                <span className="min-w-0 truncate">{o || "…"}</span>
                <span
                  className={cn(
                    "h-4 w-4 shrink-0 border-2 border-zinc-400",
                    f.type === "single_choice" ? "rounded-full" : "rounded-sm",
                  )}
                />
              </div>
            ))}
          </div>
        </div>
      );
    case "consent":
      return (
        <div className="flex items-start gap-2 text-sm">
          <span className="mt-0.5 h-4 w-4 shrink-0 rounded-sm border-2 border-zinc-400" />
          <span>
            {label}
            <Req on={f.required} />
          </span>
        </div>
      );
    case "document":
    case "photo":
      return (
        <div>
          <p className="text-sm font-medium">
            {label}
            <Req on={f.required} />
          </p>
          {f.helper?.trim() && <p className="text-[11px] text-zinc-500">{f.helper}</p>}
          <div className="mt-2 flex items-center gap-2 rounded-md border border-dashed border-zinc-300 px-3 py-3 text-xs text-[#1fa855]">
            {f.type === "photo" ? <ImagePlus className="h-4 w-4" /> : <FileUp className="h-4 w-4" />}
            {f.type === "photo" ? t("takePhoto") : t("uploadFile")}
          </div>
        </div>
      );
  }
}
