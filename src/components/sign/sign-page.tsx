"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { CheckCircle2, Download, Eraser, FileText, Loader2, PenLine, ShieldCheck, XCircle } from "lucide-react";

import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { SignPageData } from "@/lib/esign/esign";
import { cn } from "@/lib/utils";

/** A box to draw a signature with a finger or mouse. */
function SignaturePad({ onChange }: { onChange: (dataUrl: string | null) => void }) {
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const drawing = useRef(false);
  const last = useRef<{ x: number; y: number } | null>(null);
  const strokes = useRef(0);
  const t = useTranslations("SignPage");

  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const ratio = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
    const rect = c.getBoundingClientRect();
    c.width = rect.width * ratio;
    c.height = rect.height * ratio;
    const ctx = c.getContext("2d")!;
    ctx.scale(ratio, ratio);
    ctx.lineWidth = 2.2;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#0b1f33";
  }, []);

  const point = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const finish = () => {
    if (!drawing.current) return;
    drawing.current = false;
    last.current = null;
    strokes.current += 1;
    onChange(canvas.current ? canvas.current.toDataURL("image/png") : null);
  };

  const clear = () => {
    const c = canvas.current;
    if (!c) return;
    c.getContext("2d")!.clearRect(0, 0, c.width, c.height);
    strokes.current = 0;
    onChange(null);
  };

  return (
    <div className="space-y-1.5">
      <div className="relative">
        <canvas
          ref={canvas}
          className="h-40 w-full touch-none rounded-lg border-2 border-dashed border-border bg-white"
          aria-label={t("drawHere")}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            drawing.current = true;
            last.current = point(e);
            const ctx = e.currentTarget.getContext("2d")!;
            ctx.beginPath();
            ctx.arc(last.current.x, last.current.y, 1, 0, Math.PI * 2);
            ctx.fillStyle = "#0b1f33";
            ctx.fill();
          }}
          onPointerMove={(e) => {
            if (!drawing.current || !last.current) return;
            const p = point(e);
            const ctx = e.currentTarget.getContext("2d")!;
            ctx.beginPath();
            ctx.moveTo(last.current.x, last.current.y);
            ctx.lineTo(p.x, p.y);
            ctx.stroke();
            last.current = p;
          }}
          onPointerUp={finish}
          onPointerCancel={finish}
          onPointerLeave={finish}
        />
        <span className="pointer-events-none absolute bottom-2 left-3 right-3 border-t border-slate-300 pt-0.5 text-xs text-slate-400">
          {t("signAbove")}
        </span>
      </div>
      <button type="button" onClick={clear} className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
        <Eraser className="size-3.5" />
        {t("clear")}
      </button>
    </div>
  );
}

