import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { FileText } from "lucide-react";

import { fileSize } from "@/lib/drive/drive";
import { openShare } from "@/lib/drive/server";
import { supabaseAdmin } from "@/lib/flows/admin-client";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Shared files",
  robots: { index: false, follow: false },
  // The link itself is the key: never pass it on to other sites.
  referrer: "no-referrer",
};

/** Public page at /share/<token>: the files behind a sharing link (migration 118). */
export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const t = await getTranslations("Drive");
  const db = supabaseAdmin();
  const open = await openShare(db, token);

  if (!open) {
    return (
      <main className="mx-auto max-w-xl p-6 text-center">
        <p className="rounded-xl border border-border bg-card p-6 text-sm text-muted-foreground">{t("linkGone")}</p>
      </main>
    );
  }

  const { share } = open;
  const [{ data: account }] = await Promise.all([
    db.from("accounts").select("name").eq("id", share.account_id).maybeSingle(),
    db.from("drive_shares").update({ opens: share.opens + 1, last_opened_at: new Date().toISOString() }).eq("id", share.id),
  ]);

  return (
    <main className="mx-auto max-w-xl space-y-4 p-6">
      <div>
        <p className="text-sm text-muted-foreground">{t("sharedBy", { business: (account as { name?: string } | null)?.name ?? "" })}</p>
        <h1 className="text-xl font-semibold text-foreground [overflow-wrap:anywhere]">{open.title}</h1>
        <p className="text-xs text-muted-foreground">
          {t("availableUntil", { date: new Date(share.expires_at).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium" }) })}
        </p>
      </div>
      {open.files.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("emptyFolder")}</p>
      ) : (
        <ul className="divide-y divide-border rounded-xl border border-border bg-card">
          {open.files.map((f) => (
            <li key={f.id}>
              <a href={`/api/share/${token}?file=${f.id}`} target="_blank" rel="noreferrer" className="flex items-center gap-3 p-3 hover:bg-muted">
                <FileText className="size-5 shrink-0 text-primary" />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium text-foreground [overflow-wrap:anywhere]">{f.name}</span>
                  <span className="block text-xs text-muted-foreground">
                    {f.where ? `${f.where} · ` : ""}
                    {fileSize(f.size_bytes)}
                  </span>
                </span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
