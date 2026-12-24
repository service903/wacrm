"use client";

// "Check before sending": the window that opens before anything goes to a
// customer. It shows who gets it, on WhatsApp and/or email, and the exact
// text and files, with Cancel and "Confirm and send".
//
// Any screen calls `await confirmSend(...)` and only sends when it
// resolves true. Pass a ready preview, or a function that loads one (for
// invoices, quotations and reminders use previewDocument()).

import { useEffect, useState } from "react";
import { AlertTriangle, FileText, Loader2, Mail, MessageCircle, Users } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { PreviewPart, SendPreview } from "@/lib/send-preview/types";

type Loader = SendPreview | (() => Promise<SendPreview>);
interface Request {
  load: Loader;
  resolve: (ok: boolean, askPayment?: boolean) => void;
}

const EVENT = "crm:confirm-send";
let mounted = false;

/**
 * Opens the window and resolves true when the user confirms, false when
 * they cancel. Without the window on the page (should not happen inside
 * the dashboard) it falls back to the browser's own confirm box.
 */
export function confirmSend(load: Loader): Promise<boolean> {
  if (typeof window === "undefined") return Promise.resolve(false);
  if (!mounted) return Promise.resolve(window.confirm("Send this to the customer now?"));
  return new Promise((resolve) => {
    window.dispatchEvent(new CustomEvent<Request>(EVENT, { detail: { load, resolve } }));
  });
}

/** Like confirmSend, and says whether "Ask for payment now" was ticked. Null when cancelled. */
function confirmSendWithPayment(load: Loader): Promise<{ askPayment: boolean } | null> {
  if (!mounted) return confirmSend(load).then((ok) => (ok ? { askPayment: false } : null));
  return new Promise((done) => {
    const resolve: Request["resolve"] = (ok, askPayment) => done(ok ? { askPayment: askPayment === true } : null);
    window.dispatchEvent(new CustomEvent<Request>(EVENT, { detail: { load, resolve } }));
  });
}

export type DocumentKind = "invoice" | "quotation" | "reminder";
interface DocumentSendOptions {
  /** Send into this chat (the inbox's "Send invoice"). */
  conversationId?: string | null;
  /** No WhatsApp chat: send by email only. */
  emailOnly?: boolean;
}

/** Loads the server's preview of an invoice, quotation or payment reminder. */
export function previewDocument(kind: DocumentKind, id: string, opts: DocumentSendOptions = {}): () => Promise<SendPreview> {
  return async () => {
    const res = await fetch("/api/documents/preview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind,
        id,
        ...(opts.conversationId ? { conversationId: opts.conversationId } : {}),
        ...(opts.emailOnly ? { emailOnly: true } : {}),
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.preview) throw new Error(data.error ?? "Could not load the preview.");
    return data.preview as SendPreview;
  };
}

/** Loads a preview from an API that answers { preview } when sent preview: true. */
export function previewFrom(url: string, body: Record<string, unknown>): () => Promise<SendPreview> {
  return async () => {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...body, preview: true }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.preview) throw new Error(data.error ?? "Could not load the preview.");
    return data.preview as SendPreview;
  };
}

/**
 * Shows the window for an invoice, quotation or payment reminder, and
 * sends it only after "Confirm and send". Returns null when cancelled,
 * else the server's answer (ok false with data.error when it failed).
 */
