"use client";

import { useEffect, useMemo, useState } from "react";
import QRCode from "qrcode";
import { Check, Copy, Download, ExternalLink, MessageCircle, QrCode } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  DEFAULT_WIDGET_COLOR,
  MAX_GREETING,
  MAX_LABEL,
  MAX_PREFILL,
  buildWaLink,
  buildWidgetSnippet,
  isHexColor,
} from "@/lib/growth/chat-link";
import { cn } from "@/lib/utils";

/**
 * Settings > Website & QR. A wa.me link, a printable QR code and a
 * "Chat with us" button for any website - all opening a WhatsApp chat
 * with the business number, message already typed in.
 */
export function ChatWidgetSettings() {
  const t = useTranslations("ChatWidget");
  const [phone, setPhone] = useState("");
  const [text, setText] = useState(() => t("defaultText"));
  const [label, setLabel] = useState(() => t("defaultLabel"));
  const [greeting, setGreeting] = useState(() => t("defaultGreeting"));
  const [showGreeting, setShowGreeting] = useState(true);
  const [left, setLeft] = useState(false);
  const [color, setColor] = useState(DEFAULT_WIDGET_COLOR);
  const [qr, setQr] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [origin, setOrigin] = useState("https://crm.lglright.com");

  // Prefill the connected business number.
  useEffect(() => {
    let cancelled = false;
    fetch("/api/whatsapp/health", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        const n = d?.displayPhoneNumber ?? null;
        if (!cancelled && typeof n === "string") setPhone((cur) => cur || n);
      })
      .catch(() => undefined);
    const o = window.location.origin;
    queueMicrotask(() => !cancelled && setOrigin(o));
    return () => {
      cancelled = true;
    };
  }, []);

  const link = useMemo(() => buildWaLink(phone, text), [phone, text]);
  const snippet = useMemo(
    () =>
      buildWidgetSnippet(origin, {
        phone,
        text,
        label,
        greeting: showGreeting ? greeting : "",
        position: left ? "left" : "right",
        color: isHexColor(color) ? color : DEFAULT_WIDGET_COLOR,
      }),
    [origin, phone, text, label, greeting, showGreeting, left, color],
  );

  useEffect(() => {
    let cancelled = false;
    if (!link) {
      queueMicrotask(() => !cancelled && setQr(null));
      return;
    }
    QRCode.toDataURL(link, { width: 512, margin: 2, errorCorrectionLevel: "M" })
      .then((url) => !cancelled && setQr(url))
      .catch(() => !cancelled && setQr(null));
    return () => {
      cancelled = true;
    };
  }, [link]);

  const copy = async (value: string, key: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(key);
      toast.success(t("copied"));
      window.setTimeout(() => setCopied(null), 2500);
    } catch {
      toast.error(t("copyFailed"));
    }
  };

  const downloadQr = () => {
    if (!qr) return;
    const a = document.createElement("a");
    a.href = qr;
    a.download = "whatsapp-qr.png";
    a.click();
  };

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <MessageCircle className="size-4 text-emerald-600" />
            {t("linkTitle")}
          </CardTitle>
          <CardDescription>{t("linkDesc")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="cw-phone" className="text-xs">
                {t("phoneLabel")}
              </Label>
              <Input
                id="cw-phone"
                inputMode="tel"
                value={phone}
                placeholder="+91 90745 11603"
                onChange={(e) => setPhone(e.target.value)}
              />
              {phone && !link && <p className="text-xs text-destructive">{t("phoneInvalid")}</p>}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cw-text" className="text-xs">
                {t("textLabel")}
              </Label>
              <Input id="cw-text" value={text} maxLength={MAX_PREFILL} onChange={(e) => setText(e.target.value)} />
            </div>
          </div>
          {link && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/30 p-2">
              <code className="min-w-0 flex-1 truncate px-1 text-xs text-foreground">{link}</code>
              <Button size="sm" variant="outline" onClick={() => void copy(link, "link")}>
                {copied === "link" ? <Check className="size-4" /> : <Copy className="size-4" />}
                {t("copyLink")}
              </Button>
              <a
                href={link}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 px-2 text-xs text-primary hover:underline"
              >
                {t("tryIt")}
                <ExternalLink className="size-3" />
              </a>
            </div>
          )}
          <p className="text-xs text-muted-foreground">{t("linkUses")}</p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <QrCode className="size-4 text-primary" />
            {t("qrTitle")}
          </CardTitle>
          <CardDescription>{t("qrDesc")}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center gap-6">
          <div className="flex size-44 items-center justify-center rounded-xl border border-border bg-white p-2">
            {qr ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={qr} alt={t("qrAlt")} className="size-full" />
            ) : (
              <QrCode className="size-10 text-muted-foreground" />
            )}
          </div>
          <div className="space-y-2">
            <Button onClick={downloadQr} disabled={!qr}>
              <Download className="size-4" />
              {t("downloadQr")}
            </Button>
            <p className="max-w-xs text-xs text-muted-foreground">{t("qrUses")}</p>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <MessageCircle className="size-4 text-emerald-600" />
            {t("widgetTitle")}
          </CardTitle>
          <CardDescription>{t("widgetDesc")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="cw-label" className="text-xs">
                {t("buttonLabel")}
              </Label>
              <Input
                id="cw-label"
                value={label}
                maxLength={MAX_LABEL}
                placeholder={t("buttonLabelPlaceholder")}
                onChange={(e) => setLabel(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cw-color" className="text-xs">
                {t("colorLabel")}
              </Label>
              <div className="flex items-center gap-2">
                <input
                  id="cw-color"
                  type="color"
                  value={isHexColor(color) ? color : DEFAULT_WIDGET_COLOR}
                  onChange={(e) => setColor(e.target.value)}
                  className="h-9 w-12 cursor-pointer rounded-md border border-border bg-transparent"
                />
                <Button size="sm" variant="ghost" onClick={() => setColor(DEFAULT_WIDGET_COLOR)}>
                  {t("resetColor")}
                </Button>
              </div>
            </div>
          </div>

          <label className="flex items-start justify-between gap-4">
            <span>
              <span className="block text-sm font-medium text-foreground">{t("greetingToggle")}</span>
              <span className="block text-xs text-muted-foreground">{t("greetingHint")}</span>
            </span>
            <Switch checked={showGreeting} onCheckedChange={setShowGreeting} />
          </label>
          {showGreeting && (
            <Input value={greeting} maxLength={MAX_GREETING} onChange={(e) => setGreeting(e.target.value)} />
          )}

          <div className="flex gap-2">
            {(["right", "left"] as const).map((side) => (
              <button
                key={side}
                type="button"
                onClick={() => setLeft(side === "left")}
                className={cn(
                  "rounded-md border px-3 py-1.5 text-sm",
                  (side === "left") === left
                    ? "border-primary bg-primary/10 font-medium text-primary"
                    : "border-border text-muted-foreground hover:text-foreground",
                )}
              >
                {side === "right" ? t("bottomRight") : t("bottomLeft")}
              </button>
            ))}
          </div>

          {/* Preview */}
          <div className="relative h-44 overflow-hidden rounded-xl border border-border bg-gradient-to-br from-muted/60 to-muted/20">
            <p className="p-3 text-xs text-muted-foreground">{t("previewNote")}</p>
            <div className={cn("absolute bottom-3 flex flex-col gap-2", left ? "left-3 items-start" : "right-3 items-end")}>
              {showGreeting && greeting.trim() && (
                <div className="max-w-[220px] rounded-xl bg-white px-3 py-2 text-xs text-neutral-900 shadow-md">
                  {greeting}
                </div>
              )}
              <span
                className="inline-flex items-center gap-2 rounded-full px-3.5 py-2.5 text-sm font-semibold text-white shadow-lg"
                style={{ background: isHexColor(color) ? color : DEFAULT_WIDGET_COLOR }}
              >
                <MessageCircle className="size-5" />
                {label.trim() || null}
              </span>
            </div>
          </div>

          {snippet ? (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-medium text-foreground">{t("codeTitle")}</p>
                <Button size="sm" variant="outline" onClick={() => void copy(snippet, "snippet")}>
                  {copied === "snippet" ? <Check className="size-4" /> : <Copy className="size-4" />}
                  {t("copyCode")}
                </Button>
              </div>
              <pre className="overflow-x-auto whitespace-pre-wrap break-all rounded-md border border-border bg-muted/40 p-3 text-[11px] leading-snug text-foreground">
                {snippet}
              </pre>
              <ul className="list-disc space-y-1 pl-5 text-xs text-muted-foreground">
                <li>{t("howAnySite")}</li>
                <li>{t("howOdoo")}</li>
                <li>{t("howWordpress")}</li>
              </ul>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">{t("needPhone")}</p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
