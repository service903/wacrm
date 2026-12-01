"use client";

import { useRef, useState } from "react";
import { ImagePlus, Loader2, Plus, Trash2, Video } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { uploadAccountMedia } from "@/lib/storage/upload-media";
import { CAROUSEL_LIMITS, type CarouselButtonType } from "@/lib/whatsapp/template-carousel";
import { cn } from "@/lib/utils";
import type { TemplateCarouselCard } from "@/types";

type CardButton = TemplateCarouselCard["buttons"][number];

const IMAGE_TYPES = ["image/jpeg", "image/png"];
const VIDEO_TYPES = ["video/mp4", "video/3gpp"];
const MAX_IMAGE = 5 * 1024 * 1024;
const MAX_VIDEO = 16 * 1024 * 1024;

function blankButton(type: CarouselButtonType): CardButton {
  if (type === "URL") return { type: "URL", text: "", url: "" };
  if (type === "PHONE_NUMBER") return { type: "PHONE_NUMBER", text: "", phone_number: "" };
  return { type: "QUICK_REPLY", text: "" };
}

export function blankCarouselCards(): TemplateCarouselCard[] {
  return [0, 1].map(() => ({ media_type: "image", body: "", buttons: [blankButton("QUICK_REPLY")] }));
}

/**
 * Card editor for carousel templates. Button TYPES are chosen once for
 * all cards (Meta requires identical layouts); labels and links are per
 * card.
 */
