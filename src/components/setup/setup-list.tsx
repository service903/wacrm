"use client";

import Link from "next/link";
import { Check } from "lucide-react";
import { useTranslations } from "next-intl";

import { buttonVariants } from "@/components/ui/button";
import type { SetupStep } from "@/lib/dashboard/overview";
import { cn } from "@/lib/utils";

/** Progress bar and the steps, shared by the Apps screen and the Dashboard. */
export function SetupList({ steps }: { steps: SetupStep[] }) {
  const t = useTranslations("Dashboard.overview.setup");
  const required = steps.filter((s) => !s.optional);
  const done = required.filter((s) => s.done).length;
  const nextId = steps.find((s) => !s.done)?.id;

  return (
    <>
      <div
        className="mb-1 h-1.5 overflow-hidden rounded-full bg-muted"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={required.length}
        aria-valuenow={done}
        aria-label={t("progress", { done, total: required.length })}
      >
        <div className="h-full rounded-full bg-status-good" style={{ width: `${(done / required.length) * 100}%` }} />
      </div>
      <ol className="divide-y divide-border">
        {steps.map((s) => (
          <li key={s.id} className="flex items-center gap-3 py-3">
            <span
              className={cn(
                "flex size-6 shrink-0 items-center justify-center rounded-full border",
                s.done ? "border-status-good bg-status-good text-white" : "border-border",
              )}
            >
              {s.done ? <Check className="size-3.5" aria-hidden /> : null}
            </span>
            <div className="min-w-0 flex-1">
              <p className={cn("text-sm font-medium", s.done ? "text-muted-foreground line-through" : "text-foreground")}>
                {t(`steps.${s.id}.title`)}
                {s.optional && <span className="font-normal text-muted-foreground"> ({t("optional")})</span>}
                <span className="sr-only"> {s.done ? t("doneLabel") : t("todoLabel")}</span>
              </p>
              {!s.done ? <p className="text-xs text-muted-foreground">{t(`steps.${s.id}.description`)}</p> : null}
            </div>
            {!s.done ? (
              <Link href={s.href} className={buttonVariants({ variant: s.id === nextId ? "default" : "outline", size: "sm" })}>
                {t(`steps.${s.id}.action`)}
              </Link>
            ) : null}
          </li>
        ))}
      </ol>
    </>
  );
}