export async function sendDocumentChecked(
  kind: DocumentKind,
  id: string,
  opts: DocumentSendOptions = {},
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): Promise<{ ok: boolean; data: any } | null> {
  const choice = await confirmSendWithPayment(previewDocument(kind, id, opts));
  if (!choice) return null;
  const url = kind === "quotation" ? `/api/quotations/${id}` : `/api/invoices/${id}`;
  const body =
    kind === "reminder"
      ? { action: "remind" }
      : {
          action: kind === "quotation" ? "send" : "resend",
          ...(opts.conversationId ? { conversationId: opts.conversationId } : {}),
          ...(opts.emailOnly ? { whatsapp: false } : {}),
          ...(kind === "quotation" && choice.askPayment ? { askPayment: true } : {}),
        };
  const res = await fetch(url, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  // The quotation went, but its payment request did not.
  if (data.quotation?.paymentError) toast.warning(data.quotation.paymentError, { duration: 10000 });
  return { ok: res.ok, data };
}

function Part({ part }: { part: PreviewPart }) {
  const t = useTranslations("SendCheck");
  return (
    <div className="space-y-2 rounded-lg border border-border bg-muted/40 p-3">
      {part.kind === "template" && <p className="text-xs font-medium uppercase text-muted-foreground">{t("template")}</p>}
      {part.subject && (
        <p className="text-sm">
          <span className="text-muted-foreground">{t("subject")}: </span>
          <span className="font-medium text-foreground">{part.subject}</span>
        </p>
      )}
      {part.fileName && (
        <div className="flex items-center gap-2 rounded-md border border-border bg-background px-2 py-1.5 text-sm">
          <FileText className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate">{part.fileName}</span>
          {part.fileUrl && (
            <a href={part.fileUrl} target="_blank" rel="noreferrer" className="shrink-0 text-primary underline-offset-2 hover:underline">
              {t("openFile")}
            </a>
          )}
        </div>
      )}
      {part.header && <p className="text-sm font-semibold text-foreground">{part.header}</p>}
      {part.text && <p className="whitespace-pre-wrap break-words text-sm text-foreground">{part.text}</p>}
      {part.buttons && part.buttons.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {part.buttons.map((b, i) => (
            <span key={i} className="rounded-full border border-border bg-background px-3 py-1 text-xs font-medium text-primary">
              {b}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

export function ConfirmSendDialog() {
  const t = useTranslations("SendCheck");
  const [req, setReq] = useState<Request | null>(null);
  const [preview, setPreview] = useState<SendPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [askPayment, setAskPayment] = useState(false);

  useEffect(() => {
    mounted = true;
    const on = (e: Event) => {
      const r = (e as CustomEvent<Request>).detail;
      setReq((old) => {
        old?.resolve(false);
        return r;
      });
      setError(null);
      setAskPayment(false);
      if (typeof r.load === "function") {
        setPreview(null);
        r.load().then(setPreview, (err: unknown) => setError(err instanceof Error ? err.message : t("loadFailed")));
      } else {
        setPreview(r.load);
      }
    };
    window.addEventListener(EVENT, on);
    return () => {
      mounted = false;
      window.removeEventListener(EVENT, on);
    };
  }, [t]);

  if (!req) return null;
  const close = (ok: boolean) => {
    req.resolve(ok, askPayment);
    setReq(null);
    setPreview(null);
  };

  const wa = preview?.parts.filter((p) => p.channel === "whatsapp") ?? [];
  const mail = preview?.parts.filter((p) => p.channel === "email") ?? [];
  const nothing = preview !== null && wa.length === 0 && mail.length === 0;
  const r = preview?.recipient;

  return (
    <Dialog open onOpenChange={(o) => !o && close(false)}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>{preview?.title ?? t("loading")}</DialogDescription>
        </DialogHeader>

        {!preview && !error && (
          <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            {t("loading")}
          </div>
        )}
        {error && <p className="text-sm text-destructive">{error}</p>}

        {preview && r && (
          <div className="space-y-4">
            <div className="space-y-1 rounded-lg border border-border p-3 text-sm">
              <p>
                <span className="text-muted-foreground">{t("to")}: </span>
                <span className="font-medium text-foreground">{r.name || t("noName")}</span>
              </p>
              {typeof r.count === "number" && (
                <p className="flex items-center gap-2">
                  <Users className="size-4 text-muted-foreground" />
                  {t("people", { count: r.count })}
                </p>
              )}
              {r.whatsapp && wa.length > 0 && (
                <p className="flex items-center gap-2">
                  <MessageCircle className="size-4 text-muted-foreground" />
                  {r.whatsapp}
                </p>
              )}
              {r.email && mail.length > 0 && (
                <p className="flex items-center gap-2">
                  <Mail className="size-4 text-muted-foreground" />
                  {r.email}
                </p>
              )}
            </div>

            {preview.notes.length > 0 && (
              <ul className="space-y-1 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
                {preview.notes.map((n, i) => (
                  <li key={i} className="flex gap-2">
                    <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                    <span>{n}</span>
                  </li>
                ))}
              </ul>
            )}

            {wa.length > 0 && (
              <section className="space-y-2">
                <h3 className="flex items-center gap-2 text-sm font-semibold">
                  <MessageCircle className="size-4" />
                  {t("onWhatsApp")}
                </h3>
                {wa.map((p, i) => (
                  <Part key={i} part={p} />
                ))}
                {preview.payment && (
                  <div className="space-y-2">
                    <label className="flex items-start gap-2.5 rounded-lg border border-border p-3 text-sm">
                      <Checkbox
                        className="mt-0.5"
                        checked={askPayment}
                        disabled={"reason" in preview.payment}
                        onCheckedChange={(v) => setAskPayment(v === true)}
                      />
                      <span>
                        <span className="font-medium text-foreground">{t("askPayment")}</span>
                        <span className="block text-xs text-muted-foreground">
                          {"reason" in preview.payment ? preview.payment.reason : t("askPaymentHint")}
                        </span>
                      </span>
                    </label>
                    {askPayment && "part" in preview.payment && <Part part={preview.payment.part} />}
                  </div>
                )}
              </section>
            )}
            {mail.length > 0 && (
              <section className="space-y-2">
                <h3 className="flex items-center gap-2 text-sm font-semibold">
                  <Mail className="size-4" />
                  {t("byEmail")}
                </h3>
                {mail.map((p, i) => (
                  <Part key={i} part={p} />
                ))}
              </section>
            )}
            {nothing && <p className="text-sm text-destructive">{t("nothingToSend")}</p>}
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => close(false)}>
            {t("cancel")}
          </Button>
          <Button onClick={() => close(true)} disabled={!preview || nothing || !!error}>
            {t("confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
