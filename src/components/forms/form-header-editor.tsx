"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { LIMITS, type FormDefinition } from "@/lib/forms/definition";

const BANNER_ENDPOINT = "/api/forms/banner";
/** Meta advises images inside a form stay small; aim well under 300 KB. */
const TARGET_BYTES = 150 * 1024;

/**
 * Shrink a picture in the browser: at most 900 x 450, white behind any
 * transparency, saved as JPEG small enough for a WhatsApp form.
 */
async function shrinkBanner(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 900 / bitmap.width, 450 / bitmap.height);
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no canvas");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();
  let quality = 0.85;
  for (;;) {
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
    if (!blob) throw new Error("could not encode");
    if (blob.size <= TARGET_BYTES || quality <= 0.4) return blob;
    quality -= 0.1;
  }
}

/**
 * Form editor: the header at the top of the first page (banner picture,
 * form name, a line or two about the form). The banner is one picture
 * for every form and is saved straight away.
 */
export function FormHeaderEditor({
  def,
  readOnly,
  canEditBanner,
  onChange,
  onImage,
}: {
  def: FormDefinition;
  readOnly: boolean;
  canEditBanner: boolean;
  onChange: (next: FormDefinition) => void;
  /** The picture shown (banner or logo), for the preview. */
  onImage: (url: string | null) => void;
}) {
  const t = useTranslations("FormBuilder.header");
  const fileRef = useRef<HTMLInputElement>(null);
  const [version, setVersion] = useState(() => Date.now());
  const [source, setSource] = useState<"banner" | "logo" | "none" | "loading">("loading");
  const [busy, setBusy] = useState(false);
  const [imgUrl, setImgUrl] = useState<string | null>(null);
  const on = def.showHeader !== false;

  // The banner, or the invoice logo used in its place.
  useEffect(() => {
    let cancelled = false;
    let url: string | null = null;
    void (async () => {
      const res = await fetch(`${BANNER_ENDPOINT}?fallback=1&v=${version}`, { cache: "no-store" }).catch(() => null);
      if (cancelled) return;
      if (!res?.ok) {
        setImgUrl(null);
        onImage(null);
        setSource("none");
        return;
      }
      const kind = res.headers.get("X-Image-Source") === "logo" ? "logo" : "banner";
      url = URL.createObjectURL(await res.blob());
      if (cancelled) {
        URL.revokeObjectURL(url);
        return;
      }
      setImgUrl(url);
      onImage(url);
      setSource(kind);
    })();
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version]);

  const upload = async (file: File) => {
    setBusy(true);
    try {
      let blob: Blob;
      try {
        blob = await shrinkBanner(file);
      } catch {
        toast.error(t("bannerUnreadable"));
        return;
      }
      const body = new FormData();
      body.append("file", blob, "banner.jpg");
      const res = await fetch(BANNER_ENDPOINT, { method: "PUT", body });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? t("bannerError"));
        return;
      }
      setVersion(Date.now());
      toast.success(t("bannerSaved"));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    try {
      const res = await fetch(BANNER_ENDPOINT, { method: "DELETE" });
      if (!res.ok) toast.error(t("bannerError"));
      else {
        setVersion(Date.now());
          toast.success(t("bannerRemoved"));
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3 rounded-xl border border-border bg-card p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-medium">{t("title")}</p>
          <p className="text-xs text-muted-foreground">{t("desc")}</p>
        </div>
        <Switch
          checked={on}
          disabled={readOnly}
          onCheckedChange={(v) => onChange({ ...def, showHeader: v })}
          aria-label={t("title")}
        />
      </div>

      {on && (
        <>
          <div className="space-y-1.5">
            <Label className="text-xs">{t("banner")}</Label>
            <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border p-3">
              <div className="flex h-20 w-56 items-center justify-center overflow-hidden rounded-md border border-dashed border-border bg-white">
                {imgUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={imgUrl} alt={t("banner")} className="max-h-20 max-w-56 object-contain" />
                ) : source === "loading" ? (
                  <Loader2 className="size-4 animate-spin text-muted-foreground" />
                ) : (
                  <span className="px-2 text-center text-xs text-muted-foreground">{t("noBanner")}</span>
                )}
              </div>
              {canEditBanner && (
                <div className="flex gap-2">
                  <Button variant="outline" size="sm" disabled={busy} onClick={() => fileRef.current?.click()}>
                    {busy && <Loader2 className="size-4 animate-spin" />}
                    {source === "banner" ? t("changeBanner") : t("uploadBanner")}
                  </Button>
                  {source === "banner" && (
                    <Button variant="ghost" size="sm" disabled={busy} onClick={remove}>
                      {t("removeBanner")}
                    </Button>
                  )}
                </div>
              )}
              <input
                ref={fileRef}
                type="file"
                accept="image/png,image/jpeg"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (f) void upload(f);
                }}
              />
            </div>
            <p className="text-xs text-muted-foreground">
              {source === "logo" ? t("usingLogo") : t("bannerHint")}
            </p>
          </div>

          <div className="space-y-1">
            <Label className="text-xs">
              {t("intro")}{" "}
              <span className="text-muted-foreground">
                ({(def.intro ?? "").length}/{LIMITS.intro})
              </span>
            </Label>
            <Textarea
              rows={2}
              value={def.intro ?? ""}
              maxLength={LIMITS.intro}
              disabled={readOnly}
              placeholder={t("introPlaceholder")}
              onChange={(e) => onChange({ ...def, intro: e.target.value })}
            />
            <p className="text-xs text-muted-foreground">{t("introHint")}</p>
          </div>
        </>
      )}
    </div>
  );
}
