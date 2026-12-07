"use client";

// Settings > Online store: connect a Shopify or WooCommerce shop so order
// updates go to customers on WhatsApp (migration 075, /api/stores).

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import {
  AlertTriangle,
  Check,
  Copy,
  ExternalLink,
  KeyRound,
  Loader2,
  ShoppingBag,
  Trash2,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useCan } from "@/hooks/use-can";
import { createClient } from "@/lib/supabase/client";
import { conversationHref } from "@/lib/notifications/browser-notify";
import { extractTemplateVariables, extractVariableIndices } from "@/lib/whatsapp/template-validators";
import {
  DEFAULT_CART_DELAY_MINUTES,
  ORDER_FIELDS,
  PLATFORM_EVENTS,
  type EventRule,
  type OrderField,
  type StoreEvent,
  type StorePlatform,
  type StoreRules,
} from "@/lib/stores/orders";
import type { MessageTemplate } from "@/types";
import { cn } from "@/lib/utils";

interface Shop {
  id: string;
  platform: StorePlatform;
  name: string;
  enabled: boolean;
  countryCode: string;
  tagName: string | null;
  rules: StoreRules;
  hasSecret: boolean;
  webhookUrl: string;
  lastEventAt: string | null;
  lastError: string | null;
}

interface StoreEventRow {
  id: string;
  shopId: string;
  event: StoreEvent;
  orderNumber: string | null;
  customerName: string | null;
  total: string | null;
  status: "pending" | "sent" | "skipped" | "failed";
  detail: string | null;
  conversationId: string | null;
  runAt: string | null;
  createdAt: string;
}

const PLATFORM_NAMES: Record<StorePlatform, string> = { shopify: "Shopify", woocommerce: "WooCommerce" };
const CART_DELAYS = [30, 60, 120, 240, 720, 1440];
const selectClass =
  "h-9 w-full rounded-md border border-input bg-background px-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

async function fetchStores(): Promise<{ ok: boolean; shops?: Shop[]; events?: StoreEventRow[]; error?: string }> {
  try {
    const res = await fetch("/api/stores", { cache: "no-store" });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, ...data };
  } catch {
    return { ok: false };
  }
}

function copy(text: string, done: string) {
  void navigator.clipboard.writeText(text).then(() => toast.success(done));
}

