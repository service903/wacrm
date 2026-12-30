"use client";

// Quick chat: a WhatsApp chat that slides in from the right on any page,
// so staff can read and reply to a customer from Contacts, Pipelines,
// Invoices, Quotations or Ad leads without leaving what they were doing.
//
// It reuses the Inbox's own MessageThread (composer, templates, 24 hour
// window, media, payments, calls), so it behaves exactly like the Inbox.
// When the customer has no chat yet, it offers to start one with an
// approved template (WhatsApp's rule for business-initiated chats).

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { ExternalLink, MessageCircle, Send, X } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import {
  CONVERSATION_SELECT,
  normalizeConversation,
} from "@/lib/inbox/conversations";
import {
  applyMessageUpdate,
  applyRealtimeInsert,
  mergeFetchedPage,
  prependOlderMessages,
} from "@/lib/inbox/optimistic-messages";
import { conversationHref } from "@/lib/notifications/browser-notify";
import { useRealtime } from "@/hooks/use-realtime";
import { MessageThread } from "@/components/inbox/message-thread";
import {
  TemplatePicker,
  type TemplateSendValues,
} from "@/components/inbox/template-picker";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { formatPhoneDisplay } from "@/lib/phone/format";
import type {
  Contact,
  Conversation,
  ConversationStatus,
  Message,
  MessageTemplate,
} from "@/types";

/** Who to chat with. Give whichever is known; the most specific wins. */
export interface QuickChatTarget {
  conversationId?: string | null;
  contactId?: string | null;
  phone?: string | null;
  /** Shown while loading and when no contact matches the phone. */
  name?: string | null;
}

interface QuickChatContextValue {
  openChat: (target: QuickChatTarget) => void;
}

const QuickChatContext = createContext<QuickChatContextValue | null>(null);

/** Opens the quick chat panel. Safe outside the provider (does nothing). */
export function useQuickChat(): QuickChatContextValue {
  return useContext(QuickChatContext) ?? { openChat: () => {} };
}

/** True when a target has enough to find a customer. */
export function canQuickChat(target: QuickChatTarget): boolean {
  return Boolean(
    target.conversationId ||
      target.contactId ||
      (target.phone && target.phone.replace(/\D/g, "").length >= 6),
  );
}

export function QuickChatProvider({ children }: { children: React.ReactNode }) {
  const [target, setTarget] = useState<QuickChatTarget | null>(null);
  // Bumped on every open so re-opening the same customer reloads fresh.
  const [openId, setOpenId] = useState(0);
  const [open, setOpen] = useState(false);

  const openChat = useCallback((next: QuickChatTarget) => {
    if (!canQuickChat(next)) return;
    setTarget(next);
    setOpenId((n) => n + 1);
    setOpen(true);
  }, []);

  const value = useMemo(() => ({ openChat }), [openChat]);

  return (
    <QuickChatContext.Provider value={value}>
      {children}
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent
          side="right"
          showCloseButton={false}
          className="w-full gap-0 overflow-hidden p-0 data-[side=right]:sm:max-w-xl"
        >
          {target && (
            <QuickChatPanel
              key={openId}
              target={target}
              onClose={() => setOpen(false)}
            />
          )}
        </SheetContent>
      </Sheet>
    </QuickChatContext.Provider>
  );
}

type PanelState =
  | { kind: "loading" }
  | { kind: "ready"; conversation: Conversation }
  | { kind: "noChat"; contact: Contact }
  | { kind: "noContact" }
  | { kind: "error" };

async function findContactId(
  target: QuickChatTarget,
): Promise<string | null> {
  if (target.contactId) return target.contactId;
  const digits = (target.phone ?? "").replace(/\D/g, "");
  if (digits.length < 6) return null;
  const supabase = createClient();
  const { data } = await supabase
    .from("contacts")
    .select("id")
    .eq("phone_normalized", digits)
    .limit(1)
    .maybeSingle();
  return (data?.id as string | undefined) ?? null;
}

async function resolveTarget(target: QuickChatTarget): Promise<PanelState> {
  const supabase = createClient();

  if (target.conversationId) {
    const { data, error } = await supabase
      .from("conversations")
      .select(CONVERSATION_SELECT)
      .eq("id", target.conversationId)
      .maybeSingle();
    if (error) return { kind: "error" };
    if (data) return { kind: "ready", conversation: normalizeConversation(data) };
    // The chat was deleted: fall through to the contact or phone.
  }

  const contactId = await findContactId(target);
  if (!contactId) return { kind: "noContact" };

  const { data: conv, error } = await supabase
    .from("conversations")
    .select(CONVERSATION_SELECT)
    .eq("contact_id", contactId)
    .order("last_message_at", { ascending: false, nullsFirst: false })
    .limit(1)
    .maybeSingle();
  if (error) return { kind: "error" };
  if (conv) return { kind: "ready", conversation: normalizeConversation(conv) };

  const { data: contact } = await supabase
    .from("contacts")
    .select("*")
    .eq("id", contactId)
    .maybeSingle();
  if (!contact) return { kind: "noContact" };
  return { kind: "noChat", contact: contact as Contact };
}

