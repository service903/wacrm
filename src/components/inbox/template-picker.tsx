"use client";

import { useEffect, useMemo, useState } from "react";
import { NoSearchResults, SearchInput } from "@/components/ui/search-input";
import { filterBySearch } from "@/lib/search/match";
import { createClient } from "@/lib/supabase/client";
import type { Contact, MessageTemplate } from "@/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import {
  ArrowLeft,
  ChevronRight,
  LayoutTemplate,
  Loader2,
} from "lucide-react";
import {
  extractTemplateVariables,
  extractVariableIndices,
} from "@/lib/whatsapp/template-validators";
import { suggestVariableMappings } from "@/lib/whatsapp/template-variable-defaults";
import { HeaderMediaUpload, mediaFileLabel } from "@/components/templates/header-media-upload";
import type { MediaHeaderKind } from "@/lib/whatsapp/media-header-types";

function mediaHeaderKind(template: MessageTemplate | null): MediaHeaderKind | null {
  const v = template?.header_type;
  return v === "image" || v === "video" || v === "document" ? v : null;
}
import { useTranslations } from "next-intl";
import { CarouselStrip } from "@/components/templates/carousel-strip";
import { confirmSend } from "@/components/send-preview/confirm-send-dialog";
import type { SendPreview } from "@/lib/send-preview/types";

export interface TemplateSendValues {
  body: string[];
  headerText?: string;
  buttonParams?: Record<number, string>;
  /** A new header file (IMAGE/VIDEO/DOCUMENT) to send instead of the saved one. */
  headerMediaUrl?: string;
}

interface TemplatePickerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSelect: (template: MessageTemplate, values: TemplateSendValues) => void;
  /** The recipient, used to pre-fill obvious variables (e.g. their name). */
  contact?: Pick<Contact, "name" | "email" | "phone"> | null;
}

function renderBodyPreview(body: string, params: string[]): string {
  const keys = extractTemplateVariables(body);
  return body.replace(/\{\{([A-Za-z0-9_]+)\}\}/g, (match, key: string) => {
    const value = params[keys.indexOf(key)];
    return value && value.trim().length > 0 ? value : match;
  });
}

/** The "Check before sending" preview of a template with its values filled in. */
function templatePreview(
  template: MessageTemplate,
  values: TemplateSendValues,
  contact: TemplatePickerProps["contact"],
  mediaNote: (type: string) => string,
): SendPreview {
  const notes: string[] = [];
  let header: string | undefined;
  if (template.header_type === "text" && template.header_content) {
    header = template.header_content.replace(/\{\{[A-Za-z0-9_]+\}\}/, (m) => values.headerText || m);
  } else if (template.header_type && template.header_type !== "text") {
    notes.push(mediaNote(template.header_type));
  }
  return {
    title: template.name,
    recipient: { name: contact?.name ?? null, whatsapp: contact?.phone ?? null, email: null },
    parts: [
      {
        channel: "whatsapp",
        kind: "template",
        header,
        text: renderBodyPreview(template.body_text, values.body),
        buttons: (template.buttons ?? []).map((b) => b.text).filter(Boolean),
      },
    ],
    notes,
  };
}

interface UrlButtonSlot {
  index: number;
  text: string;
  url: string;
}

/**
 * Templates may need values for: body variables, a text-header
 * variable, and per-URL-button suffixes. Collect them all so the
 * send-message path doesn't 400 on missing parameters.
 */
function collectVariableSlots(template: MessageTemplate): {
  bodyVars: string[];
  headerVar: string | null;
  urlButtonSlots: UrlButtonSlot[];
} {
  // Positional ({{1}}) or named ({{customer_name}}) - see
  // extractTemplateVariables. Missing a named variable here means the
  // send goes out with no parameters and Meta rejects it (#132000).
  const bodyVars = extractTemplateVariables(template.body_text);
  const headerVar =
    template.header_type === "text" && template.header_content
      ? (extractTemplateVariables(template.header_content)[0] ?? null)
      : null;
  const urlButtonSlots: UrlButtonSlot[] = [];
  (template.buttons ?? []).forEach((b, i) => {
    if (b.type === "URL" && extractVariableIndices(b.url).length > 0) {
      urlButtonSlots.push({ index: i, text: b.text, url: b.url });
    }
  });
  return { bodyVars, headerVar, urlButtonSlots };
}

