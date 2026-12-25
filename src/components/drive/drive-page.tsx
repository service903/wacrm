"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Copy, FileText, Folder, FolderOpen, FolderPlus, Loader2, Pencil, Share2, Trash2, Upload, UserRound } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { SELECT_CLASS } from "@/components/school/student-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { SearchInput } from "@/components/ui/search-input";
import { contactSearchFilter } from "@/lib/contacts/search-filter";
import { canMoveFolder, fileSize, folderPath, folderTrail, SHARE_DAYS, shareState, type DriveFile, type DriveFolder, type DriveShare } from "@/lib/drive/drive";
import type { SearchHit } from "@/lib/drive/server";
import { PRIVATE_FILES_BUCKET, privateFileUrl } from "@/lib/storage/private-files";
import { MEDIA_MAX_BYTES } from "@/lib/storage/upload-media";
import { createClient } from "@/lib/supabase/client";

interface Data {
  folders: DriveFolder[];
  files: DriveFile[];
  hits: SearchHit[] | null;
  shares: DriveShare[];
  contacts: Record<string, string>;
  members: Record<string, string>;
}

type Target = { file_id?: string; folder_id?: string; project_file_id?: string; name: string };

async function call(url: string, method: string, body?: unknown): Promise<Record<string, unknown>> {
  const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error ?? "");
  return json;
}

const shareUrl = (token: string) => `${window.location.origin}/share/${token}`;
const day = (iso: string) => (iso ? new Date(iso).toLocaleDateString("en-IN") : "");