export function StoreSettings() {
  const t = useTranslations("StoreSettings");
  const canEdit = useCan("edit-settings");
  const [loaded, setLoaded] = useState(false);
  const [shops, setShops] = useState<Shop[]>([]);
  const [events, setEvents] = useState<StoreEventRow[]>([]);
  const [templates, setTemplates] = useState<MessageTemplate[]>([]);

  const apply = useCallback(
    (data: { ok: boolean; shops?: Shop[]; events?: StoreEventRow[]; error?: string }) => {
      if (!data.ok) toast.error(data.error ?? t("loadError"));
      setShops(data.shops ?? []);
      setEvents(data.events ?? []);
      setLoaded(true);
    },
    [t],
  );

  const load = useCallback(() => fetchStores().then(apply), [apply]);

  useEffect(() => {
    if (!canEdit) return;
    let cancelled = false;
    createClient()
      .from("message_templates")
      .select("*")
      .eq("status", "APPROVED")
      .order("name", { ascending: true })
      .then(({ data }) => {
        if (!cancelled) setTemplates((data as MessageTemplate[]) ?? []);
      });
    fetchStores().then((data) => {
      if (!cancelled) apply(data);
    });
    return () => {
      cancelled = true;
    };
  }, [canEdit, apply]);

  if (!canEdit) {
    return (
      <Card>
        <CardContent className="py-6 text-sm text-muted-foreground">{t("adminOnly")}</CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ShoppingBag className="size-4 text-primary" />
            {t("title")}
          </CardTitle>
          <CardDescription>{t("description")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <div className="rounded-lg border border-border bg-muted/30 p-3">
            <p className="font-medium text-foreground">{t("templatesFirstTitle")}</p>
            <p className="mt-1 text-muted-foreground">{t("templatesFirstBody")}</p>
            <ul className="mt-2 space-y-1 text-xs text-muted-foreground">
              <li>• {t("example_order_placed")}</li>
              <li>• {t("example_order_shipped")}</li>
              <li>• {t("example_abandoned_cart")}</li>
            </ul>
            <Link href="/settings?tab=templates" className="mt-2 inline-flex items-center gap-1 text-xs text-primary hover:underline">
              {t("openTemplates")}
              <ExternalLink className="size-3" />
            </Link>
          </div>
          {templates.length === 0 && loaded && (
            <p className="flex items-center gap-1.5 text-xs text-amber-600">
              <AlertTriangle className="size-3.5" />
              {t("noTemplates")}
            </p>
          )}
        </CardContent>
      </Card>

      {!loaded ? (
        <Loader2 className="size-5 animate-spin text-primary" />
      ) : (
        <>
          {shops.map((shop) => (
            <ShopCard key={shop.id} shop={shop} templates={templates} onChanged={load} />
          ))}
          <AddShop onAdded={load} count={shops.length} />
          {events.length > 0 && <EventLog events={events} shops={shops} />}
        </>
      )}
    </div>
  );
}

function AddShop({ onAdded, count }: { onAdded: () => Promise<void>; count: number }) {
  const t = useTranslations("StoreSettings");
  const [platform, setPlatform] = useState<StorePlatform>("shopify");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [wooSecret, setWooSecret] = useState<string | null>(null);

  const add = async () => {
    setBusy(true);
    try {
      const res = await fetch("/api/stores", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ platform, name }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? t("saveError"));
        return;
      }
      toast.success(t("connected"));
      setName("");
      if (data.secret) setWooSecret(data.secret);
      await onAdded();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{count === 0 ? t("connectFirst") : t("connectAnother")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {wooSecret && <SecretReveal secret={wooSecret} onDone={() => setWooSecret(null)} />}
        <div className="flex flex-wrap gap-2">
          {(["shopify", "woocommerce"] as const).map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => setPlatform(p)}
              className={
                platform === p
                  ? "rounded-md border border-primary bg-primary/10 px-3 py-1.5 text-sm font-medium text-primary"
                  : "rounded-md border border-border px-3 py-1.5 text-sm text-muted-foreground hover:text-foreground"
              }
            >
              {PLATFORM_NAMES[p]}
            </button>
          ))}
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input
            value={name}
            maxLength={80}
            placeholder={t("shopNamePlaceholder")}
            onChange={(e) => setName(e.target.value)}
          />
          <Button onClick={() => void add()} disabled={busy || !name.trim()}>
            {busy && <Loader2 className="size-4 animate-spin" />}
            {t("connect")}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">{t("shopNameHint")}</p>
      </CardContent>
    </Card>
  );
}

/** A WooCommerce secret is shown once, right after it is made. */
function SecretReveal({ secret, onDone }: { secret: string; onDone: () => void }) {
  const t = useTranslations("StoreSettings");
  return (
    <div className="space-y-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
      <p className="flex items-center gap-1.5 font-medium text-foreground">
        <KeyRound className="size-4 text-amber-600" />
        {t("wooSecretTitle")}
      </p>
      <p className="text-xs text-muted-foreground">{t("wooSecretBody")}</p>
      <div className="flex gap-2">
        <Input readOnly value={secret} className="font-mono text-xs" onFocus={(e) => e.target.select()} />
        <Button variant="outline" size="sm" onClick={() => copy(secret, t("copied"))}>
          <Copy className="size-4" />
          {t("copy")}
        </Button>
      </div>
      <Button variant="ghost" size="sm" onClick={onDone}>
        {t("secretSaved")}
      </Button>
    </div>
  );
}

