"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { format } from "date-fns";
import { Loader2, X } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/hooks/use-auth";
import { createClient } from "@/lib/supabase/client";

export interface TaskRow {
  id: string;
  title: string;
  notes: string;
  due_at: string | null;
  contact_id: string | null;
  deal_id: string | null;
  assigned_to: string | null;
  created_by: string | null;
  status: "open" | "done";
  completed_at: string | null;
  created_at: string;
  contact?: { id: string; name: string | null; phone: string | null } | null;
  deal?: { id: string; title: string } | null;
}

export interface Member {
  user_id: string;
  full_name: string;
  email: string;
}

interface ContactOption {
  id: string;
  name: string | null;
  phone: string | null;
}

export interface DealOption {
  id: string;
  title: string;
  contact_id: string | null;
}

/** "YYYY-MM-DDTHH:mm" in the browser's time, for a datetime-local input. */
function toLocalInput(iso: string | null): string {
  return iso ? format(new Date(iso), "yyyy-MM-dd'T'HH:mm") : "";
}

/** Quick due times: later today, tomorrow morning, next Monday. */
function quickDue(kind: "today" | "tomorrow" | "nextWeek"): string {
  const d = new Date();
  if (kind === "today") {
    d.setHours(Math.max(d.getHours() + 2, 17), 0, 0, 0);
    if (d.getDate() !== new Date().getDate()) d.setHours(23, 0, 0, 0);
  } else if (kind === "tomorrow") {
    d.setDate(d.getDate() + 1);
    d.setHours(10, 0, 0, 0);
  } else {
    d.setDate(d.getDate() + ((8 - d.getDay()) % 7 || 7));
    d.setHours(10, 0, 0, 0);
  }
  return format(d, "yyyy-MM-dd'T'HH:mm");
}

/**
 * Create or edit a task. With `fixedContact` (the contact panel) the
 * contact can't be changed; on the Tasks page it can be searched.
 */
