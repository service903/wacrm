"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { CheckCircle2, Copy, Download, Landmark, Loader2, ReceiptText, Smartphone } from "lucide-react";

import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { PayPageData } from "@/lib/invoices/pay-page";
import { cn } from "@/lib/utils";

function rupees(paise: number): string {
  return `₹${new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(paise / 100)}`;
}

function day(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

function todayIndia(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
}

/** The customer's view of one invoice: what is owed, and ways to pay it. */
export function PayPage({ token, data, qr }: { token: string; data: PayPageData | null; qr: string | null }) {
  const t = useTranslations("PayPage");
  const [utr, setUtr] = useState("");
  const [paidOn, setPaidOn] = useState(todayIndia());
  const [note, setNote] = useState("");
  const [company, setCompany] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [claimed, setClaimed] = useState(Boolean(data?.claim));
  const [showForm, setShowForm] = useState(false);
  const [copied, setCopied] = useState(false);

  if (!data) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-muted/30 p-6 text-center">
        <p className="text-muted-foreground">{t("notFound")}</p>
      </main>
    );
  }

  const today = todayIndia();
  const lateDays = data.dueDate && data.status === "unpaid"
    ? Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${data.dueDate}T00:00:00Z`)) / 86_400_000)
    : 0;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSending(true);
    setError("");
    try {
      const res = await fetch(`/api/pay/${encodeURIComponent(token)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ utr, paid_on: paidOn, note, company }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) setError(d.error ?? t("sendFailed"));
      else setClaimed(true);
    } catch {
      setError(t("sendFailed"));
    } finally {
      setSending(false);
    }
  }

  const copyUpi = async () => {
    if (!data.upiId) return;
    await navigator.clipboard?.writeText(data.upiId).catch(() => undefined);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <main className="min-h-screen bg-muted/30 px-4 py-6 md:py-12">
      <div className="mx-auto w-full max-w-md space-y-4">
        <div className="text-center">
          {data.logo && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={data.logo} alt={data.business} className="mx-auto mb-2 max-h-16 max-w-48 object-contain" />
          )}
          <p className="text-lg font-semibold text-foreground">{data.business}</p>
          {data.gstin && <p className="text-xs text-muted-foreground">GSTIN {data.gstin}</p>}
        </div>

        <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
          {data.brandColor && <div className="h-1.5" style={{ backgroundColor: data.brandColor }} />}
          <div className="space-y-1 p-6 text-center">
            <p className="text-sm text-muted-foreground">
              {data.docType === "bill_of_supply" ? t("bill") : t("invoice")} {data.number}
            </p>
            <p className="text-4xl font-bold tracking-tight text-foreground">{rupees(data.total)}</p>
            {data.status === "paid" ? (
              <p className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 px-3 py-1 text-sm font-medium text-emerald-700 dark:text-emerald-400">
                <CheckCircle2 className="size-4" />
                {t("paid")}
              </p>
            ) : data.status === "cancelled" ? (
              <p className="text-sm font-medium text-destructive">{t("cancelled")}</p>
            ) : data.dueDate ? (
              <p className={lateDays > 0 ? "text-sm font-medium text-amber-700 dark:text-amber-400" : "text-sm text-muted-foreground"}>
                {lateDays > 0 ? t("overdue", { date: day(data.dueDate), days: lateDays }) : t("dueOn", { date: day(data.dueDate) })}
              </p>
            ) : null}
          </div>

          <div className="border-t border-border px-6 py-4 text-sm">
            <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
              {t("billedTo", { name: data.customerName || "-" })} · {day(data.invoiceDate)}
            </p>
            <ul className="space-y-1.5">
              {data.lines.map((l, i) => (
                <li key={i} className="flex justify-between gap-3">
                  <span className="text-foreground">
                    {l.name}
                    {l.quantity > 1 && <span className="text-muted-foreground"> × {l.quantity}</span>}
                  </span>
                  <span className="whitespace-nowrap text-foreground">{rupees(l.total)}</span>
                </li>
              ))}
            </ul>
            {data.tax > 0 && (
              <p className="mt-2 flex justify-between text-xs text-muted-foreground">
                <span>{t("includesGst")}</span>
                <span>{rupees(data.tax)}</span>
              </p>
            )}
            <a
              href={`/api/pay/${encodeURIComponent(token)}`}
              className="mt-3 inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline"
            >
              <Download className="size-4" />
              {t("downloadPdf")}
            </a>
          </div>
        </section>

        {data.status === "unpaid" && (
          <>
            {(data.upiId || data.bankDetails) && (
              <section className="space-y-4 rounded-2xl border border-border bg-card p-6 shadow-sm">
                <h2 className="text-base font-semibold text-foreground">{t("howToPay")}</h2>

                {data.upiLink && (
                  <div className="space-y-3">
                    {qr && (
                      <div className="text-center">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={qr} alt={t("qrAlt")} className="mx-auto size-52 rounded-lg border border-border bg-white p-2" />
                        <p className="mt-2 text-xs text-muted-foreground">{t("scanQr")}</p>
                      </div>
                    )}
                    {/* Paying on this same phone: UPI apps often refuse business
                        payments opened from a link, but accept the QR picked
                        from the gallery. So saving the QR comes first. */}
                    {qr && (
                      <div className="space-y-2 md:hidden">
                        <a
                          href={qr}
                          download={`upi-qr-${data.number.replace(/[^\w-]+/g, "-")}.png`}
                          className={cn(buttonVariants(), "h-11 w-full text-base")}
                        >
                          <Download className="size-5" />
                          {t("saveQr")}
                        </a>
                        <ol className="list-decimal space-y-0.5 pl-5 text-left text-xs text-muted-foreground">
                          <li>{t("samePhone1")}</li>
                          <li>{t("samePhone2")}</li>
                          <li>{t("samePhone3", { amount: rupees(data.total) })}</li>
                        </ol>
                      </div>
                    )}
                    <a href={data.upiLink} className={cn(buttonVariants({ variant: "outline" }), "h-10 w-full md:hidden")}>
                      <Smartphone className="size-4" />
                      {t("payWithUpi", { amount: rupees(data.total) })}
                    </a>
                    <button
                      type="button"
                      onClick={copyUpi}
                      className="flex w-full items-center justify-between rounded-lg border border-border px-3 py-2 text-sm hover:bg-muted"
                    >
                      <span className="text-muted-foreground">{t("upiId")}</span>
                      <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                        {data.upiId}
                        {copied ? <CheckCircle2 className="size-4 text-emerald-600" /> : <Copy className="size-4 text-muted-foreground" />}
                      </span>
                    </button>
                  </div>
                )}

                {data.bankDetails && (
                  <div className="rounded-lg bg-muted/50 p-3 text-sm">
                    <p className="mb-1 inline-flex items-center gap-1.5 font-medium text-foreground">
                      <Landmark className="size-4" />
                      {t("bankTransfer")}
                    </p>
                    <p className="whitespace-pre-line text-muted-foreground">{data.bankDetails}</p>
                  </div>
                )}
              </section>
            )}

            <section className="rounded-2xl border border-border bg-card p-6 shadow-sm">
              {claimed ? (
                <div className="space-y-1 text-center">
                  <CheckCircle2 className="mx-auto size-8 text-emerald-600" />
                  <p className="font-medium text-foreground">{t("claimThanks")}</p>
                  <p className="text-sm text-muted-foreground">{t("claimNext", { business: data.business })}</p>
                </div>
              ) : !showForm ? (
                <div className="space-y-2 text-center">
                  <p className="text-sm text-muted-foreground">{t("alreadyPaidQ")}</p>
                  <Button variant="outline" className="w-full" onClick={() => setShowForm(true)}>
                    <ReceiptText className="size-4" />
                    {t("iHavePaid")}
                  </Button>
                </div>
              ) : (
                <form onSubmit={submit} className="space-y-3">
                  <h2 className="text-base font-semibold text-foreground">{t("iHavePaid")}</h2>
                  <div className="space-y-1.5">
                    <Label htmlFor="pay-utr">{t("utr")}</Label>
                    <Input id="pay-utr" value={utr} onChange={(e) => setUtr(e.target.value)} inputMode="text" autoComplete="off" maxLength={30} required />
                    <p className="text-xs text-muted-foreground">{t("utrHint")}</p>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="pay-date">{t("paidOn")}</Label>
                    <Input id="pay-date" type="date" value={paidOn} max={today} onChange={(e) => setPaidOn(e.target.value)} required />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="pay-note">{t("note")}</Label>
                    <Input id="pay-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} />
                  </div>
                  <input
                    type="text"
                    name="company"
                    value={company}
                    onChange={(e) => setCompany(e.target.value)}
                    tabIndex={-1}
                    autoComplete="off"
                    aria-hidden="true"
                    className="hidden"
                  />
                  {error && <p className="text-sm text-destructive">{error}</p>}
                  <Button type="submit" className="w-full" disabled={sending}>
                    {sending && <Loader2 className="size-4 animate-spin" />}
                    {t("send")}
                  </Button>
                </form>
              )}
            </section>
          </>
        )}

        <p className="text-center text-xs text-muted-foreground">{t("footer")}</p>
      </div>
    </main>
  );
}
