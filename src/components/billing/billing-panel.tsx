"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import QRCode from "qrcode";
import { CheckCircle2, Clock, Copy, Loader2, Smartphone, XCircle } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatAmount } from "@/lib/invoices/gst";
import { cn } from "@/lib/utils";

interface Choice {
  months: number;
  amount: number;
  /** Months free, e.g. 2 for a year. */
  free: number;
  link: string;
}

interface Payment {
  id: string;
  months: number;
  amount: number;
  utr: string;
  paid_on: string;
  status: "pending" | "approved" | "rejected";
  review_note: string;
  period_end: string | null;
  created_at: string;
}

interface BillingInfo {
  enabled: boolean;
  operator: boolean;
  canPay: boolean;
  plan: "starter" | "growth";
  state: "active" | "paused" | "expired";
  accessUntil: string | null;
  grace: { pausesOn: string; daysLeft: number } | null;
  price: number | null;
  upiId: string | null;
  payee: string | null;
  choices: Choice[];
  payments: Payment[];
}

const SELECT_CLASS =
  "h-9 w-full rounded-lg border border-input bg-transparent px-2 text-sm text-foreground outline-none focus-visible:border-ring dark:bg-input/30";

function fmtDate(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso.length === 10 ? `${iso}T12:00:00+05:30` : iso);
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
}

function todayInIndia(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
}

/**
 * The CRM plan: what it costs, until when it is paid, a UPI QR code and
 * app link to pay, and the form to send the UPI reference afterwards.
 * Used in Settings > Billing and on the "plan ended" screen.
 */
