"use client";

import { useState } from "react";
import { Loader2, Paperclip, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { ContactSearchBox } from "@/components/contacts/contact-search-box";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { EXPENSE_CATEGORIES, EXPENSE_METHODS, type Expense, type ExpenseMethod } from "@/lib/expenses/expenses";
import { indiaDate } from "@/lib/invoices/gst";
import { rupeesToPaise } from "@/lib/payments/whatsapp-pay";
import { createClient } from "@/lib/supabase/client";

const SELECT_CLASS =
  "h-9 w-full rounded-lg border border-input bg-transparent px-2 text-sm text-foreground outline-none focus-visible:border-ring dark:bg-input/30";

const text = (paise: number) => (paise ? String(paise / 100) : "");

/** Add an expense, or change one. Mounted fresh each time it opens. */
export function ExpenseDialog({
  expense,
  projects,
  contactName,
  onClose,
  onSaved,
}: {
  expense: Expense | null;
  projects: { id: string; name: string; contact_id: string | null }[];
  contactName: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const t = useTranslations("Expenses");
  const [date, setDate] = useState(expense?.expense_date ?? indiaDate());
  const [description, setDescription] = useState(expense?.description ?? "");
  const [category, setCategory] = useState(expense?.category ?? "Other");
  const [amount, setAmount] = useState(text(expense?.amount ?? 0));
  const [gst, setGst] = useState(text(expense?.gst_amount ?? 0));
  const [vendor, setVendor] = useState(expense?.vendor ?? "");
  const [paidBy, setPaidBy] = useState(expense?.paid_by ?? "business");
  const [method, setMethod] = useState<ExpenseMethod>(expense?.method ?? "upi");
  const [notes, setNotes] = useState(expense?.notes ?? "");
  const [contact, setContact] = useState({ id: expense?.contact_id ?? null, name: contactName });
  const [projectId, setProjectId] = useState(expense?.project_id ?? "");
  const [billable, setBillable] = useState(expense?.billable ?? false);
  const [receipt, setReceipt] = useState({ path: expense?.receipt_path ?? null, name: expense?.receipt_name ?? null });
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);

  const attach = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    try {
      const res = await fetch("/api/expenses/upload", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filename: file.name, size: file.size }),
      });
      const slot = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(slot.error ?? t("uploadError"));
        return;
      }
      const { error } = await createClient().storage.from(slot.bucket).uploadToSignedUrl(slot.path, slot.token, file);
      if (error) toast.error(t("uploadError"));
      else setReceipt({ path: slot.path, name: file.name });
    } finally {
      setUploading(false);
    }
  };

  const save = async () => {
    const paise = rupeesToPaise(amount);
    if (!description.trim() || !paise) {
      toast.error(t("incomplete"));
      return;
    }
    setSaving(true);
    try {
      const res = await fetch(expense ? `/api/expenses/${expense.id}` : "/api/expenses", {
        method: expense ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          expense_date: date,
          description,
          category,
          amount: paise,
          gst_amount: gst.trim() ? rupeesToPaise(gst) || 0 : 0,
          vendor,
          paid_by: paidBy,
          method,
          notes,
          contact_id: contact.id,
          project_id: projectId || null,
          billable,
          receipt_path: receipt.path,
          receipt_name: receipt.name,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? t("saveError"));
        return;
      }
      toast.success(paidBy === "staff" && !expense ? t("claimSent") : t("saved"));
      onSaved();
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="bg-popover border-border text-popover-foreground sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{expense ? t("edit") : t("new")}</DialogTitle>
          <DialogDescription>{t("dialogHint")}</DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="ex-desc">{t("description")}</Label>
            <Input id="ex-desc" value={description} maxLength={200} onChange={(e) => setDescription(e.target.value)} />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="ex-amount">{t("amount")}</Label>
              <Input id="ex-amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ex-gst">{t("gst")}</Label>
              <Input id="ex-gst" inputMode="decimal" value={gst} onChange={(e) => setGst(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ex-date">{t("date")}</Label>
              <Input id="ex-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ex-cat">{t("category")}</Label>
              <select id="ex-cat" className={SELECT_CLASS} value={category} onChange={(e) => setCategory(e.target.value)}>
                {[...new Set([...EXPENSE_CATEGORIES, category])].map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ex-vendor">{t("vendor")}</Label>
              <Input id="ex-vendor" value={vendor} maxLength={120} onChange={(e) => setVendor(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ex-method">{t("method")}</Label>
              <select id="ex-method" className={SELECT_CLASS} value={method} onChange={(e) => setMethod(e.target.value as ExpenseMethod)}>
                {EXPENSE_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {t(`methods.${m}`)}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ex-paidby">{t("paidBy")}</Label>
            <select id="ex-paidby" className={SELECT_CLASS} value={paidBy} onChange={(e) => setPaidBy(e.target.value as "business" | "staff")}>
              <option value="business">{t("paidBusiness")}</option>
              <option value="staff">{t("paidStaff")}</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <Label>{t("receipt")}</Label>
            {receipt.path ? (
              <div className="flex items-center gap-2 rounded-lg border border-border px-2 py-1.5 text-sm">
                <Paperclip className="size-4" />
                <span className="min-w-0 flex-1 truncate">{receipt.name}</span>
                <Button type="button" variant="ghost" size="icon-sm" aria-label={t("removeReceipt")} onClick={() => setReceipt({ path: null, name: null })}>
                  <X className="size-4" />
                </Button>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <Input type="file" accept="image/*,application/pdf" disabled={uploading} onChange={(e) => void attach(e.target.files?.[0])} />
                {uploading && <Loader2 className="size-4 animate-spin" />}
              </div>
            )}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="ex-contact">{t("customer")}</Label>
            {contact.id ? (
              <div className="flex items-center gap-2 rounded-lg border border-border px-2 py-1.5 text-sm">
                <span className="min-w-0 flex-1 truncate">{contact.name}</span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t("removeCustomer")}
                  onClick={() => {
                    setContact({ id: null, name: "" });
                    setBillable(false);
                  }}
                >
                  <X className="size-4" />
                </Button>
              </div>
            ) : (
              <ContactSearchBox id="ex-contact" onPick={(c) => setContact({ id: c.id, name: c.name || c.phone || "" })} />
            )}
          </div>
          {projects.length > 0 && (
            <div className="space-y-1.5">
              <Label htmlFor="ex-project">{t("project")}</Label>
              <select id="ex-project" className={SELECT_CLASS} value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                <option value="">{t("none")}</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <label className="flex items-start gap-2 text-sm">
            <Checkbox checked={billable} disabled={!contact.id} onCheckedChange={(v) => setBillable(v === true)} />
            <span>
              {t("billable")}
              {!contact.id && <span className="block text-xs text-muted-foreground">{t("billableHint")}</span>}
            </span>
          </label>
          <div className="space-y-1.5">
            <Label htmlFor="ex-notes">{t("notes")}</Label>
            <Textarea id="ex-notes" rows={2} maxLength={600} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            {t("cancel")}
          </Button>
          <Button type="button" onClick={() => void save()} disabled={saving || uploading}>
            {saving && <Loader2 className="size-4 animate-spin" />}
            {t("save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
