"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Loader2, Plus } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SearchInput } from "@/components/ui/search-input";
import { useCan } from "@/hooks/use-can";

interface Row {
  email: string;
  source: "link" | "one_click" | "manual" | "bounce" | "complaint";
  created_at: string;
  campaign: { id: string; name: string; subject: string } | null;
}

/** Addresses that won't get marketing email from this business. */
export function UnsubscribedList() {
  const t = useTranslations("EmailMarketing");
  const canEdit = useCan("send-messages");
  const canRemove = useCan("manage-members");
  const [rows, setRows] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const q = search.trim() ? `?q=${encodeURIComponent(search.trim())}` : "";
      const res = await fetch(`/api/email/unsubscribes${q}`, { cache: "no-store" });
      if (!res.ok) throw new Error();
      const data = (await res.json()) as { unsubscribes: Row[]; total: number };
      setRows(data.unsubscribes);
      setTotal(data.total);
    } catch {
      toast.error(t("loadFailed"));
    } finally {
      setLoading(false);
    }
  }, [search, t]);

  useEffect(() => {
    const timer = setTimeout(() => void load(), search ? 250 : 0);
    return () => clearTimeout(timer);
  }, [load, search]);

  async function change(method: "POST" | "DELETE", address: string) {
    setBusy(true);
    try {
      const res = await fetch("/api/email/unsubscribes", {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: address }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error);
      if (method === "POST") setEmail("");
      await load();
    } catch (err) {
      toast.error((err as Error).message || t("saveFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">{t("unsub.desc")}</p>
      <div className="flex flex-wrap gap-2">
        <div className="min-w-0 flex-1">
          <SearchInput value={search} onChange={setSearch} placeholder={t("lists.search")} />
        </div>
        {canEdit && (
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (email.trim()) void change("POST", email.trim());
            }}
          >
            <Input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder={t("unsub.addPlaceholder")}
              className="w-56"
            />
            <Button type="submit" variant="outline" disabled={busy || !email.trim()}>
              <Plus className="size-4" />
              {t("unsub.add")}
            </Button>
          </form>
        )}
      </div>

      {loading ? (
        <div className="flex justify-center py-12">
          <Loader2 className="size-6 animate-spin text-muted-foreground" />
        </div>
      ) : rows.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border py-12 text-center text-sm text-muted-foreground">
          {t("unsub.empty")}
        </p>
      ) : (
        <div className="overflow-hidden rounded-xl border border-border bg-card">
          <ul className="divide-y divide-border">
            {rows.map((r) => (
              <li key={r.email} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-foreground">{r.email}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {t(`unsub.source.${r.source}`)}
                    {r.campaign ? ` · ${r.campaign.name || r.campaign.subject}` : ""}
                    {" · "}
                    {new Date(r.created_at).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}
                  </p>
                </div>
                {canRemove && (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    onClick={() => {
                      if (window.confirm(t("unsub.resubscribeConfirm", { email: r.email }))) void change("DELETE", r.email);
                    }}
                  >
                    {t("unsub.resubscribe")}
                  </Button>
                )}
              </li>
            ))}
          </ul>
          {total > rows.length && (
            <p className="border-t border-border px-4 py-2 text-xs text-muted-foreground">
              {t("lists.showing", { shown: rows.length, total })}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
