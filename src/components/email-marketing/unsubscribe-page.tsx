"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Loader2, MailX } from "lucide-react";

import { Button } from "@/components/ui/button";

type State = "ask" | "done" | "invalid" | "test";

/**
 * The public page behind every campaign's "Unsubscribe" link. It asks
 * for a click instead of unsubscribing on load, because mail scanners
 * open links in emails by themselves.
 */
export function UnsubscribePage(props: { token: string; business: string; email: string; state: State }) {
  const t = useTranslations("Unsubscribe");
  const [state, setState] = useState<State>(props.state);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function confirm() {
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/email/unsubscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: props.token }),
      });
      if (!res.ok) throw new Error();
      setState("done");
    } catch {
      setError(t("failed"));
    } finally {
      setBusy(false);
    }
  }

  const business = props.business || t("thisBusiness");

  return (
    <main className="flex min-h-screen items-center justify-center bg-muted/40 px-4 py-12">
      <div className="w-full max-w-md rounded-2xl border border-border bg-background p-8 text-center shadow-sm">
        <div className="mx-auto mb-4 flex size-12 items-center justify-center rounded-full bg-muted">
          <MailX className="size-6 text-muted-foreground" />
        </div>
        {state === "invalid" && (
          <>
            <h1 className="text-xl font-semibold text-foreground">{t("invalidTitle")}</h1>
            <p className="mt-2 text-sm text-muted-foreground">{t("invalidDesc")}</p>
          </>
        )}
        {state === "test" && (
          <>
            <h1 className="text-xl font-semibold text-foreground">{t("testTitle")}</h1>
            <p className="mt-2 text-sm text-muted-foreground">{t("testDesc")}</p>
          </>
        )}
        {state === "done" && (
          <>
            <h1 className="text-xl font-semibold text-foreground">{t("doneTitle")}</h1>
            <p className="mt-2 text-sm text-muted-foreground">{t("doneDesc", { business })}</p>
          </>
        )}
        {state === "ask" && (
          <>
            <h1 className="text-xl font-semibold text-foreground">{t("askTitle", { business })}</h1>
            <p className="mt-2 text-sm text-muted-foreground">{t("askDesc", { email: props.email })}</p>
            <Button className="mt-6 w-full" onClick={confirm} disabled={busy}>
              {busy && <Loader2 className="size-4 animate-spin" />}
              {t("confirm")}
            </Button>
            {error && <p className="mt-3 text-sm text-destructive">{error}</p>}
          </>
        )}
      </div>
    </main>
  );
}
