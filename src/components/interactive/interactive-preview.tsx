"use client";

import { ClipboardList, ExternalLink, IndianRupee, List, Phone, Reply } from "lucide-react";
import { formatWhatsAppText } from "@/lib/inbox/formatted-text";
import { formatRupees } from "@/lib/payments/whatsapp-pay";
import { cn } from "@/lib/utils";
import type { InteractiveMessagePayload } from "@/lib/whatsapp/interactive";

/**
 * WhatsApp-style read-only render of an interactive message. Used both
 * in the builder's live preview and by the inbox message bubble so a
 * sent buttons/list message shows the same way it does on the phone.
 *
 * Purely presentational - the buttons/rows are not clickable here (the
 * customer taps them on their own device). Kept namespace-free so it can
 * be dropped into the composer, the automation builder, and the
 * quick-replies manager without namespace coupling: the three fallback
 * labels shown for empty fields default to plain English, and a host
 * that has a translator can pass its own via `labels`.
 */
export interface InteractivePreviewLabels {
  /** Shown in place of an empty body. */
  body?: string;
  /** Shown in place of an untitled reply button. */
  button?: string;
  /** Shown in place of an empty list button label. */
  menu?: string;
  /** Payment request labels. */
  total?: string;
  reviewAndPay?: string;
  /** Call permission request button. */
  allowCalls?: string;
}

export function InteractivePreview({
  payload,
  className,
  labels,
}: {
  payload: InteractiveMessagePayload;
  className?: string;
  labels?: InteractivePreviewLabels;
}) {
  const bodyLabel = labels?.body ?? "Message body…";
  const buttonLabel = labels?.button ?? "Button";
  const menuLabel = labels?.menu ?? "Menu";
  return (
    <div
      className={cn(
        "w-full max-w-[260px] overflow-hidden rounded-lg bg-card text-foreground shadow-sm ring-1 ring-border",
        className,
      )}
    >
      <div className="px-3 py-2">
        {payload.header ? (
          <p className="mb-1 break-words text-sm font-semibold">
            {payload.header}
          </p>
        ) : null}
        <p className="whitespace-pre-wrap break-words text-sm">
          {(payload.body && formatWhatsAppText(payload.body)) || (
            <span className="text-muted-foreground">{bodyLabel}</span>
          )}
        </p>
        {payload.footer ? (
          <p className="mt-1 break-words text-[11px] text-muted-foreground">
            {payload.footer}
          </p>
        ) : null}
      </div>

      {payload.kind === "buttons" ? (
        <div className="flex flex-col border-t border-border">
          {payload.buttons.map((b, i) => (
            <button
              key={b.id || i}
              type="button"
              disabled
              className="flex items-center justify-center gap-1.5 border-t border-border py-2 text-sm font-medium text-primary first:border-t-0"
            >
              <Reply className="h-3.5 w-3.5" />
              <span className="truncate">{b.title || buttonLabel}</span>
            </button>
          ))}
        </div>
      ) : payload.kind === "payment" ? (
        <>
          <div className="space-y-1 border-t border-border px-3 py-2 text-xs">
            {payload.items.map((it, i) => (
              <div key={i} className="flex justify-between gap-2">
                <span className="min-w-0 break-words">
                  {it.name}
                  {it.quantity > 1 ? ` x ${it.quantity}` : ""}
                </span>
                <span className="shrink-0 tabular-nums">{formatRupees(it.amount * it.quantity)}</span>
              </div>
            ))}
            <div className="flex justify-between gap-2 border-t border-border pt-1 font-semibold">
              <span>{labels?.total ?? "Total"}</span>
              <span className="tabular-nums">{formatRupees(payload.total)}</span>
            </div>
          </div>
          <button
            type="button"
            disabled
            className="flex w-full items-center justify-center gap-1.5 border-t border-border py-2 text-sm font-medium text-primary"
          >
            <IndianRupee className="h-3.5 w-3.5" />
            <span className="truncate">{labels?.reviewAndPay ?? "Review and pay"}</span>
          </button>
        </>
      ) : payload.kind === "call_permission" ? (
        <button
          type="button"
          disabled
          className="flex w-full items-center justify-center gap-1.5 border-t border-border py-2 text-sm font-medium text-primary"
        >
          <Phone className="h-3.5 w-3.5" />
          <span className="truncate">{labels?.allowCalls ?? "Allow calls"}</span>
        </button>
      ) : payload.kind === "link_button" ? (
        <button
          type="button"
          disabled
          className="flex w-full items-center justify-center gap-1.5 border-t border-border py-2 text-sm font-medium text-primary"
        >
          <ExternalLink className="h-3.5 w-3.5" />
          <span className="truncate">{payload.button_text}</span>
        </button>
      ) : payload.kind === "flow" ? (
        <button
          type="button"
          disabled
          className="flex w-full items-center justify-center gap-1.5 border-t border-border py-2 text-sm font-medium text-primary"
        >
          <ClipboardList className="h-3.5 w-3.5" />
          <span className="truncate">{payload.cta || buttonLabel}</span>
        </button>
      ) : (
        <button
          type="button"
          disabled
          className="flex w-full items-center justify-center gap-1.5 border-t border-border py-2 text-sm font-medium text-primary"
        >
          <List className="h-3.5 w-3.5" />
          <span className="truncate">{payload.button_label || menuLabel}</span>
        </button>
      )}
    </div>
  );
}
