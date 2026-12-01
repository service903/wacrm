'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { CheckCircle2, Loader2, MessageCircle, XCircle } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { isFacebookOrigin, parseSignupMessage } from '@/lib/whatsapp/embedded-signup-message';

/**
 * "Connect WhatsApp" - Meta Embedded Signup for Tech Providers.
 *
 * The customer logs into their own Facebook in Meta's popup, picks or
 * creates their business and WhatsApp account, and verifies a number.
 * Meta hands this page a one-time code (FB.login callback) and the
 * WABA / phone number ids (postMessage); the server swaps the code for
 * the customer's token and connects the number. Hidden unless the
 * deployment has the Embedded Signup env vars set.
 */

type SignupSettings = {
  enabled: boolean;
  appId?: string;
  configId?: string;
  graphVersion?: string;
};

type FbLoginResponse = { authResponse?: { code?: string } | null; status?: string };
type FbSdk = {
  init: (opts: Record<string, unknown>) => void;
  login: (cb: (res: FbLoginResponse) => void, opts: Record<string, unknown>) => void;
};
declare global {
  interface Window {
    FB?: FbSdk;
    fbAsyncInit?: () => void;
  }
}

const SDK_ID = 'facebook-jssdk';
const SDK_SRC = 'https://connect.facebook.net/en_US/sdk.js';
// The ids usually arrive (postMessage) just before the code (callback),
// but not always - give the slower one a few seconds.
const IDS_WAIT_MS = 8000;

export function loadSdk(appId: string, version: string): Promise<FbSdk> {
  return new Promise((resolve, reject) => {
    const init = () => {
      if (!window.FB) return reject(new Error('sdk'));
      window.FB.init({ appId, autoLogAppEvents: true, xfbml: false, version });
      resolve(window.FB);
    };
    if (window.FB) return init();
    window.fbAsyncInit = init;
    if (!document.getElementById(SDK_ID)) {
      const s = document.createElement('script');
      s.id = SDK_ID;
      s.src = SDK_SRC;
      s.async = true;
      s.defer = true;
      s.crossOrigin = 'anonymous';
      s.onerror = () => reject(new Error('sdk'));
      document.body.appendChild(s);
    }
  });
}

type Phase = 'idle' | 'popup' | 'saving' | 'done';

