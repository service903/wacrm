"use client";

import { useRef, useState } from "react";
import { FileText, Loader2, Plus, Trash2, Upload } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { SELECT_CLASS } from "@/components/school/student-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PRIVATE_FILES_BUCKET, privateFileUrl } from "@/lib/storage/private-files";
import { MEDIA_MAX_BYTES } from "@/lib/storage/upload-media";
import { createClient } from "@/lib/supabase/client";

import type { Member, ProjectFile, ProjectTask } from "./types";

const COLUMNS = ["todo", "doing", "done"] as const;
type Column = (typeof COLUMNS)[number];

const columnOf = (task: ProjectTask): Column => (task.status === "done" ? "done" : task.started_at ? "doing" : "todo");

async function call(url: string, method: string, body?: unknown): Promise<Record<string, unknown>> {
  const res = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error ?? "");
  return json;
}

/** The tasks of one project, in three columns. */
export function ProjectTasks({
  projectId,
  contactId,
  tasks,
  members,
  onChanged,
}: {
  projectId: string;
  contactId: string | null;
  tasks: ProjectTask[];
  members: Member[];
  onChanged: () => void;
}) {
  const t = useTranslations("Projects");
  const [title, setTitle] = useState("");
  const [assignee, setAssignee] = useState("");
  const [due, setDue] = useState("");
  const [busy, setBusy] = useState(false);
  const names = new Map(members.map((m) => [m.user_id, m.full_name]));

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    try {
      await action();
      onChanged();
    } catch (err) {
      toast.error((err instanceof Error && err.message) || t("saveError"));
    } finally {
      setBusy(false);
    }
  }

  const add = () =>
    run(async () => {
      await call("/api/tasks", "POST", {
        title,
        project_id: projectId,
        contact_id: contactId,
        ...(assignee ? { assigned_to: assignee } : {}),
        due_at: due ? new Date(`${due}T10:00:00`).toISOString() : null,
      });
      setTitle("");
      setDue("");
    });

  const move = (task: ProjectTask, to: Column) =>
    run(() => call(`/api/tasks/${task.id}`, "PATCH", { status: to === "done" ? "done" : "open", doing: to === "doing" }));

  return (
    <section className="space-y-3 rounded-xl border border-border bg-card p-4">
      <h3 className="font-semibold text-foreground">{t("tasksTitle")}</h3>
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (title.trim()) void add();
        }}
      >
        <Input className="h-9 min-w-48 flex-1" maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t("taskPlaceholder")} aria-label={t("taskPlaceholder")} />
        <select className={SELECT_CLASS} value={assignee} onChange={(e) => setAssignee(e.target.value)} aria-label={t("person")}>
          <option value="">{t("me")}</option>
          {members.map((m) => <option key={m.user_id} value={m.user_id}>{m.full_name}</option>)}
        </select>
        <Input className="h-9 w-40" type="date" value={due} onChange={(e) => setDue(e.target.value)} aria-label={t("dueDate")} />
        <Button type="submit" size="sm" disabled={busy || !title.trim()}><Plus className="size-4" /> {t("addTask")}</Button>
      </form>
      <div className="grid gap-3 md:grid-cols-3">
        {COLUMNS.map((column) => {
          const list = tasks.filter((task) => columnOf(task) === column);
          return (
            <div key={column} className="space-y-2 rounded-lg bg-muted/40 p-2">
              <p className="text-xs font-semibold uppercase text-muted-foreground">{t(`columns.${column}`)} · {list.length}</p>
              {list.map((task) => (
                <div key={task.id} className="space-y-1 rounded-lg border border-border bg-card p-2">
                  <p className="text-sm text-foreground [overflow-wrap:anywhere]">{task.title}</p>
                  <p className="text-xs text-muted-foreground">
                    {(task.assigned_to && names.get(task.assigned_to)) || ""}
                    {task.due_at ? ` · ${new Date(task.due_at).toLocaleDateString("en-IN")}` : ""}
                  </p>
                  <div className="flex items-center gap-1">
                    <select className={`${SELECT_CLASS} h-7 text-xs`} disabled={busy} value={column} onChange={(e) => move(task, e.target.value as Column)} aria-label={t("moveTask")}>
                      {COLUMNS.map((c) => <option key={c} value={c}>{t(`columns.${c}`)}</option>)}
                    </select>
                    <Button variant="ghost" size="icon-sm" className="ml-auto" disabled={busy} aria-label={t("delete")} onClick={() => run(() => call(`/api/tasks/${task.id}`, "DELETE"))}><Trash2 className="size-4" /></Button>
                  </div>
                </div>
              ))}
            </div>
          );
        })}
      </div>
    </section>
  );
}

/** Private files kept with one project. */
export function ProjectFiles({ projectId, files, onChanged }: { projectId: string; files: ProjectFile[]; onChanged: () => void }) {
  const t = useTranslations("Projects");
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const url = `/api/projects/${projectId}/files`;

  async function upload(list: FileList) {
    setBusy(true);
    try {
      for (const file of Array.from(list)) {
        if (file.size > MEDIA_MAX_BYTES) {
          toast.error(t("fileTooBig", { name: file.name }));
          continue;
        }
        const meta = { name: file.name, size: file.size };
        const signed = await call(url, "POST", { action: "sign", ...meta });
        const { error } = await createClient()
          .storage.from(PRIVATE_FILES_BUCKET)
          .uploadToSignedUrl(String(signed.path), String(signed.token), file, { contentType: file.type || "application/octet-stream" });
        if (error) throw new Error(error.message);
        await call(url, "POST", { action: "add", path: signed.path, ...meta });
      }
    } catch (err) {
      toast.error((err instanceof Error && err.message) || t("saveError"));
    } finally {
      setBusy(false);
      onChanged();
    }
  }

  async function remove(file: ProjectFile) {
    if (!window.confirm(t("fileDeleteConfirm", { name: file.name }))) return;
    try {
      await call(`${url}?file=${file.id}`, "DELETE");
      onChanged();
    } catch {
      toast.error(t("saveError"));
    }
  }

  return (
    <section className="space-y-3 rounded-xl border border-border bg-card p-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-semibold text-foreground">{t("filesTitle")}</h3>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => input.current?.click()}>
          {busy ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />} {t("addFiles")}
        </Button>
        <input
          ref={input}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            if (e.target.files?.length) void upload(e.target.files).then(() => { e.target.value = ""; });
          }}
        />
      </div>
      {files.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("noFiles")}</p>
      ) : (
        <ul className="divide-y divide-border">
          {files.map((f) => (
            <li key={f.id} className="flex items-center gap-2 py-2">
              <FileText className="size-4 shrink-0 text-muted-foreground" />
              <a href={privateFileUrl(f.path)} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate text-sm text-primary hover:underline">{f.name}</a>
              <span className="text-xs text-muted-foreground">{new Date(f.created_at).toLocaleDateString("en-IN")}</span>
              <Button variant="ghost" size="icon-sm" aria-label={t("delete")} onClick={() => remove(f)}><Trash2 className="size-4" /></Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