export function TaskDialog({
  open,
  onOpenChange,
  task,
  fixedContact,
  fixedDeal,
  members,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  task: TaskRow | null;
  fixedContact?: ContactOption | null;
  /** Opened from a deal: the task belongs to it (and its contact). */
  fixedDeal?: DealOption | null;
  members: Member[];
  onSaved: (task: TaskRow) => void;
}) {
  const t = useTranslations("Tasks");
  const { user } = useAuth();
  const [title, setTitle] = useState("");
  const [notes, setNotes] = useState("");
  const [due, setDue] = useState("");
  const [assignee, setAssignee] = useState("");
  const [contact, setContact] = useState<ContactOption | null>(null);
  const [search, setSearch] = useState("");
  const [results, setResults] = useState<ContactOption[]>([]);
  const [dealId, setDealId] = useState("");
  const [deals, setDeals] = useState<DealOption[]>([]);
  const [saving, setSaving] = useState(false);
  const searchSeq = useRef(0);

  useEffect(() => {
    if (!open) return;
    setTitle(task?.title ?? "");
    setNotes(task?.notes ?? "");
    setDue(task ? toLocalInput(task.due_at) : quickDue("tomorrow"));
    setAssignee(task ? task.assigned_to ?? "" : user?.id ?? "");
    setContact(fixedContact ?? task?.contact ?? null);
    setDealId(fixedDeal?.id ?? task?.deal_id ?? "");
    setSearch("");
    setResults([]);
  }, [open, task, fixedContact, fixedDeal, user?.id]);

  // Deals to pick from: the chosen contact's, else the latest ones.
  const contactKey = contact?.id ?? null;
  useEffect(() => {
    if (!open || fixedDeal) return;
    let cancelled = false;
    let q = createClient()
      .from("deals")
      .select("id, title, contact_id")
      .order("updated_at", { ascending: false })
      .limit(50);
    if (contactKey) q = q.eq("contact_id", contactKey);
    q.then(({ data }) => {
      if (!cancelled) setDeals((data ?? []) as DealOption[]);
    });
    return () => {
      cancelled = true;
    };
  }, [open, fixedDeal, contactKey]);

  // Picking a deal with no contact chosen yet fills in the deal's contact.
  async function pickDeal(id: string) {
    setDealId(id);
    const deal = deals.find((d) => d.id === id);
    if (!contact && deal?.contact_id) {
      const { data } = await createClient()
        .from("contacts")
        .select("id, name, phone")
        .eq("id", deal.contact_id)
        .maybeSingle();
      if (data) setContact(data as ContactOption);
    }
  }

  // Contact search (members can read their account's contacts).
  useEffect(() => {
    const term = search.trim();
    if (term.length < 2) {
      setResults([]);
      return;
    }
    const seq = ++searchSeq.current;
    const h = setTimeout(async () => {
      const safe = term.replace(/[,()*\\%_]/g, " ");
      const { data } = await createClient()
        .from("contacts")
        .select("id, name, phone")
        .or(`name.ilike.%${safe}%,phone.ilike.%${safe}%`)
        .limit(8);
      if (seq === searchSeq.current) setResults((data ?? []) as ContactOption[]);
    }, 250);
    return () => clearTimeout(h);
  }, [search]);

  async function save() {
    setSaving(true);
    try {
      const payload = {
        title,
        notes,
        due_at: due ? new Date(due).toISOString() : null,
        assigned_to: assignee || null,
        contact_id: contact?.id ?? null,
        deal_id: dealId || null,
      };
      const res = await fetch(task ? `/api/tasks/${task.id}` : "/api/tasks", {
        method: task ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data?.error || t("saveFailed"));
        return;
      }
      toast.success(task ? t("updated") : t("created"));
      const deal = fixedDeal ?? deals.find((d) => d.id === dealId) ?? null;
      onSaved({ ...data.task, contact: contact ? { ...contact } : null, deal: deal ? { id: deal.id, title: deal.title } : null });
      onOpenChange(false);
    } catch {
      toast.error(t("saveFailed"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="bg-popover border-border text-popover-foreground sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{task ? t("editTask") : t("newTask")}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="task-title">{t("title")}</Label>
            <Input
              id="task-title"
              value={title}
              maxLength={200}
              autoFocus
              placeholder={t("titlePlaceholder")}
              onChange={(e) => setTitle(e.target.value)}
              className="bg-muted"
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="task-due">{t("due")}</Label>
            <Input
              id="task-due"
              type="datetime-local"
              value={due}
              onChange={(e) => setDue(e.target.value)}
              className="bg-muted"
            />
            <div className="flex flex-wrap gap-1.5">
              {(["today", "tomorrow", "nextWeek"] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setDue(quickDue(k))}
                  className="rounded-full border border-border px-2.5 py-0.5 text-xs text-muted-foreground hover:bg-muted"
                >
                  {t(`quick.${k}`)}
                </button>
              ))}
              {due && (
                <button
                  type="button"
                  onClick={() => setDue("")}
                  className="rounded-full border border-border px-2.5 py-0.5 text-xs text-muted-foreground hover:bg-muted"
                >
                  {t("quick.none")}
                </button>
              )}
            </div>
            <p className="text-xs text-muted-foreground">{t("reminderHint")}</p>
          </div>

          <div className="space-y-2">
            <Label htmlFor="task-assignee">{t("assignee")}</Label>
            <select
              id="task-assignee"
              value={assignee}
              onChange={(e) => setAssignee(e.target.value)}
              className="h-9 w-full rounded-md border border-border bg-muted px-2 text-sm"
            >
              <option value="">{t("unassigned")}</option>
              {members.map((m) => (
                <option key={m.user_id} value={m.user_id}>
                  {m.full_name || m.email}
                  {m.user_id === user?.id ? ` (${t("me")})` : ""}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-2">
            <Label htmlFor="task-contact">{t("contact")}</Label>
            {contact ? (
              <div className="flex items-center justify-between rounded-md border border-border bg-muted px-3 py-2 text-sm">
                <span className="truncate">{contact.name || contact.phone}</span>
                {!fixedContact && !fixedDeal && (
                  <button
                    type="button"
                    onClick={() => {
                      setContact(null);
                      setDealId("");
                    }}
                    aria-label={t("removeContact")}
                  >
                    <X className="size-4 text-muted-foreground" />
                  </button>
                )}
              </div>
            ) : (
              <div className="relative">
                <Input
                  id="task-contact"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={t("contactSearch")}
                  className="bg-muted"
                />
                {results.length > 0 && (
                  <ul className="absolute z-10 mt-1 max-h-48 w-full overflow-y-auto rounded-md border border-border bg-popover shadow-md">
                    {results.map((c) => (
                      <li key={c.id}>
                        <button
                          type="button"
                          onClick={() => {
                            setContact(c);
                            setSearch("");
                            setResults([]);
                          }}
                          className="flex w-full justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-muted"
                        >
                          <span className="truncate">{c.name || c.phone}</span>
                          <span className="shrink-0 text-xs text-muted-foreground">{c.phone}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>

          <div className="space-y-2">
            <Label htmlFor="task-deal">{t("deal")}</Label>
            {fixedDeal ? (
              <div className="rounded-md border border-border bg-muted px-3 py-2 text-sm">{fixedDeal.title}</div>
            ) : (
              <select
                id="task-deal"
                value={dealId}
                onChange={(e) => void pickDeal(e.target.value)}
                className="h-9 w-full rounded-md border border-border bg-muted px-2 text-sm"
              >
                <option value="">{t("noDeal")}</option>
                {task?.deal && !deals.some((d) => d.id === task.deal!.id) && (
                  <option value={task.deal.id}>{task.deal.title}</option>
                )}
                {deals.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.title}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="space-y-2">
            <Label htmlFor="task-notes">{t("notes")}</Label>
            <Textarea
              id="task-notes"
              rows={3}
              value={notes}
              maxLength={2000}
              onChange={(e) => setNotes(e.target.value)}
              className="bg-muted"
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
            {t("cancel")}
          </Button>
          <Button onClick={save} disabled={saving || !title.trim()}>
            {saving && <Loader2 className="size-4 animate-spin" />}
            {t("save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
