"use client";

import { useEffect, useState } from "react";
import { Copy, ExternalLink, Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";

/** The form's web link: copy it, open it or turn it off. */
export function WebLinkDialog({ form, onClose }: { form: { id: string; name: string }; onClose: () => void }) {
  const t = useTranslations("FormBuilder.webLink");
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/forms/${form.id}/web-link`, { method: "POST" })
      .then(async (r) => {
        const j = await r.json().catch(() => ({}));
        if (cancelled) return;
        if (r.ok) setUrl(`${window.location.origin}/f/${j.token}`);
        else setError(j.error ?? t("error"));
      })
      .catch(() => !cancelled && setError(t("error")));
    return () => {
      cancelled = true;
    };
  }, [form.id, t]);

  const turnOff = async () => {
    if (!window.confirm(t("offConfirm"))) return;
    const res = await fetch(`/api/forms/${form.id}/web-link`, { method: "DELETE" });
    if (!res.ok) {
      toast.error(t("error"));
      return;
    }
    toast.success(t("turnedOff"));
    onClose();
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>{t("hint")}</DialogDescription>
        </DialogHeader>
        {error ? (
          <p className="text-sm text-destructive">{error}</p>
        ) : !url ? (
          <Loader2 className="mx-auto size-5 animate-spin" />
        ) : (
          <div className="space-y-3">
            <Input readOnly value={url} onFocus={(e) => e.target.select()} aria-label={t("title")} />
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => void navigator.clipboard.writeText(url).then(() => toast.success(t("copied")))}>
                <Copy className="size-4" />
                {t("copy")}
              </Button>
              <Button variant="outline" onClick={() => window.open(url, "_blank", "noopener")}>
                <ExternalLink className="size-4" />
                {t("open")}
              </Button>
            </div>
          </div>
        )}
        <DialogFooter>
          <Button variant="ghost" className="text-destructive" onClick={() => void turnOff()} disabled={!url}>
            {t("off")}
          </Button>
          <Button variant="outline" onClick={onClose}>
            {t("close")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
