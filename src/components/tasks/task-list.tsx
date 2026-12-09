"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { format, isToday, isTomorrow } from "date-fns";
import { CalendarClock, Check, Pencil, Trash2, UserRound } from "lucide-react";

import { cn } from "@/lib/utils";

import type { Member, TaskRow } from "./task-dialog";

function dueText(iso: string, t: ReturnType<typeof useTranslations>): string {
  const d = new Date(iso);
  const time = format(d, "HH:mm");
  if (isToday(d)) return t("dueToday", { time });
  if (isTomorrow(d)) return t("dueTomorrow", { time });
  return format(d, "EEE d MMM, HH:mm");
}

/** Tasks with a tick box, due time (red when late), contact and owner. */
export function TaskList({
  tasks,
  members,
  canEdit,
  highlightId,
  showContact = true,
  onToggle,
  onEdit,
  onDelete,
  onOpenContact,
}: {
  tasks: TaskRow[];
  members: Member[];
  canEdit: boolean;
  highlightId?: string | null;
  showContact?: boolean;
  onToggle: (task: TaskRow) => void;
  onEdit: (task: TaskRow) => void;
  onDelete: (task: TaskRow) => void;
  onOpenContact?: (contactId: string) => void;
}) {
  const t = useTranslations("Tasks");
  const names = new Map(members.map((m) => [m.user_id, m.full_name || m.email]));
  // Fixed when the list mounts; the list reloads after every change.
  const [now] = useState(() => Date.now());

  return (
    <ul className="divide-y divide-border">
      {tasks.map((task) => {
        const done = task.status === "done";
        const late = !done && task.due_at && new Date(task.due_at).getTime() < now;
        const owner = task.assigned_to ? names.get(task.assigned_to) : null;
        return (
          <li
            key={task.id}
            id={`task-${task.id}`}
            className={cn("group flex items-start gap-3 px-3 py-3", highlightId === task.id && "bg-primary/5")}
          >
            <button
              type="button"
              onClick={() => onToggle(task)}
              disabled={!canEdit}
              aria-label={done ? t("markOpen") : t("markDone")}
              className={cn(
                "mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border-2",
                done ? "border-emerald-600 bg-emerald-600 text-white" : "border-muted-foreground/50 hover:border-primary",
              )}
            >
              {done && <Check className="size-3" />}
            </button>
            <div className="min-w-0 flex-1">
              <p className={cn("text-sm font-medium text-foreground", done && "text-muted-foreground line-through")}>
                {task.title}
              </p>
              {task.notes && <p className="mt-0.5 line-clamp-2 whitespace-pre-wrap text-xs text-muted-foreground">{task.notes}</p>}
              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                {task.due_at && (
                  <span className={cn("flex items-center gap-1", late ? "font-semibold text-red-600" : "text-muted-foreground")}>
                    <CalendarClock className="size-3" />
                    {late ? t("overdueSince", { when: dueText(task.due_at, t) }) : dueText(task.due_at, t)}
                  </span>
                )}
                {showContact && task.contact && (
                  <button
                    type="button"
                    onClick={() => onOpenContact?.(task.contact!.id)}
                    className="flex items-center gap-1 text-primary hover:underline"
                  >
                    <UserRound className="size-3" />
                    {task.contact.name || task.contact.phone}
                  </button>
                )}
                {task.deal && <span className="text-muted-foreground">{t("dealLabel", { title: task.deal.title })}</span>}
                {owner && <span className="text-muted-foreground">{t("ownerLabel", { name: owner })}</span>}
              </div>
            </div>
            {canEdit && (
              <div className="flex shrink-0 gap-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100">
                <button
                  type="button"
                  onClick={() => onEdit(task)}
                  aria-label={t("editTask")}
                  className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <Pencil className="size-4" />
                </button>
                <button
                  type="button"
                  onClick={() => onDelete(task)}
                  aria-label={t("delete")}
                  className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-red-600"
                >
                  <Trash2 className="size-4" />
                </button>
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