function QuickChatPanel({
  target,
  onClose,
}: {
  target: QuickChatTarget;
  onClose: () => void;
}) {
  const t = useTranslations("QuickChat");
  const [state, setState] = useState<PanelState>({ kind: "loading" });
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    let cancelled = false;
    resolveTarget(target).then(
      (next) => {
        if (!cancelled) setState(next);
      },
      () => {
        if (!cancelled) setState({ kind: "error" });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [target, reloadToken]);

  const conversationId =
    state.kind === "ready" ? state.conversation.id : null;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div data-sheet-band="" className="app-sidebar flex shrink-0 items-center gap-2 bg-card px-3 py-2 text-foreground">
        <MessageCircle className="size-4 text-primary" />
        <SheetTitle className="flex-1 text-sm">{t("title")}</SheetTitle>
        {conversationId && (
          <Link
            href={conversationHref(conversationId)}
            onClick={onClose}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <ExternalLink className="size-3.5" />
            {t("openInInbox")}
          </Link>
        )}
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={onClose}
          aria-label={t("close")}
        >
          <X className="size-4" />
        </Button>
      </div>

      <div className="flex min-h-0 flex-1">
        {state.kind === "loading" && (
          <div className="flex flex-1 items-center justify-center">
            <div className="h-6 w-6 animate-spin rounded-full border-2 border-primary border-t-transparent" />
          </div>
        )}
        {state.kind === "ready" && (
          <QuickChatThread
            initial={state.conversation}
            onClose={onClose}
          />
        )}
        {state.kind === "noChat" && (
          <StartChat
            contact={state.contact}
            onStarted={() => setReloadToken((n) => n + 1)}
          />
        )}
        {state.kind === "noContact" && (
          <EmptyNote
            title={t("noContactTitle")}
            body={t("noContactBody", {
              who:
                target.name ||
                (target.phone ? formatPhoneDisplay(target.phone) : "-"),
            })}
          />
        )}
        {state.kind === "error" && (
          <EmptyNote title={t("errorTitle")} body={t("errorBody")} />
        )}
      </div>
    </div>
  );
}

function EmptyNote({ title, body }: { title: string; body: string }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
      <MessageCircle className="size-10 text-muted-foreground/40" />
      <p className="text-sm font-medium text-foreground">{title}</p>
      <p className="max-w-xs text-xs text-muted-foreground">{body}</p>
    </div>
  );
}

/** No chat yet: WhatsApp only lets a business start with a template. */
function StartChat({
  contact,
  onStarted,
}: {
  contact: Contact;
  onStarted: () => void;
}) {
  const t = useTranslations("QuickChat");
  const [pickerOpen, setPickerOpen] = useState(false);
  const [sending, setSending] = useState(false);

  async function send(template: MessageTemplate, values: TemplateSendValues) {
    setSending(true);
    try {
      const res = await fetch("/api/whatsapp/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contact_id: contact.id,
          message_type: "template",
          template_name: template.name,
          template_language: template.language,
          template_message_params: {
            body: values.body,
            headerText: values.headerText,
            buttonParams: values.buttonParams,
            headerMediaUrl: values.headerMediaUrl,
          },
          template_params: values.body,
        }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(
          t("templateFailed", { reason: payload?.error || `HTTP ${res.status}` }),
        );
        return;
      }
      toast.success(t("templateSent", { name: template.name }));
      onStarted();
    } catch (err) {
      toast.error(
        t("templateFailed", {
          reason: err instanceof Error ? err.message : t("networkError"),
        }),
      );
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
      <MessageCircle className="size-10 text-muted-foreground/40" />
      <div>
        <p className="text-sm font-medium text-foreground">
          {contact.name || formatPhoneDisplay(contact.phone)}
        </p>
        {contact.name && (
          <p className="text-xs text-muted-foreground">
            {formatPhoneDisplay(contact.phone)}
          </p>
        )}
      </div>
      <p className="max-w-xs text-xs text-muted-foreground">{t("noChatBody")}</p>
      <Button onClick={() => setPickerOpen(true)} disabled={sending}>
        <Send className="size-4" />
        {sending ? t("sending") : t("sendTemplate")}
      </Button>
      <TemplatePicker
        open={pickerOpen}
        onOpenChange={setPickerOpen}
        onSelect={send}
        contact={contact}
      />
    </div>
  );
}

