"use client";

import Link from "next/link";
import { useState } from "react";
import { useTranslations } from "next-intl";

import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";

/** Tick the companies a campaign goes to: the company's email and its people. */
export function CompanyChoice({
  companies,
  chosen,
  onChange,
}: {
  /** Null while loading. */
  companies: { id: string; name: string }[] | null;
  chosen: string[];
  onChange: (ids: string[]) => void;
}) {
  const t = useTranslations("EmailMarketing.audience");
  const [search, setSearch] = useState("");
  if (!companies) return null;
  if (companies.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        {t("noCompanies")}{" "}
        <Link href="/contacts?view=companies" className="text-primary hover:underline">
          {t("makeCompany")}
        </Link>
      </p>
    );
  }
  const term = search.trim().toLowerCase();
  const shown = companies.filter((c) => c.name.toLowerCase().includes(term));
  return (
    <div className="space-y-2">
      <p className="text-sm text-muted-foreground">{t("companiesHint")}</p>
      {companies.length > 8 && (
        <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t("searchCompanies")} aria-label={t("searchCompanies")} />
      )}
      <ul className="max-h-56 overflow-y-auto rounded-lg border border-border p-1">
        {shown.map((c) => (
          <li key={c.id}>
            <label className="flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 text-sm hover:bg-muted">
              <Checkbox
                checked={chosen.includes(c.id)}
                onCheckedChange={(on) => onChange(on === true ? [...chosen, c.id] : chosen.filter((x) => x !== c.id))}
              />
              <span className="min-w-0 truncate">{c.name}</span>
            </label>
          </li>
        ))}
      </ul>
    </div>
  );
}