/** The customer's page: read the document, then sign or decline. */
export function SignPage({ token, data }: { token: string; data: SignPageData | null }) {
  const t = useTranslations("SignPage");
  const router = useRouter();
  const [name, setName] = useState("");
  const [signature, setSignature] = useState<string | null>(null);
  const [agree, setAgree] = useState(false);
  const [company, setCompany] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [state, setState] = useState<"pending" | "signed" | "declined">(data?.status ?? "pending");
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState("");

  if (!data) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-muted/30 p-6 text-center">
        <p className="text-muted-foreground">{t("notFound")}</p>
      </main>
    );
  }

  const fileUrl = `/api/sign/${encodeURIComponent(token)}`;
  const expired = data.quote?.expired ?? false;

  async function post(body: Record<string, unknown>) {
    setBusy(true);
    setError("");
    try {
      const res = await fetch(fileUrl, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, company }) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(d.error ?? t("failed"));
        return false;
      }
      return true;
    } catch {
      setError(t("failed"));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function sign(e: React.FormEvent) {
    e.preventDefault();
    if (!signature) return setError(t("needSignature"));
    if (!agree) return setError(t("needAgree"));
    if (await post({ action: "sign", name, signature, agree })) {
      setState("signed");
      // Loads who signed, when, and where the copy went.
      router.refresh();
    }
  }

  return (
    <main className="min-h-screen bg-muted/30 px-4 py-8 sm:py-12">
      <div className="mx-auto max-w-2xl space-y-5">
        <header className="space-y-1 text-center">
          {data.business && <p className="text-sm font-semibold text-primary">{data.business}</p>}
          <h1 className="text-xl font-semibold text-foreground">{data.title}</h1>
          <p className="text-sm text-muted-foreground">
            {state === "pending"
              ? data.customerName
                ? t("introNamed", { name: data.customerName })
                : t("intro")
              : null}
          </p>
        </header>

        {/* The document */}
        <section className="rounded-xl border border-border bg-card shadow-sm">
          {data.quote ? (
            <div className="space-y-4 p-5">
              <div className="flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
                <span>{t("quoteDate", { date: data.quote.date })}</span>
                <span className={cn(expired && "font-medium text-destructive")}>{t("validUntil", { date: data.quote.validUntil })}</span>
              </div>
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-xs text-muted-foreground">
                    <th className="pb-2 font-medium">{t("item")}</th>
                    <th className="pb-2 text-right font-medium">{t("qty")}</th>
                    <th className="pb-2 text-right font-medium">{t("amount")}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.quote.lines.map((l, i) => (
                    <tr key={i} className="border-b border-border/60">
                      <td className="py-2 pr-2 text-foreground">{l.name}</td>
                      <td className="py-2 text-right text-muted-foreground">{l.quantity}</td>
                      <td className="py-2 text-right text-foreground">{l.total}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="ml-auto w-full max-w-60 space-y-1 text-sm">
                <div className="flex justify-between text-muted-foreground"><span>{t("taxable")}</span><span>{data.quote.taxable}</span></div>
                <div className="flex justify-between text-muted-foreground"><span>{t("gst")}</span><span>{data.quote.tax}</span></div>
                <div className="flex justify-between border-t border-border pt-1 text-base font-semibold text-foreground"><span>{t("total")}</span><span>{data.quote.total}</span></div>
              </div>
              {data.quote.notes && <p className="whitespace-pre-line rounded-md bg-muted/60 p-3 text-xs text-muted-foreground">{data.quote.notes}</p>}
            </div>
          ) : (
            <div className="max-h-[60vh] overflow-y-auto whitespace-pre-line p-5 text-sm leading-relaxed text-foreground">{data.body}</div>
          )}
          <div className="flex flex-wrap gap-2 border-t border-border p-3">
            <a href={fileUrl} className={buttonVariants({ variant: "outline", size: "sm" })} rel="noopener noreferrer">
              <FileText className="size-4" />
              {t("openPdf")}
            </a>
            {state === "signed" && (
              <a href={`${fileUrl}?copy=signed`} className={buttonVariants({ variant: "outline", size: "sm" })} rel="noopener noreferrer">
                <Download className="size-4" />
                {t("signedCopy")}
              </a>
            )}
          </div>
        </section>

        {state === "signed" ? (
          <div className="flex items-start gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-sm text-emerald-800 dark:text-emerald-300">
            <CheckCircle2 className="mt-0.5 size-5 shrink-0" />
            <p>
              {data.signedAt && data.signerName
                ? `${t("signedBy", { name: data.signerName, date: data.signedAt })} ${t(data.copy === "sent" ? "copySent" : data.copy === "waiting" ? "copyWaiting" : "copyDownload")}`
                : t("signedNow")}
            </p>
          </div>
        ) : state === "declined" ? (
          <div className="flex items-start gap-3 rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">
            <XCircle className="mt-0.5 size-5 shrink-0" />
            <p>{t("declined")}</p>
          </div>
        ) : expired ? (
          <p className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">{t("expired")}</p>
        ) : (
          <form onSubmit={sign} className="space-y-4 rounded-xl border border-border bg-card p-5 shadow-sm">
            <h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
              <PenLine className="size-5 text-primary" />
              {t("signTitle")}
            </h2>
            <div className="space-y-1.5">
              <Label htmlFor="sg-name">{t("fullName")}</Label>
              <Input id="sg-name" value={name} maxLength={100} autoComplete="name" onChange={(e) => setName(e.target.value)} required />
            </div>
            <div className="space-y-1.5">
              <Label>{t("signature")}</Label>
              <SignaturePad onChange={setSignature} />
            </div>
            <input type="text" tabIndex={-1} autoComplete="off" value={company} onChange={(e) => setCompany(e.target.value)} className="hidden" aria-hidden />
            <label className="flex items-start gap-2.5 text-sm text-foreground">
              <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} className="mt-0.5 size-4 accent-primary" />
              <span>{t("agree", { title: data.title })}</span>
            </label>
            {error && <p className="text-sm text-destructive">{error}</p>}
            <Button type="submit" size="lg" className="w-full" disabled={busy || !name.trim() || !signature || !agree}>
              {busy ? <Loader2 className="size-4 animate-spin" /> : <PenLine className="size-4" />}
              {t("signButton")}
            </Button>
            {declining ? (
              <div className="space-y-2 border-t border-border pt-3">
                <Label htmlFor="sg-reason" className="text-xs">{t("declineReason")}</Label>
                <Input id="sg-reason" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
                <div className="flex gap-2">
                  <Button type="button" variant="outline" size="sm" disabled={busy} onClick={async () => { if (await post({ action: "decline", reason })) setState("declined"); }}>
                    {t("declineConfirm")}
                  </Button>
                  <Button type="button" variant="ghost" size="sm" onClick={() => setDeclining(false)}>{t("back")}</Button>
                </div>
              </div>
            ) : (
              <button type="button" onClick={() => setDeclining(true)} className="w-full text-center text-xs text-muted-foreground underline-offset-2 hover:underline">
                {t("decline")}
              </button>
            )}
          </form>
        )}

        <p className="flex items-start justify-center gap-1.5 text-center text-xs text-muted-foreground">
          <ShieldCheck className="size-4 shrink-0" />
          {t("legal")}
        </p>
      </div>
    </main>
  );
}
