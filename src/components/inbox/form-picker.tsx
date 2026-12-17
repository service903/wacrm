'use client';

import { useEffect, useState } from 'react';
import { ClipboardList, ExternalLink, Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  FLOW_CTA_MAX_LENGTH,
  INTERACTIVE_LIMITS,
} from '@/lib/whatsapp/meta-api';
import {
  validateInteractivePayload,
  type InteractiveFlowPayload,
} from '@/lib/whatsapp/interactive';
import { confirmSend } from '@/components/send-preview/confirm-send-dialog';
import { fillFormText } from '@/lib/forms/placeholders';
import { cn } from '@/lib/utils';

interface FormSummary {
  id: string;
  name: string;
  status: string;
  /** Saved on the CRM form; prefilled when the form is picked. */
  message?: string | null;
  button?: string | null;
}

/**
 * "Send form" - pick a WhatsApp Flow (designed in WhatsApp Manager >
 * Flows), write the message around it, and send. Like every interactive
 * message this needs the 24-hour window; outside it, a template with a
 * form button does the job.
 */
export function FormPicker({
  open,
  onOpenChange,
  onSend,
  customerName,
  customerPhone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSend: (payload: InteractiveFlowPayload) => void;
  customerName?: string | null;
  customerPhone?: string | null;
}) {
  // The content mounts fresh on every open, so its state starts clean.
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open && (
        <FormPickerContent
          onOpenChange={onOpenChange}
          onSend={onSend}
          customerName={customerName ?? null}
          customerPhone={customerPhone ?? null}
        />
      )}
    </Dialog>
  );
}

function FormPickerContent({
  onOpenChange,
  onSend,
  customerName,
  customerPhone,
}: {
  onOpenChange: (open: boolean) => void;
  onSend: (payload: InteractiveFlowPayload) => void;
  customerName: string | null;
  customerPhone: string | null;
}) {
  const t = useTranslations('WhatsAppForms');
  const [forms, setForms] = useState<FormSummary[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selected, setSelected] = useState<FormSummary | null>(null);
  const [body, setBody] = useState(() => t('defaultBody'));
  const [cta, setCta] = useState(() => t('defaultCta'));

  useEffect(() => {
    let cancelled = false;
    fetch('/api/whatsapp/forms', { cache: 'no-store' })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (!res.ok) {
          setLoadError(data.error ?? t('loadError'));
          setForms([]);
          return;
        }
        setForms(Array.isArray(data.forms) ? data.forms : []);
      })
      .catch(() => {
        if (!cancelled) {
          setLoadError(t('loadError'));
          setForms([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [t]);

  const send = () => {
    if (!selected) return;
    const payload: InteractiveFlowPayload = {
      kind: 'flow',
      body: body.trim(),
      flow_id: selected.id,
      flow_name: selected.name,
      cta: cta.trim(),
      mode: selected.status === 'DRAFT' ? 'draft' : 'published',
    };
    const result = validateInteractivePayload(payload);
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    void confirmSend({
      title: selected.name,
      recipient: { name: customerName || null, whatsapp: customerPhone || null, email: null },
      parts: [{ channel: 'whatsapp', kind: 'buttons', text: payload.body, buttons: [payload.cta] }],
      notes: [],
    }).then((ok) => {
      if (!ok) return;
      onSend(payload);
      onOpenChange(false);
    });
  };

  return (
    <DialogContent className="sm:max-w-lg">
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2">
          <ClipboardList className="text-primary h-4 w-4" />
          {t('title')}
        </DialogTitle>
        <DialogDescription>{t('description')}</DialogDescription>
      </DialogHeader>

      {forms === null ? (
        <div className="flex justify-center py-8">
          <Loader2 className="text-primary h-5 w-5 animate-spin" />
        </div>
      ) : forms.length === 0 ? (
        <div className="border-border bg-background/50 space-y-2 rounded-md border p-4 text-sm">
          <p className="text-foreground">{loadError ?? t('noForms')}</p>
          <p className="text-muted-foreground text-xs">{t('howToCreate')}</p>
          <a
            href="https://business.facebook.com/wa/manage/flows/"
            target="_blank"
            rel="noopener noreferrer"
            className="text-primary inline-flex items-center gap-1 text-xs underline-offset-2 hover:underline"
          >
            {t('openWhatsAppManager')}
            <ExternalLink className="h-3 w-3" />
          </a>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="max-h-56 space-y-1.5 overflow-y-auto">
            {forms.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => {
                  setSelected(f);
                  // {{name}}, {{form}} ... filled for this chat; still editable.
                  setBody(
                    f.message
                      ? fillFormText(f.message, { contactName: customerName, formName: f.name })
                      : t('defaultBody')
                  );
                  setCta(f.button || t('defaultCta'));
                }}
                className={cn(
                  'flex w-full items-center justify-between gap-2 rounded-md border p-2.5 text-left text-sm transition-colors',
                  selected?.id === f.id
                    ? 'border-primary bg-primary/10'
                    : 'border-border hover:border-primary/40'
                )}
              >
                <span className="text-foreground min-w-0 truncate font-medium">
                  {f.name}
                </span>
                {f.status !== 'PUBLISHED' && (
                  <span className="shrink-0 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 uppercase dark:text-amber-300">
                    {f.status === 'DRAFT' ? t('draftBadge') : f.status}
                  </span>
                )}
              </button>
            ))}
          </div>

          {selected && (
            <div className="space-y-3">
              {selected.status === 'DRAFT' && (
                <p className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
                  {t('draftHint')}
                </p>
              )}
              <div className="space-y-1">
                <Label className="text-xs">{t('bodyLabel')}</Label>
                <Textarea
                  value={body}
                  maxLength={INTERACTIVE_LIMITS.bodyMaxLength}
                  onChange={(e) => setBody(e.target.value)}
                  rows={3}
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">
                  {t('ctaLabel')}{' '}
                  <span className="text-muted-foreground">
                    ({cta.length}/{FLOW_CTA_MAX_LENGTH})
                  </span>
                </Label>
                <Input
                  value={cta}
                  maxLength={FLOW_CTA_MAX_LENGTH}
                  onChange={(e) => setCta(e.target.value)}
                />
              </div>
              <p className="text-muted-foreground text-xs">{t('windowHint')}</p>
            </div>
          )}
        </div>
      )}

      <DialogFooter>
        <Button variant="outline" onClick={() => onOpenChange(false)}>
          {t('cancel')}
        </Button>
        <Button
          onClick={send}
          disabled={!selected || !body.trim() || !cta.trim()}
        >
          {t('send')}
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}
