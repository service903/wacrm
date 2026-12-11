"use client";

import { useState } from "react";
import { FileCheck2, Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { createClient } from "@/lib/supabase/client";

interface Option {
  listId: string;
  itemId: string;
  label: string;
  group: string;
}

/**
 * On a photo or document the customer sent: save it as one of the
 * documents still missing on this contact's deals (migration 087).
 */
export function SaveToChecklist({ messageId, conversationId, onOpenChange }: { messageId: string; conversationId: string; onOpenChange?: (open: boolean) => void }) {
  const t = useTranslations("Documents");
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState<Option[] | null>(null);
  const [saving, setSaving] = useState<string | null>(null);

  async function load() {
    setOptions(null);
    const db = createClient();
    const { data: conv } = await db.from("conversations").select("contact_id").eq("id", conversationId).maybeSingle();
    const contactId = (conv as { contact_id?: string } | null)?.contact_id;
    if (!contactId) return setOptions([]);
    const { data: deals } = await db.from("deals").select("id, title").eq("contact_id", contactId).neq("status", "lost");
    const dealList = (deals ?? []) as { id: string; title: string }[];
    if (!dealList.length) return setOptions([]);
    const { data: lists } = await db
      .from("deal_checklists")
      .select("id, name, deal_id, items:deal_checklist_items(id, label, status, position)")
      .in("deal_id", dealList.map((d) => d.id))
      .is("completed_at", null);
    const out: Option[] = [];
    for (const l of (lists ?? []) as { id: string; name: string; deal_id: string; items: { id: string; label: string; status: string; position: number }[] }[]) {
      const deal = dealList.find((d) => d.id === l.deal_id)?.title ?? "";
      for (const it of [...(l.items ?? [])].sort((a, b) => a.position - b.position)) {
        if (it.status !== "received") out.push({ listId: l.id, itemId: it.id, label: it.label, group: `${deal} · ${l.name}` });
      }
    }
    setOptions(out);
  }

  async function save(o: Option) {
    setSaving(o.itemId);
    try {
      const res = await fetch(`/api/deal-checklists/${o.listId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "from_message", item_id: o.itemId, message_id: messageId }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(d.error ?? t("failed"));
        return;
      }
      toast.success(t("savedAs", { label: o.label }));
      setOpen(false);
      onOpenChange?.(false);
    } finally {
      setSaving(null);
    }
  }

  const groups = [...new Set((options ?? []).map((o) => o.group))];

  return (
    <Popover
      open={open}
      onOpenChange={(v) => {
        setOpen(v);
        onOpenChange?.(v);
        if (v) void load();
      }}
    >
      <PopoverTrigger
        className="flex h-5 w-5 items-center justify-center rounded-full text-popover-foreground hover:bg-muted hover:text-foreground"
        aria-label={t("saveToChecklist")}
        title={t("saveToChecklist")}
      >
        <FileCheck2 className="h-3.5 w-3.5" />
      </PopoverTrigger>
      <PopoverContent className="w-64 p-1.5" sideOffset={6}>
        <p className="px-2 py-1 text-xs font-medium text-muted-foreground">{t("saveToChecklist")}</p>
        {options === null ? (
          <Loader2 className="m-2 size-4 animate-spin text-muted-foreground" />
        ) : options.length === 0 ? (
          <p className="px-2 py-1.5 text-xs text-muted-foreground">{t("nothingMissing")}</p>
        ) : (
          <div className="max-h-64 overflow-y-auto">
            {groups.map((g) => (
              <div key={g} className="py-1">
                <p className="truncate px-2 pb-0.5 text-[11px] uppercase tracking-wide text-muted-foreground">{g}</p>
                {options
                  .filter((o) => o.group === g)
                  .map((o) => (
                    <button
                      key={o.itemId}
                      type="button"
                      disabled={saving !== null}
                      onClick={() => save(o)}
                      className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm text-foreground hover:bg-muted disabled:opacity-50"
                    >
                      {saving === o.itemId ? <Loader2 className="size-3.5 animate-spin" /> : <span className="size-3.5 rounded-full border-2 border-muted-foreground/40" />}
                      {o.label}
                    </button>
                  ))}
              </div>
            ))}
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
