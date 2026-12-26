"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, ReceiptText } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useCan } from "@/hooks/use-can";
import { GST_STATES, isValidGstin } from "@/lib/invoices/gst";
import { QUOTE_TERMS_KINDS, QUOTE_TERMS_MAX, suggestedQuoteTerms } from "@/lib/quotations/terms";
import { cn } from "@/lib/utils";

const SELECT_CLASS =
  "h-9 w-full rounded-lg border border-input bg-transparent px-2 text-sm text-foreground outline-none focus-visible:border-ring dark:bg-input/30";

interface Form {
  legalName: string;
  tradeName: string;
  gstRegistered: boolean;
  gstin: string;
  address: string;
  stateCode: string;
  phone: string;
  email: string;
  prefix: string;
  bankDetails: string;
  terms: string;
  quoteTerms: string;
  defaultGstRate: string;
  defaultHsnSac: string;
  autoSend: boolean;
  quotePrefix: string;
  quoteValidDays: string;
  quoteFollowupDays: string;
  quoteSign: boolean;
  receiptAuto: boolean;
  untaxedTitle: "invoice" | "bill_of_supply";
  gstTitle: "tax_invoice" | "invoice";
  brandColor: string | null;
  lutArn: string;
  emailDocs: string[];
}

const EMPTY: Form = {
  legalName: "",
  tradeName: "",
  gstRegistered: true,
  gstin: "",
  address: "",
  stateCode: "32",
  phone: "",
  email: "",
  prefix: "INV",
  bankDetails: "",
  terms: "",
  quoteTerms: "",
  defaultGstRate: "18",
  defaultHsnSac: "",
  autoSend: true,
  quotePrefix: "QT",
  quoteValidDays: "15",
  quoteFollowupDays: "3",
  quoteSign: false,
  receiptAuto: false,
  untaxedTitle: "invoice",
  gstTitle: "tax_invoice",
  brandColor: null,
  lutArn: "",
  emailDocs: ["invoice", "quotation", "reminder"],
};

/**
 * Settings > Invoices. The business's own details, printed on every GST
 * invoice the CRM makes. The business types these in itself.
 */