export function TemplatePicker({
  open,
  onOpenChange,
  onSelect,
  contact,
}: TemplatePickerProps) {
  const t = useTranslations("Inbox.templatePicker");
  const tc = useTranslations("SendCheck");

  /** Sends only after "Check before sending" is confirmed. */
  async function checkThenSend(template: MessageTemplate, values: TemplateSendValues) {
    const ok = await confirmSend(templatePreview(template, values, contact, (type) => tc("mediaHeader", { type })));
    if (!ok) return;
    onSelect(template, values);
    handleOpenChange(false);
  }

  const [templates, setTemplates] = useState<MessageTemplate[]>([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<MessageTemplate | null>(null);
  const [search, setSearch] = useState("");
  const visibleTemplates = useMemo(
    () =>
      filterBySearch(templates, search, (tpl) => [
        tpl.name,
        tpl.body_text,
        tpl.category,
        tpl.language,
      ]),
    [templates, search],
  );
  const [params, setParams] = useState<string[]>([]);
  const [headerText, setHeaderText] = useState<string>("");
  const [headerMediaUrl, setHeaderMediaUrl] = useState<string>("");
  const [buttonParams, setButtonParams] = useState<Record<number, string>>({});

  useEffect(() => {
    if (!open) return;

    let cancelled = false;
    (async () => {
      setLoading(true);
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();

      if (!user) {
        if (!cancelled) {
          setTemplates([]);
          setLoading(false);
        }
        return;
      }

      // Scope by RLS (message_templates_select > is_account_member), NOT by
      // user_id. Templates are account-owned, so filtering on the caller's
      // user_id hid templates that a teammate created - leaving them unable
      // to send approved templates in a shared account.
      const { data, error } = await supabase
        .from("message_templates")
        .select("*")
        .eq("status", "APPROVED")
        .order("created_at", { ascending: false });

      if (cancelled) return;
      if (error) {
        console.error("Failed to fetch templates:", error);
        setTemplates([]);
      } else {
        setTemplates((data as MessageTemplate[]) ?? []);
      }
      setLoading(false);
    })();

    return () => {
      cancelled = true;
    };
  }, [open]);

  function resetSelection() {
    setSelected(null);
    setParams([]);
    setHeaderText("");
    setHeaderMediaUrl("");
    setButtonParams({});
  }

  function handleOpenChange(next: boolean) {
    if (!next) {
      resetSelection();
      setSearch("");
    }
    onOpenChange(next);
  }

  function pickTemplate(template: MessageTemplate) {
    const slots = collectVariableSlots(template);
    const noInputsNeeded =
      slots.bodyVars.length === 0 &&
      slots.headerVar === null &&
      slots.urlButtonSlots.length === 0 &&
      // A media header shows the form, so the file can be changed.
      mediaHeaderKind(template) === null;
    if (noInputsNeeded) {
      void checkThenSend(template, { body: [] });
      return;
    }
    setSelected(template);
    // Pre-fill variables whose Meta sample is clearly the contact's
    // name / email / phone (e.g. "Contact Name"); still editable.
    const suggested = suggestVariableMappings(
      slots.bodyVars,
      template.sample_values?.body,
      template.body_text,
    );
    setParams(
      slots.bodyVars.map((v) => {
        const field = suggested[v]?.value;
        return (field && contact?.[field]?.trim()) || "";
      }),
    );
    setHeaderText("");
    setHeaderMediaUrl("");
    setButtonParams({});
  }

  function confirm() {
    if (!selected) return;
    const values: TemplateSendValues = { body: params };
    if (headerText.trim()) values.headerText = headerText.trim();
    if (headerMediaUrl.trim()) values.headerMediaUrl = headerMediaUrl.trim();
    if (Object.keys(buttonParams).length > 0) {
      values.buttonParams = Object.fromEntries(
        Object.entries(buttonParams).map(([k, v]) => [Number(k), v.trim()]),
      );
    }
    void checkThenSend(selected, values);
  }

  const slots = useMemo(
    () => (selected ? collectVariableSlots(selected) : null),
    [selected],
  );
  const canConfirm =
    !!selected &&
    !!slots &&
    slots.bodyVars.every((_, i) => (params[i] ?? "").trim().length > 0) &&
    (slots.headerVar === null || headerText.trim().length > 0) &&
    (mediaHeaderKind(selected) === null ||
      !!headerMediaUrl.trim() ||
      !!selected.header_media_url) &&
    slots.urlButtonSlots.every(
      (s) => (buttonParams[s.index] ?? "").trim().length > 0,
    );

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="border-border bg-popover sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-popover-foreground">
            <LayoutTemplate className="h-4 w-4 text-primary" />
            {selected ? selected.name : t("sendTemplate")}
          </DialogTitle>
          <DialogDescription className="text-muted-foreground">
            {selected
              ? t("fillPlaceholders")
              : t("pickTemplate")}
          </DialogDescription>
        </DialogHeader>

        {!selected ? (
          <>
          {!loading && templates.length > 0 && (
            <SearchInput
              value={search}
              onChange={setSearch}
              placeholder={t("searchPlaceholder")}
              className="max-w-none"
              autoFocus
            />
          )}
          <div className="max-h-[60vh] space-y-2 overflow-y-auto">
            {loading ? (
              <div className="flex items-center justify-center py-8">
                <Loader2 className="h-5 w-5 animate-spin text-primary" />
              </div>
            ) : templates.length === 0 ? (
              <div className="rounded-md border border-border bg-background/50 p-6 text-center">
                <p className="text-sm text-popover-foreground">{t("noApprovedTemplates")}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {t("noApprovedTemplatesHint")}
                </p>
              </div>
            ) : visibleTemplates.length === 0 ? (
              <NoSearchResults query={search} />
            ) : (
              visibleTemplates.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => pickTemplate(t)}
                  className="w-full rounded-md border border-border bg-background/50 p-3 text-left transition-colors hover:border-primary/40 hover:bg-popover"
                >
                  <div className="flex items-start gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="min-w-0 max-w-full truncate text-sm font-medium text-popover-foreground">
                          {t.name}
                        </p>
                        <Badge className="border border-primary/30 bg-primary/20 text-[10px] text-primary">
                          {t.category}
                        </Badge>
                        {t.language && (
                          <span className="text-[10px] uppercase text-muted-foreground">
                            {t.language}
                          </span>
                        )}
                      </div>
                      <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">
                        {t.body_text}
                      </p>
                    </div>
                    <ChevronRight className="h-4 w-4 flex-shrink-0 text-muted-foreground" />
                  </div>
                </button>
              ))
            )}
          </div>
          </>
        ) : (
          <div className="space-y-3">
            <div className="rounded-md border border-border bg-background/50 p-3">
              <p className="mb-1 text-xs text-muted-foreground">{t("preview")}</p>
              <p className="whitespace-pre-wrap text-sm text-popover-foreground">
                {renderBodyPreview(selected.body_text, params)}
              </p>
              {selected.footer_text && (
                <p className="mt-2 text-xs italic text-muted-foreground">
                  {selected.footer_text}
                </p>
              )}
              {selected.carousel_cards?.length ? <CarouselStrip cards={selected.carousel_cards} /> : null}
            </div>
            {(() => {
              const kind = mediaHeaderKind(selected);
              if (!kind) return null;
              const fileUrl = headerMediaUrl.trim() || selected.header_media_url || "";
              return (
                <div className="space-y-1.5 rounded-md border border-border bg-background/50 p-3">
                  <Label className="text-xs text-popover-foreground">{t("headerFile")}</Label>
                  {fileUrl ? (
                    <p className="truncate text-sm text-popover-foreground">
                      {t("currentFile", { name: mediaFileLabel(fileUrl) })}
                    </p>
                  ) : (
                    <p className="text-xs text-amber-500">{t("noHeaderFile")}</p>
                  )}
                  <HeaderMediaUpload
                    kind={kind}
                    label={t("changeFile")}
                    onUploaded={(url) => setHeaderMediaUrl(url)}
                  />
                  <p className="text-[11px] text-muted-foreground">{t("headerFileHint")}</p>
                </div>
              );
            })()}
            {slots?.headerVar && (
              <div className="space-y-1">
                <Label className="text-xs text-popover-foreground">
                  {t("headerVarLabel", { var: `{{${slots.headerVar}}}` })}
                </Label>
                <Input
                  value={headerText}
                  onChange={(e) => setHeaderText(e.target.value)}
                  placeholder={t("headerValuePlaceholder")}
                  className="border-border bg-muted text-foreground placeholder:text-muted-foreground"
                />
              </div>
            )}
            {slots?.bodyVars.map((v, i) => (
              <div key={v} className="space-y-1">
                <Label className="text-xs text-popover-foreground">{t("bodyVarLabel", { var: `{{${v}}}` })}</Label>
                <Input
                  value={params[i] ?? ""}
                  onChange={(e) => {
                    const next = [...params];
                    next[i] = e.target.value;
                    setParams(next);
                  }}
                  placeholder={t("bodyValuePlaceholder", { val: `{{${v}}}` })}
                  className="border-border bg-muted text-foreground placeholder:text-muted-foreground"
                />
              </div>
            ))}
            {slots?.urlButtonSlots.map((slot) => (
              <div key={slot.index} className="space-y-1">
                <Label className="text-xs text-popover-foreground">
                  {t("urlButtonVarLabel", { text: slot.text, var: "{{1}}" })}
                </Label>
                <Input
                  value={buttonParams[slot.index] ?? ""}
                  onChange={(e) =>
                    setButtonParams((prev) => ({
                      ...prev,
                      [slot.index]: e.target.value,
                    }))
                  }
                  placeholder={t("urlSuffixValuePlaceholder")}
                  className="border-border bg-muted text-foreground placeholder:text-muted-foreground"
                />
                <p className="text-[10px] text-muted-foreground break-all">
                  {t("finalUrl", { url: slot.url.replace(/\{\{1\}\}/g, buttonParams[slot.index] || "{{1}}") })}
                </p>
              </div>
            ))}
          </div>
        )}

        <DialogFooter className="gap-2">
          {selected ? (
            <>
              <Button
                variant="outline"
                onClick={resetSelection}
                className="border-border text-popover-foreground hover:bg-muted"
              >
                <ArrowLeft className="h-4 w-4" />
                {t("back")}
              </Button>
              <Button
                disabled={!canConfirm}
                onClick={confirm}
                className="bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
              >
                {t("send")}
              </Button>
            </>
          ) : (
            <Button
              variant="outline"
              onClick={() => handleOpenChange(false)}
              className="border-border text-popover-foreground hover:bg-muted"
            >
              {t("cancel")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
