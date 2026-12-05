"use client";

import { useEffect, useState } from "react";
import { Loader2, ReceiptText } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useCan } from "@/hooks/use-can";
import { GST_STATES, isValidGstin } from "@/lib/invoices/gst";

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
  defaultGstRate: string;
  defaultHsnSac: string;
  autoSend: boolean;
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
  defaultGstRate: "18",
  defaultHsnSac: "",
  autoSend: true,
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
            defaultGstRate: String(s.defaultGstRate ?? 0),
            defaultHsnSac: s.defaultHsnSac ?? "",
            autoSend: s.autoSend !== false,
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
        body: JSON.stringify({ ...form, defaultGstRate: Number(form.defaultGstRate || 0) }),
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

            <div className="flex items-center justify-between gap-4 rounded-lg border border-border p-3">
              <div>
                <p className="text-sm font-medium text-foreground">{t("autoSend")}</p>
                <p className="text-xs text-muted-foreground">{t("autoSendHint")}</p>
              </div>
              <Switch checked={form.autoSend} onCheckedChange={(v) => set("autoSend", v)} />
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
