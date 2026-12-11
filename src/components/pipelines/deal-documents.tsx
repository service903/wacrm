"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Copy,
  ExternalLink,
  FileCheck2,
  Loader2,
  MoreHorizontal,
  Pause,
  Play,
  Plus,
  Send,
  Trash2,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

interface Item {
  id: string;
  label: string;
  required: boolean;
  status: "missing" | "received" | "rejected";
  file_url: string | null;
  file_name: string | null;
  received_via: "upload" | "chat" | "manual" | null;
  received_at: string | null;
  note: string | null;
}

interface List {
  id: string;
  name: string;
  upload_url: string | null;
  requested_at: string | null;
  reminders_sent: number;
  reminders_paused: boolean;
  reminder_error: string | null;
  completed_at: string | null;
  items: Item[];
}

interface Saved {
  id: string;
  name: string;
}

const SELECT_CLASS =
  "h-8 rounded-lg border border-input bg-transparent px-2 text-sm text-foreground outline-none focus-visible:border-ring dark:bg-input/30";

/** The documents on one deal: what has come in, and asking for the rest. */
export function DealDocuments({ dealId }: { dealId: string }) {
  const t = useTranslations("Documents");
  const [lists, setLists] = useState<List[] | null>(null);
  const [saved, setSaved] = useState<Saved[]>([]);
  const [failed, setFailed] = useState(false);
  const [pick, setPick] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [newItem, setNewItem] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    const res = await fetch(`/api/deals/${dealId}/checklists`, { cache: "no-store" });
    if (!res.ok) {
      setFailed(true);
      return;
    }
    setLists((await res.json()).checklists as List[]);
  }, [dealId]);

  useEffect(() => {
    void load();
    fetch("/api/checklists", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : { checklists: [] }))
      .then((d) => setSaved(d.checklists ?? []))
      .catch(() => {});
  }, [load]);

  async function call(url: string, init: RequestInit, key: string, success?: string): Promise<boolean> {
    setBusy(key);
    try {
      const res = await fetch(url, { headers: { "Content-Type": "application/json" }, ...init });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(d.error ?? t("failed"));
        return false;
      }
      if (success) toast.success(success);
      await load();
      return true;
    } finally {
      setBusy(null);
    }
  }

  const patch = (listId: string, body: Record<string, unknown>, key: string, success?: string) =>
    call(`/api/deal-checklists/${listId}`, { method: "PATCH", body: JSON.stringify(body) }, key, success);

  if (failed) return <p className="text-xs text-muted-foreground">{t("unavailable")}</p>;
  if (!lists) return <Loader2 className="size-4 animate-spin text-muted-foreground" />;

  return (
    <div className="space-y-3">
      {lists.map((l) => {
        const required = l.items.filter((i) => i.required);
        const done = required.filter((i) => i.status === "received").length;
        return (
          <div key={l.id} className="rounded-lg border border-border bg-background">
            <div className="flex items-center gap-2 border-b border-border px-3 py-2">
              <FileCheck2 className={cn("size-4", l.completed_at ? "text-emerald-600" : "text-muted-foreground")} />
              <p className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">{l.name}</p>
              <span
                className={cn(
                  "rounded-full px-2 py-0.5 text-xs font-medium",
                  l.completed_at ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400" : "bg-muted text-muted-foreground",
                )}
              >
                {done}/{required.length}
              </span>
              <DropdownMenu>
                <DropdownMenuTrigger
                  aria-label={t("more")}
                  className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted"
                >
                  <MoreHorizontal className="size-4" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="min-w-48">
                  {l.upload_url && (
                    <>
                      <DropdownMenuItem
                        onClick={() => {
                          void navigator.clipboard.writeText(l.upload_url!);
                          toast.success(t("linkCopied"));
                        }}
                      >
                        <Copy className="size-4" />
                        {t("copyLink")}
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={() => window.open(l.upload_url!, "_blank", "noopener,noreferrer")}>
                        <ExternalLink className="size-4" />
                        {t("openPage")}
                      </DropdownMenuItem>
                    </>
                  )}
                  {l.requested_at && !l.completed_at && (
                    <DropdownMenuItem
                      onClick={() => patch(l.id, { action: l.reminders_paused ? "resume_reminders" : "pause_reminders" }, `p${l.id}`)}
                    >
                      {l.reminders_paused ? <Play className="size-4" /> : <Pause className="size-4" />}
                      {l.reminders_paused ? t("resume") : t("pause")}
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    className="text-destructive"
                    onClick={() => {
                      if (window.confirm(t("removeConfirm", { name: l.name }))) {
                        void call(`/api/deal-checklists/${l.id}`, { method: "DELETE" }, `d${l.id}`);
                      }
                    }}
                  >
                    <Trash2 className="size-4" />
                    {t("removeList")}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>

            <ul className="divide-y divide-border">
              {l.items.map((it) => (
                <li key={it.id} className="flex items-start gap-2.5 px-3 py-2">
                  <button
                    type="button"
                    title={it.status === "received" ? t("markMissing") : t("markReceived")}
                    disabled={busy !== null}
                    onClick={() => patch(l.id, { action: it.status === "received" ? "missing" : "received", item_id: it.id }, it.id)}
                    className="mt-0.5 shrink-0"
                  >
                    {busy === it.id ? (
                      <Loader2 className="size-4 animate-spin text-muted-foreground" />
                    ) : it.status === "received" ? (
                      <CheckCircle2 className="size-4 text-emerald-600" />
                    ) : it.status === "rejected" ? (
                      <AlertCircle className="size-4 text-amber-600" />
                    ) : (
                      <span className="block size-4 rounded-full border-2 border-muted-foreground/40" />
                    )}
                  </button>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm text-foreground">
                      {it.label}
                      {!it.required && <span className="ml-1 text-xs text-muted-foreground">{t("optional")}</span>}
                    </p>
                    {it.status === "received" ? (
                      it.file_url ? (
                        <a
                          href={it.file_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="block truncate text-xs text-primary hover:underline"
                        >
                          {it.file_name ?? t("viewFile")}
                        </a>
                      ) : (
                        <p className="text-xs text-muted-foreground">{t("tickedByHand")}</p>
                      )
                    ) : it.status === "rejected" ? (
                      <p className="text-xs text-amber-700 dark:text-amber-400">{it.note ? t("againWith", { note: it.note }) : t("again")}</p>
                    ) : null}
                  </div>
                  <DropdownMenu>
                    <DropdownMenuTrigger
                      aria-label={t("more")}
                      className="flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-muted"
                    >
                      <MoreHorizontal className="size-3.5" />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="min-w-44">
                      {it.status !== "received" && (
                        <DropdownMenuItem onClick={() => patch(l.id, { action: "received", item_id: it.id }, it.id)}>
                          {t("markReceived")}
                        </DropdownMenuItem>
                      )}
                      {it.status === "received" && (
                        <DropdownMenuItem
                          onClick={() => {
                            const note = window.prompt(t("rejectPrompt"), "");
                            if (note !== null) void patch(l.id, { action: "reject", item_id: it.id, note }, it.id);
                          }}
                        >
                          {t("askAgain")}
                        </DropdownMenuItem>
                      )}
                      {it.status !== "missing" && (
                        <DropdownMenuItem onClick={() => patch(l.id, { action: "missing", item_id: it.id }, it.id)}>
                          {t("markMissing")}
                        </DropdownMenuItem>
                      )}
                      <DropdownMenuSeparator />
                      <DropdownMenuItem className="text-destructive" onClick={() => patch(l.id, { action: "remove_item", item_id: it.id }, it.id)}>
                        {t("removeItem")}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </li>
              ))}
            </ul>

            <div className="flex items-center gap-1.5 border-t border-border px-3 py-2">
              <Input
                value={newItem[l.id] ?? ""}
                onChange={(e) => setNewItem((m) => ({ ...m, [l.id]: e.target.value }))}
                onKeyDown={async (e) => {
                  if (e.key === "Enter" && (newItem[l.id] ?? "").trim()) {
                    e.preventDefault();
                    if (await patch(l.id, { action: "add_item", label: newItem[l.id] }, `a${l.id}`)) setNewItem((m) => ({ ...m, [l.id]: "" }));
                  }
                }}
                maxLength={80}
                placeholder={t("addItemPlaceholder")}
                className="h-7 text-xs"
              />
            </div>

            {!l.completed_at && (
              <div className="space-y-1 border-t border-border px-3 py-2">
                <Button
                  type="button"
                  size="sm"
                  variant={l.requested_at ? "outline" : "default"}
                  disabled={busy !== null}
                  onClick={() => patch(l.id, { action: "request" }, `r${l.id}`, t("requestSent"))}
                >
                  {busy === `r${l.id}` ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
                  {l.requested_at ? t("requestAgain") : t("request")}
                </Button>
                {l.requested_at && (
                  <p className="text-xs text-muted-foreground">
                    {t("requestedOn", { date: new Date(l.requested_at).toLocaleDateString() })}
                    {l.reminders_sent > 0 && ` · ${t("remindersSent", { count: l.reminders_sent })}`}
                    {l.reminders_paused && ` · ${t("paused")}`}
                  </p>
                )}
                {l.reminder_error && <p className="text-xs text-destructive">{l.reminder_error}</p>}
              </div>
            )}
          </div>
        );
      })}

      <div className="flex items-center gap-2">
        <select className={cn(SELECT_CLASS, "min-w-0 flex-1")} value={pick} onChange={(e) => setPick(e.target.value)} aria-label={t("addList")}>
          <option value="">{saved.length ? t("chooseList") : t("noSavedLists")}</option>
          {saved.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!pick || busy !== null}
          onClick={async () => {
            if (await call(`/api/deals/${dealId}/checklists`, { method: "POST", body: JSON.stringify({ checklist_id: pick }) }, "add")) setPick("");
          }}
        >
          {busy === "add" ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}
          {t("addList")}
        </Button>
      </div>
    </div>
  );
}
