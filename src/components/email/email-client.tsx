"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { format, isToday } from "date-fns";
import {
  Archive,
  ArrowLeft,
  Forward,
  Inbox,
  Loader2,
  Mail,
  MailOpen,
  Paperclip,
  PenSquare,
  RefreshCw,
  Reply,
  ReplyAll,
  Send,
  Settings2,
  Star,
  Trash2,
  Undo2,
  UserRound,
} from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SearchInput } from "@/components/ui/search-input";
import { Textarea } from "@/components/ui/textarea";
import { useCan } from "@/hooks/use-can";
import {
  forwardBlock,
  forwardSubject,
  quoteForReply,
  replySubject,
  stripQuotedReply,
} from "@/lib/email/mailbox";
import { cn } from "@/lib/utils";

import { EmailComposer, type ComposerInitial } from "./email-composer";

type Folder = "inbox" | "starred" | "sent" | "archive" | "trash";

interface ThreadRow {
  id: string;
  contact_id: string | null;
  subject: string;
  folder: "inbox" | "archive" | "trash";
  has_inbound: boolean;
  starred: boolean;
  unread: boolean;
  participants: string[];
  snippet: string;
  message_count: number;
  last_message_at: string;
  contact?: { id: string; name: string | null; email: string | null } | null;
}

interface MessageRow {
  id: string;
  direction: "in" | "out";
  from_email: string;
  from_name: string;
  to_emails: string[];
  cc_emails: string[];
  bcc_emails: string[];
  subject: string;
  body_text: string;
  body_html: string | null;
  status: "received" | "sent" | "failed";
  error: string | null;
  created_at: string;
  attachments: { id: string; filename: string; size_bytes: number; url: string }[];
}

interface MailboxInfo {
  configured: boolean;
  local_part: string;
  address: string | null;
  sender: string | null;
  domain: string | null;
  display_name: string;
  signature: string;
}

const FOLDERS: { id: Folder; icon: typeof Inbox }[] = [
  { id: "inbox", icon: Inbox },
  { id: "starred", icon: Star },
  { id: "sent", icon: Send },
  { id: "archive", icon: Archive },
  { id: "trash", icon: Trash2 },
];

function shortDate(iso: string): string {
  const d = new Date(iso);
  return isToday(d) ? format(d, "HH:mm") : format(d, "d MMM");
}

function longDate(iso: string): string {
  return format(new Date(iso), "EEE, d MMM yyyy 'at' HH:mm");
}

