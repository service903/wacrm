"use client";

import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Clock, Eye, FileSignature, Loader2, MoreHorizontal, Send, XCircle } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { confirmSend, previewFrom } from "@/components/send-preview/confirm-send-dialog";
import { cn } from "@/lib/utils";

export interface SignatureListItem {
  id: string;
  kind: "quotation" | "agreement";
  title: string;
  status: "pending" | "signed" | "declined" | "cancelled";
  sent_at: string | null;
  send_error: string | null;
  viewed_at: string | null;
  signed_at: string | null;
  signer_name: string | null;
  decline_reason: string | null;
  created_at: string;
}

const SELECT_CLASS =
  "h-8 rounded-lg border border-input bg-transparent px-2 text-sm text-foreground outline-none focus-visible:border-ring dark:bg-input/30";

/** The status line of a signing request, shared with quotations. */
export function SignatureStatus({ s }: { s: SignatureListItem }) {
  const t = useTranslations("Esign");
  const date = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString() : "");
  if (s.status === "signed")
    return (
      <span className="flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-400">
        <CheckCircle2 className="size-3.5" />
        {t("signedBy", { name: s.signer_name ?? "", date: date(s.signed_at) })}
      </span>
    );
  if (s.status === "declined")
    return (
      <span className="flex items-center gap-1 text-xs text-destructive">
        <XCircle className="size-3.5" />
        {s.decline_reason ? t("declinedWith", { reason: s.decline_reason }) : t("declined")}
      </span>
    );
  if (s.send_error) return <span className="text-xs text-destructive">{s.send_error}</span>;
  return (
    <span className="flex items-center gap-1 text-xs text-muted-foreground">
      {s.viewed_at ? <Eye className="size-3.5" /> : <Clock className="size-3.5" />}
      {s.viewed_at ? t("viewed", { date: date(s.viewed_at) }) : t("waiting")}
    </span>
  );
}

/** Agreements on one deal: send one for e-signature and see its state. */
export function DealAgreements({ dealId }: { dealId: string }) {
  const t = useTranslations("Esign");
  const [list, setList] = useState<SignatureListItem[] | null>(null);
  const [templates, setTemplates] = useState<{ id: string; name: string }[]>([]);
  const [unavailable, setUnavailable] = useState(false);
  const [draft, setDraft] = useState<{ title: string; body: string } | null>(null);
  const [pick, setPick] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch(`/api/signatures?deal_id=${dealId}`, { cache: "no-store" });
    const d = await res.json().catch(() => ({}));
    if (!res.ok || d.unavailable) {
      setUnavailable(true);
      return;
    }
    setList(d.signatures ?? []);
  }, [dealId]);

  useEffect(() => {
    void load();
    fetch("/api/agreement-templates", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : { templates: [] }))
      .then((d) => setTemplates(d.templates ?? []))
      .catch(() => {});
  }, [load]);

  async function start() {
    if (!pick) {
      setDraft({ title: "", body: "" });
      return;
    }
    setBusy("fill");
    try {
      const res = await fetch(`/api/deals/${dealId}/agreement?template_id=${pick}`, { cache: "no-store" });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) return void toast.error(d.error ?? t("failed"));
      setDraft({ title: d.title, body: d.body });
    } finally {
      setBusy(null);
    }
  }

  async function send() {
    if (!draft) return;
    const payload = { kind: "agreement", deal_id: dealId, title: draft.title, body: draft.body };
    if (!(await confirmSend(previewFrom("/api/signatures", payload)))) return;
    setBusy("send");
    try {
      const res = await fetch("/api/signatures", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "agreement", deal_id: dealId, title: draft.title, body: draft.body }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) toast.error(d.error ?? t("failed"));
      else {
        toast.success(t("sent"));
        setDraft(null);
        setPick("");
      }
      await load();
    } finally {
      setBusy(null);
    }
  }

  async function act(id: string, action: "resend" | "cancel") {
    if (action === "cancel" && !window.confirm(t("cancelConfirm"))) return;
    if (action === "resend" && !(await confirmSend(previewFrom("/api/signatures", { request_id: id })))) return;
    setBusy(id);
    try {
      const res = await fetch(`/api/signatures/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action }) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) toast.error(d.error ?? t("failed"));
      else toast.success(action === "resend" ? t("sent") : t("cancelled"));
      await load();
    } finally {
      setBusy(null);
    }
  }

  if (unavailable) return <p className="text-xs text-muted-foreground">{t("unavailable")}</p>;
  if (!list) return <Loader2 className="size-4 animate-spin text-muted-foreground" />;
  const unfilled = draft ? (draft.body.match(/\{[a-z_]+\}/g) ?? []) : [];

  return (
    <div className="space-y-3">
      {list.map((s) => (
        <div key={s.id} className="flex items-start gap-2.5 rounded-lg border border-border bg-background px-3 py-2">
          <FileSignature className={cn("mt-0.5 size-4 shrink-0", s.status === "signed" ? "text-emerald-600" : "text-muted-foreground")} />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm text-foreground">{s.title}</p>
            <SignatureStatus s={s} />
          </div>
          {busy === s.id ? (
            <Loader2 className="size-4 animate-spin text-muted-foreground" />
          ) : (
            <DropdownMenu>
              <DropdownMenuTrigger aria-label={t("more")} className="flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-muted">
                <MoreHorizontal className="size-3.5" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-44">
                <DropdownMenuItem onClick={() => window.open(`/api/signatures/${s.id}`, "_blank", "noopener")}>
                  {s.status === "signed" ? t("openSigned") : t("openPdf")}
                </DropdownMenuItem>
                {s.status === "pending" && (
                  <>
                    <DropdownMenuItem onClick={() => act(s.id, "resend")}>{t("resend")}</DropdownMenuItem>
                    <DropdownMenuItem className="text-destructive" onClick={() => act(s.id, "cancel")}>{t("cancel")}</DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      ))}

      {draft ? (
        <div className="space-y-2 rounded-lg border border-primary/40 bg-primary/5 p-3">
          <Input value={draft.title} maxLength={150} placeholder={t("titlePlaceholder")} onChange={(e) => setDraft({ ...draft, title: e.target.value })} className="h-8" />
          <Textarea value={draft.body} onChange={(e) => setDraft({ ...draft, body: e.target.value })} placeholder={t("bodyPlaceholder")} className="min-h-[220px] bg-background text-sm" />
          {unfilled.length > 0 && <p className="text-xs text-amber-700 dark:text-amber-400">{t("unfilled", { blanks: [...new Set(unfilled)].join(", ") })}</p>}
          <div className="flex gap-2">
            <Button type="button" size="sm" onClick={send} disabled={busy !== null || !draft.title.trim() || !draft.body.trim() || unfilled.length > 0}>
              {busy === "send" ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
              {t("sendForSigning")}
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setDraft(null)}>{t("cancelDraft")}</Button>
          </div>
        </div>
      ) : (
        <div className="flex items-center gap-2">
          <select className={cn(SELECT_CLASS, "min-w-0 flex-1")} value={pick} onChange={(e) => setPick(e.target.value)} aria-label={t("chooseTemplate")}>
            <option value="">{templates.length ? t("blankAgreement") : t("noTemplates")}</option>
            {templates.map((tp) => (
              <option key={tp.id} value={tp.id}>{tp.name}</option>
            ))}
          </select>
          <Button type="button" size="sm" variant="outline" onClick={start} disabled={busy !== null}>
            {busy === "fill" ? <Loader2 className="size-4 animate-spin" /> : <FileSignature className="size-4" />}
            {t("newAgreement")}
          </Button>
        </div>
      )}
    </div>
  );
}
