"use client";

import { useEffect, useState } from "react";
import { ExternalLink, IndianRupee, Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useCan } from "@/hooks/use-can";
import { CONFIG_NAME_MAX, PAYMENT_GATEWAYS, type PaymentGateway } from "@/lib/payments/whatsapp-pay";

const GATEWAY_NAMES: Record<PaymentGateway, string> = {
  razorpay: "Razorpay",
  payu: "PayU",
  billdesk: "BillDesk",
  zaakpay: "Zaakpay",
  upi: "UPI ID (VPA)",
};

/**
 * Settings > Payments. The payment configuration itself (gateway
 * account or UPI ID) is created once in WhatsApp Manager; here the
 * business just tells the CRM its name.
 */
export function PaymentsSettings() {
  const t = useTranslations("PaymentsSettings");
  const canEdit = useCan("edit-settings");
  const [loaded, setLoaded] = useState(false);
  const [gateway, setGateway] = useState<PaymentGateway>("razorpay");
  const [name, setName] = useState("");
  const [physical, setPhysical] = useState(false);
  const [autoConfirm, setAutoConfirm] = useState(true);
  const [saving, setSaving] = useState(false);
  // WhatsApp Pay is on when settings are saved.
  const [isOn, setIsOn] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/payments/settings", { cache: "no-store" })
      .then((r) => r.json().then((d) => ({ ok: r.ok, d })))
      .then(({ ok, d }) => {
        if (cancelled) return;
        if (!ok) toast.error(d.error ?? t("loadError"));
        const s = d.settings;
        if (s) {
          setGateway(s.gateway);
          setName(s.configurationName ?? "");
          setPhysical(s.goodsType === "physical-goods");
          setAutoConfirm(s.autoConfirm !== false);
          setIsOn(true);
        }
        setLoaded(true);
      })
      .catch(() => !cancelled && setLoaded(true));
    return () => {
      cancelled = true;
    };
  }, [t]);

  const save = async () => {
    setSaving(true);
    try {
      const res = await fetch("/api/payments/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          gateway,
          configurationName: name,
          goodsType: physical ? "physical-goods" : "digital-goods",
          autoConfirm,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) toast.error(data.error ?? t("saveError"));
      else {
        toast.success(t("saved"));
        setIsOn(true);
      }
    } finally {
      setSaving(false);
    }
  };

  const turnOff = async () => {
    if (!window.confirm(t("turnOffConfirm"))) return;
    setSaving(true);
    try {
      const res = await fetch("/api/payments/settings", { method: "DELETE" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) toast.error(data.error ?? t("saveError"));
      else {
        toast.success(t("turnedOff"));
        setIsOn(false);
      }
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
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <IndianRupee className="size-4 text-emerald-600" />
            {t("title")}
          </CardTitle>
          <CardDescription>{t("description")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="space-y-2 rounded-lg border border-border bg-muted/30 p-3 text-sm">
            <p className="font-medium text-foreground">{t("setupTitle")}</p>
            <ol className="list-decimal space-y-1 pl-5 text-muted-foreground">
              <li>{t("setup1")}</li>
              <li>{t("setup2")}</li>
              <li>{t("setup3")}</li>
              <li>{t("setup4")}</li>
            </ol>
            <a
              href="https://business.facebook.com/wa/manage/home/"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
            >
              {t("openManager")}
              <ExternalLink className="size-3" />
            </a>
          </div>

          {!loaded ? (
            <Loader2 className="size-5 animate-spin text-primary" />
          ) : (
            <>
              <div className="space-y-1.5">
                <Label className="text-xs">{t("gatewayLabel")}</Label>
                <div className="flex flex-wrap gap-2">
                  {PAYMENT_GATEWAYS.map((g) => (
                    <button
                      key={g}
                      type="button"
                      onClick={() => setGateway(g)}
                      className={
                        gateway === g
                          ? "rounded-md border border-primary bg-primary/10 px-3 py-1.5 text-sm font-medium text-primary"
                          : "rounded-md border border-border px-3 py-1.5 text-sm text-muted-foreground hover:text-foreground"
                      }
                    >
                      {GATEWAY_NAMES[g]}
                    </button>
                  ))}
                </div>
                {gateway === "upi" && <p className="text-xs text-amber-600">{t("upiNote")}</p>}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="pay-config" className="text-xs">
                  {t("configLabel")}
                </Label>
                <Input
                  id="pay-config"
                  value={name}
                  maxLength={CONFIG_NAME_MAX}
                  placeholder={t("configPlaceholder")}
                  onChange={(e) => setName(e.target.value)}
                />
                <p className="text-xs text-muted-foreground">{t("configHint")}</p>
              </div>

              <label className="flex items-start justify-between gap-4">
                <span>
                  <span className="block text-sm font-medium text-foreground">{t("autoConfirmLabel")}</span>
                  <span className="block text-xs text-muted-foreground">{t("autoConfirmHint")}</span>
                </span>
                <Switch checked={autoConfirm} onCheckedChange={setAutoConfirm} />
              </label>

              <label className="flex items-start justify-between gap-4">
                <span>
                  <span className="block text-sm font-medium text-foreground">{t("physicalLabel")}</span>
                  <span className="block text-xs text-muted-foreground">{t("physicalHint")}</span>
                </span>
                <Switch checked={physical} onCheckedChange={setPhysical} />
              </label>

              <p className="text-xs text-muted-foreground">{isOn ? t("statusOn") : t("statusOff")}</p>
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => void save()} disabled={saving || !name.trim()}>
                  {saving && <Loader2 className="size-4 animate-spin" />}
                  {isOn ? t("save") : t("turnOn")}
                </Button>
                {isOn && (
                  <Button variant="outline" onClick={() => void turnOff()} disabled={saving}>
                    {t("turnOff")}
                  </Button>
                )}
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