function sizeLabel(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function withSignature(body: string, signature: string): string {
  return signature.trim() ? `${body}\n\n--\n${signature.trim()}` : body;
}

/**
 * Received HTML in a sandboxed frame: no scripts, no forms, links open
 * in a new tab. Same origin (scripts stay off) only so the frame can be
 * sized to its content.
 */
function HtmlBody({ html }: { html: string }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const doc = `<!doctype html><html><head><meta charset="utf-8"><base target="_blank"><style>body{margin:0;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#1f2937;word-wrap:break-word}img{max-width:100%;height:auto}</style></head><body>${html}</body></html>`;
  const resize = () => {
    const el = ref.current;
    const h = el?.contentDocument?.documentElement?.scrollHeight;
    if (el && h) el.style.height = `${Math.min(h + 8, 4000)}px`;
  };
  return (
    <iframe
      ref={ref}
      title="email"
      sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
      srcDoc={doc}
      onLoad={resize}
      className="w-full rounded-md border-0 bg-white"
      style={{ height: 200 }}
    />
  );
}

function MessageCard({ m, defaultOpen }: { m: MessageRow; defaultOpen: boolean }) {
  const t = useTranslations("Email");
  const [open, setOpen] = useState(defaultOpen);
  const [showQuoted, setShowQuoted] = useState(false);
  const name = m.from_name || m.from_email;
  const text = showQuoted ? m.body_text : stripQuotedReply(m.body_text);
  const hasQuoted = text.length < m.body_text.trim().length;

  return (
    <div className="rounded-lg border border-border bg-card">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-start gap-3 px-4 py-3 text-left"
      >
        <div
          className={cn(
            "flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold",
            m.direction === "out" ? "bg-primary text-primary-foreground" : "bg-muted text-foreground",
          )}
        >
          {(name || "?").slice(0, 1).toUpperCase()}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-2">
            <span className="truncate text-sm font-semibold text-foreground">
              {m.direction === "out" ? t("you") : name}
            </span>
            <span className="shrink-0 text-xs text-muted-foreground">{longDate(m.created_at)}</span>
          </div>
          {open ? (
            <p className="truncate text-xs text-muted-foreground">
              {t("toList", { list: [...m.to_emails, ...m.cc_emails].join(", ") })}
              {m.direction === "in" && m.from_name ? ` · ${m.from_email}` : ""}
            </p>
          ) : (
            <p className="truncate text-xs text-muted-foreground">{stripQuotedReply(m.body_text).slice(0, 140)}</p>
          )}
        </div>
      </button>
      {open && (
        <div className="space-y-3 px-4 pb-4">
          {m.status === "failed" && (
            <p className="rounded-md bg-red-50 px-3 py-2 text-xs text-red-700 dark:bg-red-950 dark:text-red-200">
              {t("notDelivered")}: {m.error}
            </p>
          )}
          {m.direction === "in" && m.body_html ? (
            <HtmlBody html={m.body_html} />
          ) : (
            <div className="whitespace-pre-wrap break-words text-sm text-foreground">{text}</div>
          )}
          {!(m.direction === "in" && m.body_html) && hasQuoted && (
            <button type="button" onClick={() => setShowQuoted(true)} className="text-xs text-primary hover:underline">
              {t("showQuoted")}
            </button>
          )}
          {m.attachments.length > 0 && (
            <ul className="flex flex-wrap gap-2">
              {m.attachments.map((a) => (
                <li key={a.id}>
                  <a
                    href={a.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-1.5 rounded-md border border-border bg-muted/50 px-2 py-1 text-xs hover:bg-muted"
                  >
                    <Paperclip className="size-3" />
                    <span className="max-w-[14rem] truncate">{a.filename}</span>
                    <span className="text-muted-foreground">{sizeLabel(a.size_bytes)}</span>
                  </a>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

function MailboxSettings({
  open,
  onOpenChange,
  mailbox,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  mailbox: MailboxInfo | null;
  onSaved: (m: MailboxInfo) => void;
}) {
  const t = useTranslations("Email");
  const canEdit = useCan("edit-settings");
  const [local, setLocal] = useState("");
  const [name, setName] = useState("");
  const [signature, setSignature] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open && mailbox) {
      setLocal(mailbox.local_part);
      setName(mailbox.display_name);
      setSignature(mailbox.signature);
    }
  }, [open, mailbox]);

  async function save() {
    setSaving(true);
    try {
      const res = await fetch("/api/email/mailbox", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ local_part: local, display_name: name, signature }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data?.error || t("saveFailed"));
        return;
      }
      toast.success(t("saved"));
      onSaved(data);
      onOpenChange(false);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="bg-popover border-border text-popover-foreground sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("settingsTitle")}</DialogTitle>
          <DialogDescription>{t("settingsDesc")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="mb-local">{t("addressLabel")}</Label>
            <div className="flex items-center gap-1">
              <Input id="mb-local" value={local} onChange={(e) => setLocal(e.target.value)} disabled={!canEdit} className="bg-muted" />
              <span className="shrink-0 text-sm text-muted-foreground">@{mailbox?.domain ?? ""}</span>
            </div>
            <p className="text-xs text-muted-foreground">{t("addressHint")}</p>
            {mailbox?.sender && mailbox.sender !== mailbox.address && (
              <p className="text-xs text-muted-foreground">{t("sendsAs", { address: mailbox.sender })}</p>
            )}
          </div>
          <div className="space-y-2">
            <Label htmlFor="mb-name">{t("senderName")}</Label>
            <Input id="mb-name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} disabled={!canEdit} className="bg-muted" />
          </div>
          <div className="space-y-2">
            <Label htmlFor="mb-sig">{t("signature")}</Label>
            <Textarea id="mb-sig" rows={5} value={signature} onChange={(e) => setSignature(e.target.value)} disabled={!canEdit} className="bg-muted" />
          </div>
          {canEdit ? (
            <div className="flex justify-end">
              <Button onClick={save} disabled={saving || !local.trim()}>
                {saving && <Loader2 className="size-4 animate-spin" />}
                {t("save")}
              </Button>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">{t("adminOnly")}</p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function EmailClient() {
  const t = useTranslations("Email");
  const canSend = useCan("send-messages");
  const [folder, setFolder] = useState<Folder>("inbox");
  const [query, setQuery] = useState("");
  const [threads, setThreads] = useState<ThreadRow[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [unreadInbox, setUnreadInbox] = useState(0);
  const [configured, setConfigured] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [thread, setThread] = useState<ThreadRow | null>(null);
  const [messages, setMessages] = useState<MessageRow[]>([]);
  const [loadingThread, setLoadingThread] = useState(false);
  const [mailbox, setMailbox] = useState<MailboxInfo | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [compose, setCompose] = useState<ComposerInitial | null>(null);
  const [reply, setReply] = useState<ComposerInitial | null>(null);

  const loadList = useCallback(
    async (quiet = false) => {
      if (!quiet) setLoadingList(true);
      try {
        const params = new URLSearchParams({ folder });
        if (query.trim()) params.set("q", query.trim());
        const res = await fetch(`/api/email/threads?${params}`);
        const data = await res.json();
        if (!res.ok) throw new Error(data?.error);
        setThreads(data.threads ?? []);
        setUnreadInbox(data.unreadInbox ?? 0);
        setConfigured(Boolean(data.configured));
      } catch {
        if (!quiet) toast.error(t("loadFailed"));
      } finally {
        if (!quiet) setLoadingList(false);
      }
    },
    [folder, query, t],
  );

  useEffect(() => {
    const h = setTimeout(() => void loadList(), query ? 300 : 0);
    return () => clearTimeout(h);
  }, [loadList, query]);

  // New mail arrives by webhook; refresh the list every 30 seconds
  // while the tab is visible.
  useEffect(() => {
    const id = setInterval(() => {
      if (document.visibilityState === "visible") void loadList(true);
    }, 30_000);
    return () => clearInterval(id);
  }, [loadList]);

  useEffect(() => {
    fetch("/api/email/mailbox")
      .then((r) => (r.ok ? r.json() : null))
      .then((m) => m && setMailbox(m))
      .catch(() => {});
  }, []);

  const openThread = useCallback(async (id: string) => {
    setSelectedId(id);
    setReply(null);
    setLoadingThread(true);
    try {
      const res = await fetch(`/api/email/threads/${id}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error);
      setThread(data.thread);
      setMessages(data.messages ?? []);
      setThreads((list) => {
        const was = list.find((x) => x.id === id);
        if (was?.unread && was.folder === "inbox" && was.has_inbound) setUnreadInbox((n) => Math.max(0, n - 1));
        return list.map((x) => (x.id === id ? { ...x, unread: false } : x));
      });
    } catch {
      toast.error(t("loadFailed"));
    } finally {
      setLoadingThread(false);
    }
  }, [t]);

  // Opened from a contact ("/email?thread=<id>").
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("thread");
    if (id && /^[0-9a-f-]{36}$/i.test(id)) void openThread(id);
  }, [openThread]);

  async function patchThread(update: Partial<Pick<ThreadRow, "folder" | "starred" | "unread">>) {
    if (!thread) return;
    const res = await fetch(`/api/email/threads/${thread.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(update),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error(data?.error || t("saveFailed"));
      return;
    }
    setThread({ ...thread, ...data.thread });
    if (update.folder || update.unread) {
      setSelectedId(null);
      setThread(null);
      if (update.folder === "trash") toast.success(t("movedToTrash"));
      if (update.folder === "archive") toast.success(t("archived"));
    }
    void loadList(true);
  }

  function startReply(kind: "reply" | "replyAll" | "forward") {
    if (!thread || messages.length === 0) return;
    const last = [...messages].reverse().find((m) => m.direction === "in") ?? messages[messages.length - 1];
    const own = [mailbox?.address, mailbox?.sender].filter(Boolean).map((a) => a!.toLowerCase());
    const sig = mailbox?.signature ?? "";
    const fromLabel = last.from_name ? `${last.from_name} <${last.from_email}>` : last.from_email;
    if (kind === "forward") {
      setReply({
        threadId: null,
        contactId: null,
        subject: forwardSubject(thread.subject),
        body: withSignature("", sig) + forwardBlock({
          from: fromLabel,
          date: longDate(last.created_at),
          subject: last.subject,
          to: last.to_emails.join(", "),
          text: last.body_text,
        }),
      });
      return;
    }
    const replyTo = last.direction === "in" ? [last.from_email] : last.to_emails;
    const others =
      kind === "replyAll"
        ? [...last.to_emails, ...last.cc_emails].filter(
            (e) => !own.includes(e.toLowerCase()) && !replyTo.includes(e) && !e.toLowerCase().includes(`@${mailbox?.domain ?? "\u0000"}`),
          )
        : [];
    setReply({
      threadId: thread.id,
      contactId: thread.contact_id,
      to: replyTo.join(", "),
      cc: others.join(", "),
      subject: replySubject(thread.subject),
      body:
        withSignature("", sig) +
        quoteForReply({ from: fromLabel, date: longDate(last.created_at), text: stripQuotedReply(last.body_text) }),
    });
  }

  const showReader = Boolean(selectedId);

  return (
    <div className="-m-4 flex h-[calc(100dvh-3.5rem)] overflow-hidden sm:-m-6">
      {/* Folders */}
      <aside className="hidden w-52 shrink-0 flex-col gap-1 border-r border-border p-3 md:flex">
        <Button
          className="mb-2"
          onClick={() => setCompose({ body: withSignature("", mailbox?.signature ?? "") })}
          disabled={!canSend || !configured}
        >
          <PenSquare className="size-4" />
          {t("compose")}
        </Button>
        {FOLDERS.map((f) => (
          <button
            key={f.id}
            type="button"
            onClick={() => {
              setFolder(f.id);
              setSelectedId(null);
              setThread(null);
            }}
            className={cn(
              "flex items-center gap-2 rounded-md px-3 py-2 text-sm",
              folder === f.id ? "bg-muted font-semibold text-primary" : "text-muted-foreground hover:bg-muted/60",
            )}
          >
            <f.icon className="size-4" />
            <span className="flex-1 text-left">{t(`folders.${f.id}`)}</span>
            {f.id === "inbox" && unreadInbox > 0 && (
              <span className="rounded-full bg-primary px-1.5 text-[10px] font-semibold text-primary-foreground">
                {unreadInbox}
              </span>
            )}
          </button>
        ))}
        <div className="mt-auto space-y-2 border-t border-border pt-3">
          {mailbox?.address && (
            <p className="break-all text-xs text-muted-foreground" title={t("yourAddress")}>
              {mailbox.address}
            </p>
          )}
          <Button variant="outline" size="sm" className="w-full" onClick={() => setSettingsOpen(true)}>
            <Settings2 className="size-4" />
            {t("settings")}
          </Button>
        </div>
      </aside>

      {/* Conversation list */}
      <section
        className={cn(
          "flex w-full shrink-0 flex-col border-r border-border md:w-80 lg:w-96",
          showReader && "hidden md:flex",
        )}
      >
        <div className="flex items-center gap-2 border-b border-border p-3">
          <SearchInput value={query} onChange={setQuery} placeholder={t("search")} className="flex-1" />
          <Button size="icon" variant="ghost" onClick={() => void loadList()} aria-label={t("refresh")}>
            <RefreshCw className="size-4" />
          </Button>
        </div>
        {/* Folder picker and compose on phones */}
        <div className="flex items-center gap-2 border-b border-border p-2 md:hidden">
          <select
            value={folder}
            onChange={(e) => setFolder(e.target.value as Folder)}
            className="h-8 flex-1 rounded-md border border-border bg-background px-2 text-sm"
          >
            {FOLDERS.map((f) => (
              <option key={f.id} value={f.id}>
                {t(`folders.${f.id}`)}
                {f.id === "inbox" && unreadInbox ? ` (${unreadInbox})` : ""}
              </option>
            ))}
          </select>
          <Button size="sm" onClick={() => setCompose({ body: withSignature("", mailbox?.signature ?? "") })} disabled={!canSend || !configured}>
            <PenSquare className="size-4" />
          </Button>
          <Button size="sm" variant="outline" onClick={() => setSettingsOpen(true)} aria-label={t("settings")}>
            <Settings2 className="size-4" />
          </Button>
        </div>
        {!configured && (
          <p className="m-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100">
            {t("notConfigured")}
          </p>
        )}
        <div className="flex-1 overflow-y-auto">
          {loadingList ? (
            <div className="flex justify-center py-10">
              <Loader2 className="size-5 animate-spin text-muted-foreground" />
            </div>
          ) : threads.length === 0 ? (
            <div className="flex flex-col items-center gap-2 px-6 py-12 text-center text-sm text-muted-foreground">
              <Mail className="size-8 opacity-50" />
              {t(`empty.${folder}`)}
            </div>
          ) : (
            <ul>
              {threads.map((th) => {
                const who = th.contact?.name || th.participants[0] || "";
                return (
                  <li key={th.id}>
                    <button
                      type="button"
                      onClick={() => void openThread(th.id)}
                      className={cn(
                        "flex w-full flex-col gap-0.5 border-b border-border px-4 py-3 text-left hover:bg-muted/50",
                        selectedId === th.id && "bg-muted",
                      )}
                    >
                      <div className="flex items-center gap-2">
                        {th.unread && <span className="size-2 shrink-0 rounded-full bg-primary" />}
                        <span className={cn("min-w-0 flex-1 truncate text-sm", th.unread ? "font-bold" : "font-medium")}>
                          {who}
                        </span>
                        {th.starred && <Star className="size-3 shrink-0 fill-amber-400 text-amber-400" />}
                        <span className="shrink-0 text-xs text-muted-foreground">{shortDate(th.last_message_at)}</span>
                      </div>
                      <span className={cn("truncate text-sm", th.unread ? "font-semibold text-foreground" : "text-foreground")}>
                        {th.subject || t("noSubject")}
                        {th.message_count > 1 && <span className="ml-1 text-xs text-muted-foreground">({th.message_count})</span>}
                      </span>
                      <span className="truncate text-xs text-muted-foreground">{th.snippet}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </section>

      {/* Reading pane */}
      <section className={cn("min-w-0 flex-1 flex-col", showReader ? "flex" : "hidden md:flex")}>
        {!selectedId ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 text-sm text-muted-foreground">
            <MailOpen className="size-10 opacity-40" />
            {t("selectThread")}
          </div>
        ) : loadingThread || !thread ? (
          <div className="flex flex-1 items-center justify-center">
            <Loader2 className="size-5 animate-spin text-muted-foreground" />
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-1 border-b border-border px-3 py-2">
              <Button size="icon" variant="ghost" className="md:hidden" onClick={() => setSelectedId(null)} aria-label={t("back")}>
                <ArrowLeft className="size-4" />
              </Button>
              <Button size="sm" variant="ghost" onClick={() => startReply("reply")} disabled={!canSend}>
                <Reply className="size-4" />
                <span className="hidden sm:inline">{t("reply")}</span>
              </Button>
              <Button size="sm" variant="ghost" onClick={() => startReply("replyAll")} disabled={!canSend}>
                <ReplyAll className="size-4" />
                <span className="hidden sm:inline">{t("replyAll")}</span>
              </Button>
              <Button size="sm" variant="ghost" onClick={() => startReply("forward")} disabled={!canSend}>
                <Forward className="size-4" />
                <span className="hidden sm:inline">{t("forward")}</span>
              </Button>
              <div className="ml-auto flex items-center gap-1">
                <Button
                  size="icon"
                  variant="ghost"
                  onClick={() => void patchThread({ starred: !thread.starred })}
                  aria-label={t("star")}
                  disabled={!canSend}
                >
                  <Star className={cn("size-4", thread.starred && "fill-amber-400 text-amber-400")} />
                </Button>
                <Button size="icon" variant="ghost" onClick={() => void patchThread({ unread: true })} aria-label={t("markUnread")} disabled={!canSend}>
                  <Mail className="size-4" />
                </Button>
                {thread.folder !== "inbox" ? (
                  <Button size="icon" variant="ghost" onClick={() => void patchThread({ folder: "inbox" })} aria-label={t("moveToInbox")} disabled={!canSend}>
                    <Undo2 className="size-4" />
                  </Button>
                ) : (
                  <Button size="icon" variant="ghost" onClick={() => void patchThread({ folder: "archive" })} aria-label={t("archive")} disabled={!canSend}>
                    <Archive className="size-4" />
                  </Button>
                )}
                {thread.folder !== "trash" && (
                  <Button size="icon" variant="ghost" onClick={() => void patchThread({ folder: "trash" })} aria-label={t("delete")} disabled={!canSend}>
                    <Trash2 className="size-4" />
                  </Button>
                )}
              </div>
            </div>
            <div className="flex-1 space-y-3 overflow-y-auto p-4">
              <div>
                <h2 className="text-lg font-semibold text-foreground">{thread.subject || t("noSubject")}</h2>
                {thread.contact && (
                  <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
                    <UserRound className="size-3" />
                    {t("linkedContact", { name: thread.contact.name || thread.contact.email || "" })}
                  </p>
                )}
              </div>
              {messages.map((m, i) => (
                <MessageCard key={m.id} m={m} defaultOpen={i >= messages.length - 2} />
              ))}
              {reply && (
                <div className="rounded-lg border border-primary/40 bg-card p-3">
                  <EmailComposer
                    key={`${reply.threadId}-${reply.subject}`}
                    initial={reply}
                    compact={Boolean(reply.threadId)}
                    onCancel={() => setReply(null)}
                    onSent={({ threadId }) => {
                      setReply(null);
                      void loadList(true);
                      void openThread(threadId);
                    }}
                  />
                </div>
              )}
            </div>
          </>
        )}
      </section>

      {/* New email */}
      <Dialog open={compose !== null} onOpenChange={(o) => !o && setCompose(null)}>
        <DialogContent className="bg-popover border-border text-popover-foreground sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{t("newEmail")}</DialogTitle>
            {mailbox?.sender && <DialogDescription>{t("fromAddress", { address: mailbox.sender })}</DialogDescription>}
          </DialogHeader>
          {compose && (
            <EmailComposer
              initial={compose}
              onCancel={() => setCompose(null)}
              onSent={({ threadId }) => {
                setCompose(null);
                setFolder("sent");
                void openThread(threadId);
              }}
            />
          )}
        </DialogContent>
      </Dialog>

      <MailboxSettings open={settingsOpen} onOpenChange={setSettingsOpen} mailbox={mailbox} onSaved={setMailbox} />
    </div>
  );
}