export function ConnectWhatsAppCard({
  isConnected,
  onConnected,
}: {
  isConnected: boolean;
  onConnected: () => void | Promise<void>;
}) {
  const t = useTranslations('Settings.whatsapp.connect');
  const [settings, setSettings] = useState<SignupSettings | null>(null);
  const [pin, setPin] = useState('');
  const [phase, setPhase] = useState<Phase>('idle');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const sdkRef = useRef<FbSdk | null>(null);
  const idsRef = useRef<{ phoneNumberId: string; wabaId: string } | null>(null);
  const pinRef = useRef('');

  useEffect(() => {
    let cancelled = false;
    fetch('/api/whatsapp/embedded-signup')
      .then((r) => (r.ok ? r.json() : { enabled: false }))
      .then((s: SignupSettings) => {
        if (!cancelled) setSettings(s);
      })
      .catch(() => {
        if (!cancelled) setSettings({ enabled: false });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Start loading Meta's SDK as soon as we know the button is enabled,
  // so the popup opens straight from the click (popup blockers only
  // allow window.open inside the user's click).
  useEffect(() => {
    if (!settings?.enabled || !settings.appId) return;
    loadSdk(settings.appId, settings.graphVersion ?? 'v21.0')
      .then((fb) => {
        sdkRef.current = fb;
      })
      .catch(() => setError(t('sdkFailed')));
  }, [settings, t]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!isFacebookOrigin(event.origin)) return;
      const msg = parseSignupMessage(event.data);
      if (!msg) return;
      if (msg.kind === 'finish') {
        idsRef.current = { phoneNumberId: msg.phoneNumberId, wabaId: msg.wabaId };
      } else if (msg.kind === 'finish_business_app') {
        setPhase('idle');
        setError(t('businessAppNotSupported'));
      } else if (msg.kind === 'cancel') {
        setPhase('idle');
        setNotice(t('cancelled'));
      } else {
        setPhase('idle');
        setError(msg.message ? t('metaError', { message: msg.message }) : t('genericError'));
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [t]);

  const finish = useCallback(
    async (code: string) => {
      setPhase('saving');
      const started = Date.now();
      while (!idsRef.current && Date.now() - started < IDS_WAIT_MS) {
        await new Promise((r) => setTimeout(r, 250));
      }
      const ids = idsRef.current;
      if (!ids) {
        setPhase('idle');
        setError(t('noIds'));
        return;
      }
      try {
        const res = await fetch('/api/whatsapp/embedded-signup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            code,
            phone_number_id: ids.phoneNumberId,
            waba_id: ids.wabaId,
            pin: pinRef.current,
          }),
        });
        const json = (await res.json().catch(() => ({}))) as {
          success?: boolean;
          saved?: boolean;
          error?: string;
        };
        if (res.ok && json.success) {
          setPhase('done');
          setPin('');
          toast.success(t('success'));
          await onConnected();
          return;
        }
        setPhase('idle');
        setError(json.error || t('genericError'));
        // Saved but not registered (e.g. wrong PIN): show the stored state.
        if (json.saved) await onConnected();
      } catch {
        setPhase('idle');
        setError(t('genericError'));
      }
    },
    [onConnected, t],
  );

  function launch() {
    setError(null);
    setNotice(null);
    if (!/^\d{6}$/.test(pin)) {
      setError(t('pinInvalid'));
      return;
    }
    const fb = sdkRef.current;
    if (!fb || !settings?.configId) {
      setError(t('sdkLoading'));
      return;
    }
    pinRef.current = pin;
    idsRef.current = null;
    setPhase('popup');
    // FB.login wants a plain (non-async) callback.
    fb.login(
      (response) => {
        const code = response?.authResponse?.code;
        if (code) {
          void finish(code);
        } else {
          setPhase((p) => (p === 'popup' ? 'idle' : p));
        }
      },
      {
        config_id: settings.configId,
        response_type: 'code',
        override_default_response_type: true,
        extras: { setup: {} },
      },
    );
  }

  if (!settings?.enabled) return null;

  const busy = phase === 'popup' || phase === 'saving';

  return (
    <Card className="border-primary/40">
      <CardHeader>
        <CardTitle className="text-foreground flex items-center gap-2">
          <MessageCircle className="size-5 text-primary" />
          {t('title')}
        </CardTitle>
        <CardDescription className="text-muted-foreground">
          {isConnected ? t('descConnected') : t('desc')}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
          <li>{t('step1')}</li>
          <li>{t('step2')}</li>
          <li>{t('step3')}</li>
        </ol>

        <div className="space-y-2">
          <Label htmlFor="es-pin" className="text-muted-foreground">
            {t('pinLabel')}
          </Label>
          <Input
            id="es-pin"
            inputMode="numeric"
            autoComplete="off"
            maxLength={6}
            placeholder="••••••"
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
            disabled={busy}
            className="max-w-40 tracking-widest"
          />
          <p className="text-xs text-muted-foreground">{t('pinHelp')}</p>
        </div>

        {error && (
          <Alert className="bg-red-950/30 border-red-700/50">
            <XCircle className="size-4 text-red-400" />
            <AlertTitle className="text-red-200">{t('failedTitle')}</AlertTitle>
            <AlertDescription className="text-red-100/80 text-sm">{error}</AlertDescription>
          </Alert>
        )}
        {notice && !error && <p className="text-sm text-muted-foreground">{notice}</p>}
        {phase === 'done' && (
          <p className="flex items-center gap-2 text-sm text-emerald-400">
            <CheckCircle2 className="size-4" />
            {t('success')}
          </p>
        )}

        <Button onClick={launch} disabled={busy}>
          {busy ? <Loader2 className="size-4 animate-spin" /> : <MessageCircle className="size-4" />}
          {phase === 'popup' ? t('waiting') : phase === 'saving' ? t('saving') : t('button')}
        </Button>
        <p className="text-xs text-muted-foreground">{t('manualHint')}</p>
      </CardContent>
    </Card>
  );
}
