"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { format } from "date-fns";
import Link from "next/link";
import { Inbox, Loader2, Paperclip, Send } from "lucide-react";
import { toast } from "sonner";
import { confirmSend } from "@/components/send-preview/confirm-send-dialog";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import type { EmailRecipient } from "@/lib/companies/companies";

import { RichEmailEditor, textToEditorHtml } from "./rich-email-editor";

/** What to email: a contact, or an invoice / quotation (sent as a PDF). */
export type EmailTarget =
  | { contactId: string }
  /** Everyone saved for a company, in one email. */
  | { companyId: string }
  | { invoiceId: string }
  | { quotationId: string }
  /** Platform operators: the sign-up invite for an approved email. */
  | { inviteEmail: string };

/** One of the contact's email conversations. */
interface HistoryItem {
  id: string;
  subject: string;
  snippet: string;
  has_inbound: boolean;
  last_message_at: string;
}

interface Prefill {
  configured: boolean;
  to: string | null;
  draft: { subject: string; body: string } | null;
  attachment: string | null;
  signature: string;
  history: HistoryItem[];
  /** For a company: its name and every address saved for it. */
  company?: string;
  recipients?: EmailRecipient[];
}

/** One email can go to at most this many addresses. */
const MAX_TO = 50;

function targetQuery(target: EmailTarget): string {
  if ("invoiceId" in target) return `invoice_id=${encodeURIComponent(target.invoiceId)}`;
  if ("quotationId" in target) return `quotation_id=${encodeURIComponent(target.quotationId)}`;
  if ("inviteEmail" in target) return `invite_email=${encodeURIComponent(target.inviteEmail)}`;
  if ("companyId" in target) return `company_id=${encodeURIComponent(target.companyId)}`;
  return `contact_id=${encodeURIComponent(target.contactId)}`;
}

function targetBody(target: EmailTarget): Record<string, string> {
  if ("invoiceId" in target) return { invoice_id: target.invoiceId };
  if ("quotationId" in target) return { quotation_id: target.quotationId };
  if ("inviteEmail" in target) return { invite_email: target.inviteEmail };
  // The conversation is filed under the first person it goes to.
  if ("companyId" in target) return {};
  return { contact_id: target.contactId };
}

