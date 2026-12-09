"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { ListTodo, Loader2, Plus } from "lucide-react";

import { ContactDetailView } from "@/components/contacts/contact-detail-view";
import { Button } from "@/components/ui/button";
import { useCan } from "@/hooks/use-can";
import { cn } from "@/lib/utils";

import { TaskDialog, type TaskRow } from "./task-dialog";
import { TaskList } from "./task-list";
import { useTasks, type TaskQuery } from "./use-tasks";

const VIEWS: TaskQuery["view"][] = ["today", "overdue", "upcoming", "open", "done"];

/** The Tasks page: follow-ups for the whole team, by due date. */
export function TasksManager() {
  const t = useTranslations("Tasks");
  const canEdit = useCan("send-messages");
  const [view, setView] = useState<TaskQuery["view"]>("today");
  const [mine, setMine] = useState(false);
  const [editing, setEditing] = useState<TaskRow | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [contactId, setContactId] = useState<string | null>(null);
  const [highlight, setHighlight] = useState<string | null>(null);
  const { tasks, counts, members, loading, reload, toggle, remove } = useTasks({ view, mine });

  // Opened from a reminder ("/tasks?task=<id>"): show all open tasks and
  // mark that one.
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("task");
    if (id && /^[0-9a-f-]{36}$/i.test(id)) {
      // Read once after mount: the URL isn't available while rendering on the server.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setHighlight(id);
      setView("all");
    }
  }, []);

  useEffect(() => {
    if (highlight && !loading) document.getElementById(`task-${highlight}`)?.scrollIntoView({ block: "center" });
  }, [highlight, loading, tasks]);

  const badge = (v: TaskQuery["view"]) =>
    v === "today" ? counts.today : v === "overdue" ? counts.overdue : v === "open" ? counts.open : 0;

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-foreground">{t("pageTitle")}</h1>
          <p className="text-sm text-muted-foreground">{t("pageDesc")}</p>
        </div>
        <Button
          onClick={() => {
            setEditing(null);
            setDialogOpen(true);
          }}
          disabled={!canEdit}
        >
          <Plus className="size-4" />
          {t("newTask")}
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-1 rounded-lg bg-muted p-1">
          {VIEWS.map((v) => (
            <button
              key={v}
              type="button"
              onClick={() => setView(v)}
              className={cn(
                "flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm",
                view === v ? "bg-background font-semibold text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {t(`views.${v}`)}
              {badge(v) > 0 && (
                <span
                  className={cn(
                    "rounded-full px-1.5 text-[10px] font-semibold",
                    v === "overdue" ? "bg-red-600 text-white" : "bg-primary text-primary-foreground",
                  )}
                >
                  {badge(v)}
                </span>
              )}
            </button>
          ))}
        </div>
        <label className="ml-auto flex items-center gap-2 text-sm text-muted-foreground">
          <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} className="size-4" />
          {t("mineOnly")}
        </label>
      </div>

      <div className="rounded-lg border border-border bg-card">
        {loading ? (
          <div className="flex justify-center py-12">
            <Loader2 className="size-5 animate-spin text-muted-foreground" />
          </div>
        ) : tasks.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-6 py-12 text-center text-sm text-muted-foreground">
            <ListTodo className="size-8 opacity-50" />
            {t(`empty.${view}`)}
          </div>
        ) : (
          <TaskList
            tasks={tasks}
            members={members}
            canEdit={canEdit}
            highlightId={highlight}
            onToggle={toggle}
            onEdit={(task) => {
              setEditing(task);
              setDialogOpen(true);
            }}
            onDelete={remove}
            onOpenContact={setContactId}
          />
        )}
      </div>

      <TaskDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        task={editing}
        members={members}
        onSaved={() => void reload(true)}
      />
      <ContactDetailView
        open={contactId !== null}
        onOpenChange={(o) => !o && setContactId(null)}
        contactId={contactId}
        onUpdated={() => void reload(true)}
      />
    </div>
  );
}
