"use client";

import { useState } from "react";
import { FileSignature, Loader2, ReceiptText } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { NewInvoiceDialog } from "@/components/invoices/new-invoice-dialog";
import { useFeature } from "@/hooks/use-features";
import { createClient } from "@/lib/supabase/client";
import type { Contact } from "@/types";

/**
 * Invoice and Quotation buttons on a contact. The customer's name and
 * number are filled in, and when the contact has a chat the document
 * can be sent in it straight away.
 */
export function ContactDocumentButtons({ contact }: { contact: Contact }) {
  const t = useTranslations("ContactActions");
  const hasFeature = useFeature();
  const [mode, setMode] = useState<"invoice" | "quotation" | null>(null);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [loading, setLoading] = useState<"invoice" | "quotation" | null>(null);

  const open = async (m: "invoice" | "quotation") => {
    setLoading(m);
    const { data } = await createClient()
      .from("conversations")
      .select("id")
      .eq("contact_id", contact.id)
      .order("last_message_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    setConversationId((data as { id: string } | null)?.id ?? null);
    setLoading(null);
    setMode(m);
  };

  const showInvoice = hasFeature("invoices");
  const showQuote = hasFeature("quotations");
  if (!showInvoice && !showQuote) return null;

  return (
    <>
      {showQuote && (
        <Button size="sm" variant="outline" onClick={() => open("quotation")} disabled={loading !== null}>
          {loading === "quotation" ? <Loader2 className="size-4 animate-spin" /> : <FileSignature className="size-4" />}
          {t("newQuotation")}
        </Button>
      )}
      {showInvoice && (
        <Button size="sm" variant="outline" onClick={() => open("invoice")} disabled={loading !== null}>
          {loading === "invoice" ? <Loader2 className="size-4 animate-spin" /> : <ReceiptText className="size-4" />}
          {t("newInvoice")}
        </Button>
      )}
      {mode && (
        <NewInvoiceDialog
          mode={mode}
          open
          onOpenChange={(o) => {
            if (!o) setMode(null);
          }}
          conversationId={conversationId}
          customerName={contact.name ?? ""}
          customerPhone={contact.whatsapp_phone || contact.phone || ""}
        />
      )}
    </>
  );
}