export function InvoiceSettings() {
  const t = useTranslations("InvoiceSettings");
  const canEdit = useCan("edit-settings");
  const [loaded, setLoaded] = useState(false);
  const [form, setForm] = useState<Form>(EMPTY);
  const [saving, setSaving] = useState(false);

  const set = <K extends keyof Form>(key: K, value: Form[K]) => setForm((f) => ({ ...f, [key]: value }));

  useEffect(() => {
    let cancelled = false;
    fetch("/api/invoices/settings", { cache: "no-store" })
      .then((r) => r.json().then((d) => ({ ok: r.ok, d })))
      .then(({ ok, d }) => {
        if (cancelled) return;
        if (!ok) toast.error(d.error ?? t("loadError"));
        const s = d.settings;
        if (s) {
          setForm({
            legalName: s.legalName ?? "",
            tradeName: s.tradeName ?? "",
            gstRegistered: s.gstRegistered !== false,
            gstin: s.gstin ?? "",
            address: s.address ?? "",
            stateCode: s.stateCode || "32",
            phone: s.phone ?? "",
            email: s.email ?? "",
            prefix: s.prefix ?? "INV",
            bankDetails: s.bankDetails ?? "",
            terms: s.terms ?? "",
            quoteTerms: s.quoteTerms ?? "",
            defaultGstRate: String(s.defaultGstRate ?? 0),
            defaultHsnSac: s.defaultHsnSac ?? "",
            autoSend: s.autoSend !== false,
            quotePrefix: s.quotePrefix ?? "QT",
            quoteValidDays: String(s.quoteValidDays ?? 15),
            quoteFollowupDays: String(s.quoteFollowupDays ?? 3),
            quoteSign: s.quoteSign === true,
            receiptAuto: s.receiptAuto === true,
            untaxedTitle: s.untaxedTitle === "bill_of_supply" ? "bill_of_supply" : "invoice",
            gstTitle: s.gstTitle === "invoice" ? "invoice" : "tax_invoice",
            brandColor: s.brandColor ?? null,
            lutArn: s.lutArn ?? "",
            emailDocs: Array.isArray(s.emailDocs) ? s.emailDocs : ["invoice", "quotation", "reminder"],
          });
        }
        setLoaded(true);
      })
      .catch(() => !cancelled && setLoaded(true));
    return () => {
      cancelled = true;
    };
  }, [t]);

  const gstinBad = form.gstRegistered && form.gstin.length > 0 && !isValidGstin(form.gstin);
  const prefix = form.prefix.toUpperCase() || "INV";

  const save = async () => {
    setSaving(true);
    try {
      const res = await fetch("/api/invoices/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...form,
          defaultGstRate: Number(form.defaultGstRate || 0),
          quoteValidDays: Number(form.quoteValidDays || 15),
          quoteFollowupDays: Number(form.quoteFollowupDays || 0),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) toast.error(data.error ?? t("saveError"));
      else toast.success(t("saved"));
    } finally {
      setSaving(false);
    }
  };

  if (!canEdit) {
    return (
      <Card>
        <CardContent className="py-6 text-sm text-muted-foreground">{t("adminOnly")}</CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ReceiptText className="size-4 text-emerald-600" />
          {t("title")}
        </CardTitle>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {!loaded ? (
          <Loader2 className="size-5 animate-spin text-primary" />
        ) : (
          <>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="inv-legal" className="text-xs">{t("legalName")}</Label>
                <Input id="inv-legal" maxLength={120} value={form.legalName} onChange={(e) => set("legalName", e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="inv-trade" className="text-xs">{t("tradeName")}</Label>
                <Input id="inv-trade" maxLength={120} value={form.tradeName} onChange={(e) => set("tradeName", e.target.value)} />
              </div>
            </div>

            <div className="flex items-center justify-between gap-4 rounded-lg border border-border p-3">
              <div>
                <p className="text-sm font-medium text-foreground">{t("registered")}</p>
                <p className="text-xs text-muted-foreground">{t("registeredHint")}</p>
              </div>
              <Switch checked={form.gstRegistered} onCheckedChange={(v) => set("gstRegistered", v)} />
            </div>

            {form.gstRegistered && (
              <div className="space-y-1.5">
                <Label htmlFor="inv-gst-title" className="text-xs">{t("untaxedTitle")}</Label>
                <select
                  id="inv-gst-title"
                  className={SELECT_CLASS}
                  value={form.gstTitle}
                  onChange={(e) => set("gstTitle", e.target.value === "invoice" ? "invoice" : "tax_invoice")}
                >
                  <option value="tax_invoice">{t("titleTaxInvoice")}</option>
                  <option value="invoice">{t("titleInvoice")}</option>
                </select>
                <p className="text-xs text-muted-foreground">{t("gstTitleHint")}</p>
              </div>
            )}

            {form.gstRegistered && (
              <div className="space-y-1.5">
                <Label htmlFor="inv-lut" className="text-xs">{t("lutArn")}</Label>
                <Input
                  id="inv-lut"
                  maxLength={30}
                  placeholder="AD320326001234X"
                  value={form.lutArn}
                  onChange={(e) => set("lutArn", e.target.value.toUpperCase().replace(/\s/g, ""))}
                />
                <p className="text-xs text-muted-foreground">{t("lutArnHint")}</p>
              </div>
            )}

            {!form.gstRegistered && (
              <div className="space-y-1.5">
                <Label htmlFor="inv-title" className="text-xs">{t("untaxedTitle")}</Label>
                <select
                  id="inv-title"
                  className={SELECT_CLASS}
                  value={form.untaxedTitle}
                  onChange={(e) => set("untaxedTitle", e.target.value === "bill_of_supply" ? "bill_of_supply" : "invoice")}
                >
                  <option value="invoice">{t("titleInvoice")}</option>
                  <option value="bill_of_supply">{t("titleBill")}</option>
                </select>
                <p className="text-xs text-muted-foreground">{t("untaxedTitleHint")}</p>
              </div>
            )}

            <div className="grid gap-4 sm:grid-cols-2">
              {form.gstRegistered && (
                <div className="space-y-1.5">
                  <Label htmlFor="inv-gstin" className="text-xs">{t("gstinLabelOptional")}</Label>
                  <Input
                    id="inv-gstin"
                    maxLength={15}
                    value={form.gstin}
                    placeholder="32ABCDE1234F1Z5"
                    onChange={(e) => {
                      const v = e.target.value.toUpperCase().replace(/\s/g, "");
                      set("gstin", v);
                      if (isValidGstin(v)) set("stateCode", v.slice(0, 2));
                    }}
                  />
                  {gstinBad && <p className="text-xs text-destructive">{t("gstinBad")}</p>}
                  {!form.gstin && <p className="text-xs text-muted-foreground">{t("gstinOptional")}</p>}
                </div>
              )}
              <div className="space-y-1.5">
                <Label htmlFor="inv-state" className="text-xs">{t("state")}</Label>
                <select id="inv-state" className={SELECT_CLASS} value={form.stateCode} onChange={(e) => set("stateCode", e.target.value)}>
                  {GST_STATES.map((s) => (
                    <option key={s.code} value={s.code}>
                      {s.name} ({s.code})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="inv-address" className="text-xs">{t("address")}</Label>
              <Textarea id="inv-address" rows={3} maxLength={400} value={form.address} onChange={(e) => set("address", e.target.value)} />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="inv-phone" className="text-xs">{t("phone")}</Label>
                <Input id="inv-phone" maxLength={30} value={form.phone} onChange={(e) => set("phone", e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="inv-email" className="text-xs">{t("email")}</Label>
                <Input id="inv-email" type="email" maxLength={120} value={form.email} onChange={(e) => set("email", e.target.value)} />
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label htmlFor="inv-prefix" className="text-xs">{t("prefix")}</Label>
                <Input
                  id="inv-prefix"
                  maxLength={4}
                  value={form.prefix}
                  onChange={(e) => set("prefix", e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))}
                />
                <p className="text-xs text-muted-foreground">{t("prefixHint", { example: `${prefix}/26-27/0001` })}</p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="inv-rate" className="text-xs">{t("defaultRate")}</Label>
                <select
                  id="inv-rate"
                  className={SELECT_CLASS}
                  value={form.defaultGstRate}
                  onChange={(e) => set("defaultGstRate", e.target.value)}
                  disabled={!form.gstRegistered}
                >
                  {["0", "3", "5", "12", "18", "28", "40"].map((r) => (
                    <option key={r} value={r}>{r}%</option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="inv-hsn" className="text-xs">{t("defaultHsn")}</Label>
                <Input
                  id="inv-hsn"
                  inputMode="numeric"
                  maxLength={8}
                  value={form.defaultHsnSac}
                  placeholder="998231"
                  onChange={(e) => set("defaultHsnSac", e.target.value.replace(/\D/g, ""))}
                />
              </div>
            </div>
            <p className="-mt-2 text-xs text-muted-foreground">{t("defaultsHint")}</p>

            <div className="space-y-1.5">
              <Label htmlFor="inv-bank" className="text-xs">{t("bank")}</Label>
              <Textarea id="inv-bank" rows={2} maxLength={400} value={form.bankDetails} onChange={(e) => set("bankDetails", e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="inv-terms" className="text-xs">{t("terms")}</Label>
              <Textarea id="inv-terms" rows={2} maxLength={600} value={form.terms} onChange={(e) => set("terms", e.target.value)} />
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label htmlFor="inv-qprefix" className="text-xs">{t("quotePrefix")}</Label>
                <Input
                  id="inv-qprefix"
                  maxLength={4}
                  value={form.quotePrefix}
                  onChange={(e) => set("quotePrefix", e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))}
                />
                <p className="text-xs text-muted-foreground">
                  {t("prefixHint", { example: `${form.quotePrefix || "QT"}/26-27/0001` })}
                </p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="inv-qdays" className="text-xs">{t("quoteValidDays")}</Label>
                <Input
                  id="inv-qdays"
                  inputMode="numeric"
                  maxLength={3}
                  value={form.quoteValidDays}
                  onChange={(e) => set("quoteValidDays", e.target.value.replace(/\D/g, ""))}
                />
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="inv-qfollow" className="text-xs">{t("quoteFollowupDays")}</Label>
                <Input
                  id="inv-qfollow"
                  inputMode="numeric"
                  maxLength={2}
                  className="sm:w-32"
                  value={form.quoteFollowupDays}
                  onChange={(e) => set("quoteFollowupDays", e.target.value.replace(/\D/g, ""))}
                />
                <p className="text-xs text-muted-foreground">{t("quoteFollowupHint")}</p>
              </div>
            </div>
            <div className="flex items-start justify-between gap-4 rounded-lg border border-border p-3">
              <div>
                <p className="text-sm font-medium text-foreground">{t("quoteSign")}</p>
                <p className="text-xs text-muted-foreground">{t("quoteSignHint")}</p>
              </div>
              <Switch checked={form.quoteSign} onCheckedChange={(v) => set("quoteSign", v)} aria-label={t("quoteSign")} />
            </div>
            <div className="flex items-start justify-between gap-4 rounded-lg border border-border p-3">
              <div>
                <p className="text-sm font-medium text-foreground">{t("receiptAuto")}</p>
                <p className="text-xs text-muted-foreground">{t("receiptAutoHint")}</p>
              </div>
              <Switch checked={form.receiptAuto} onCheckedChange={(v) => set("receiptAuto", v)} aria-label={t("receiptAuto")} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="inv-qterms" className="text-xs">{t("quoteTerms")}</Label>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-muted-foreground">{t("quoteTermsSuggest")}</span>
                {QUOTE_TERMS_KINDS.map((kind) => (
                  <Button
                    key={kind}
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 text-xs"
                    onClick={() => {
                      if (form.quoteTerms.trim() && !window.confirm(t("quoteTermsReplace"))) return;
                      set("quoteTerms", suggestedQuoteTerms(Number(form.quoteValidDays || 15), kind));
                    }}
                  >
                    {t(`quoteTermsKind_${kind}`)}
                  </Button>
                ))}
              </div>
              <Textarea
                id="inv-qterms"
                rows={form.quoteTerms ? 8 : 2}
                maxLength={QUOTE_TERMS_MAX}
                value={form.quoteTerms}
                placeholder={t("quoteTermsPlaceholder")}
                onChange={(e) => set("quoteTerms", e.target.value)}
              />
              <p className="text-xs text-muted-foreground">{t("quoteTermsHint")}</p>
            </div>

            <ImageBox kind="logo" />

            <div className="space-y-1.5">
              <Label className="text-xs">{t("brandColor")}</Label>
              <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border p-3">
                {BRAND_SWATCHES.map((c) => (
                  <button
                    key={c}
                    type="button"
                    aria-label={c}
                    onClick={() => set("brandColor", c)}
                    className={cn(
                      "size-7 rounded-full border-2",
                      (form.brandColor ?? DEFAULT_BRAND) === c ? "border-foreground" : "border-transparent",
                    )}
                    style={{ backgroundColor: c }}
                  />
                ))}
                <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <input
                    type="color"
                    value={form.brandColor ?? DEFAULT_BRAND}
                    onChange={(e) => set("brandColor", e.target.value)}
                    className="size-7 cursor-pointer rounded border border-border bg-transparent p-0"
                  />
                  {t("customColor")}
                </label>
              </div>
              <p className="text-xs text-muted-foreground">{t("brandColorHint")}</p>
            </div>

            <ImageBox kind="signature" />

            <div className="flex items-center justify-between gap-4 rounded-lg border border-border p-3">
              <div>
                <p className="text-sm font-medium text-foreground">{t("autoSend")}</p>
                <p className="text-xs text-muted-foreground">{t("autoSendHint")}</p>
              </div>
              <Switch checked={form.autoSend} onCheckedChange={(v) => set("autoSend", v)} />
            </div>

            <div className="space-y-3 rounded-lg border border-border p-3">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <p className="text-sm font-medium text-foreground">{t("emailCopies")}</p>
                  <p className="text-xs text-muted-foreground">{t("emailCopiesHint")}</p>
                </div>
                <Switch
                  checked={form.emailDocs.length > 0}
                  onCheckedChange={(v) => set("emailDocs", v ? ["invoice", "quotation", "reminder"] : [])}
                />
              </div>
              {form.emailDocs.length > 0 && (
                <div className="flex flex-wrap gap-x-5 gap-y-2">
                  {(["invoice", "quotation", "reminder"] as const).map((k) => (
                    <label key={k} className="flex items-center gap-2 text-sm">
                      <Checkbox
                        checked={form.emailDocs.includes(k)}
                        onCheckedChange={(v) =>
                          set("emailDocs", v === true ? [...form.emailDocs.filter((x) => x !== k), k] : form.emailDocs.filter((x) => x !== k))
                        }
                      />
                      {t(`emailDoc.${k}`)}
                    </label>
                  ))}
                </div>
              )}
            </div>

            <Button onClick={save} disabled={saving || !form.legalName.trim() || gstinBad}>
              {saving && <Loader2 className="size-4 animate-spin" />}
              {t("save")}
            </Button>
          </>
        )}
      </CardContent>
    </Card>
  );
}

const DEFAULT_BRAND = "#033249";
const BRAND_SWATCHES = [DEFAULT_BRAND, "#1d4ed8", "#0f766e", "#15803d", "#c2410c", "#b91c1c", "#7e22ce", "#374151"];

/**
 * The logo (top left) or the signature (above "Authorised signatory").
 * Saved straight away (not with the form), and kept private.
 */
function ImageBox({ kind }: { kind: "logo" | "signature" }) {
  const t = useTranslations("InvoiceSettings");
  const K = kind === "logo" ? "Logo" : "Signature";
  const endpoint = `/api/invoices/${kind}`;
  const fileRef = useRef<HTMLInputElement>(null);
  const [version, setVersion] = useState(() => Date.now());
  const [hasImage, setHasImage] = useState(true);
  const [busy, setBusy] = useState(false);

  const upload = async (file: File) => {
    if (file.size > 1024 * 1024) {
      toast.error(t(`${kind}TooBig`));
      return;
    }
    setBusy(true);
    try {
      const body = new FormData();
      body.append("file", file);
      const res = await fetch(endpoint, { method: "PUT", body });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? t(`${kind}Error`));
        return;
      }
      setHasImage(true);
      setVersion(Date.now());
      toast.success(t(`${kind}Saved`));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    try {
      const res = await fetch(endpoint, { method: "DELETE" });
      if (!res.ok) toast.error(t(`${kind}Error`));
      else {
        setHasImage(false);
        toast.success(t(`${kind}Removed`));
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-1.5">
      <Label className="text-xs">{t(kind)}</Label>
      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border p-3">
        <div className="flex h-16 w-48 items-center justify-center rounded-md border border-dashed border-border bg-white">
          {hasImage ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              key={version}
              src={`${endpoint}?v=${version}`}
              alt={t(kind)}
              className="max-h-14 max-w-44 object-contain"
              onError={() => setHasImage(false)}
            />
          ) : (
            <span className="text-xs text-muted-foreground">{t(`no${K}`)}</span>
          )}
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" disabled={busy} onClick={() => fileRef.current?.click()}>
            {busy && <Loader2 className="size-4 animate-spin" />}
            {hasImage ? t(`change${K}`) : t(`upload${K}`)}
          </Button>
          {hasImage && (
            <Button variant="ghost" size="sm" disabled={busy} onClick={remove}>
              {t(`remove${K}`)}
            </Button>
          )}
        </div>
        <input
          ref={fileRef}
          type="file"
          accept="image/png,image/jpeg"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) void upload(f);
          }}
        />
      </div>
      <p className="text-xs text-muted-foreground">{t(`${kind}Hint`)}</p>
    </div>
  );
}
