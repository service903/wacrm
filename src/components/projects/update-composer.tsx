"use client";

import { useRef, useState } from "react";
import { ImagePlus, Loader2, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { MEDIA_MAX_BYTES_BY_KIND, deleteAccountMedia, uploadAccountMedia } from "@/lib/storage/upload-media";

export interface UpdateDraft {
  body: string;
  photos: { url: string; path: string }[];
}

const MAX_PHOTOS = 6;

/** The text and site photos of a progress update. */
export function UpdateComposer({
  value,
  onChange,
  placeholder,
  disabled,
}: {
  value: UpdateDraft;
  onChange: (v: UpdateDraft) => void;
  placeholder: string;
  disabled?: boolean;
}) {
  const t = useTranslations("Projects");
  const input = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);

  async function add(files: FileList | null) {
    if (!files?.length) return;
    setUploading(true);
    const added: { url: string; path: string }[] = [];
    try {
      for (const file of Array.from(files).slice(0, MAX_PHOTOS - value.photos.length)) {
        if (!/^image\/(jpeg|png)$/.test(file.type)) {
          toast.error(t("photoType"));
          continue;
        }
        if (file.size > MEDIA_MAX_BYTES_BY_KIND.image) {
          toast.error(t("photoTooBig"));
          continue;
        }
        const { publicUrl, path } = await uploadAccountMedia("chat-media", file, "projects");
        added.push({ url: publicUrl, path });
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("saveError"));
    } finally {
      setUploading(false);
      if (input.current) input.current.value = "";
      if (added.length) onChange({ ...value, photos: [...value.photos, ...added] });
    }
  }

  function remove(i: number) {
    const p = value.photos[i];
    void deleteAccountMedia("chat-media", p.path).catch(() => {});
    onChange({ ...value, photos: value.photos.filter((_, j) => j !== i) });
  }

  return (
    <div className="space-y-2">
      <Textarea rows={3} maxLength={1000} value={value.body} disabled={disabled} placeholder={placeholder} onChange={(e) => onChange({ ...value, body: e.target.value })} />
      <div className="flex flex-wrap items-center gap-2">
        {value.photos.map((p, i) => (
          <div key={p.path} className="relative">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={p.url} alt="" className="size-16 rounded-md border border-border object-cover" />
            <button
              type="button"
              className="absolute -right-1.5 -top-1.5 rounded-full bg-background p-0.5 shadow ring-1 ring-border"
              aria-label={t("removePhoto")}
              onClick={() => remove(i)}
            >
              <X className="size-3" />
            </button>
          </div>
        ))}
        {value.photos.length < MAX_PHOTOS && (
          <Button type="button" variant="outline" size="sm" disabled={disabled || uploading} onClick={() => input.current?.click()}>
            {uploading ? <Loader2 className="size-4 animate-spin" /> : <ImagePlus className="size-4" />} {t("addPhotos")}
          </Button>
        )}
        <input ref={input} type="file" accept="image/jpeg,image/png" multiple className="hidden" onChange={(e) => add(e.target.files)} />
      </div>
    </div>
  );
}