export function EmailDialog({
  open,
  onOpenChange,
  target,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  target: EmailTarget | null;
}) {
  const t = useTranslations("Email");
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [prefill, setPrefill] = useState<Prefill | null>(null);
  const [to, setTo] = useState("");
  // Company addresses that were unticked.
  const [left, setLeft] = useState<Set<string>>(new Set());
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [bodyHtml, setBodyHtml] = useState("");

  const query = target ? targetQuery(target) : null;

  useEffect(() => {
    if (!open || !query) return;
    let cancelled = false;
    setLoading(true);
    setPrefill(null);
    fetch(`/api/email?${query}`)
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(String(res.status)))))
      .then((data: Prefill) => {
        if (cancelled) return;
        setPrefill(data);
        setTo(data.to ?? "");
        setLeft(new Set());
        setSubject(data.draft?.subject ?? "");
        const sig = data.signature?.trim() ? `

--
${data.signature.trim()}` : "";
        const text = (data.draft?.body ?? "") + sig;
        setBody(text);
        setBodyHtml(textToEditorHtml(text));
      })
      .catch(() => {
        if (!cancelled) toast.error(t("loadFailed"));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, query, t]);

  const recipients = prefill?.recipients;
  // People first, so the conversation is filed under a contact.
  const chosen = (recipients ?? []).filter((r) => !left.has(r.email)).sort((a, b) => Number(a.isCompany) - Number(b.isCompany));
  const sendTo = recipients ? chosen.map((r) => r.email).join(", ") : to.trim();

  async function send() {
    if (!target) return;
    const ok = await confirmSend({
      title: subject,
      recipient: { name: null, whatsapp: null, email: sendTo },
      parts: [{ channel: "email", kind: "text", subject, text: body }],
      notes: [],
    });
    if (!ok) return;
    setSending(true);
    try {
      const res = await fetch("/api/email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...targetBody(target), to: sendTo, subject, body, body_html: bodyHtml || undefined }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data?.error || t("sendFailed"));
        return;
      }
      toast.success(recipients ? t("sentToMany", { count: chosen.length }) : t("sent", { to }));
      onOpenChange(false);
    } catch {
      toast.error(t("networkError"));
    } finally {
      setSending(false);
    }
  }

  const notConfigured = prefill && !prefill.configured;
  const canSend = !sending && !loading && !notConfigured && sendTo && chosen.length <= MAX_TO && subject.trim() && body.trim();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="bg-popover border-border text-popover-foreground sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="text-popover-foreground">{prefill?.company ? t("companyTitle", { name: prefill.company }) : t("title")}</DialogTitle>
          <DialogDescription className="text-muted-foreground">{t("description")}</DialogDescription>
        </DialogHeader>

        {loading ? (
          <div className="flex justify-center py-8">
            <Loader2 className="size-5 animate-spin text-muted-foreground" />
          </div>
        ) : (
          <div className="space-y-4">
            {notConfigured && (
              <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100">
                {t("notConfigured")}
              </p>
            )}
            {recipients ? (
              <fieldset className="space-y-2">
                <legend className="text-sm font-medium text-muted-foreground">{t("to")}</legend>
                {recipients.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{t("companyNoEmails")}</p>
                ) : (
                  <>
                    <p className="text-xs text-muted-foreground">{t("companyHint")}</p>
                    <ul className="max-h-48 divide-y divide-border overflow-y-auto rounded-lg border border-border px-3">
                      {recipients.map((r) => (
                        <li key={r.email}>
                          <label className="flex cursor-pointer items-center gap-2.5 py-2 text-sm">
                            <Checkbox
                              checked={!left.has(r.email)}
                              onCheckedChange={(on) =>
                                setLeft((prev) => {
                                  const next = new Set(prev);
                                  if (on === true) next.delete(r.email);
                                  else next.add(r.email);
                                  return next;
                                })
                              }
                            />
                            <span className="min-w-0">
                              <span className="block break-all text-foreground">{r.email}</span>
                              <span className="block text-xs text-muted-foreground">
                                {r.isCompany ? t("companyAddress") : [r.name, r.role].filter(Boolean).join(", ")}
                              </span>
                            </span>
                          </label>
                        </li>
                      ))}
                    </ul>
                    {chosen.length > MAX_TO && <p className="text-xs text-destructive">{t("companyTooMany", { max: MAX_TO })}</p>}
                  </>
                )}
              </fieldset>
            ) : (
              <div className="space-y-2">
                <Label htmlFor="email-to" className="text-muted-foreground">
                  {t("to")}
                </Label>
                <Input
                  id="email-to"
                  type="email"
                  value={to}
                  onChange={(e) => setTo(e.target.value)}
                  placeholder="name@example.com"
                  className="bg-muted border-border text-foreground"
                />
                {prefill && !prefill.to && <p className="text-xs text-muted-foreground">{t("noContactEmail")}</p>}
              </div>
            )}
            <div className="space-y-2">
              <Label htmlFor="email-subject" className="text-muted-foreground">
                {t("subject")}
              </Label>
              <Input
                id="email-subject"
                value={subject}
                maxLength={200}
                onChange={(e) => setSubject(e.target.value)}
                className="bg-muted border-border text-foreground"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="email-body" className="text-muted-foreground">
                {t("message")}
              </Label>
              <RichEmailEditor
                id="email-body"
                value={bodyHtml}
                onChange={(html, text) => {
                  setBodyHtml(html);
                  setBody(text);
                }}
                minHeight={200}
              />
            </div>
            {prefill?.attachment && (
              <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
                <Paperclip className="size-4" />
                {t("attachment", { name: prefill.attachment })}
              </p>
            )}
            {prefill && prefill.history.length > 0 && (
              <div className="space-y-1.5 border-t border-border pt-3">
                <p className="text-xs font-medium text-muted-foreground">{t("history")}</p>
                <ul className="max-h-32 space-y-1 overflow-y-auto">
                  {prefill.history.map((h) => (
                    <li key={h.id}>
                      <Link
                        href={`/email?thread=${h.id}`}
                        className="flex items-start gap-1.5 rounded px-1 text-xs hover:bg-muted"
                        title={h.snippet}
                      >
                        {h.has_inbound ? (
                          <Inbox className="mt-0.5 size-3.5 shrink-0 text-primary" />
                        ) : (
                          <Send className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                        )}
                        <span className="min-w-0 flex-1 truncate text-foreground">{h.subject}</span>
                        <span className="shrink-0 text-muted-foreground">
                          {format(new Date(h.last_message_at), "d MMM, HH:mm")}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={sending}>
            {t("cancel")}
          </Button>
          <Button onClick={send} disabled={!canSend}>
            {sending && <Loader2 className="size-4 animate-spin" />}
            {recipients ? t("sendToMany", { count: chosen.length }) : t("send")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
