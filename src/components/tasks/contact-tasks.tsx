"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Loader2, Plus } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useCan } from "@/hooks/use-can";

import { TaskDialog, type TaskRow } from "./task-dialog";
import { TaskList } from "./task-list";
import { useTasks } from "./use-tasks";

type ContactLite = { id: string; name: string | null; phone: string | null };

/**
 * Follow-ups for one contact (contact panel) or one deal (deal panel).
 * For a deal, new tasks are linked to the deal and its contact.
 */
export function ContactTasks({
  contact,
  deal,
}: {
  contact: ContactLite | null;
  deal?: { id: string; title: string; contact_id: string | null } | null;
}) {
  const t = useTranslations("Tasks");
  const canEdit = useCan("send-messages");
  const [showDone, setShowDone] = useState(false);
  const [editing, setEditing] = useState<TaskRow | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const { tasks, members, loading, reload, toggle, remove } = useTasks({
    view: showDone ? "all" : "open",
    contactId: deal ? null : contact?.id,
    dealId: deal?.id ?? null,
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
        <p className="py-6 text-center text-sm text-muted-foreground">{deal ? t("noDealTasks") : t("noContactTasks")}</p>
      ) : (
        <div className="rounded-md border border-border">
          <TaskList
            tasks={tasks}
            members={members}
            canEdit={canEdit}
            showContact={Boolean(deal)}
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
        fixedDeal={deal ?? null}
        members={members}
        onSaved={() => void reload(true)}
      />
    </div>
  );
}
