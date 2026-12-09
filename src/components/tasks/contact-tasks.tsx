"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Loader2, Plus } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useCan } from "@/hooks/use-can";

import { TaskDialog, type TaskRow } from "./task-dialog";
import { TaskList } from "./task-list";
import { useTasks } from "./use-tasks";

/** Tasks tab in the contact panel: this contact's follow-ups. */
export function ContactTasks({ contact }: { contact: { id: string; name: string | null; phone: string | null } }) {
  const t = useTranslations("Tasks");
  const canEdit = useCan("send-messages");
  const [showDone, setShowDone] = useState(false);
  const [editing, setEditing] = useState<TaskRow | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const { tasks, members, loading, reload, toggle, remove } = useTasks({
    view: showDone ? "all" : "open",
    contactId: contact.id,
  });

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <Button
          size="sm"
          onClick={() => {
            setEditing(null);
            setDialogOpen(true);
          }}
          disabled={!canEdit}
        >
          <Plus className="size-3.5" />
          {t("addTask")}
        </Button>
        <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} />
          {t("showDone")}
        </label>
      </div>
      {loading ? (
        <div className="flex justify-center py-6">
          <Loader2 className="size-5 animate-spin text-primary" />
        </div>
      ) : tasks.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground">{t("noContactTasks")}</p>
      ) : (
        <div className="rounded-md border border-border">
          <TaskList
            tasks={tasks}
            members={members}
            canEdit={canEdit}
            showContact={false}
            onToggle={toggle}
            onEdit={(task) => {
              setEditing(task);
              setDialogOpen(true);
            }}
            onDelete={remove}
          />
        </div>
      )}
      <TaskDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        task={editing}
        fixedContact={contact}
        members={members}
        onSaved={() => void reload(true)}
      />
    </div>
  );
}
