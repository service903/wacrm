"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Loader2, Plus, Repeat } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useCan } from "@/hooks/use-can";

import { SeriesStatusBadge, type SeriesStatus } from "./series-status";

interface SeriesListRow {
  id: string;
  name: string;
  status: SeriesStatus;
  list_name: string | null;
  step_count: number;
  people: { active: number; completed: number; stopped: number };
}

interface MailingList {
  id: string;
  name: string;
  member_count: number;
}

const field = "h-9 w-full rounded-md border border-border bg-muted px-2 text-sm";

/** The Series tab: automatic email series, one per mailing list. */
export function SeriesList() {
  const t = useTranslations("EmailMarketing.series");
  const router = useRouter();
  const canEdit = useCan("send-messages");
  const [rows, setRows] = useState<SeriesListRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [lists, setLists] = useState<MailingList[]>([]);
  const [name, setName] = useState("");
  const [listId, setListId] = useState("");
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/email/series", { cache: "no-store" });
      if (!res.ok) throw new Error();
      const data = (await res.json()) as { series: SeriesListRow[] };
      setRows(data.series);
    } catch {
      toast.error(t("loadFailed"));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  async function openNew() {
    setName("");
    setListId("");
    setOpen(true);
    try {
      const res = await fetch("/api/email/lists", { cache: "no-store" });
      const data = (await res.json()) as { lists: MailingList[] };
      setLists(data.lists ?? []);
    } catch {
      setLists([]);
    }
  }

  async function create() {
    setCreating(true);
    try {
      const res = await fetch("/api/email/series", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim(), list_id: listId || null }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      router.push(`/email-marketing/series/${data.series.id}`);
    } catch (err) {
      toast.error(err instanceof Error && err.message ? err.message : t("saveFailed"));
      setCreating(false);
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="max-w-xl text-sm text-muted-foreground">{t("intro")}</p>
        <Button onClick={openNew} disabled={!canEdit}>
          <Plus className="size-4" />
          {t("new")}
        </Button>
      </div>

      {loading ? (
        <div className="flex justify-center py-16">
          <Loader2 className="size-6 animate-spin text-muted-foreground" />
        </div>
      ) : rows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border py-16 text-center">
          <Repeat className="mx-auto size-8 text-muted-foreground" />
          <p className="mt-3 font-medium text-foreground">{t("emptyTitle")}</p>
          <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">{t("emptyDesc")}</p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-border bg-card">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="px-4 py-2.5 font-medium">{t("col.series")}</th>
                <th className="hidden px-4 py-2.5 font-medium sm:table-cell">{t("col.status")}</th>
                <th className="hidden px-4 py-2.5 text-right font-medium md:table-cell">{t("col.emails")}</th>
                <th className="hidden px-4 py-2.5 text-right font-medium md:table-cell">{t("col.waiting")}</th>
                <th className="hidden px-4 py-2.5 text-right font-medium lg:table-cell">{t("col.finished")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-t border-border hover:bg-muted/30">
                  <td className="px-4 py-3">
                    <Link href={`/email-marketing/series/${r.id}`} className="block">
                      <span className="font-medium text-foreground">{r.name || t("untitled")}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {r.list_name ? t("startsWith", { list: r.list_name }) : t("noList")}
                      </span>
                      <span className="mt-1 inline-block sm:hidden">
                        <SeriesStatusBadge status={r.status} />
                      </span>
                    </Link>
                  </td>
                  <td className="hidden px-4 py-3 sm:table-cell">
                    <SeriesStatusBadge status={r.status} />
                  </td>
                  <td className="hidden px-4 py-3 text-right tabular-nums md:table-cell">{r.step_count}</td>
                  <td className="hidden px-4 py-3 text-right tabular-nums md:table-cell">{r.people.active.toLocaleString()}</td>
                  <td className="hidden px-4 py-3 text-right tabular-nums lg:table-cell">{r.people.completed.toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("newTitle")}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="s-name">{t("field.name")}</Label>
              <Input
                id="s-name"
                value={name}
                maxLength={150}
                placeholder={t("field.namePlaceholder")}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="s-list">{t("field.list")}</Label>
              <select id="s-list" value={listId} onChange={(e) => setListId(e.target.value)} className={field}>
                <option value="">{t("field.listPick")}</option>
                {lists.map((l) => (
                  <option key={l.id} value={l.id}>
                    {t("field.listOption", { name: l.name, count: l.member_count })}
                  </option>
                ))}
              </select>
              <p className="text-xs text-muted-foreground">{t("field.listHint")}</p>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              {t("cancel")}
            </Button>
            <Button onClick={create} disabled={creating || !name.trim()}>
              {creating && <Loader2 className="size-4 animate-spin" />}
              {t("create")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
