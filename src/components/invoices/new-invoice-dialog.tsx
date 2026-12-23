"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Loader2, Plus, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { EXPORT_POS, formatAmount, isValidGstin, PLACES_OF_SUPPLY } from "@/lib/invoices/gst";
import { useAuth } from "@/hooks/use-auth";
import { ContactSearchBox } from "@/components/contacts/contact-search-box";
import { addressFromDocument, billingFromContact, type ContactAddressRow } from "@/lib/contacts/address";
import { findExistingContact } from "@/lib/contacts/dedupe";
import { createClient } from "@/lib/supabase/client";
import { rupeesToPaise } from "@/lib/payments/whatsapp-pay";
import { showDelivery } from "@/components/documents/delivery-dialog";
import { sendDocumentChecked } from "@/components/send-preview/confirm-send-dialog";

const SELECT_CLASS =
  "h-9 w-full rounded-lg border border-input bg-transparent px-2 text-sm text-foreground outline-none focus-visible:border-ring dark:bg-input/30";
const RATES = ["0", "3", "5", "12", "18", "28", "40"];

interface Line {
  name: string;
  hsnSac: string;
  quantity: string;
  price: string;
  gstRate: string;
}

const blankLine = (rate = "18"): Line => ({ name: "", hsnSac: "", quantity: "1", price: "", gstRate: rate });

type LinkedContact = ContactAddressRow & { id: string; name?: string | null; phone?: string | null; whatsapp_phone?: string | null; chatId?: string | null };

const lastTen = (p: string | null | undefined) => (p ?? "").replace(/\D/g, "").slice(-10);

/** A filled form, e.g. when duplicating a quotation. Prices are in paise. */
export interface DocumentPrefill {
  customer: { name: string; phone: string | null; gstin: string | null; address: string; country?: string | null };
  placeOfSupply: string | null;
  exportType?: "lut" | "igst" | null;
  lines: { name: string; hsnSac: string; quantity: number; unitPrice: number; gstRate: number }[];
  notes: string;
  /** Quotations being edited: days from the quotation date to the last valid day. */
  validDays?: number;
}

export interface NewInvoiceDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** From the inbox: the invoice belongs to this chat and can be sent in it. */
  conversationId?: string | null;
  customerName?: string;
  customerPhone?: string;
  onCreated?: () => void;
  /** "quotation" makes a quotation instead of an invoice. */
  mode?: "invoice" | "quotation";
  prefill?: DocumentPrefill | null;
  /** Edit this unpaid invoice (filled from prefill) instead of making one. */
  editInvoiceId?: string | null;
  /** Edit this open quotation (filled from prefill) instead of making one. */
  editQuotationId?: string | null;
}