/** The Documents page (migration 118). */
export function DrivePage() {
  const t = useTranslations("Drive");
  const router = useRouter();
  const folderId = useSearchParams().get("folder");
  const [d, setD] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [q, setQ] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [busy, setBusy] = useState(false);
  const [sharing, setSharing] = useState<Target | null>(null);
  const [filing, setFiling] = useState<DriveFile | null>(null);
  const [showLinks, setShowLinks] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const refresh = useCallback(() => setReload((n) => n + 1), []);
  const searching = Boolean(q.trim() || from || to);

  useEffect(() => {
    let cancelled = false;
    const params = new URLSearchParams();
    if (folderId) params.set("folder", folderId);
    if (q.trim()) params.set("q", q.trim());
    if (from) params.set("from", from);
    if (to) params.set("to", to);
    // A short wait, so typing does not search on every letter.
    const timer = setTimeout(() => {
      fetch(`/api/drive?${params}`, { cache: "no-store" })
        .then(async (r) => {
          const j = await r.json().catch(() => ({}));
          if (cancelled) return;
          if (!r.ok) setError(j.error ?? t("loadError"));
          else {
            setError(null);
            setD(j);
          }
        })
        .catch(() => !cancelled && setError(t("loadError")));
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [folderId, q, from, to, reload, t]);

  const open = (id: string | null) => router.push(id ? `/documents?folder=${id}` : "/documents");

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    try {
      await action();
    } catch (err) {
      toast.error((err instanceof Error && err.message) || t("saveError"));
    } finally {
      setBusy(false);
      refresh();
    }
  }

  const upload = (list: FileList) =>
    run(async () => {
      for (const file of Array.from(list)) {
        if (file.size > MEDIA_MAX_BYTES) {
          toast.error(t("fileTooBig", { name: file.name }));
          continue;
        }
        const meta = { name: file.name, size: file.size, folder_id: folderId };
        const signed = await call("/api/drive", "POST", { action: "sign", ...meta });
        const { error: failed } = await createClient()
          .storage.from(PRIVATE_FILES_BUCKET)
          .uploadToSignedUrl(String(signed.path), String(signed.token), file, { contentType: file.type || "application/octet-stream" });
        if (failed) throw new Error(failed.message);
        await call("/api/drive", "POST", { action: "add", path: signed.path, ...meta });
      }
    });

  const newFolder = () => {
    const name = window.prompt(t("folderName"));
    if (name?.trim()) void run(() => call("/api/drive", "POST", { action: "folder", name, folder_id: folderId }));
  };

  const rename = (kind: "file" | "folder", id: string, current: string) => {
    const name = window.prompt(t("newName"), current);
    if (name?.trim() && name !== current) void run(() => call("/api/drive", "PATCH", { kind, id, name }));
  };

  const move = (kind: "file" | "folder", id: string, target: string) =>
    run(() => call("/api/drive", "PATCH", { kind, id, folder_id: target || null }));

  const remove = (kind: "file" | "folder", id: string, name: string) => {
    if (window.confirm(t("deleteConfirm", { name }))) void run(() => call(`/api/drive?${kind}=${id}`, "DELETE"));
  };

  if (!d) return error ? <p className="text-sm text-destructive">{error}</p> : <Loader2 className="size-5 animate-spin text-primary" />;

  const here = folderId ? d.folders.find((f) => f.id === folderId) : null;
  const subfolders = d.folders.filter((f) => (f.parent_id ?? null) === (folderId ?? null));
  const live = d.shares.filter((s) => shareState(s) === "active");
  const shared = (key: "file_id" | "folder_id" | "project_file_id", id: string) => live.some((s) => s[key] === id);
  // Inside a shared folder, so anything added here is shared too.
  const underShare = folderTrail(d.folders, folderId).some((f) => shared("folder_id", f.id));

  const moveSelect = (kind: "file" | "folder", id: string, current: string | null) => (
    <select className={`${SELECT_CLASS} h-8 max-w-36 text-xs`} disabled={busy} value={current ?? ""} onChange={(e) => move(kind, id, e.target.value)} aria-label={t("moveTo")} title={t("moveTo")}>
      <option value="">{t("top")}</option>
      {d.folders
        .filter((f) => kind === "file" || canMoveFolder(d.folders, id, f.id))
        .map((f) => <option key={f.id} value={f.id}>{folderPath(d.folders, f.id)}</option>)}
    </select>
  );

  const badge = <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-xs text-amber-700 dark:text-amber-400">{t("shared")}</span>;
  const contactLink = (id: string | null) =>
    id && d.contacts[id] !== undefined ? (
      <Link href={`/contacts/${id}`} className="text-primary hover:underline">{d.contacts[id]}</Link>
    ) : null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-semibold text-foreground">
            <FolderOpen className="size-5 text-primary" /> {t("title")}
          </h1>
          <p className="text-sm text-muted-foreground">{t("subtitle")}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="ghost" onClick={() => setShowLinks(true)}><Share2 className="size-4" /> {t("links", { count: live.length })}</Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={newFolder}><FolderPlus className="size-4" /> {t("newFolder")}</Button>
          <Button size="sm" disabled={busy} onClick={() => input.current?.click()}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />} {t("upload")}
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
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="w-full sm:w-80">
          <SearchInput value={q} onChange={setQ} placeholder={t("search")} />
        </div>
        <Input className="h-9 w-40" type="date" value={from} onChange={(e) => setFrom(e.target.value)} aria-label={t("from")} title={t("from")} />
        <Input className="h-9 w-40" type="date" value={to} onChange={(e) => setTo(e.target.value)} aria-label={t("to")} title={t("to")} />
        {searching && (
          <Button size="sm" variant="ghost" onClick={() => { setQ(""); setFrom(""); setTo(""); }}>{t("clear")}</Button>
        )}
      </div>

      <nav className="flex flex-wrap items-center gap-1 text-sm">
        <button type="button" className="text-primary hover:underline" onClick={() => open(null)}>{t("top")}</button>
        {folderTrail(d.folders, folderId).map((f) => (
          <span key={f.id} className="flex items-center gap-1">
            <span className="text-muted-foreground">/</span>
            <button type="button" className="text-primary hover:underline" onClick={() => open(f.id)}>{f.name}</button>
          </span>
        ))}
        {here && (
          <Button size="sm" variant="ghost" className="ml-2" onClick={() => setSharing({ folder_id: here.id, name: here.name })}><Share2 className="size-4" /> {t("shareFolder")}</Button>
        )}
      </nav>

      {error && <p className="text-sm text-destructive">{error}</p>}
      {underShare && <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-2 text-sm text-amber-700 dark:text-amber-300">{t("sharedFolderNote")}</p>}

      {searching ? (
        <ul className="divide-y divide-border rounded-xl border border-border bg-card">
          {(d.hits ?? []).length === 0 && <li className="p-4 text-sm text-muted-foreground">{t("noMatch")}</li>}
          {(d.hits ?? []).map((h) => (
            <li key={`${h.source}-${h.id}`} className="flex flex-wrap items-center gap-2 p-3">
              <FileText className="size-4 shrink-0 text-muted-foreground" />
              <div className="min-w-0 flex-1">
                <a href={h.url ?? "#"} target="_blank" rel="noreferrer" className="block truncate text-sm text-primary hover:underline">{h.name}</a>
                <p className="text-xs text-muted-foreground">
                  {t(`sources.${h.source}`)}{h.where ? ` · ${h.where}` : ""} · {day(h.created_at)} {contactLink(h.contact_id)}
                </p>
              </div>
              {(h.source === "document" || h.source === "project") && (
                <Button size="sm" variant="ghost" onClick={() => setSharing(h.source === "document" ? { file_id: h.id, name: h.name } : { project_file_id: h.id, name: h.name })}>
                  <Share2 className="size-4" /> {t("share")}
                </Button>
              )}
            </li>
          ))}
        </ul>
      ) : subfolders.length === 0 && d.files.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">{t("empty")}</p>
      ) : (
        <ul className="divide-y divide-border rounded-xl border border-border bg-card">
          {subfolders.map((f) => (
            <li key={f.id} className="flex flex-wrap items-center gap-2 p-3">
              <Folder className="size-4 shrink-0 text-primary" />
              <button type="button" className="min-w-0 flex-1 truncate text-left text-sm font-medium text-foreground hover:underline" onClick={() => open(f.id)}>{f.name}</button>
              {shared("folder_id", f.id) && badge}
              {moveSelect("folder", f.id, f.parent_id)}
              <Button size="icon-sm" variant="ghost" aria-label={t("share")} title={t("share")} onClick={() => setSharing({ folder_id: f.id, name: f.name })}><Share2 className="size-4" /></Button>
              <Button size="icon-sm" variant="ghost" aria-label={t("rename")} title={t("rename")} onClick={() => rename("folder", f.id, f.name)}><Pencil className="size-4" /></Button>
              <Button size="icon-sm" variant="ghost" aria-label={t("delete")} title={t("delete")} onClick={() => remove("folder", f.id, f.name)}><Trash2 className="size-4" /></Button>
            </li>
          ))}
          {d.files.map((f) => (
            <li key={f.id} className="flex flex-wrap items-center gap-2 p-3">
              <FileText className="size-4 shrink-0 text-muted-foreground" />
              <div className="min-w-40 flex-1">
                <a href={privateFileUrl(f.path)} target="_blank" rel="noreferrer" className="block truncate text-sm text-primary hover:underline">{f.name}</a>
                <p className="text-xs text-muted-foreground">
                  {fileSize(f.size_bytes)} · {day(f.created_at)}
                  {f.uploaded_by && d.members[f.uploaded_by] ? ` · ${d.members[f.uploaded_by]}` : ""} {contactLink(f.contact_id)}
                </p>
              </div>
              {shared("file_id", f.id) && badge}
              {moveSelect("file", f.id, f.folder_id)}
              <Button size="icon-sm" variant="ghost" aria-label={t("contact")} title={t("contact")} onClick={() => setFiling(f)}><UserRound className="size-4" /></Button>
              <Button size="icon-sm" variant="ghost" aria-label={t("share")} title={t("share")} onClick={() => setSharing({ file_id: f.id, name: f.name })}><Share2 className="size-4" /></Button>
              <Button size="icon-sm" variant="ghost" aria-label={t("rename")} title={t("rename")} onClick={() => rename("file", f.id, f.name)}><Pencil className="size-4" /></Button>
              <Button size="icon-sm" variant="ghost" aria-label={t("delete")} title={t("delete")} onClick={() => remove("file", f.id, f.name)}><Trash2 className="size-4" /></Button>
            </li>
          ))}
        </ul>
      )}

      {sharing && <ShareDialog target={sharing} onClose={() => setSharing(null)} onMade={refresh} />}
      {filing && (
        <ContactDialog
          onClose={() => setFiling(null)}
          onPick={(contactId) => {
            const file = filing;
            setFiling(null);
            void run(() => call("/api/drive", "PATCH", { kind: "file", id: file.id, contact_id: contactId }));
          }}
        />
      )}
      {showLinks && <LinksDialog data={d} onClose={() => setShowLinks(false)} onOff={(id) => run(() => call(`/api/drive/share?id=${id}`, "DELETE"))} />}
    </div>
  );
}

