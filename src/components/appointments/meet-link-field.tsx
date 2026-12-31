"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { format } from "date-fns";
import { Copy, Loader2, Plus, Video, X } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cleanMeetLink, findLinkClash, isMeetLink, sameRoom, type LinkUse } from "@/lib/appointments/meet-link";

/**
 * The online meeting link of an appointment. "+ Video meeting" fills in the
 * saved link of the person who takes it, and asks for it once if there is none.
 */
export function MeetLinkField({
  value,
  onChange,
  staffId,
  staffName,
  myId,
  appointmentId,
  start,
  end,
  confirmed,
}: {
  value: string;
  onChange: (v: string) => void;
  /** Who takes the appointment; "" is anyone. */
  staffId: string;
  staffName: string;
  myId: string | null;
  appointmentId: string | null;
  /** Epoch ms; NaN while the date is incomplete. */
  start: number;
  end: number;
  /** The customer already got a confirmation with the old link. */
  confirmed: { link: string } | null;
}) {
  const t = useTranslations("Calendar.video");
  const [links, setLinks] = useState<Record<string, string> | null>(null);
  const [askingFor, setAskingFor] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [found, setFound] = useState<{ key: string; clash: LinkUse | null } | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/appointments/meet-link", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => !cancelled && setLinks(d?.links ?? {}))
      .catch(() => !cancelled && setLinks({}));
    return () => {
      cancelled = true;
    };
  }, []);

  const owner = staffId || myId || "";
  const isMine = owner === myId;
  const saved = links?.[owner] ?? "";
  const link = cleanMeetLink(value);

  // Another person takes it now: their room, not the previous person's.
  // (Until the links are loaded the form is still filling in, so nothing swaps.)
  const lastOwner = useRef(owner);
  useEffect(() => {
    const before = lastOwner.current;
    lastOwner.current = owner;
    if (!links || before === owner) return;
    if (value && links[before] && sameRoom(value, links[before])) onChange(saved);
  }, [owner, links, value, saved, onChange]);
  const asking = askingFor === owner;

  const clashKey = isMeetLink(link) && end > start ? `${link}|${start}|${end}` : "";
  useEffect(() => {
    if (!clashKey) return;
    let cancelled = false;
    const h = setTimeout(async () => {
      const params = new URLSearchParams({ from: new Date(start).toISOString(), to: new Date(end).toISOString() });
      const res = await fetch(`/api/appointments?${params}`, { cache: "no-store" }).catch(() => null);
      const data = res?.ok ? await res.json().catch(() => null) : null;
      if (cancelled || !data) return;
      setFound({ key: clashKey, clash: findLinkClash((data.appointments ?? []) as LinkUse[], { id: appointmentId, link, start, end }) });
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(h);
    };
  }, [clashKey, link, start, end, appointmentId]);
  const clash = found?.key === clashKey ? found.clash : null;

  function add() {
    if (saved) onChange(saved);
    else {
      setDraft("");
      setAskingFor(owner);
    }
  }

  async function saveMine() {
    const next = cleanMeetLink(draft);
    if (!isMeetLink(next)) {
      toast.error(t("badLink"));
      return;
    }
    setSaving(true);
    try {
      const res = await fetch("/api/appointments/meet-link", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ link: next }),
      });
      if (res.ok) {
        setLinks((l) => ({ ...l, [owner]: next }));
        toast.success(t("saved"));
      } else toast.error(t("saveFailed"));
    } catch {
      toast.error(t("saveFailed"));
    } finally {
      // Even when it could not be kept, use it for this appointment.
      onChange(next);
      setAskingFor(null);
      setSaving(false);
    }
  }

  return (
    <div className="space-y-2">
      <Label htmlFor="appt-link">{t("label")}</Label>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          id="appt-link"
          value={value}
          maxLength={500}
          placeholder="https://meet.google.com/..."
          onChange={(e) => onChange(e.target.value)}
          className="min-w-40 flex-1 bg-muted"
        />
        {value ? (
          <div className="flex gap-1">
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="size-9"
              aria-label={t("copy")}
              title={t("copy")}
              onClick={() => {
                navigator.clipboard.writeText(link).then(
                  () => toast.success(t("copied")),
                  () => toast.error(t("copyFailed")),
                );
              }}
            >
              <Copy className="size-4" />
            </Button>
            <Button type="button" variant="outline" size="icon" className="size-9" aria-label={t("remove")} title={t("remove")} onClick={() => onChange("")}>
              <X className="size-4" />
            </Button>
          </div>
        ) : (
          <Button type="button" variant="outline" className="h-9" disabled={!links} onClick={add}>
            <Plus className="mr-1 size-4" />
            {t("add")}
          </Button>
        )}
      </div>

      {asking && !isMine && <p className="rounded-md bg-muted px-3 py-2 text-xs">{t("otherHasNone", { name: staffName })}</p>}
      {asking && isMine && (
        <div className="space-y-2 rounded-md border border-border p-3">
          <p className="text-sm font-medium">{t("askTitle")}</p>
          <p className="text-xs text-muted-foreground">
            {t("askHelp")}{" "}
            <a href="https://meet.google.com" target="_blank" rel="noreferrer" className="font-medium text-primary underline">
              {t("openMeet")}
            </a>
          </p>
          <div className="flex flex-wrap gap-2">
            <Input
              value={draft}
              maxLength={500}
              aria-label={t("askTitle")}
              placeholder="https://meet.google.com/..."
              onChange={(e) => setDraft(e.target.value)}
              className="min-w-40 flex-1 bg-muted"
            />
            <Button type="button" className="h-9" disabled={saving || !draft.trim()} onClick={() => void saveMine()}>
              {saving && <Loader2 className="mr-1 size-4 animate-spin" />}
              {t("saveMine")}
            </Button>
            <Button type="button" variant="ghost" className="h-9" onClick={() => setAskingFor(null)}>
              {t("cancel")}
            </Button>
          </div>
        </div>
      )}
      {!asking && isMine && saved && (
        <button
          type="button"
          className="text-xs text-muted-foreground underline"
          onClick={() => {
            setDraft(saved);
            setAskingFor(owner);
          }}
        >
          {t("changeMine")}
        </button>
      )}

      {clash && (
        <p role="alert" className="rounded-md bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-400">
          {t("clash", {
            title: clash.title,
            from: format(new Date(clash.starts_at), "h:mm a"),
            to: format(new Date(clash.ends_at), "h:mm a"),
          })}
        </p>
      )}
      {confirmed && value.trim() !== confirmed.link && (
        <p className="rounded-md bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-400">{t("alreadyConfirmed")}</p>
      )}
    </div>
  );
}

/** Opens the video meeting in a new tab. */
export function JoinLink({ href, className = "" }: { href: string; className?: string }) {
  const t = useTranslations("Calendar.video");
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className={`inline-flex items-center gap-1 rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground hover:bg-primary/90 ${className}`}
    >
      <Video className="size-3.5" />
      {t("join")}
    </a>
  );
}
