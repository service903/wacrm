"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { ArrowLeft, Loader2, Plus, Trash2, Upload, Users } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SearchInput } from "@/components/ui/search-input";
import { Textarea } from "@/components/ui/textarea";
import { useCan } from "@/hooks/use-can";
import { cn } from "@/lib/utils";
import { useReadSheet } from "@/hooks/use-read-sheet";
import { SHEET_ACCEPT } from "@/lib/sheets";

interface ListRow {
  id: string;
  name: string;
  created_at: string;
  member_count: number;
}

interface MemberRow {
  id: string;
  email: string;
  name: string;
  contact_id: string | null;
  unsubscribed: boolean;
}

interface Tag {
  id: string;
  name: string;
  color: string;
}

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: init?.body ? { "Content-Type": "application/json" } : undefined,
    cache: "no-store",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error || "");
  return data as T;
}

/**
 * "name,email" / "email" / "Name <email>" lines, from a typed box or a
 * CSV file. A header row ("email", "name") is skipped.
 */
export function parseAddressLines(text: string): { email: string; name: string }[] {
  const out: { email: string; name: string }[] = [];
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  let emailCol = -1;
  let nameCol = -1;
  for (const [i, raw] of lines.entries()) {
    const line = raw.trim();
    if (!line) continue;
    const cells = line.split(/[,;\t]/).map((c) => c.trim().replace(/^"|"$/g, ""));
    if (i === 0 && cells.some((c) => /^e-?mail/i.test(c)) && !cells.some((c) => c.includes("@"))) {
      emailCol = cells.findIndex((c) => /^e-?mail/i.test(c));
      nameCol = cells.findIndex((c) => /name/i.test(c));
      continue;
    }
    const angle = line.match(/^\s*"?([^"<]*?)"?\s*<([^>]+@[^>]+)>/);
    if (angle) {
      out.push({ name: angle[1].trim(), email: angle[2].trim() });
      continue;
    }
    if (emailCol >= 0) {
      out.push({ email: cells[emailCol] ?? "", name: nameCol >= 0 ? cells[nameCol] ?? "" : "" });
      continue;
    }
    const at = cells.findIndex((c) => c.includes("@"));
    if (at < 0) continue;
    const name = cells.filter((c, j) => j !== at && c && !c.includes("@")).join(" ");
    out.push({ email: cells[at], name });
  }
  return out;
}