function CopyLink({ token }: { token: string }) {
  const t = useTranslations("Drive");
  return (
    <Button
      size="sm"
      variant="outline"
      onClick={() =>
        navigator.clipboard.writeText(shareUrl(token)).then(
          () => toast.success(t("copied")),
          () => toast.error(t("copyFailed")),
        )
      }
    >
      <Copy className="size-4" /> {t("copy")}
    </Button>
  );
}

function ShareDialog({ target, onClose, onMade }: { target: Target; onClose: () => void; onMade: () => void }) {
  const t = useTranslations("Drive");
  const [days, setDays] = useState<number>(7);
  const [token, setToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function make() {
    setBusy(true);
    try {
      const { name: _name, ...what } = target;
      void _name;
      const res = await call("/api/drive/share", "POST", { ...what, days });
      setToken(String(res.token));
      onMade();
    } catch (err) {
      toast.error((err instanceof Error && err.message) || t("saveError"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="[overflow-wrap:anywhere]">{t("shareTitle", { name: target.name })}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3 text-sm">
          <p className="text-muted-foreground">{target.folder_id ? t("shareFolderHint") : t("shareHint")}</p>
          {token ? (
            <div className="flex items-center gap-2">
              <Input readOnly value={shareUrl(token)} onFocus={(e) => e.target.select()} />
              <CopyLink token={token} />
            </div>
          ) : (
            <label className="flex items-center gap-2">
              {t("worksFor")}
              <select className={SELECT_CLASS} value={days} onChange={(e) => setDays(Number(e.target.value))}>
                {SHARE_DAYS.map((n) => <option key={n} value={n}>{t("days", { count: n })}</option>)}
              </select>
            </label>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{t("close")}</Button>
          {!token && (
            <Button onClick={make} disabled={busy}>
              {busy && <Loader2 className="size-4 animate-spin" />} {t("makeLink")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function LinksDialog({ data, onClose, onOff }: { data: Data; onClose: () => void; onOff: (id: string) => void }) {
  const t = useTranslations("Drive");
  const [files, setFiles] = useState<Record<string, string>>({});

  // Names of shared files, which may sit in any folder or project.
  useEffect(() => {
    let cancelled = false;
    const db = createClient();
    const ids = (key: "file_id" | "project_file_id") => data.shares.map((s) => s[key]).filter(Boolean) as string[];
    Promise.all([
      db.from("drive_files").select("id, name").in("id", ids("file_id")),
      db.from("project_files").select("id, name").in("id", ids("project_file_id")),
    ]).then(([a, b]) => {
      if (cancelled) return;
      setFiles(Object.fromEntries([...(a.data ?? []), ...(b.data ?? [])].map((f) => [f.id as string, f.name as string])));
    });
    return () => {
      cancelled = true;
    };
  }, [data.shares]);

  const nameOf = (s: DriveShare) => (s.folder_id ? folderPath(data.folders, s.folder_id) : files[s.file_id ?? s.project_file_id ?? ""] ?? "");

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[80vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("linksTitle")}</DialogTitle>
        </DialogHeader>
        {data.shares.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("noLinks")}</p>
        ) : (
          <ul className="divide-y divide-border">
            {data.shares.map((s) => {
              const state = shareState(s);
              return (
                <li key={s.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-foreground">{nameOf(s)}</p>
                    <p className="text-xs text-muted-foreground">
                      {t(`states.${state}`)} · {t("until", { date: day(s.expires_at) })} · {t("opened", { count: s.opens })}
                      {s.created_by && data.members[s.created_by] ? ` · ${data.members[s.created_by]}, ${day(s.created_at)}` : ""}
                    </p>
                  </div>
                  {state === "active" && (
                    <>
                      <CopyLink token={s.token} />
                      <Button size="sm" variant="ghost" onClick={() => onOff(s.id)}>{t("switchOff")}</Button>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}

function ContactDialog({ onClose, onPick }: { onClose: () => void; onPick: (id: string | null) => void }) {
  const t = useTranslations("Drive");
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<{ id: string; name: string | null; phone: string | null }[]>([]);

  useEffect(() => {
    let cancelled = false;
    const filter = contactSearchFilter(q);
    let query = createClient().from("contacts").select("id, name, phone").order("created_at", { ascending: false }).limit(8);
    if (filter) query = query.or(filter);
    query.then(({ data }) => !cancelled && setRows((data ?? []) as { id: string; name: string | null; phone: string | null }[]));
    return () => {
      cancelled = true;
    };
  }, [q]);

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("contact")}</DialogTitle>
        </DialogHeader>
        <SearchInput value={q} onChange={setQ} placeholder={t("searchContact")} />
        <ul className="divide-y divide-border">
          {rows.map((c) => (
            <li key={c.id}>
              <button type="button" className="w-full py-2 text-left text-sm hover:underline" onClick={() => onPick(c.id)}>
                {c.name || c.phone}
                {c.name && c.phone ? <span className="text-muted-foreground"> · {c.phone}</span> : null}
              </button>
            </li>
          ))}
        </ul>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onPick(null)}>{t("noContact")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
