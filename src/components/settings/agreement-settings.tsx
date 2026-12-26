"use client";

import { useEffect, useState } from "react";
import { FileSignature, Loader2, Pencil, Plus, Sparkles, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useCan } from "@/hooks/use-can";
import { QUOTE_TEMPLATE_BODY, QUOTE_TEMPLATE_NAME, quoteTemplatePayload } from "@/lib/quotations/quote-template";
import { SIGN_TEMPLATE_BODY, SIGN_TEMPLATE_NAME, signTemplatePayload } from "@/lib/esign/sign-template";
import { createClient } from "@/lib/supabase/client";

const SELECT_CLASS =
  "h-9 w-full rounded-lg border border-input bg-transparent px-2 text-sm text-foreground outline-none focus-visible:border-ring dark:bg-input/30";

const BLANKS = ["customer_name", "customer_phone", "customer_email", "customer_company", "service", "fee", "date", "business_name"];

interface Tpl {
  id: string;
  name: string;
  body: string;
}

/** Settings > Deals > Agreements and e-sign (migration 089). */
export function AgreementSettings() {
  const t = useTranslations("AgreementSettings");
  const canEdit = useCan("edit-settings");
  const [list, setList] = useState<Tpl[] | null>(null);
  const [failed, setFailed] = useState("");
  const [signBase, setSignBase] = useState<string | null>(null);
  const [tpl, setTpl] = useState<{ template_name: string | null; template_language: string | null }>({ template_name: null, template_language: null });
  const [waTemplates, setWaTemplates] = useState<{ name: string; language: string; status: string }[]>([]);
  const [edit, setEdit] = useState<{ id: string | null; name: string; body: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const loadWa = async () => {
    const { data } = await createClient()
      .from("message_templates")
      .select("name, language, status")
      .in("status", ["APPROVED", "PENDING", "IN_APPEAL"])
      .order("name");
    setWaTemplates((data ?? []) as { name: string; language: string; status: string }[]);
  };

  const load = async () => {
    const res = await fetch("/api/agreement-templates", { cache: "no-store" });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) return setFailed(d.error ?? t("loadError"));
    setList(d.templates ?? []);
    setTpl(d.settings);
    setSignBase(d.signBase ?? null);
  };

  useEffect(() => {
    void load();
    void loadWa();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!canEdit) return null;

  async function saveTemplate() {
    if (!edit) return;
    setBusy(true);
    try {
      const res = await fetch(edit.id ? `/api/agreement-templates/${edit.id}` : "/api/agreement-templates", {
        method: edit.id ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: edit.name, body: edit.body }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) return void toast.error(d.error ?? t("saveError"));
      toast.success(t("saved"));
      setEdit(null);
      await load();
    } finally {
      setBusy(false);
    }
  }

  async function remove(x: Tpl) {
    if (!window.confirm(t("deleteConfirm", { name: x.name }))) return;
    await fetch(`/api/agreement-templates/${x.id}`, { method: "DELETE" });
    await load();
  }

  async function chooseTemplate(value: string) {
    const [name, lang] = value ? value.split("|") : ["", ""];
    const next = { template_name: name || null, template_language: lang || null };
    setTpl(next);
    const res = await fetch("/api/esign/settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(next) });
    if (res.ok) toast.success(t("saved"));
    else toast.error(t("saveError"));
  }

  async function createWaTemplate(payload = signTemplatePayload) {
    if (!signBase || !signBase.startsWith("https://")) return void toast.error(t("noSiteUrl"));
    setBusy(true);
    try {
      const res = await fetch("/api/whatsapp/templates/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload(signBase, t("buttonText"))),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) return void toast.error(d.error ?? t("createError"));
      toast.success(t("created"));
      await loadWa();
    } finally {
      setBusy(false);
    }
  }

  const approved = waTemplates.filter((x) => x.status === "APPROVED");
  const suggested = waTemplates.find((x) => x.name === SIGN_TEMPLATE_NAME);
  const quoteTpl = waTemplates.find((x) => x.name === QUOTE_TEMPLATE_NAME);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <FileSignature className="size-5 text-primary" />
          {t("title")}
        </CardTitle>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {failed ? (
          <p className="text-sm text-destructive">{failed}</p>
        ) : !list ? (
          <Loader2 className="size-5 animate-spin text-primary" />
        ) : (
          <>
            <section className="space-y-2">
              <p className="text-sm font-medium text-foreground">{t("templatesTitle")}</p>
              {list.length === 0 && !edit && <p className="text-xs text-muted-foreground">{t("none")}</p>}
              <ul className="space-y-1.5">
                {list.map((x) => (
                  <li key={x.id} className="flex items-center gap-2 rounded-lg border border-border px-3 py-2">
                    <span className="min-w-0 flex-1 truncate text-sm text-foreground">{x.name}</span>
                    <Button variant="ghost" size="icon-sm" aria-label={t("edit")} onClick={() => setEdit({ id: x.id, name: x.name, body: x.body })}>
                      <Pencil className="size-3.5" />
                    </Button>
                    <Button variant="ghost" size="icon-sm" aria-label={t("delete")} onClick={() => void remove(x)}>
                      <Trash2 className="size-3.5" />
                    </Button>
                  </li>
                ))}
              </ul>
              {edit ? (
                <div className="space-y-2 rounded-lg border border-primary/40 bg-primary/5 p-3">
                  <Input value={edit.name} maxLength={100} placeholder={t("namePlaceholder")} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
                  <Textarea value={edit.body} onChange={(e) => setEdit({ ...edit, body: e.target.value })} placeholder={t("bodyPlaceholder")} className="min-h-[260px] bg-background text-sm" />
                  <div className="flex flex-wrap gap-1">
                    <span className="text-xs text-muted-foreground">{t("blanks")}</span>
                    {BLANKS.map((b) => (
                      <button
                        key={b}
                        type="button"
                        className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground hover:bg-muted/70"
                        onClick={() => setEdit({ ...edit, body: `${edit.body}{${b}}` })}
                      >
                        {`{${b}}`}
                      </button>
                    ))}
                  </div>
                  <div className="flex gap-2">
                    <Button size="sm" onClick={saveTemplate} disabled={busy || !edit.name.trim() || !edit.body.trim()}>
                      {busy && <Loader2 className="size-4 animate-spin" />}
                      {t("save")}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setEdit(null)}>{t("cancel")}</Button>
                  </div>
                </div>
              ) : (
                <Button variant="outline" size="sm" onClick={() => setEdit({ id: null, name: "", body: "" })}>
                  <Plus className="size-4" />
                  {t("add")}
                </Button>
              )}
            </section>

            <section className="space-y-1.5 border-t border-border pt-4">
              <Label htmlFor="es-template" className="text-xs">{t("waTemplate")}</Label>
              <select
                id="es-template"
                className={SELECT_CLASS}
                value={tpl.template_name ? `${tpl.template_name}|${tpl.template_language ?? ""}` : ""}
                onChange={(e) => void chooseTemplate(e.target.value)}
              >
                <option value="">{t("noTemplate")}</option>
                {approved.map((x) => (
                  <option key={`${x.name}|${x.language}`} value={`${x.name}|${x.language}`}>
                    {x.name} ({x.language})
                  </option>
                ))}
              </select>
              <p className="text-xs text-muted-foreground">{t("waTemplateHint")}</p>
              {!suggested ? (
                <div className="space-y-2 rounded-lg border border-dashed border-border p-3">
                  <p className="text-xs text-muted-foreground">{t("suggestIntro")}</p>
                  <p className="whitespace-pre-line rounded-md bg-muted/60 p-2 text-xs text-foreground">
                    {`${SIGN_TEMPLATE_BODY}\n[${t("buttonText")}]`}
                  </p>
                  <Button variant="outline" size="sm" onClick={() => void createWaTemplate()} disabled={busy}>
                    {busy ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
                    {t("createTemplate")}
                  </Button>
                </div>
              ) : suggested.status !== "APPROVED" ? (
                <p className="text-xs text-amber-700 dark:text-amber-400">{t("waitingApproval", { name: SIGN_TEMPLATE_NAME })}</p>
              ) : null}
            </section>

            <section className="space-y-2 border-t border-border pt-4">
              <p className="text-sm font-medium text-foreground">{t("quoteTemplateTitle")}</p>
              <p className="text-xs text-muted-foreground">{t("quoteTemplateIntro")}</p>
              <p className="whitespace-pre-line rounded-md bg-muted/60 p-2 text-xs text-foreground">
                {`${QUOTE_TEMPLATE_BODY}\n[${t("buttonText")}]`}
              </p>
              {!quoteTpl ? (
                <Button variant="outline" size="sm" onClick={() => void createWaTemplate(quoteTemplatePayload)} disabled={busy}>
                  {busy ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
                  {t("createTemplate")}
                </Button>
              ) : quoteTpl.status !== "APPROVED" ? (
                <p className="text-xs text-amber-700 dark:text-amber-400">{t("quoteTemplateWaiting")}</p>
              ) : (
                <p className="text-xs text-muted-foreground">{t("quoteTemplateReady")}</p>
              )}
            </section>

            <p className="rounded-lg bg-muted/60 p-3 text-xs text-muted-foreground">{t("legal")}</p>
          </>
        )}
      </CardContent>
    </Card>
  );
}