export function MailingLists() {
  const t = useTranslations("EmailMarketing");
  const canEdit = useCan("send-messages");
  const [lists, setLists] = useState<ListRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [openId, setOpenId] = useState<string | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const data = await call<{ lists: ListRow[] }>("/api/email/lists");
      setLists(data.lists);
    } catch {
      toast.error(t("loadFailed"));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  async function createList() {
    setSaving(true);
    try {
      const data = await call<{ list: ListRow }>("/api/email/lists", {
        method: "POST",
        body: JSON.stringify({ name: newName }),
      });
      setNewOpen(false);
      setNewName("");
      await load();
      setOpenId(data.list.id);
    } catch (err) {
      toast.error((err as Error).message || t("saveFailed"));
    } finally {
      setSaving(false);
    }
  }

  if (openId) {
    return (
      <ListDetail
        id={openId}
        onBack={() => {
          setOpenId(null);
          void load();
        }}
      />
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex justify-end">
        <Button onClick={() => setNewOpen(true)} disabled={!canEdit}>
          <Plus className="size-4" />
          {t("lists.new")}
        </Button>
      </div>

      {loading ? (
        <div className="flex justify-center py-16">
          <Loader2 className="size-6 animate-spin text-muted-foreground" />
        </div>
      ) : lists.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border py-16 text-center">
          <Users className="mx-auto size-8 text-muted-foreground" />
          <p className="mt-3 font-medium text-foreground">{t("lists.emptyTitle")}</p>
          <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">{t("lists.emptyDesc")}</p>
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {lists.map((l) => (
            <button
              key={l.id}
              type="button"
              onClick={() => setOpenId(l.id)}
              className="rounded-xl border border-border bg-card p-4 text-left transition-colors hover:bg-muted/40"
            >
              <p className="font-medium text-foreground">{l.name}</p>
              <p className="mt-1 text-sm text-muted-foreground">{t("lists.count", { count: l.member_count })}</p>
            </button>
          ))}
        </div>
      )}

      <Dialog open={newOpen} onOpenChange={setNewOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("lists.new")}</DialogTitle>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="list-name">{t("lists.name")}</Label>
            <Input
              id="list-name"
              value={newName}
              maxLength={100}
              placeholder={t("lists.namePlaceholder")}
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && newName.trim()) void createList();
              }}
              autoFocus
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setNewOpen(false)}>
              {t("cancel")}
            </Button>
            <Button onClick={createList} disabled={saving || !newName.trim()}>
              {saving && <Loader2 className="size-4 animate-spin" />}
              {t("lists.create")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

type AddMode = "type" | "tags" | "all";

function ListDetail({ id, onBack }: { id: string; onBack: () => void }) {
  const t = useTranslations("EmailMarketing");
  const readSheet = useReadSheet();
  const canEdit = useCan("send-messages");
  const [name, setName] = useState("");
  const [members, setMembers] = useState<MemberRow[]>([]);
  const [total, setTotal] = useState(0);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [addOpen, setAddOpen] = useState(false);
  const [mode, setMode] = useState<AddMode>("type");
  const [typed, setTyped] = useState("");
  const [tags, setTags] = useState<Tag[]>([]);
  const [tagIds, setTagIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const q = search.trim() ? `?q=${encodeURIComponent(search.trim())}` : "";
      const data = await call<{ list: { name: string }; members: MemberRow[]; total: number }>(`/api/email/lists/${id}${q}`);
      setName(data.list.name);
      setMembers(data.members);
      setTotal(data.total);
    } catch {
      toast.error(t("loadFailed"));
    } finally {
      setLoading(false);
    }
  }, [id, search, t]);

  useEffect(() => {
    const timer = setTimeout(() => void load(), search ? 250 : 0);
    return () => clearTimeout(timer);
  }, [load, search]);

  useEffect(() => {
    if (!addOpen || tags.length) return;
    call<{ tags: Tag[] }>("/api/email/campaigns/audience", {
      method: "POST",
      body: JSON.stringify({ audience: { type: "lists", list_ids: [] } }),
    })
      .then((d) => setTags(d.tags))
      .catch(() => undefined);
  }, [addOpen, tags.length]);

  async function readFile(file: File) {
    if (file.size > 5 * 1024 * 1024) {
      toast.error(t("lists.fileTooBig"));
      return;
    }
    const text = /\.txt$/i.test(file.name) ? await file.text() : await readSheet(file);
    if (text === null) return;
    setTyped(text);
    setMode("type");
  }

  async function add() {
    setBusy(true);
    try {
      const body =
        mode === "type"
          ? { members: parseAddressLines(typed) }
          : mode === "tags"
            ? { tag_ids: tagIds }
            : { all_contacts: true };
      if (mode === "type" && body.members && body.members.length === 0) {
        throw new Error(t("lists.noneFound"));
      }
      const r = await call<{ added: number; already: number; invalid: number }>(`/api/email/lists/${id}/members`, {
        method: "POST",
        body: JSON.stringify(body),
      });
      toast.success(t("lists.added", { added: r.added, already: r.already, invalid: r.invalid }));
      setAddOpen(false);
      setTyped("");
      setTagIds([]);
      await load();
    } catch (err) {
      toast.error((err as Error).message || t("saveFailed"));
    } finally {
      setBusy(false);
    }
  }

  async function removeSelected() {
    if (!selected.size) return;
    setBusy(true);
    try {
      await call(`/api/email/lists/${id}/members`, { method: "DELETE", body: JSON.stringify({ ids: [...selected] }) });
      setSelected(new Set());
      await load();
    } catch (err) {
      toast.error((err as Error).message || t("saveFailed"));
    } finally {
      setBusy(false);
    }
  }

  async function rename() {
    const next = window.prompt(t("lists.rename"), name)?.trim();
    if (!next || next === name) return;
    try {
      await call(`/api/email/lists/${id}`, { method: "PATCH", body: JSON.stringify({ name: next }) });
      setName(next);
    } catch (err) {
      toast.error((err as Error).message || t("saveFailed"));
    }
  }

  async function deleteList() {
    if (!window.confirm(t("lists.deleteConfirm", { name }))) return;
    try {
      await call(`/api/email/lists/${id}`, { method: "DELETE" });
      onBack();
    } catch (err) {
      toast.error((err as Error).message || t("saveFailed"));
    }
  }

  const toggle = (memberId: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(memberId)) next.delete(memberId);
      else next.add(memberId);
      return next;
    });

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="icon" onClick={onBack} aria-label={t("back")}>
            <ArrowLeft className="size-4" />
          </Button>
          <div>
            <p className="font-semibold text-foreground">{name}</p>
            <p className="text-xs text-muted-foreground">{t("lists.count", { count: total })}</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {canEdit && (
            <>
              <Button variant="outline" size="sm" onClick={rename}>
                {t("lists.renameButton")}
              </Button>
              <Button variant="outline" size="sm" onClick={deleteList}>
                {t("lists.delete")}
              </Button>
              <Button size="sm" onClick={() => setAddOpen(true)}>
                <Plus className="size-4" />
                {t("lists.addPeople")}
              </Button>
            </>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1">
          <SearchInput value={search} onChange={setSearch} placeholder={t("lists.search")} />
        </div>
        {canEdit && selected.size > 0 && (
          <Button variant="outline" size="sm" onClick={removeSelected} disabled={busy}>
            <Trash2 className="size-4" />
            {t("lists.removeSelected", { count: selected.size })}
          </Button>
        )}
      </div>

      {loading ? (
        <div className="flex justify-center py-12">
          <Loader2 className="size-6 animate-spin text-muted-foreground" />
        </div>
      ) : members.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border py-12 text-center text-sm text-muted-foreground">
          {search ? t("lists.noMatch") : t("lists.noMembers")}
        </p>
      ) : (
        <div className="overflow-hidden rounded-xl border border-border bg-card">
          <ul className="divide-y divide-border">
            {members.map((m) => (
              <li key={m.id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                {canEdit && (
                  <input
                    type="checkbox"
                    className="size-4 accent-primary"
                    checked={selected.has(m.id)}
                    onChange={() => toggle(m.id)}
                    aria-label={m.email}
                  />
                )}
                <div className="min-w-0 flex-1">
                  <p className={cn("truncate text-foreground", m.unsubscribed && "text-muted-foreground line-through")}>
                    {m.email}
                  </p>
                  {m.name && <p className="truncate text-xs text-muted-foreground">{m.name}</p>}
                </div>
                {m.unsubscribed && (
                  <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">{t("lists.unsubscribed")}</span>
                )}
              </li>
            ))}
          </ul>
          {total > members.length && (
            <p className="border-t border-border px-4 py-2 text-xs text-muted-foreground">
              {t("lists.showing", { shown: members.length, total })}
            </p>
          )}
        </div>
      )}

      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t("lists.addPeople")}</DialogTitle>
          </DialogHeader>
          <div className="flex w-fit gap-1 rounded-lg bg-muted p-1">
            {(["type", "tags", "all"] as AddMode[]).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMode(m)}
                className={cn(
                  "rounded-md px-3 py-1.5 text-sm",
                  mode === m ? "bg-background font-semibold shadow-sm" : "text-muted-foreground",
                )}
              >
                {t(`lists.mode.${m}`)}
              </button>
            ))}
          </div>

          {mode === "type" && (
            <div className="space-y-2">
              <Textarea
                rows={7}
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                placeholder={"ravi@example.com\nPriya Nair, priya@example.com\nAnil <anil@example.com>"}
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-muted-foreground">{t("lists.typeHint")}</p>
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-sm font-medium text-primary hover:underline">
                  <Upload className="size-4" />
                  {t("lists.uploadCsv")}
                  <input
                    type="file"
                    accept={`${SHEET_ACCEPT},.txt,text/plain`}
                    className="sr-only"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void readFile(f);
                      e.target.value = "";
                    }}
                  />
                </label>
              </div>
              {typed.trim() && (
                <p className="text-xs text-muted-foreground">
                  {t("lists.found", { count: parseAddressLines(typed).length })}
                </p>
              )}
            </div>
          )}

          {mode === "tags" && (
            <div className="space-y-2">
              <p className="text-sm text-muted-foreground">{t("lists.tagsHint")}</p>
              {tags.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t("audience.noTags")}</p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {tags.map((tag) => {
                    const on = tagIds.includes(tag.id);
                    return (
                      <button
                        key={tag.id}
                        type="button"
                        onClick={() => setTagIds((prev) => (on ? prev.filter((x) => x !== tag.id) : [...prev, tag.id]))}
                        className={cn(
                          "rounded-full border px-3 py-1 text-sm",
                          on ? "border-primary bg-primary/10 font-medium text-foreground" : "border-border text-muted-foreground",
                        )}
                      >
                        <span className="mr-1.5 inline-block size-2 rounded-full" style={{ background: tag.color }} />
                        {tag.name}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {mode === "all" && <p className="text-sm text-muted-foreground">{t("lists.allHint")}</p>}

          <DialogFooter>
            <Button variant="outline" onClick={() => setAddOpen(false)}>
              {t("cancel")}
            </Button>
            <Button
              onClick={add}
              disabled={busy || (mode === "type" && !typed.trim()) || (mode === "tags" && tagIds.length === 0)}
            >
              {busy && <Loader2 className="size-4 animate-spin" />}
              {t("lists.add")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
