"use client";

import { useCallback, useEffect, useState } from "react";
import { Download, Loader2, Paperclip, Pencil, Plus, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { NewInvoiceDialog, type DocumentPrefill } from "@/components/invoices/new-invoice-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { ClaimAction, Expense } from "@/lib/expenses/expenses";
import { formatAmount, indiaDate } from "@/lib/invoices/gst";
import { privateFileUrl } from "@/lib/storage/private-files";
import { cn } from "@/lib/utils";

import { ExpenseDialog } from "./expense-dialog";
import type { ExpensesData } from "./types";

type Tab = "list" | "claims" | "bill" | "report";

const money = (paise: number) => `₹${formatAmount(paise)}`;
const day = (d: string) => d.split("-").reverse().join("-");

/** The Expenses page (migration 131). */
export function ExpensesPage() {
  const t = useTranslations("Expenses");
  const [month, setMonth] = useState(() => indiaDate().slice(0, 7));
  const [tab, setTab] = useState<Tab>("list");
  const [d, setD] = useState<ExpensesData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [editing, setEditing] = useState<{ expense: Expense | null } | null>(null);
  const [billing, setBilling] = useState<{ ids: string[]; prefill: DocumentPrefill } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const load = useCallback(() => setReload((n) => n + 1), []);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/expenses?month=${month}`, { cache: "no-store" })
      .then(async (r) => {
        const j = await r.json().catch(() => ({}));
        if (cancelled) return;
        if (!r.ok) setError(j.error ?? t("loadError"));
        else {
          setError(null);
          setD(j);
        }
      })
      .catch(() => !cancelled && setError(t("loadError")));
    return () => {
      cancelled = true;
    };
  }, [month, reload, t]);

  const send = async (url: string, init: RequestInit, id: string) => {
    setBusy(id);
    try {
      const res = await fetch(url, init);
      if (!res.ok) toast.error((await res.json().catch(() => ({}))).error ?? t("saveError"));
      load();
    } finally {
      setBusy(null);
    }
  };
  const decide = (e: Expense, action: ClaimAction) =>
    send(`/api/expenses/${e.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action }) }, e.id);
  const remove = (e: Expense) => {
    if (window.confirm(t("deleteConfirm", { name: e.description }))) void send(`/api/expenses/${e.id}`, { method: "DELETE" }, e.id);
  };

  const bill = (contactId: string, rows: Expense[]) => {
    if (!d) return;
    setBilling({
      ids: rows.map((r) => r.id),
      prefill: {
        customer: { name: d.contacts[contactId] ?? "", phone: d.phones[contactId] ?? null, gstin: null, address: "" },
        placeOfSupply: null,
        lines: rows.map((r) => ({ name: r.description, quantity: 1, unitPrice: r.amount, gstRate: 0 })),
        notes: "",
        paid: false,
      },
    });
  };

  const billed = async (invoiceId?: string) => {
    if (!billing || !invoiceId) return;
    await send(
      "/api/expenses/billed",
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: billing.ids, invoiceId }) },
      "bill",
    );
  };

  const table = (rows: Expense[], empty: string) => {
    if (!d) return null;
    if (rows.length === 0) return <p className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">{empty}</p>;
    return (
      <div className="overflow-x-auto rounded-xl border border-border bg-card">
        <table className="w-full text-sm max-sm:block">
          <thead className="bg-muted/50 text-left max-sm:hidden">
            <tr>
              {["date", "description", "amount", "paidBy", "status"].map((k) => (
                <th key={k} className={cn("px-3 py-2 font-semibold", k === "amount" && "text-right")}>
                  {k === "amount" ? t("amountShort") : t(k)}
                </th>
              ))}
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody className="max-sm:block">
            {rows.map((e) => {
              const mayChange = d.isAdmin || (e.created_by === d.userId && e.claim_status !== "approved" && e.claim_status !== "repaid");
              const about = [e.category, e.vendor, e.contact_id ? d.contacts[e.contact_id] : "", d.projects.find((p) => p.id === e.project_id)?.name].filter(Boolean).join(" · ");
              const invoice = e.invoice_id ? d.invoices[e.invoice_id] : null;
              return (
                <tr key={e.id} className="border-t border-border align-top max-sm:block max-sm:py-2 max-sm:first:border-t-0">
                  <td className="whitespace-nowrap px-3 py-2 max-sm:block max-sm:py-0.5 max-sm:text-xs">{day(e.expense_date)}</td>
                  <td className="px-3 py-2 max-sm:block max-sm:py-0.5 sm:min-w-56">
                    <span className="font-medium text-foreground">{e.description}</span>
                    {about && <span className="block text-xs text-muted-foreground">{about}</span>}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 font-semibold max-sm:block max-sm:py-0.5 max-sm:text-base sm:text-right">{money(e.amount)}</td>
                  <td className="px-3 py-2 max-sm:block max-sm:py-0.5">{e.paid_by === "staff" ? (e.created_by ? d.people[e.created_by] : t("teamMember")) : t("business")}</td>
                  <td className="px-3 py-2 max-sm:block max-sm:py-0.5">
                    {e.claim_status && <span className="block whitespace-nowrap">{t(`claim.${e.claim_status}`)}</span>}
                    {invoice ? (
                      <span className="block whitespace-nowrap text-xs text-muted-foreground">{t("billedOn", { number: invoice.number })}</span>
                    ) : (
                      e.billable && <span className="block whitespace-nowrap text-xs text-muted-foreground">{t("notBilled")}</span>
                    )}
                  </td>
                  <td className="px-3 py-2 max-sm:block max-sm:py-0.5">
                    <div className="flex flex-wrap items-center gap-1 sm:min-w-28 sm:justify-end">
                      {d.isAdmin && e.claim_status === "submitted" && (
                        <>
                          <Button size="sm" disabled={busy === e.id} onClick={() => void decide(e, "approve")}>
                            {t("approve")}
                          </Button>
                          <Button size="sm" variant="outline" disabled={busy === e.id} onClick={() => void decide(e, "reject")}>
                            {t("reject")}
                          </Button>
                        </>
                      )}
                      {d.isAdmin && e.claim_status === "approved" && (
                        <Button size="sm" disabled={busy === e.id} onClick={() => void decide(e, "repaid")}>
                          {t("markRepaid")}
                        </Button>
                      )}
                      {e.receipt_path && (
                        <a href={privateFileUrl(e.receipt_path)} target="_blank" rel="noreferrer" aria-label={t("viewReceipt")} className="rounded-md p-1.5 hover:bg-muted">
                          <Paperclip className="size-4" />
                        </a>
                      )}
                      {mayChange && (
                        <>
                          <Button size="icon-sm" variant="ghost" aria-label={t("edit")} onClick={() => setEditing({ expense: e })}>
                            <Pencil className="size-4" />
                          </Button>
                          <Button size="icon-sm" variant="ghost" aria-label={t("delete")} disabled={busy === e.id} onClick={() => remove(e)}>
                            <Trash2 className="size-4" />
                          </Button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  };

  const total = d?.expenses.filter((e) => e.claim_status !== "rejected").reduce((s, e) => s + e.amount, 0) ?? 0;
  const waiting = d?.claims.filter((e) => e.claim_status === "submitted") ?? [];
  const toRepay = d?.claims.filter((e) => e.claim_status === "approved") ?? [];
  const sum = (rows: Expense[]) => rows.reduce((s, e) => s + e.amount, 0);
  const byCustomer = new Map<string, Expense[]>();
  for (const e of d?.unbilled ?? []) if (e.contact_id) byCustomer.set(e.contact_id, [...(byCustomer.get(e.contact_id) ?? []), e]);
  const tabs: Tab[] = d?.isAdmin ? ["list", "claims", "bill", "report"] : ["list", "claims", "bill"];
  const most = Math.max(1, ...(d?.report?.months.flatMap((m) => [m.moneyIn, m.moneyOut]) ?? []));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-foreground">{t("title")}</h1>
          <p className="text-sm text-muted-foreground">{t("subtitle")}</p>
        </div>
        <Button onClick={() => setEditing({ expense: null })} disabled={!d}>
          <Plus className="size-4" />
          {t("new")}
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Input type="month" aria-label={t("month")} value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} className="w-44" />
        {tabs.map((k) => (
          <Button key={k} size="sm" variant={tab === k ? "default" : "outline"} onClick={() => setTab(k)}>
            {t(`tabs.${k}`)}
            {k === "claims" && waiting.length + toRepay.length > 0 && ` (${waiting.length + toRepay.length})`}
            {k === "bill" && (d?.unbilled.length ?? 0) > 0 && ` (${d?.unbilled.length})`}
          </Button>
        ))}
        {d && (
          <a href={`/api/expenses?month=${month}&format=csv`} className="ml-auto inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-sm font-medium hover:bg-muted">
            <Download className="size-4" />
            {t("excel")}
          </a>
        )}
      </div>

      {error && <p className="text-sm text-destructive">{error}</p>}
      {!d && !error && <Loader2 className="size-5 animate-spin" />}

      {d && (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            {[
              [t("spent"), total],
              [t("waiting"), sum(waiting)],
              [t("toRepay"), sum(toRepay)],
            ].map(([label, value]) => (
              <div key={label} className="rounded-xl border border-border bg-card p-4">
                <p className="text-xs text-muted-foreground">{label}</p>
                <p className="text-xl font-bold text-foreground">{money(Number(value))}</p>
              </div>
            ))}
          </div>

          {tab === "list" && table(d.expenses, t("empty"))}
          {tab === "claims" && table(d.claims, t("noClaims"))}
          {tab === "bill" &&
            (byCustomer.size === 0 ? (
              <p className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">{t("nothingToBill")}</p>
            ) : (
              <div className="space-y-4">
                {[...byCustomer].map(([contactId, rows]) => (
                  <div key={contactId} className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-semibold text-foreground">
                        {d.contacts[contactId]} · {money(sum(rows))}
                      </p>
                      <Button size="sm" onClick={() => bill(contactId, rows)}>
                        {t("addToInvoice")}
                      </Button>
                    </div>
                    {table(rows, "")}
                  </div>
                ))}
              </div>
            ))}
          {tab === "report" && d.report && (
            <div className="grid gap-4 lg:grid-cols-2">
              <div className="rounded-xl border border-border bg-card p-4">
                <h2 className="mb-3 font-semibold text-foreground">{t("byCategory")}</h2>
                {d.report.categories.length === 0 && <p className="text-sm text-muted-foreground">{t("empty")}</p>}
                <ul className="space-y-2">
                  {d.report.categories.map((c) => (
                    <li key={c.category} className="space-y-1 text-sm">
                      <div className="flex justify-between gap-2">
                        <span>{c.category}</span>
                        <span className="font-semibold">{money(c.amount)}</span>
                      </div>
                      <div className="h-2 rounded bg-muted">
                        <div className="h-2 rounded bg-primary" style={{ width: `${Math.round((c.amount / Math.max(1, total)) * 100)}%` }} />
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
              <div className="rounded-xl border border-border bg-card p-4">
                <h2 className="font-semibold text-foreground">{t("inOut")}</h2>
                <p className="mb-3 text-xs text-muted-foreground">{t("inOutHint")}</p>
                <table className="w-full text-sm">
                  <thead className="text-left">
                    <tr>
                      {["month", "moneyIn", "moneyOut", "balance"].map((k) => (
                        <th key={k} className={cn("py-1.5 font-semibold", k !== "month" && "text-right")}>
                          {t(k)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {d.report.months.map((m) => (
                      <tr key={m.month} className="border-t border-border">
                        <td className="py-1.5">{m.month.split("-").reverse().join("-")}</td>
                        {[m.moneyIn, m.moneyOut].map((v, i) => (
                          <td key={i} className="py-1.5 text-right">
                            {money(v)}
                            <span className={cn("ml-auto mt-0.5 block h-1 rounded", i === 0 ? "bg-green-600" : "bg-rose-600")} style={{ width: `${Math.round((v / most) * 100)}%` }} />
                          </td>
                        ))}
                        <td className="py-1.5 text-right font-semibold">
                          {m.moneyIn < m.moneyOut ? "- " : ""}
                          {money(Math.abs(m.moneyIn - m.moneyOut))}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}

      {editing && d && (
        <ExpenseDialog
          expense={editing.expense}
          projects={d.projects}
          contactName={editing.expense?.contact_id ? (d.contacts[editing.expense.contact_id] ?? "") : ""}
          onClose={() => setEditing(null)}
          onSaved={load}
        />
      )}
      <NewInvoiceDialog
        open={billing !== null}
        onOpenChange={(o) => !o && setBilling(null)}
        prefill={billing?.prefill ?? null}
        onCreated={(id) => void billed(id)}
      />
    </div>
  );
}
