'use client';

import { useEffect, useState } from 'react';
import { countAudience, resolveAudienceContacts, type AudienceConfig } from '@/lib/broadcast-audience';
import { estimateBroadcastCost, formatRupees, type CostEstimate } from '@/lib/broadcast-cost';
import { CostEstimateCard } from '@/components/broadcasts/cost-estimate';
import { createClient } from '@/lib/supabase/client';
import { MessageTemplate } from '@/types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { ArrowLeft, Send, Loader2, Users, Save } from 'lucide-react';
import { useTranslations } from 'next-intl';

interface Step4Props {
  name: string;
  onNameChange: (name: string) => void;
  template: MessageTemplate;
  audience: AudienceConfig;
  /** No argument sends now; an ISO time schedules it. */
  onSend: (scheduledAt?: string) => void;
  onSaveDraft?: () => void;
  onBack: () => void;
  isProcessing: boolean;
  progress: number;
}

export function Step4ScheduleSend({
  name,
  onNameChange,
  template,
  audience,
  onSend,
  onSaveDraft,
  onBack,
  isProcessing,
  progress,
}: Step4Props) {
  const t = useTranslations('Broadcasts.wizard');
  const [showConfirm, setShowConfirm] = useState(false);
  const [later, setLater] = useState(false);
  // The picker's value, in this device's own time.
  const [sendAt, setSendAt] = useState('');
  const [timeError, setTimeError] = useState(false);
  const scheduledDate = later && sendAt ? new Date(sendAt) : null;

  // The job runs every five minutes, so anything sooner is "now".
  const isTooSoon = () => !scheduledDate || scheduledDate.getTime() < Date.now() + 5 * 60 * 1000;
  const [estimatedReach, setEstimatedReach] = useState<number>(0);
  const [loadingReach, setLoadingReach] = useState(true);

  useEffect(() => {
    async function calculateReach() {
      setLoadingReach(true);
      try {
        setEstimatedReach((await countAudience(createClient(), audience)) ?? 0);
      } catch {
        setEstimatedReach(0);
      } finally {
        setLoadingReach(false);
      }
    }

    calculateReach();
  }, [audience]);

  const [estimate, setEstimate] = useState<CostEstimate | null>(null);
  const [loadingCost, setLoadingCost] = useState(true);

  useEffect(() => {
    let cancelled = false;
    async function calculateCost() {
      setLoadingCost(true);
      try {
        // CSV rows are priced from the file itself; everything else from
        // the same contact list the send will use.
        const phones =
          audience.type === 'csv'
            ? (audience.csvContacts ?? []).map((row) => row.phone)
            : (await resolveAudienceContacts(createClient(), audience, async () => [])).map((c) => c.phone);
        if (!cancelled) setEstimate(estimateBroadcastCost(phones, template.category));
      } catch {
        if (!cancelled) setEstimate(null);
      } finally {
        if (!cancelled) setLoadingCost(false);
      }
    }

    calculateCost();
    return () => {
      cancelled = true;
    };
  }, [audience, template.category]);

  const audienceLabel =
    audience.type === 'all'
      ? t('scheduleSend.audienceAll')
      : audience.type === 'tags'
        ? t('scheduleSend.audienceTags')
        : audience.type === 'csv'
          ? t('scheduleSend.audienceCsv')
          : audience.type === 'contacts'
            ? t('scheduleSend.audienceSelected')
            : t('scheduleSend.audienceField');

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-foreground">{t('scheduleSend.title')}</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {t('scheduleSend.subtitle')}
        </p>
      </div>

      {/* Broadcast Name */}
      <div>
        <label className="mb-1.5 block text-sm font-medium text-foreground">{t('scheduleSend.broadcastName')}</label>
        <Input
          value={name}
          onChange={(e) => onNameChange(e.target.value)}
          placeholder={t('scheduleSend.broadcastNamePlaceholder')}
          className="border-border bg-muted text-foreground placeholder:text-muted-foreground"
        />
      </div>

      {/* Summary Card */}
      <div className="rounded-xl border border-border bg-card/50 p-4 space-y-3">
        <p className="text-sm font-medium text-foreground">{t('scheduleSend.summary')}</p>
        <div className="grid grid-cols-2 gap-3 text-sm">
          <div>
            <p className="text-xs text-muted-foreground">{t('scheduleSend.template')}</p>
            <p className="text-foreground [overflow-wrap:anywhere]">{template.name}</p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">{t('scheduleSend.audience')}</p>
            <p className="text-foreground">{audienceLabel}</p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">{t('scheduleSend.estimatedReach')}</p>
            <div className="flex items-center gap-1.5">
              {loadingReach ? (
                <Loader2 className="h-3 w-3 animate-spin text-primary" />
              ) : (
                <>
                  <Users className="h-3.5 w-3.5 text-primary" />
                  <p className="font-medium text-foreground">{estimatedReach.toLocaleString()}</p>
                </>
              )}
            </div>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">{t('scheduleSend.language')}</p>
            <p className="text-foreground">{template.language ?? 'en_US'}</p>
          </div>
        </div>
      </div>

      <CostEstimateCard estimate={estimate} loading={loadingCost} />

      <div className="space-y-2">
        <div className="flex gap-2">
          {[false, true].map((value) => (
            <Button
              key={String(value)}
              type="button"
              variant={later === value ? 'default' : 'outline'}
              aria-pressed={later === value}
              onClick={() => {
                setLater(value);
                setTimeError(false);
              }}
              disabled={isProcessing}
            >
              {value ? t('scheduleSend.sendLater') : t('scheduleSend.whenNow')}
            </Button>
          ))}
        </div>
        {later && (
          <>
            <Input
              type="datetime-local"
              aria-label={t('scheduleSend.sendAt')}
              value={sendAt}
              onChange={(e) => {
                setSendAt(e.target.value);
                setTimeError(false);
              }}
              className="w-full border-border bg-muted text-foreground sm:w-64"
            />
            <p className={`text-xs ${timeError ? 'text-red-400' : 'text-muted-foreground'}`}>
              {timeError ? t('scheduleSend.tooSoon') : t('scheduleSend.laterHint')}
            </p>
          </>
        )}
      </div>

      {/* Processing overlay */}
      {isProcessing && (
        <div className="rounded-xl border border-primary/20 bg-primary/5 p-4">
          <div className="mb-2 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Loader2 className="h-4 w-4 animate-spin text-primary" />
              <p className="text-sm font-medium text-foreground">{t('scheduleSend.sending')}</p>
            </div>
            <span className="text-xs font-medium text-primary">{progress}%</span>
          </div>
          <div className="h-1.5 w-full rounded-full bg-muted">
            <div
              className="h-1.5 rounded-full bg-primary transition-all duration-300"
              style={{ width: `${progress}%` }}
            />
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
        <Button
          variant="outline"
          onClick={onBack}
          disabled={isProcessing}
          className="border-border text-muted-foreground"
        >
          <ArrowLeft className="h-4 w-4" />
          {t('back')}
        </Button>

        <div className="flex items-center gap-2">
          {onSaveDraft && (
            <Button
              variant="outline"
              onClick={onSaveDraft}
              disabled={!name.trim() || isProcessing}
              className="border-border text-muted-foreground hover:bg-muted disabled:opacity-50"
            >
              <Save className="h-4 w-4" />
              {t('scheduleSend.saveDraft')}
            </Button>
          )}

          <Dialog
            open={showConfirm}
            onOpenChange={(open) => {
              if (open && later && isTooSoon()) {
                setTimeError(true);
                return;
              }
              setShowConfirm(open);
            }}
          >
          <DialogTrigger
            render={
              <Button
                disabled={!name.trim() || isProcessing}
                className="bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
              />
            }
          >
            <Send className="h-4 w-4" />
            {later ? t('scheduleSend.schedule') : t('scheduleSend.sendNow')}
          </DialogTrigger>
          <DialogContent className="border-border bg-popover sm:max-w-md">
            <DialogHeader>
              <DialogTitle className="text-popover-foreground">{t('scheduleSend.confirmTitle')}</DialogTitle>
              <DialogDescription className="text-muted-foreground">
                {scheduledDate && (
                  <span className="mb-2 block font-medium text-popover-foreground">
                    {t('scheduleSend.scheduledFor', { when: scheduledDate.toLocaleString() })}
                  </span>
                )}
                {t.rich('scheduleSend.confirmDesc', {
                  count: estimatedReach,
                  template: template.name,
                  b: (chunks) => (
                    <span className="font-medium text-popover-foreground">{chunks}</span>
                  ),
                })}
                {estimate && estimate.count > 0 && (
                  <span className="mt-2 block">
                    {t.rich('cost.confirmCost', {
                      amount: formatRupees(estimate.total),
                      b: (chunks) => (
                        <span className="font-medium text-popover-foreground">{chunks}</span>
                      ),
                    })}
                  </span>
                )}
              </DialogDescription>
            </DialogHeader>
            {/* Check before sending: the message as customers will see it. */}
            <div className="space-y-2 rounded-lg border border-border bg-muted/40 p-3">
              {template.header_type === 'text' && template.header_content && (
                <p className="text-sm font-semibold text-foreground">{template.header_content}</p>
              )}
              <p className="max-h-60 overflow-y-auto whitespace-pre-wrap break-words text-sm text-foreground">{template.body_text}</p>
              {(template.buttons ?? []).length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {(template.buttons ?? []).map((b, i) => (
                    <span key={i} className="rounded-full border border-border bg-background px-3 py-1 text-xs font-medium text-primary">
                      {b.text}
                    </span>
                  ))}
                </div>
              )}
              <p className="text-xs text-muted-foreground">{t('scheduleSend.previewNote')}</p>
            </div>
            <DialogFooter>
              <Button
                variant="outline"
                onClick={() => setShowConfirm(false)}
                className="border-border text-muted-foreground"
              >
                {t('cancel')}
              </Button>
              <Button
                onClick={() => {
                  setShowConfirm(false);
                  // Checked again: the dialog may have sat open.
                  if (later && isTooSoon()) {
                    setTimeError(true);
                    return;
                  }
                  onSend(scheduledDate?.toISOString());
                }}
                className="bg-primary text-primary-foreground hover:bg-primary/90"
              >
                <Send className="h-4 w-4" />
                {later ? t('scheduleSend.schedule') : t('scheduleSend.sendNow')}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        </div>
      </div>
    </div>
  );
}