export function BillingPanel({ compact = false }: { compact?: boolean }) {
  const t = useTranslations("Billing");
  const [info, setInfo] = useState<BillingInfo | null>(null);
  const [failed, setFailed] = useState(false);
  const [months, setMonths] = useState(1);
  const [qr, setQr] = useState<string | null>(null);
  const [utr, setUtr] = useState("");
  const [paidOn, setPaidOn] = useState(todayInIndia());
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch("/api/billing", { cache: "no-store" });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data) {
      setFailed(true);
      return;
    }
    setInfo(data as BillingInfo);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const choice = useMemo(() => info?.choices.find((c) => c.months === months) ?? info?.choices[0] ?? null, [info, months]);

  useEffect(() => {
    if (!choice) return;
    let cancelled = false;
    QRCode.toDataURL(choice.link, { width: 360, margin: 2, errorCorrectionLevel: "M" })
      .then((url) => {
        if (!cancelled) setQr(url);
      })
      .catch(() => setQr(null));
    return () => {
      cancelled = true;
    };
  }, [choice]);

  const send = async () => {
    if (!choice) return;
    setSaving(true);
    try {
      const res = await fetch("/api/billing", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ months: choice.months, utr, paidOn }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? t("sendError"));
        return;
      }
      toast.success(t("sent"));
      setUtr("");
      await load();
    } finally {
      setSaving(false);
    }
  };

  if (failed) {
    return <p className="text-sm text-muted-foreground">{t("loadError")}</p>;
  }
  if (!info) return <Loader2 className="size-5 animate-spin text-primary" />;

  if (info.operator) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>{t("title")}</CardTitle>
          <CardDescription>{t("operatorNote")}</CardDescription>
        </CardHeader>
      </Card>
    );
  }

  const status = info.grace ? (
    <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-300">
      {t("graceStatus", { date: fmtDate(info.accessUntil), days: info.grace.daysLeft })}
    </p>
  ) : info.state === "expired" ? (
    <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-300">
      {t("expiredStatus")}
    </p>
  ) : info.accessUntil ? (
    <p className="text-sm text-muted-foreground">{t("paidUntil", { date: fmtDate(info.accessUntil) })}</p>
  ) : (
    <p className="text-sm text-muted-foreground">{t("noEndDate")}</p>
  );

  const pending = info.payments.filter((p) => p.status === "pending");

  return (
    <div className={cn("space-y-4 text-left", compact && "w-full")}>
      <Card>
        <CardHeader>
          <CardTitle>{t("title")}</CardTitle>
          <CardDescription>
            {info.enabled && info.price
              ? t("planPrice", { plan: t(`plans.${info.plan}`), amount: formatAmount(info.price) })
              : t("description")}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {status}

          {pending.length > 0 && (
            <p className="flex items-center gap-2 rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-sm text-sky-800 dark:text-sky-200">
              <Clock className="size-4 shrink-0" />
              {t("waiting")}
            </p>
          )}

          {!info.enabled ? (
            <p className="text-sm text-muted-foreground">{t("notSetUp")}</p>
          ) : !info.canPay ? (
            <p className="text-sm text-muted-foreground">{t("adminOnly")}</p>
          ) : (
            choice && (
              <div className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-[auto,1fr] sm:items-start">
                  <div className="mx-auto w-48 sm:mx-0">
                    {qr ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={qr} alt={t("qrAlt")} className="w-48 rounded-lg border border-border bg-white" />
                    ) : (
                      <div className="flex h-48 w-48 items-center justify-center rounded-lg border border-border">
                        <Loader2 className="size-5 animate-spin text-muted-foreground" />
                      </div>
                    )}
                  </div>
                  <div className="space-y-3">
                    <div className="space-y-1.5">
                      <Label htmlFor="bill-months" className="text-xs">{t("months")}</Label>
                      <select
                        id="bill-months"
                        className={SELECT_CLASS}
                        value={choice.months}
                        onChange={(e) => setMonths(Number(e.target.value))}
                      >
                        {info.choices.map((c) => (
                          <option key={c.months} value={c.months}>
                            {c.free > 0
                              ? t("monthsOptionFree", { count: c.months, amount: formatAmount(c.amount), free: c.free })
                              : t("monthsOption", { count: c.months, amount: formatAmount(c.amount) })}
                          </option>
                        ))}
                      </select>
                    </div>
                    <p className="text-2xl font-semibold text-foreground">₹{formatAmount(choice.amount)}</p>
                    <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
                      <li>{t("step1")}</li>
                      <li>{t("step2")}</li>
                    </ol>
                    <div className="flex flex-wrap gap-2">
                      <a href={choice.link} className={cn(buttonVariants(), "sm:hidden")}>
                        <Smartphone className="size-4" />
                        {t("openUpi")}
                      </a>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          void navigator.clipboard.writeText(info.upiId ?? "").then(
                            () => toast.success(t("copied")),
                            () => undefined,
                          );
                        }}
                      >
                        <Copy className="size-4" />
                        {info.upiId}
                      </Button>
                    </div>
                  </div>
                </div>

                <div className="grid gap-3 rounded-lg border border-border p-3 sm:grid-cols-[1fr,auto,auto] sm:items-end">
                  <div className="space-y-1.5">
                    <Label htmlFor="bill-utr" className="text-xs">{t("utr")}</Label>
                    <Input
                      id="bill-utr"
                      inputMode="text"
                      maxLength={40}
                      placeholder="412345678901"
                      value={utr}
                      onChange={(e) => setUtr(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="bill-date" className="text-xs">{t("paidOn")}</Label>
                    <Input
                      id="bill-date"
                      type="date"
                      max={todayInIndia()}
                      value={paidOn}
                      onChange={(e) => setPaidOn(e.target.value)}
                    />
                  </div>
                  <Button onClick={() => void send()} disabled={saving || utr.replace(/\s/g, "").length < 6 || !paidOn}>
                    {saving && <Loader2 className="size-4 animate-spin" />}
                    {t("send")}
                  </Button>
                  <p className="text-xs text-muted-foreground sm:col-span-3">{t("utrHint")}</p>
                </div>
              </div>
            )
          )}
        </CardContent>
      </Card>

      {!compact && info.payments.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("history")}</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="divide-y divide-border rounded-lg border border-border text-sm">
              {info.payments.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
                  <span className="font-medium text-foreground">₹{formatAmount(p.amount)}</span>
                  <span className="text-muted-foreground">{t("monthsShort", { count: p.months })}</span>
                  <span className="text-muted-foreground">{fmtDate(p.paid_on)}</span>
                  <span className="text-xs text-muted-foreground">UTR {p.utr}</span>
                  <span className="ml-auto">
                    {p.status === "approved" ? (
                      <Badge variant="outline" className="border-emerald-500/40 text-emerald-700 dark:text-emerald-400">
                        <CheckCircle2 className="size-3.5" />
                        {t("approved", { date: fmtDate(p.period_end) })}
                      </Badge>
                    ) : p.status === "rejected" ? (
                      <Badge variant="outline" className="border-destructive/40 text-destructive" title={p.review_note}>
                        <XCircle className="size-3.5" />
                        {t("rejected")}
                      </Badge>
                    ) : (
                      <Badge variant="outline" className="border-sky-500/40 text-sky-700 dark:text-sky-400">
                        <Clock className="size-3.5" />
                        {t("pending")}
                      </Badge>
                    )}
                  </span>
                  {p.status === "rejected" && p.review_note && (
                    <p className="w-full text-xs text-muted-foreground">{p.review_note}</p>
                  )}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
