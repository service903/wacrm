"use client";

// The AI's reply waiting for approval in this chat (migration 111): shown
// above the message box, where a person can edit it, then send it (after
// "Check before sending") or discard it.

import { useCallback, useEffect, useState } from "react";
import { Bot, Loader2, Send, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { confirmSend } from "@/components/send-preview/confirm-send-dialog";
import { AI_DRAFTS_CHANGED } from "@/components/inbox/ai-draft-alerts";

interface Draft {
  id: string;
  text: string;
  created_at: string;
}

export function AiDraftCard({
  conversationId,
  contactName,
  contactPhone,
  refreshKey,
}: {
  conversationId: string;
  contactName: string | null;
  contactPhone: string | null;
  /** Changes when new messages arrive, so a fresh draft shows at once. */
  refreshKey: number;
}) {
  const t = useTranslations("AiDrafts");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch(`/api/ai/reply-drafts?conversation_id=${conversationId}`, { cache: "no-store" }).catch(() => null);
    if (!res?.ok) return;
    const data = await res.json().catch(() => ({}));
    const next = ((data.drafts ?? []) as Draft[])[0] ?? null;
    setDraft((old) => {
      if (next?.id !== old?.id) setText(next?.text ?? "");
      return next;
    });
  }, [conversationId]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 15_000);
    return () => window.clearInterval(timer);
  }, [load, refreshKey]);

  if (!draft) return null;

  const finish = () => {
    setDraft(null);
    window.dispatchEvent(new Event(AI_DRAFTS_CHANGED));
  };

  const send = async () => {
    const body = text.trim();
    if (!body) return;
    const ok = await confirmSend({
      title: t("previewTitle"),
      recipient: { name: contactName, whatsapp: contactPhone, email: null },
      parts: [{ channel: "whatsapp", kind: "text", text: body }],
      notes: body !== draft.text.trim() ? [t("editedNote")] : [],
    });
    if (!ok) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/ai/reply-drafts/${draft.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "send", text: body }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? t("sendFailed"));
        if (res.status === 409) finish();
        return;
      }
      toast.success(t("sent"));
      finish();
    } finally {
      setBusy(false);
    }
  };

  const discard = async () => {
    setBusy(true);
    try {
      await fetch(`/api/ai/reply-drafts/${draft.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "discard" }),
      });
      toast.info(t("discarded"));
      finish();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-3 mb-2 space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3 dark:border-amber-800 dark:bg-amber-950/40">
      <p className="flex items-center gap-2 text-sm font-medium text-amber-900 dark:text-amber-200">
        <Bot className="size-4" />
        {t("waiting")}
      </p>
      <Textarea value={text} onChange={(e) => setText(e.target.value)} rows={4} className="bg-background text-sm" disabled={busy} />
      <div className="flex flex-wrap justify-end gap-2">
        <Button size="sm" variant="outline" onClick={() => void discard()} disabled={busy}>
          <Trash2 className="size-4" />
          {t("discard")}
        </Button>
        <Button size="sm" onClick={() => void send()} disabled={busy || !text.trim()}>
          {busy ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
          {t("send")}
        </Button>
      </div>
    </div>
  );
}