function ShopCard({
  shop,
  templates,
  onChanged,
}: {
  shop: Shop;
  templates: MessageTemplate[];
  onChanged: () => Promise<void>;
}) {
  const t = useTranslations("StoreSettings");
  const [name, setName] = useState(shop.name);
  const [countryCode, setCountryCode] = useState(shop.countryCode);
  const [tagName, setTagName] = useState(shop.tagName ?? "");
  const [rules, setRules] = useState<StoreRules>(shop.rules);
  const [secretInput, setSecretInput] = useState("");
  const [wooSecret, setWooSecret] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const patch = async (body: Record<string, unknown>, okText: string) => {
    setBusy(true);
    try {
      const res = await fetch("/api/stores", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: shop.id, ...body }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? t("saveError"));
        return false;
      }
      toast.success(okText);
      if (data.secret) setWooSecret(data.secret);
      await onChanged();
      return true;
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!window.confirm(t("disconnectConfirm", { name: shop.name }))) return;
    const res = await fetch("/api/stores", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: shop.id }),
    });
    if (!res.ok) toast.error(t("saveError"));
    else {
      toast.success(t("disconnected"));
      await onChanged();
    }
  };

  const save = () =>
    patch({ name, countryCode, tagName, rules }, t("saved"));

  const ready = shop.hasSecret;

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <CardTitle className="flex items-center gap-2 text-base">
              <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] font-semibold text-muted-foreground">
                {PLATFORM_NAMES[shop.platform]}
              </span>
              <span className="truncate">{shop.name}</span>
            </CardTitle>
            <CardDescription className="mt-1">
              {!ready
                ? t("statusNeedsSecret")
                : shop.lastEventAt
                  ? t("statusLastOrder", { time: new Date(shop.lastEventAt).toLocaleString() })
                  : t("statusWaiting")}
            </CardDescription>
            {shop.lastError && (
              <p className="mt-1 flex items-start gap-1 text-xs text-amber-600">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                {shop.lastError}
              </p>
            )}
          </div>
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            {shop.enabled ? t("on") : t("paused")}
            <Switch
              checked={shop.enabled}
              disabled={busy}
              onCheckedChange={(v) => void patch({ enabled: v }, v ? t("resumedToast") : t("pausedToast"))}
            />
          </label>
        </div>
      </CardHeader>
      <CardContent className="space-y-6">
        {wooSecret && <SecretReveal secret={wooSecret} onDone={() => setWooSecret(null)} />}

        {/* Step 1: point the shop at the CRM */}
        <section className="space-y-2">
          <h3 className="text-sm font-semibold text-foreground">{t("step1Title")}</h3>
          <div className="flex gap-2">
            <Input readOnly value={shop.webhookUrl} className="font-mono text-xs" onFocus={(e) => e.target.select()} />
            <Button variant="outline" size="sm" onClick={() => copy(shop.webhookUrl, t("copied"))}>
              <Copy className="size-4" />
              {t("copy")}
            </Button>
          </div>
          <ol className="list-decimal space-y-1 pl-5 text-xs text-muted-foreground">
            {shop.platform === "shopify" ? (
              <>
                <li>{t("shopify1")}</li>
                <li>{t("shopify2")}</li>
                <li>{t("shopify3")}</li>
                <li>{t("shopify4")}</li>
              </>
            ) : (
              <>
                <li>{t("woo1")}</li>
                <li>{t("woo2")}</li>
                <li>{t("woo3")}</li>
              </>
            )}
          </ol>
        </section>

        {/* Step 2: the signing secret */}
        <section className="space-y-2">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
            {t("step2Title")}
            {ready && (
              <span className="inline-flex items-center gap-1 text-xs font-normal text-emerald-600">
                <Check className="size-3.5" />
                {t("secretSet")}
              </span>
            )}
          </h3>
          {shop.platform === "shopify" ? (
            <>
              <p className="text-xs text-muted-foreground">{t("shopifySecretHint")}</p>
              <div className="flex gap-2">
                <Input
                  type="password"
                  autoComplete="off"
                  value={secretInput}
                  placeholder={ready ? t("secretReplacePlaceholder") : t("secretPlaceholder")}
                  onChange={(e) => setSecretInput(e.target.value)}
                />
                <Button
                  variant="outline"
                  disabled={busy || secretInput.trim().length < 10}
                  onClick={() =>
                    void patch({ secret: secretInput }, t("secretSavedToast")).then((ok) => ok && setSecretInput(""))
                  }
                >
                  {t("saveSecret")}
                </Button>
              </div>
            </>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-xs text-muted-foreground">{t("wooSecretHint")}</p>
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => {
                  if (window.confirm(t("newSecretConfirm"))) void patch({ regenerateSecret: true }, t("newSecretToast"));
                }}
              >
                <KeyRound className="size-4" />
                {t("newSecret")}
              </Button>
            </div>
          )}
        </section>

        {/* Step 3: which message for which event */}
        <section className="space-y-3">
          <h3 className="text-sm font-semibold text-foreground">{t("step3Title")}</h3>
          {PLATFORM_EVENTS[shop.platform].map((event) => (
            <EventRuleEditor
              key={event}
              event={event}
              rule={rules[event]}
              templates={templates}
              onChange={(rule) => setRules((prev) => ({ ...prev, [event]: rule }))}
            />
          ))}
          {shop.platform === "woocommerce" && <p className="text-xs text-muted-foreground">{t("wooNoCart")}</p>}
        </section>

        {/* Other settings */}
        <section className="grid gap-4 sm:grid-cols-3">
          <div className="space-y-1.5">
            <Label className="text-xs">{t("shopName")}</Label>
            <Input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">{t("countryCode")}</Label>
            <Input value={countryCode} inputMode="numeric" maxLength={4} onChange={(e) => setCountryCode(e.target.value)} />
            <p className="text-[11px] text-muted-foreground">{t("countryCodeHint")}</p>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">{t("tagName")}</Label>
            <Input
              value={tagName}
              maxLength={50}
              placeholder={shop.platform === "shopify" ? "Shopify customer" : "WooCommerce customer"}
              onChange={(e) => setTagName(e.target.value)}
            />
          </div>
        </section>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button onClick={() => void save()} disabled={busy}>
            {busy && <Loader2 className="size-4 animate-spin" />}
            {t("save")}
          </Button>
          <Button variant="ghost" className="text-destructive" onClick={() => void remove()}>
            <Trash2 className="size-4" />
            {t("disconnect")}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function templateSlots(template: MessageTemplate | undefined) {
  if (!template) return { body: [] as string[], header: null as string | null, urlVariable: false };
  const body = extractTemplateVariables(template.body_text);
  const header =
    template.header_type === "text" && template.header_content
      ? (extractTemplateVariables(template.header_content)[0] ?? null)
      : null;
  const urlVariable = (template.buttons ?? []).some(
    (b) => b.type === "URL" && extractVariableIndices(b.url ?? "").length > 0,
  );
  return { body, header, urlVariable };
}