export function NewInvoiceDialog({
  open,
  onOpenChange,
  conversationId = null,
  customerName = "",
  customerPhone = "",
  onCreated,
  mode = "invoice",
  prefill = null,
  editInvoiceId = null,
  editQuotationId = null,
}: NewInvoiceDialogProps) {
  const editing = Boolean(mode === "quotation" ? editQuotationId : editInvoiceId);
  const t = useTranslations("Invoices");
  const tq = useTranslations("Quotations");
  const tc = useTranslations("SendCheck");
  const quote = mode === "quotation";
  const [validDays, setValidDays] = useState("15");
  const [name, setName] = useState(customerName);
  const [phone, setPhone] = useState(customerPhone);
  const [gstin, setGstin] = useState("");
  const [address, setAddress] = useState("");
  const [pos, setPos] = useState("");
  const [country, setCountry] = useState("");
  const [exportType, setExportType] = useState<"lut" | "igst">("lut");
  const [lines, setLines] = useState<Line[]>([blankLine()]);
  const [paid, setPaid] = useState(true);
  const [notes, setNotes] = useState("");
  const [send, setSend] = useState(true);
  const [saving, setSaving] = useState(false);
  const { accountId } = useAuth();
  const [fromContact, setFromContact] = useState(false);
  // The form as it is now, for a contact lookup that finishes later.
  const current = useRef({ name, address, gstin, pos, country });
  current.current = { name, address, gstin, pos, country };
  const lookup = useRef(0);
  // The saved contact this document is for, and their chat if they have one.
  const [linked, setLinked] = useState<LinkedContact | null>(null);
  const [saveAddress, setSaveAddress] = useState(false);
  const [defaults, setDefaults] = useState<{ rate: string; hsn: string; registered: boolean } | null>(null);

  const startPos = prefill?.placeOfSupply ?? "";
  // Fills address, GSTIN and state from a saved contact, only when all of
  // them are still empty, so nothing typed is ever replaced or mixed.
  const fillFrom = useCallback((contact: LinkedContact | null, title: string) => {
    setLinked(contact);
    const now = current.current;
    if (now.address.trim() || now.gstin.trim() || now.country.trim()) return;
    const saved = billingFromContact(contact, title);
    if (!saved) return;
    setAddress(saved.address);
    setGstin(saved.gstin);
    setCountry(saved.country);
    // A state picked by hand stays.
    if (saved.placeOfSupply && now.pos === startPos) setPos(saved.placeOfSupply);
    setFromContact(true);
  }, [startPos]);

  const fillFromPhone = useCallback(
    async (value: string, title: string) => {
      if (!accountId || value.replace(/\D/g, "").length < 10) return;
      const mine = ++lookup.current;
      const digits = value.replace(/\D/g, "");
      const db = createClient();
      // A ten digit number is an Indian one typed without +91.
      const found =
        (await findExistingContact(db, accountId, value)) ??
        (digits.length === 10 ? await findExistingContact(db, accountId, `+91${digits}`) : null);
      if (mine === lookup.current) fillFrom(found as LinkedContact | null, title);
    },
    [accountId, fillFrom],
  );

  // Fresh form each time it opens, with the business's default GST.
  useEffect(() => {
    if (!open) return;
    setName(prefill?.customer.name ?? customerName);
    setPhone(prefill?.customer.phone ?? customerPhone);
    setGstin(prefill?.customer.gstin ?? "");
    setAddress(prefill?.customer.address ?? "");
    setPos(prefill?.placeOfSupply ?? "");
    setCountry(prefill?.customer.country ?? "");
    setExportType(prefill?.exportType === "igst" ? "igst" : "lut");
    setPaid(!quote);
    setFromContact(false);
    setLinked(null);
    setSaveAddress(false);
    lookup.current++;
    setNotes(prefill?.notes ?? "");
    if (prefill?.validDays) setValidDays(String(prefill.validDays));
    setSend(Boolean(conversationId));
    setLines(
      prefill && prefill.lines.length > 0
        ? prefill.lines.map((l) => ({
            name: l.name,
            hsnSac: l.hsnSac ?? "",
            quantity: String(l.quantity),
            price: (l.unitPrice / 100).toFixed(2).replace(/\.00$/, ""),
            gstRate: String(l.gstRate),
          }))
        : [blankLine()],
    );
    let cancelled = false;
    fetch("/api/invoices/settings", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        if (cancelled || !d.settings) return;
        const s = d.settings;
        const rate = String(s.defaultGstRate ?? 18);
        setDefaults({ rate, hsn: s.defaultHsnSac ?? "", registered: s.gstRegistered !== false });
        if (s.quoteValidDays && !prefill?.validDays) setValidDays(String(s.quoteValidDays));
        if (!prefill) setLines([{ ...blankLine(rate), hsnSac: s.defaultHsnSac ?? "" }]);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [open, customerName, customerPhone, conversationId, prefill, quote]);

  // The contact's saved address, once the form above has been reset.
  useEffect(() => {
    if (!open) return;
    const mine = ++lookup.current;
    if (conversationId) {
      void createClient()
        .from("conversations")
        .select("contact:contacts(*)")
        .eq("id", conversationId)
        .maybeSingle()
        .then(({ data }) => {
          if (mine !== lookup.current) return;
          const c = (data as { contact: LinkedContact | LinkedContact[] | null } | null)?.contact ?? null;
          fillFrom(Array.isArray(c) ? (c[0] ?? null) : c, customerName);
        });
    } else if (prefill?.customer.phone) {
      void fillFromPhone(prefill.customer.phone, prefill.customer.name);
    }
  }, [open, conversationId, customerName, prefill, fillFrom, fillFromPhone]);

  // Choosing a contact is a clear choice, so it replaces the customer's details.
  const pickContact = async (c: LinkedContact) => {
    const mine = ++lookup.current;
    const title = c.name || c.company || "";
    const saved = billingFromContact(c, title);
    setName(title || c.phone || "");
    setPhone(c.whatsapp_phone || c.phone || "");
    setAddress(saved?.address ?? "");
    setGstin(saved?.gstin ?? "");
    setCountry(saved?.country ?? "");
    setPos(saved?.placeOfSupply ?? "");
    setFromContact(Boolean(saved));
    setSaveAddress(false);
    setLinked(c);
    const { data } = await createClient()
      .from("conversations")
      .select("id")
      .eq("contact_id", c.id)
      .order("last_message_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    const chatId = (data as { id: string } | null)?.id ?? null;
    if (mine === lookup.current && chatId) setLinked({ ...c, chatId });
  };

  // A different number typed afterwards is a different customer.
  const digits = lastTen(phone);
  const linkedNow =
    linked && (conversationId || digits === lastTen(linked.phone) || digits === lastTen(linked.whatsapp_phone)) ? linked : null;
  const chatId = conversationId ?? linkedNow?.chatId ?? null;

  const setLine = (i: number, patch: Partial<Line>) =>
    setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  const total = useMemo(
    () =>
      lines.reduce((sum, l) => {
        const p = rupeesToPaise(l.price);
        const q = Number(l.quantity);
        return p && Number.isInteger(q) && q > 0 ? sum + p * q : sum;
      }, 0),
    [lines],
  );

  const abroad = pos === EXPORT_POS;
  const gstinBad = !abroad && gstin.length > 0 && !isValidGstin(gstin);
  const registered = defaults?.registered !== false;
  // An export under LUT carries no GST, so the price is the full amount.
  const noGst = !registered || (abroad && exportType === "lut");
  const customer = { name, phone, gstin: abroad ? "" : gstin, address, country: abroad ? country : "" };

  // Offered only when the contact has nothing saved, so it never overwrites.
  const canSaveAddress =
    linkedNow !== null && !gstinBad && !billingFromContact(linkedNow) && Boolean(address.trim() || gstin.trim()) && !(abroad && !country.trim());
  const keepAddress = async () => {
    if (!saveAddress || !canSaveAddress || !linkedNow) return;
    const { data, error } = await createClient()
      .from("contacts")
      .update({ ...addressFromDocument({ address, gstin, placeOfSupply: pos, country }), updated_at: new Date().toISOString() })
      .eq("id", linkedNow.id)
      .select("id");
    if (error || !data?.length) toast.error(t("new.saveAddressError"));
  };

  const submit = async () => {
    const payloadLines = [];
    for (const [i, l] of lines.entries()) {
      const unitPrice = rupeesToPaise(l.price);
      if (!l.name.trim() || !unitPrice) {
        toast.error(t("new.lineIncomplete", { n: i + 1 }));
        return;
      }
      payloadLines.push({
        name: l.name,
        hsnSac: l.hsnSac,
        quantity: Number(l.quantity),
        unitPrice,
        gstRate: noGst ? 0 : Number(l.gstRate),
      });
    }
    setSaving(true);
    try {
      const days = Number(validDays);
      if (quote && (!Number.isInteger(days) || days < 1 || days > 365)) {
        toast.error(tq("new.daysBad"));
        return;
      }
      if (editing) {
        const res = await fetch(quote ? `/api/quotations/${editQuotationId}` : `/api/invoices/${editInvoiceId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "edit",
            customer,
            placeOfSupply: pos || null,
            exportType: abroad ? exportType : null,
            lines: payloadLines,
            notes,
            validDays: quote ? days : undefined,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          toast.error(data.error ?? t("new.error"));
          return;
        }
        await keepAddress();
        toast.success(
          quote
            ? tq("edit.saved", { number: data.quotation?.number ?? "" })
            : t("edit.saved", { number: data.invoice?.number ?? "" }),
        );
        onOpenChange(false);
        onCreated?.();
        return;
      }
      const res = await fetch(quote ? "/api/quotations" : "/api/invoices", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          conversationId: chatId,
          contactId: linkedNow?.id ?? null,
          customer,
          placeOfSupply: pos || null,
          exportType: abroad ? exportType : null,
          lines: payloadLines,
          paid: quote ? false : paid,
          notes,
          validDays: quote ? days : undefined,
          // Sent below, only after "Check before sending" is confirmed.
          send: false,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? t("new.error"));
        return;
      }
      await keepAddress();
      const inv = quote ? data.quotation : data.invoice;
      if (send && inv?.id) {
        toast.success(quote ? tq("new.made", { number: inv.number }) : t("new.made", { number: inv.number }));
        onOpenChange(false);
        onCreated?.();
        const kind = quote ? "quotation" : "invoice";
        const result = await sendDocumentChecked(kind, inv.id, { emailOnly: !chatId });
        if (!result) toast.info(tc("notSentYet", { number: inv.number }));
        else {
          const sent = quote ? result.data.quotation : result.data.invoice;
          if (sent?.delivery) showDelivery(kind, inv, sent.delivery);
          else if (!result.ok) toast.error(result.data.error ?? t("new.error"));
          onCreated?.();
        }
        return;
      }
      if (inv?.delivery) {
        toast.success(quote ? tq("new.made", { number: inv.number }) : t("new.made", { number: inv.number }));
        showDelivery(quote ? "quotation" : "invoice", inv, inv.delivery);
      } else if (quote) {
        if (inv?.send_error) toast.warning(tq("new.madeNotSent", { number: inv.number, error: inv.send_error }));
        else if (inv?.sent_at) toast.success(tq("new.madeAndSent", { number: inv.number }));
        else toast.success(tq("new.made", { number: inv?.number ?? "" }));
      } else if (inv?.send_error) toast.warning(t("new.madeNotSent", { number: inv.number, error: inv.send_error }));
      else if (inv?.sent_at) toast.success(t("new.madeAndSent", { number: inv.number }));
      else toast.success(t("new.made", { number: inv?.number ?? "" }));
      onOpenChange(false);
      onCreated?.();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange} disablePointerDismissal>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{editing ? (quote ? tq("edit.title") : t("edit.title")) : quote ? tq("new.title") : t("new.title")}</DialogTitle>
          <DialogDescription>{editing ? (quote ? tq("edit.description") : t("edit.description")) : quote ? tq("new.description") : t("new.description")}</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {!conversationId && !editing && (
            <div className="space-y-1.5">
              <Label htmlFor="ni-contact" className="text-xs">{t("new.savedContact")}</Label>
              <ContactSearchBox id="ni-contact" onPick={(c) => void pickContact(c)} />
            </div>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="ni-name" className="text-xs">{t("new.customer")}</Label>
              <Input id="ni-name" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ni-phone" className="text-xs">{t("new.phone")}</Label>
              <Input id="ni-phone" maxLength={30} value={phone} onChange={(e) => setPhone(e.target.value)} onBlur={() => {
                // Already linked to the contact with this number.
                if (!linkedNow) void fillFromPhone(phone, name);
              }} />
            </div>
            {abroad ? (
              <div className="space-y-1.5">
                <Label htmlFor="ni-country" className="text-xs">{t("new.country")}</Label>
                <Input id="ni-country" maxLength={60} placeholder="United Arab Emirates" value={country} onChange={(e) => setCountry(e.target.value)} />
              </div>
            ) : (
              <div className="space-y-1.5">
                <Label htmlFor="ni-gstin" className="text-xs">{t("new.gstin")}</Label>
                <Input
                  id="ni-gstin"
                  maxLength={15}
                  value={gstin}
                  onChange={(e) => {
                    const v = e.target.value.toUpperCase().replace(/\s/g, "");
                    setGstin(v);
                    if (isValidGstin(v)) setPos(v.slice(0, 2));
                  }}
                />
                {gstinBad && <p className="text-xs text-destructive">{t("new.gstinBad")}</p>}
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="ni-pos" className="text-xs">{t("new.placeOfSupply")}</Label>
              <select id="ni-pos" className={SELECT_CLASS} value={pos} onChange={(e) => setPos(e.target.value)}>
                <option value="">{t("new.posDefault")}</option>
                {PLACES_OF_SUPPLY.map((s) => (
                  <option key={s.code} value={s.code}>
                    {s.code === EXPORT_POS ? t("new.posAbroad") : `${s.name} (${s.code})`}
                  </option>
                ))}
              </select>
            </div>
          </div>
          {abroad && registered && (
            <div className="space-y-1.5 rounded-lg border border-border p-3">
              <Label htmlFor="ni-export" className="text-xs">{t("new.exportType")}</Label>
              <select
                id="ni-export"
                className={SELECT_CLASS}
                value={exportType}
                onChange={(e) => setExportType(e.target.value === "igst" ? "igst" : "lut")}
              >
                <option value="lut">{t("new.exportLut")}</option>
                <option value="igst">{t("new.exportIgst")}</option>
              </select>
              <p className="text-xs text-muted-foreground">
                {exportType === "lut" ? t("new.exportLutHint") : t("new.exportIgstHint")}
              </p>
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="ni-address" className="text-xs">{t("new.address")}</Label>
            <Textarea id="ni-address" rows={3} maxLength={400} value={address} onChange={(e) => setAddress(e.target.value)} />
            {fromContact && <p className="text-xs text-muted-foreground">{t("new.fromContact")}</p>}
            {canSaveAddress && (
              <label className="flex items-center gap-2 text-sm">
                <Checkbox checked={saveAddress} onCheckedChange={(v) => setSaveAddress(v === true)} />
                {t("new.saveAddress")}
              </label>
            )}
          </div>

          <div className="space-y-2">
            <Label className="text-xs">{t("new.lines")}</Label>
            {lines.map((l, i) => (
              <div key={i} className="grid grid-cols-12 gap-2 rounded-lg border border-border p-2">
                <Input
                  aria-label={t("new.item")}
                  placeholder={t("new.item")}
                  className="col-span-12 sm:col-span-4"
                  maxLength={200}
                  value={l.name}
                  onChange={(e) => setLine(i, { name: e.target.value })}
                />
                <Input
                  aria-label="HSN/SAC"
                  placeholder="HSN/SAC"
                  inputMode="numeric"
                  className="col-span-3 sm:col-span-2"
                  maxLength={8}
                  value={l.hsnSac}
                  onChange={(e) => setLine(i, { hsnSac: e.target.value.replace(/\D/g, "") })}
                />
                <Input
                  aria-label={t("new.qty")}
                  placeholder={t("new.qty")}
                  inputMode="numeric"
                  className="col-span-2 sm:col-span-1"
                  value={l.quantity}
                  onChange={(e) => setLine(i, { quantity: e.target.value.replace(/\D/g, "") })}
                />
                <Input
                  aria-label={t("new.price")}
                  placeholder={t("new.price")}
                  inputMode="decimal"
                  className="col-span-3 sm:col-span-2"
                  value={l.price}
                  onChange={(e) => setLine(i, { price: e.target.value })}
                />
                <select
                  aria-label="GST"
                  className={`${SELECT_CLASS} col-span-3 px-1 sm:col-span-2`}
                  value={noGst ? "0" : l.gstRate}
                  disabled={noGst}
                  onChange={(e) => setLine(i, { gstRate: e.target.value })}
                >
                  {RATES.map((r) => (
                    <option key={r} value={r}>{r}%</option>
                  ))}
                </select>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="col-span-1 self-center"
                  aria-label={t("new.removeLine")}
                  disabled={lines.length === 1}
                  onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}
                >
                  <Trash2 className="size-4" />
                </Button>
              </div>
            ))}
            <div className="flex items-center justify-between">
              <Button
                variant="outline"
                size="sm"
                disabled={lines.length >= 50}
                onClick={() => setLines((ls) => [...ls, { ...blankLine(defaults?.rate), hsnSac: defaults?.hsn ?? "" }])}
              >
                <Plus className="size-4" />
                {t("new.addLine")}
              </Button>
              <p className="text-sm font-medium text-foreground">
                {t("new.total")}: ₹{formatAmount(total)}
              </p>
            </div>
            <p className="text-xs text-muted-foreground">{t("new.priceHint")}</p>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="ni-notes" className="text-xs">{t("new.notes")}</Label>
            <Textarea id="ni-notes" rows={2} maxLength={600} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>

          {quote ? (
            <div className="flex items-center gap-2 text-sm">
              <Label htmlFor="ni-days" className="text-sm font-normal">{editing ? tq("edit.validDays") : tq("new.validDays")}</Label>
              <Input
                id="ni-days"
                inputMode="numeric"
                className="h-8 w-20"
                value={validDays}
                onChange={(e) => setValidDays(e.target.value.replace(/\D/g, "").slice(0, 3))}
              />
            </div>
          ) : editing ? null : (
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={paid} onCheckedChange={(v) => setPaid(v === true)} />
              {t("new.alreadyPaid")}
            </label>
          )}
          {!editing && (
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={send} onCheckedChange={(v) => setSend(v === true)} />
              {chatId ? (quote ? tq("new.sendInChat") : t("new.sendInChat")) : quote ? tq("new.sendByEmail") : t("new.sendByEmail")}
            </label>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
            {t("new.cancel")}
          </Button>
          <Button onClick={submit} disabled={saving || !name.trim() || gstinBad || total <= 0}>
            {saving && <Loader2 className="size-4 animate-spin" />}
            {editing ? t("edit.save") : quote ? tq("new.create") : t("new.create")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
