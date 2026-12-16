"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Loader2, Paperclip, Send, X } from "lucide-react";
import { toast } from "sonner";
import { confirmSend } from "@/components/send-preview/confirm-send-dialog";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { createClient } from "@/lib/supabase/client";

import { RichEmailEditor, textToEditorHtml } from "./rich-email-editor";

export interface ComposerInitial {
  threadId?: string | null;
  contactId?: string | null;
  to?: string;
  cc?: string;
  subject?: string;
  body?: string;
}

interface Upload {
  key: string;
  filename: string;
  size: number;
  contentType: string;
  path: string | null;
  uploading: boolean;
}

const MAX_FILE = 16 * 1024 * 1024;

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * The email form: To / Cc / Bcc, subject, message and attachments.
 * Used for new emails, replies and forwards. Files go straight to the
 * private bucket through a one-time upload slot, then their paths are
 * sent with the email.
 */
export function EmailComposer({
  initial,
  onSent,
  onCancel,
  compact = false,
  disabled = false,
}: {
  initial: ComposerInitial;
  onSent: (result: { threadId: string }) => void;
  onCancel?: () => void;
  /** Inline reply under a thread: smaller box, subject hidden. */
  compact?: boolean;
  disabled?: boolean;
}) {
  const t = useTranslations("Email");
  const tc = useTranslations("SendCheck");
  const [to, setTo] = useState(initial.to ?? "");
  const [cc, setCc] = useState(initial.cc ?? "");
  const [bcc, setBcc] = useState("");
  const [showCc, setShowCc] = useState(Boolean(initial.cc));
  const [subject, setSubject] = useState(initial.subject ?? "");
  const [body, setBody] = useState(initial.body ?? "");
  const [bodyHtml, setBodyHtml] = useState(() => textToEditorHtml(initial.body ?? ""));
  const [uploads, setUploads] = useState<Upload[]>([]);
  const [sending, setSending] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  // Saved files from the document library (migration 106).
  const [library, setLibrary] = useState<{ id: string; title: string; media_url: string; filename: string }[]>([]);
  const [fetchingDoc, setFetchingDoc] = useState(false);
  useEffect(() => {
    let cancelled = false;
    fetch("/api/quick-replies", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (cancelled || !d) return;
        const docs = ((d.quick_replies ?? []) as { id: string; title: string; kind: string; media_url?: string | null; filename?: string | null }[])
          .filter((q) => q.kind === "document" && q.media_url && q.filename)
          .map((q) => ({ id: q.id, title: q.title, media_url: q.media_url!, filename: q.filename! }));
        setLibrary(docs);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  async function attachFromLibrary(id: string) {
    const doc = library.find((d) => d.id === id);
    if (!doc) return;
    setFetchingDoc(true);
    try {
      const res = await fetch(doc.media_url);
      if (!res.ok) throw new Error(t("uploadFailed"));
      const blob = await res.blob();
      await addFiles([new File([blob], doc.filename, { type: blob.type || "application/octet-stream" })]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("uploadFailed"));
    } finally {
      setFetchingDoc(false);
    }
  }

  async function addFiles(files: FileList | File[] | null) {
    if (!files?.length) return;
    const supabase = createClient();
    for (const file of Array.from(files)) {
      if (file.size > MAX_FILE) {
        toast.error(t("fileTooLarge", { name: file.name }));
        continue;
      }
      const key = `${file.name}-${file.size}-${Math.random()}`;
      setUploads((u) => [
        ...u,
        { key, filename: file.name, size: file.size, contentType: file.type || "application/octet-stream", path: null, uploading: true },
      ]);
      try {
        const res = await fetch("/api/email/uploads", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ filename: file.name, size: file.size }),
        });
        const slot = await res.json();
        if (!res.ok) throw new Error(slot?.error || t("uploadFailed"));
        const { error } = await supabase.storage.from(slot.bucket).uploadToSignedUrl(slot.path, slot.token, file, {
          contentType: file.type || "application/octet-stream",
        });
        if (error) throw new Error(error.message);
        setUploads((u) => u.map((x) => (x.key === key ? { ...x, path: slot.path, uploading: false } : x)));
      } catch (err) {
        toast.error(err instanceof Error ? err.message : t("uploadFailed"));
        setUploads((u) => u.filter((x) => x.key !== key));
      }
    }
    if (fileRef.current) fileRef.current.value = "";
  }

  async function send() {
    const files = uploads.filter((u) => u.path).map((u) => u.filename);
    const ok = await confirmSend({
      title: subject,
      recipient: { name: null, whatsapp: null, email: [to, cc, bcc].map((s) => s.trim()).filter(Boolean).join(", ") },
      parts: [{ channel: "email", kind: "text", subject, text: body }],
      notes: files.length > 0 ? [tc("attachments", { files: files.join(", ") })] : [],
    });
    if (!ok) return;
    setSending(true);
    try {
      const res = await fetch("/api/email/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          thread_id: initial.threadId ?? undefined,
          contact_id: initial.contactId ?? undefined,
          to,
          cc,
          bcc,
          subject,
          body,
          body_html: bodyHtml || undefined,
          uploads: uploads
            .filter((u) => u.path)
            .map((u) => ({ path: u.path, filename: u.filename, content_type: u.contentType })),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data?.error || t("sendFailed"));
        return;
      }
      toast.success(t("sentShort"));
      onSent({ threadId: data.threadId });
    } catch {
      toast.error(t("networkError"));
    } finally {
      setSending(false);
    }
  }

  const busy = uploads.some((u) => u.uploading);
  const canSend = !disabled && !sending && !busy && to.trim() && subject.trim() && body.trim();

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <span className="w-10 shrink-0 text-xs text-muted-foreground">{t("to")}</span>
        <Input value={to} onChange={(e) => setTo(e.target.value)} placeholder="name@example.com" className="h-8 bg-background" />
        {!showCc && (
          <button type="button" onClick={() => setShowCc(true)} className="shrink-0 text-xs text-primary hover:underline">
            {t("ccBcc")}
          </button>
        )}
      </div>
      {showCc && (
        <>
          <div className="flex items-center gap-2">
            <span className="w-10 shrink-0 text-xs text-muted-foreground">{t("cc")}</span>
            <Input value={cc} onChange={(e) => setCc(e.target.value)} className="h-8 bg-background" />
          </div>
          <div className="flex items-center gap-2">
            <span className="w-10 shrink-0 text-xs text-muted-foreground">{t("bcc")}</span>
            <Input value={bcc} onChange={(e) => setBcc(e.target.value)} className="h-8 bg-background" />
          </div>
        </>
      )}
      {!compact && (
        <div className="flex items-center gap-2">
          <span className="w-10 shrink-0 text-xs text-muted-foreground">{t("subjectShort")}</span>
          <Input value={subject} maxLength={200} onChange={(e) => setSubject(e.target.value)} className="h-8 bg-background" />
        </div>
      )}
      <RichEmailEditor
        value={bodyHtml}
        onChange={(html, text) => {
          setBodyHtml(html);
          setBody(text);
        }}
        minHeight={compact ? 140 : 260}
        placeholder={t("messagePlaceholder")}
        disabled={disabled}
      />
      {uploads.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {uploads.map((u) => (
            <li key={u.key} className="flex items-center gap-1.5 rounded-md border border-border bg-muted/50 px-2 py-1 text-xs">
              {u.uploading ? <Loader2 className="size-3 animate-spin" /> : <Paperclip className="size-3" />}
              <span className="max-w-[12rem] truncate">{u.filename}</span>
              <span className="text-muted-foreground">{formatSize(u.size)}</span>
              {!u.uploading && (
                <button
                  type="button"
                  aria-label={t("removeAttachment")}
                  onClick={() => setUploads((x) => x.filter((y) => y.key !== u.key))}
                  className="text-muted-foreground hover:text-foreground"
                >
                  <X className="size-3" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="flex items-center gap-2">
        <Button size="sm" onClick={send} disabled={!canSend}>
          {sending ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
          {t("send")}
        </Button>
        <input ref={fileRef} type="file" multiple className="hidden" onChange={(e) => addFiles(e.target.files)} />
        <Button size="sm" variant="outline" onClick={() => fileRef.current?.click()} disabled={disabled || sending}>
          <Paperclip className="size-4" />
          {t("attach")}
        </Button>
        {library.length > 0 && (
          <select
            value=""
            disabled={disabled || sending || fetchingDoc}
            onChange={(e) => e.target.value && attachFromLibrary(e.target.value)}
            aria-label={t("fromLibrary")}
            className="h-8 max-w-44 rounded-lg border border-input bg-transparent px-2 text-sm text-foreground outline-none dark:bg-input/30"
          >
            <option value="">{fetchingDoc ? "…" : t("fromLibrary")}</option>
            {library.map((d) => (
              <option key={d.id} value={d.id}>{d.title}</option>
            ))}
          </select>
        )}
        {onCancel && (
          <Button size="sm" variant="ghost" onClick={onCancel} disabled={sending} className="ml-auto">
            {t("discard")}
          </Button>
        )}
      </div>
    </div>
  );
}