/** Sensible first guesses so most templates need no changes. */
const SUGGESTED: Record<StoreEvent, OrderField[]> = {
  order_placed: ["customer_name", "order_number", "total", "store_name"],
  order_shipped: ["customer_name", "order_number", "tracking_link", "store_name"],
  order_cancelled: ["customer_name", "order_number", "store_name"],
  abandoned_cart: ["customer_name", "items", "checkout_link", "store_name"],
};

function EventRuleEditor({
  event,
  rule,
  templates,
  onChange,
}: {
  event: StoreEvent;
  rule: EventRule | undefined;
  templates: MessageTemplate[];
  onChange: (rule: EventRule) => void;
}) {
  const t = useTranslations("StoreSettings");
  const current: EventRule = rule ?? {
    enabled: false,
    templateName: "",
    language: "en",
    body: [],
    header: null,
    ...(event === "abandoned_cart" ? { delayMinutes: DEFAULT_CART_DELAY_MINUTES } : {}),
  };
  const template = useMemo(
    () => templates.find((tp) => tp.name === current.templateName && (tp.language ?? "en") === current.language),
    [templates, current.templateName, current.language],
  );
  const slots = templateSlots(template);
  const missingTemplate = current.templateName && !template;

  const pickTemplate = (value: string) => {
    const tp = templates.find((x) => `${x.name}|${x.language ?? "en"}` === value);
    if (!tp) {
      onChange({ ...current, templateName: "", body: [], header: null, enabled: false });
      return;
    }
    const s = templateSlots(tp);
    const body = s.body.map((_, i) => SUGGESTED[event][i] ?? "customer_name");
    onChange({
      ...current,
      templateName: tp.name,
      language: tp.language ?? "en",
      body,
      header: s.header ? "store_name" : null,
      enabled: true,
    });
  };

  return (
    <div className={cn("rounded-lg border border-border p-3", current.enabled && "border-primary/40 bg-primary/5")}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-sm font-medium text-foreground">{t(`event_${event}`)}</p>
          <p className="text-xs text-muted-foreground">{t(`eventHint_${event}`)}</p>
        </div>
        <Switch
          checked={current.enabled}
          disabled={!current.templateName}
          onCheckedChange={(v) => onChange({ ...current, enabled: v })}
        />
      </div>

      <div className="mt-3 space-y-3">
        <div className="space-y-1.5">
          <Label className="text-xs">{t("template")}</Label>
          <select
            className={selectClass}
            value={template ? `${template.name}|${template.language ?? "en"}` : ""}
            onChange={(e) => pickTemplate(e.target.value)}
          >
            <option value="">{t("chooseTemplate")}</option>
            {templates.map((tp) => (
              <option key={tp.id} value={`${tp.name}|${tp.language ?? "en"}`}>
                {tp.name} ({tp.language ?? "en"})
              </option>
            ))}
          </select>
          {missingTemplate && (
            <p className="text-xs text-amber-600">{t("templateGone", { name: current.templateName })}</p>
          )}
          {slots.urlVariable && <p className="text-xs text-amber-600">{t("urlButtonWarning")}</p>}
        </div>

        {template && (
          <p className="whitespace-pre-wrap rounded-md bg-muted/50 p-2 text-xs text-muted-foreground">
            {template.body_text}
          </p>
        )}

        {slots.header && (
          <FieldPicker
            label={t("headerVariable", { name: slots.header })}
            value={current.header ?? "store_name"}
            onChange={(f) => onChange({ ...current, header: f })}
          />
        )}
        {slots.body.map((key, i) => (
          <FieldPicker
            key={key}
            label={t("bodyVariable", { name: key })}
            value={current.body[i] ?? "customer_name"}
            onChange={(f) => {
              const body = slots.body.map((_, j) => current.body[j] ?? "customer_name");
              body[i] = f;
              onChange({ ...current, body });
            }}
          />
        ))}

        {event === "abandoned_cart" && (
          <div className="space-y-1.5">
            <Label className="text-xs">{t("cartDelay")}</Label>
            <select
              className={selectClass}
              value={current.delayMinutes ?? DEFAULT_CART_DELAY_MINUTES}
              onChange={(e) => onChange({ ...current, delayMinutes: Number(e.target.value) })}
            >
              {CART_DELAYS.map((m) => (
                <option key={m} value={m}>
                  {m < 60 ? t("minutes", { count: m }) : t("hours", { count: m / 60 })}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>
    </div>
  );
}

function FieldPicker({
  label,
  value,
  onChange,
}: {
  label: string;
  value: OrderField;
  onChange: (field: OrderField) => void;
}) {
  const t = useTranslations("StoreSettings");
  return (
    <div className="grid items-center gap-1.5 sm:grid-cols-[minmax(0,10rem)_minmax(0,1fr)]">
      <Label className="text-xs">{label}</Label>
      <select className={selectClass} value={value} onChange={(e) => onChange(e.target.value as OrderField)}>
        {ORDER_FIELDS.map((f) => (
          <option key={f} value={f}>
            {t(`field_${f}`)}
          </option>
        ))}
      </select>
    </div>
  );
}

function EventLog({ events, shops }: { events: StoreEventRow[]; shops: Shop[] }) {
  const t = useTranslations("StoreSettings");
  const shopName = (id: string) => shops.find((s) => s.id === id)?.name ?? "-";
  const badge: Record<StoreEventRow["status"], string> = {
    sent: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
    pending: "bg-sky-500/15 text-sky-700 dark:text-sky-400",
    skipped: "bg-muted text-muted-foreground",
    failed: "bg-red-500/15 text-red-700 dark:text-red-400",
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t("logTitle")}</CardTitle>
        <CardDescription>{t("logDesc")}</CardDescription>
      </CardHeader>
      <CardContent className="overflow-x-auto p-0">
        <table className="w-full text-sm">
          <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
            <tr>
              <th className="px-3 py-2 font-medium">{t("logWhen")}</th>
              <th className="px-3 py-2 font-medium">{t("logEvent")}</th>
              <th className="px-3 py-2 font-medium">{t("logOrder")}</th>
              <th className="px-3 py-2 font-medium">{t("logStatus")}</th>
            </tr>
          </thead>
          <tbody>
            {events.map((e) => (
              <tr key={e.id} className="border-t border-border align-top">
                <td className="whitespace-nowrap px-3 py-2 text-xs text-muted-foreground">
                  {new Date(e.createdAt).toLocaleString()}
                </td>
                <td className="px-3 py-2">
                  <div className="text-foreground">{t(`event_${e.event}`)}</div>
                  <div className="text-xs text-muted-foreground">{shopName(e.shopId)}</div>
                </td>
                <td className="px-3 py-2">
                  <div className="text-foreground">{[e.orderNumber, e.total].filter(Boolean).join(" · ") || "-"}</div>
                  <div className="text-xs text-muted-foreground">{e.customerName ?? ""}</div>
                </td>
                <td className="px-3 py-2">
                  <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium", badge[e.status])}>
                    {t(`status_${e.status}`)}
                  </span>
                  {e.status === "pending" && e.runAt && (
                    <div className="mt-1 text-xs text-muted-foreground">
                      {t("dueAt", { time: new Date(e.runAt).toLocaleTimeString() })}
                    </div>
                  )}
                  {e.detail && <div className="mt-1 max-w-xs text-xs text-muted-foreground">{e.detail}</div>}
                  {e.conversationId && (
                    <Link href={conversationHref(e.conversationId)} className="mt-1 inline-block text-xs text-primary hover:underline">
                      {t("openChat")}
                    </Link>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </CardContent>
    </Card>
  );
}
