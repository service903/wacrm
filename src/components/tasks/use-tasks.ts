"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import type { Member, TaskRow } from "./task-dialog";

export interface TaskQuery {
  view: "open" | "today" | "overdue" | "upcoming" | "done" | "all";
  mine?: boolean;
  contactId?: string | null;
  dealId?: string | null;
}

/** Loads tasks for a view, plus team members, with tick/delete helpers. */
export function useTasks(q: TaskQuery, enabled = true) {
  const t = useTranslations("Tasks");
  const [tasks, setTasks] = useState<TaskRow[]>([]);
  const [counts, setCounts] = useState({ open: 0, overdue: 0, today: 0 });
  const [members, setMembers] = useState<Member[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(
    async (quiet = false) => {
      if (!enabled) return;
      if (!quiet) setLoading(true);
      try {
        const params = new URLSearchParams({ view: q.view, tz: String(new Date().getTimezoneOffset()) });
        if (q.mine) params.set("mine", "1");
        if (q.contactId) params.set("contact_id", q.contactId);
        if (q.dealId) params.set("deal_id", q.dealId);
        const res = await fetch(`/api/tasks?${params}`, { cache: "no-store" });
        const data = await res.json();
        if (!res.ok) throw new Error(data?.error);
        setTasks(data.tasks ?? []);
        setCounts(data.counts ?? { open: 0, overdue: 0, today: 0 });
      } catch {
        if (!quiet) toast.error(t("loadFailed"));
      } finally {
        if (!quiet) setLoading(false);
      }
    },
    [q.view, q.mine, q.contactId, q.dealId, enabled, t],
  );

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!enabled) return;
    fetch("/api/account/members", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d?.members && setMembers(d.members))
      .catch(() => {});
  }, [enabled]);

  const toggle = useCallback(
    async (task: TaskRow) => {
      const status = task.status === "done" ? "open" : "done";
      setTasks((list) => list.map((x) => (x.id === task.id ? { ...x, status } : x)));
      const res = await fetch(`/api/tasks/${task.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      if (!res.ok) toast.error(t("saveFailed"));
      else if (status === "done") toast.success(t("doneToast"));
      void load(true);
    },
    [load, t],
  );

  const remove = useCallback(
    async (task: TaskRow) => {
      if (!window.confirm(t("deleteConfirm", { title: task.title }))) return;
      const res = await fetch(`/api/tasks/${task.id}`, { method: "DELETE" });
      if (!res.ok) {
        toast.error(t("saveFailed"));
        return;
      }
      toast.success(t("deleted"));
      void load(true);
    },
    [load, t],
  );

  return { tasks, counts, members, loading, reload: load, toggle, remove };
}