export function CarouselCardsEditor({
  value,
  onChange,
}: {
  value: TemplateCarouselCard[];
  onChange: (cards: TemplateCarouselCard[]) => void;
}) {
  const t = useTranslations("CarouselEditor");
  const [uploading, setUploading] = useState<number | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const pendingCard = useRef<number>(0);

  const mediaType = value[0]?.media_type ?? "image";
  const layout: CarouselButtonType[] = (value[0]?.buttons ?? []).map((b) => b.type);
  const withText = value[0]?.body !== undefined;

  const setCard = (i: number, patch: Partial<TemplateCarouselCard>) =>
    onChange(value.map((c, j) => (j === i ? { ...c, ...patch } : c)));

  const setButton = (i: number, j: number, patch: Partial<CardButton>) =>
    onChange(
      value.map((c, ci) =>
        ci === i ? { ...c, buttons: c.buttons.map((b, bj) => (bj === j ? ({ ...b, ...patch } as CardButton) : b)) } : c,
      ),
    );

  const setLayout = (next: CarouselButtonType[]) =>
    onChange(
      value.map((c) => ({
        ...c,
        buttons: next.map((type, j) => (c.buttons[j]?.type === type ? c.buttons[j] : blankButton(type))),
      })),
    );

  const setMediaType = (type: "image" | "video") =>
    onChange(value.map((c) => ({ ...c, media_type: type, media_url: c.media_type === type ? c.media_url : undefined, header_handle: undefined })));

  const addCard = () => {
    if (value.length >= CAROUSEL_LIMITS.maxCards) return;
    onChange([...value, { media_type: mediaType, body: "", buttons: layout.map(blankButton) }]);
  };

  const pickFile = (i: number) => {
    pendingCard.current = i;
    fileRef.current?.click();
  };

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    const i = pendingCard.current;
    const allowed = mediaType === "image" ? IMAGE_TYPES : VIDEO_TYPES;
    if (!allowed.includes(file.type)) {
      toast.error(mediaType === "image" ? t("wrongImage") : t("wrongVideo"));
      return;
    }
    if (file.size > (mediaType === "image" ? MAX_IMAGE : MAX_VIDEO)) {
      toast.error(mediaType === "image" ? t("imageTooBig") : t("videoTooBig"));
      return;
    }
    setUploading(i);
    try {
      const { publicUrl } = await uploadAccountMedia("chat-media", file);
      setCard(i, { media_url: publicUrl, header_handle: undefined });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("uploadFailed"));
    } finally {
      setUploading(null);
    }
  };

  return (
    <div className="space-y-4 rounded-lg border border-border bg-muted/30 p-3">
      <input
        ref={fileRef}
        type="file"
        className="hidden"
        accept={(mediaType === "image" ? IMAGE_TYPES : VIDEO_TYPES).join(",")}
        onChange={(e) => {
          void onFile(e.target.files?.[0]);
          e.target.value = "";
        }}
      />

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label className="text-xs text-muted-foreground">{t("mediaType")}</Label>
          <div className="flex gap-2">
            {(["image", "video"] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMediaType(m)}
                className={cn(
                  "rounded-md border px-3 py-1.5 text-sm",
                  mediaType === m ? "border-primary bg-primary/10 font-medium text-primary" : "border-border text-muted-foreground",
                )}
              >
                {m === "image" ? t("images") : t("videos")}
              </button>
            ))}
          </div>
        </div>
        <div className="space-y-1.5">
          <Label className="text-xs text-muted-foreground">{t("buttonsLayout")}</Label>
          <div className="flex flex-wrap items-center gap-2">
            {layout.map((type, j) => (
              <select
                key={j}
                value={type}
                onChange={(e) => setLayout(layout.map((x, k) => (k === j ? (e.target.value as CarouselButtonType) : x)))}
                className="h-8 rounded-md border border-border bg-background px-2 text-xs"
              >
                <option value="QUICK_REPLY">{t("quickReply")}</option>
                <option value="URL">{t("website")}</option>
                <option value="PHONE_NUMBER">{t("call")}</option>
              </select>
            ))}
            {layout.length < CAROUSEL_LIMITS.maxButtons ? (
              <Button type="button" size="sm" variant="outline" className="h-8" onClick={() => setLayout([...layout, "URL"])}>
                <Plus className="size-3.5" />
                {t("addButton")}
              </Button>
            ) : (
              <Button type="button" size="sm" variant="ghost" className="h-8" onClick={() => setLayout(layout.slice(0, 1))}>
                {t("oneButton")}
              </Button>
            )}
          </div>
        </div>
      </div>

      <label className="flex items-center gap-2 text-xs text-muted-foreground">
        <input
          type="checkbox"
          checked={withText}
          onChange={(e) => onChange(value.map((c) => ({ ...c, body: e.target.checked ? c.body ?? "" : undefined })))}
        />
        {t("withText")}
      </label>

      <div className="flex snap-x gap-3 overflow-x-auto pb-2">
        {value.map((card, i) => (
          <div key={i} className="w-60 shrink-0 snap-start space-y-2 rounded-lg border border-border bg-background p-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-foreground">{t("card", { n: i + 1 })}</span>
              <button
                type="button"
                disabled={value.length <= CAROUSEL_LIMITS.minCards}
                onClick={() => onChange(value.filter((_, j) => j !== i))}
                className="text-muted-foreground hover:text-destructive disabled:opacity-30"
                aria-label={t("removeCard")}
              >
                <Trash2 className="size-3.5" />
              </button>
            </div>

            <button
              type="button"
              onClick={() => pickFile(i)}
              className="flex aspect-[4/3] w-full items-center justify-center overflow-hidden rounded-md border border-dashed border-border bg-muted text-muted-foreground hover:border-primary"
            >
              {uploading === i ? (
                <Loader2 className="size-5 animate-spin" />
              ) : card.media_url ? (
                mediaType === "image" ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={card.media_url} alt="" className="size-full object-cover" />
                ) : (
                  <video src={card.media_url} className="size-full object-cover" muted />
                )
              ) : (
                <span className="flex flex-col items-center gap-1 text-xs">
                  {mediaType === "image" ? <ImagePlus className="size-5" /> : <Video className="size-5" />}
                  {mediaType === "image" ? t("addImage") : t("addVideo")}
                </span>
              )}
            </button>

            {withText && (
              <Textarea
                rows={3}
                maxLength={CAROUSEL_LIMITS.cardBodyMax}
                value={card.body ?? ""}
                placeholder={t("textPlaceholder")}
                onChange={(e) => setCard(i, { body: e.target.value })}
                className="resize-none text-xs"
              />
            )}

            {card.buttons.map((b, j) => (
              <div key={j} className="space-y-1">
                <Input
                  value={b.text}
                  maxLength={CAROUSEL_LIMITS.buttonTextMax}
                  placeholder={
                    b.type === "URL" ? t("websiteLabel") : b.type === "PHONE_NUMBER" ? t("callLabel") : t("replyLabel")
                  }
                  onChange={(e) => setButton(i, j, { text: e.target.value })}
                  className="h-8 text-xs"
                />
                {b.type === "URL" && (
                  <Input
                    value={b.url}
                    placeholder="https://www.lglright.com/..."
                    onChange={(e) => setButton(i, j, { url: e.target.value } as Partial<CardButton>)}
                    className="h-8 text-xs"
                  />
                )}
                {b.type === "PHONE_NUMBER" && (
                  <Input
                    value={b.phone_number}
                    placeholder="+919074511603"
                    onChange={(e) => setButton(i, j, { phone_number: e.target.value } as Partial<CardButton>)}
                    className="h-8 text-xs"
                  />
                )}
              </div>
            ))}
          </div>
        ))}

        {value.length < CAROUSEL_LIMITS.maxCards && (
          <button
            type="button"
            onClick={addCard}
            className="flex w-28 shrink-0 flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-border text-xs text-muted-foreground hover:border-primary hover:text-primary"
          >
            <Plus className="size-5" />
            {t("addCard")}
          </button>
        )}
      </div>
      <p className="text-[11px] text-muted-foreground">{t("hint")}</p>
    </div>
  );
}
