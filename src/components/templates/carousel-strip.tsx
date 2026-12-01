"use client";

import { ExternalLink, Phone, Reply } from "lucide-react";

import { cn } from "@/lib/utils";
import type { TemplateCarouselCard } from "@/types";

/** WhatsApp-style row of swipeable carousel cards (read-only). */
export function CarouselStrip({ cards, className }: { cards: TemplateCarouselCard[]; className?: string }) {
  if (!cards.length) return null;
  return (
    <div className={cn("mt-2 flex snap-x gap-2 overflow-x-auto pb-1", className)}>
      {cards.map((card, i) => (
        <div
          key={i}
          className="w-44 shrink-0 snap-start overflow-hidden rounded-lg border border-border bg-card text-foreground"
        >
          <div className="aspect-[4/3] w-full bg-muted">
            {card.media_url ? (
              card.media_type === "video" ? (
                <video src={card.media_url} className="size-full object-cover" muted playsInline />
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={card.media_url} alt="" className="size-full object-cover" loading="lazy" />
              )
            ) : null}
          </div>
          {card.body && <p className="whitespace-pre-wrap break-words px-2 pt-1.5 text-xs">{card.body}</p>}
          <div className="mt-1.5 flex flex-col border-t border-border">
            {card.buttons.map((b, j) => {
              const Icon = b.type === "URL" ? ExternalLink : b.type === "PHONE_NUMBER" ? Phone : Reply;
              return (
                <span
                  key={j}
                  className="flex items-center justify-center gap-1 border-t border-border py-1.5 text-xs font-medium text-primary first:border-t-0"
                >
                  <Icon className="h-3 w-3 shrink-0" />
                  <span className="truncate">{b.text}</span>
                </span>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
