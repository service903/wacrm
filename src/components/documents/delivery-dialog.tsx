"use client";

// The popup after a document is sent: what happened on WhatsApp and on
// email. When the customer has no email address, staff can type one here;
// it is saved to the contact and the document is emailed at once.
//
// Any screen opens it with showDelivery(...) after a send that returned a
// `delivery` (see src/lib/documents/deliver.ts).

import { useEffect, useState } from "react";
import { CheckCircle2, CircleSlash, Loader2, Mail, MessageCircle, XCircle } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { confirmSend, previewFrom } from "@/components/send-preview/confirm-send-dialog";

export type DeliveryKind = "invoice" | "quotation" | "reminder";
type ChannelStatus = "sent" | "failed" | "skipped";
export interface DeliveryResult {
  whatsapp: { status: ChannelStatus; detail: string | null };
  email: { status: ChannelStatus; detail: string | null; to: string | null };
}
interface Shown {
  kind: DeliveryKind;
  id: string;
  number: string;
  delivery: DeliveryResult;
}

const EVENT = "crm:delivery";
const REASONS = ["not_connected", "no_chat", "no_email", "off", "not_setup"];

/** Opens the popup. Safe to call with a missing delivery (does nothing). */
export function showDelivery(kind: DeliveryKind, doc: { id: string; number: string } | null | undefined, delivery: DeliveryResult | null | undefined) {
  if (!doc || !delivery || typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<Shown>(EVENT, { detail: { kind, id: doc.id, number: doc.number, delivery } }));
}

function Row({ icon, label, status, text }: { icon: React.ReactNode; label: string; status: ChannelStatus; text: string }) {
  const mark =
    status === "sent" ? (
      <CheckCircle2 className="size-5 shrink-0 text-emerald-600" />
    ) : status === "failed" ? (
      <XCircle className="size-5 shrink-0 text-red-600" />
    ) : (
      <CircleSlash className="size-5 shrink-0 text-muted-foreground" />
    );
  return (
    <div className="flex items-start gap-3 rounded-lg border border-border p-3">
      <div className="mt-0.5 text-muted-foreground">{icon}</div>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-foreground">{label}</p>
        <p className="break-words text-sm text-muted-foreground">{text}</p>
      </div>
      {mark}
    </div>
  );
}

export function DeliveryDialog() {
  const t = useTranslations("Delivery");
  const [shown, setShown] = useState<Shown | null>(null);
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const on = (e: Event) => {
      setShown((e as CustomEvent<Shown>).detail);
      setEmail("");
      setError(null);
    };
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, []);

  if (!shown) return null;
  const { whatsapp, email: mail } = shown.delivery;
  const reached = whatsapp.status === "sent" || mail.status === "sent";
  const reason = (d: string | null) => (d && REASONS.includes(d) ? t(`reason.${d}`) : d || t("notSent"));

  const waText = whatsapp.status === "sent" ? t("sent") : whatsapp.status === "failed" ? t("failed", { error: reason(whatsapp.detail) }) : reason(whatsapp.detail);
  const mailText =
    mail.status === "sent"
      ? t("sentTo", { to: mail.to ?? "" })
      : mail.status === "failed"
        ? t("failed", { error: reason(mail.detail) })
        : reason(mail.detail);

  const sendEmail = async (address?: string) => {
    const check = previewFrom("/api/documents/preview", { kind: shown.kind, id: shown.id, emailNow: true, ...(address ? { email: address.trim() } : {}) });
    if (!(await confirmSend(check))) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/documents/email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: shown.kind, id: shown.id, ...(address ? { email: address.trim() } : {}) }),
      });
      const d = await res.json().catch(() => ({}));
      if (d.email) setShown({ ...shown, delivery: { ...shown.delivery, email: d.email } });
      if (!res.ok) setError(d.error ?? t("notSent"));
    } finally {
      setBusy(false);
    }
  };

  const askEmail = mail.status === "skipped" && mail.detail === "no_email";
  const canEmailNow = (mail.status === "skipped" && mail.detail === "off") || mail.status === "failed";

  return (
    <Dialog open onOpenChange={(o) => !o && setShown(null)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{reached ? t("titleSent", { number: shown.number }) : t("titleNotSent", { number: shown.number })}</DialogTitle>
          <DialogDescription>{t(`kind.${shown.kind}`)}</DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <Row icon={<MessageCircle className="size-4" />} label="WhatsApp" status={whatsapp.status} text={waText} />
          <Row icon={<Mail className="size-4" />} label={t("email")} status={mail.status} text={mailText} />
        </div>
        {askEmail && (
          <form
            className="space-y-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (email.trim()) void sendEmail(email);
            }}
          >
            <p className="text-sm text-muted-foreground">{t("addEmailHint")}</p>
            <div className="flex gap-2">
              <Input type="email" inputMode="email" placeholder="customer@example.com" value={email} onChange={(e) => setEmail(e.target.value)} />
              <Button type="submit" disabled={busy || !email.trim()}>
                {busy && <Loader2 className="size-4 animate-spin" />}
                {t("sendByEmail")}
              </Button>
            </div>
          </form>
        )}
        {error && <p className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          {canEmailNow && (
            <Button variant="outline" onClick={() => void sendEmail()} disabled={busy}>
              {busy && <Loader2 className="size-4 animate-spin" />}
              {mail.status === "failed" ? t("retryEmail") : t("emailNow")}
            </Button>
          )}
          <Button onClick={() => setShown(null)}>{t("done")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Small email mark for document lists: emailed, or the email failed. */
export function EmailMark({ sentAt, to, error }: { sentAt?: string | null; to?: string | null; error?: string | null }) {
  const t = useTranslations("Delivery");
  if (sentAt) {
    return (
      <span className="mt-0.5 flex items-center gap-1 text-emerald-700 dark:text-emerald-400" title={to ?? undefined}>
        <Mail className="size-3.5" />
        {t("emailed")}
      </span>
    );
  }
  if (error) {
    return (
      <span className="mt-0.5 flex items-center gap-1 text-amber-700 dark:text-amber-400" title={error}>
        <Mail className="size-3.5" />
        {t("emailFailed")}
      </span>
    );
  }
  return null;
}