/** The Inbox thread for one conversation, with its own live updates. */
function QuickChatThread({
  initial,
  onClose,
}: {
  initial: Conversation;
  onClose: () => void;
}) {
  const [conversation, setConversation] = useState<Conversation>(initial);
  const [messages, setMessages] = useState<Message[]>([]);
  const [resyncToken, setResyncToken] = useState(0);
  const convId = initial.id;

  const { isConnected } = useRealtime({
    channelName: `quick-chat-${convId}`,
    onMessageEvent: (event) => {
      const msg = event.new;
      if (msg.conversation_id !== convId) return;
      if (event.eventType === "INSERT") {
        setMessages((prev) => applyRealtimeInsert(prev, msg));
      } else if (event.eventType === "UPDATE") {
        setMessages((prev) =>
          prev.map((m) => (m.id === msg.id ? { ...m, ...msg } : m)),
        );
      }
    },
    onConversationEvent: (event) => {
      if (event.eventType !== "UPDATE" || event.new.id !== convId) return;
      // Realtime rows carry no joined contact: keep ours.
      setConversation((prev) => ({
        ...prev,
        ...event.new,
        contact: prev.contact,
        unread_count: 0,
      }));
    },
  });

  // Catch up on anything missed while the live connection was down.
  // Catch up on anything missed while the live connection was down:
  // every connect after the first one triggers a refetch (the thread
  // loads itself on mount). Adjusting state during render, as React
  // recommends, instead of an effect.
  const [prevConnected, setPrevConnected] = useState(isConnected);
  const [connects, setConnects] = useState(0);
  if (isConnected !== prevConnected) {
    setPrevConnected(isConnected);
    if (isConnected) setConnects((n) => n + 1);
  }
  const threadResyncToken = resyncToken + Math.max(0, connects - 1);

  const onMessagesLoaded = useCallback(
    (loaded: Message[], id: string) =>
      setMessages((prev) => mergeFetchedPage(prev, loaded, id)),
    [],
  );
  const onOlderMessagesLoaded = useCallback(
    (older: Message[]) => setMessages((prev) => prependOlderMessages(prev, older)),
    [],
  );
  const onNewMessage = useCallback((msg: Message) => {
    setMessages((prev) =>
      prev.some((m) => m.id === msg.id) ? prev : [...prev, msg],
    );
  }, []);
  const onUpdateMessage = useCallback(
    (id: string, updates: Partial<Message>) =>
      setMessages((prev) => applyMessageUpdate(prev, id, updates)),
    [],
  );
  const onStatusChange = useCallback(
    (_id: string, status: ConversationStatus) =>
      setConversation((prev) => ({ ...prev, status })),
    [],
  );
  const onAssignChange = useCallback(
    (_id: string, agentId: string | null) =>
      setConversation((prev) => ({
        ...prev,
        assigned_agent_id: agentId ?? undefined,
      })),
    [],
  );

  return (
    <div className="flex min-w-0 flex-1">
      <MessageThread
        conversation={conversation}
        contact={conversation.contact ?? null}
        messages={messages}
        onMessagesLoaded={onMessagesLoaded}
        onOlderMessagesLoaded={onOlderMessagesLoaded}
        onNewMessage={onNewMessage}
        onUpdateMessage={onUpdateMessage}
        onStatusChange={onStatusChange}
        onAssignChange={onAssignChange}
        onBack={onClose}
        resyncToken={threadResyncToken}
        onRefresh={() => setResyncToken((n) => n + 1)}
      />
    </div>
  );
}

/**
 * The WhatsApp button placed in each section. Stops the click from also
 * opening the row or dragging the card it sits on.
 */
export function QuickChatButton({
  target,
  label,
  variant = "icon",
  className,
  nested = false,
  onBeforeOpen,
}: {
  target: QuickChatTarget;
  /** Accessible name and tooltip, e.g. "Chat with Priya". */
  label?: string;
  variant?: "icon" | "text";
  className?: string;
  /**
   * For use inside another button (a deal card is one big button, and a
   * button inside a button is invalid HTML): renders a span that acts as
   * a button instead.
   */
  nested?: boolean;
  /** Runs before the panel opens, e.g. to close the sheet it sits in. */
  onBeforeOpen?: () => void;
}) {
  const t = useTranslations("QuickChat");
  const { openChat } = useQuickChat();
  if (!canQuickChat(target)) return null;
  const text = label ?? t("chat");
  const colors =
    "text-emerald-600 hover:bg-emerald-500/10 hover:text-emerald-700 dark:text-emerald-400";
  const open = () => {
    onBeforeOpen?.();
    openChat(target);
  };

  if (nested) {
    return (
      <span
        role="button"
        tabIndex={0}
        title={text}
        aria-label={text}
        className={cn(
          "inline-flex size-7 items-center justify-center rounded-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          colors,
          className,
        )}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          e.preventDefault();
          open();
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.stopPropagation();
            e.preventDefault();
            open();
          }
        }}
      >
        <MessageCircle className="size-4" />
      </span>
    );
  }

  return (
    <Button
      type="button"
      variant="ghost"
      size={variant === "icon" ? "icon-sm" : "sm"}
      title={text}
      aria-label={text}
      className={cn(colors, className)}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        e.preventDefault();
        open();
      }}
    >
      <MessageCircle className="size-4" />
      {variant === "text" && <span>{t("chat")}</span>}
    </Button>
  );
}
