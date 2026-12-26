'use client';

import { useCallback, useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { inboxInviteText, inviteParams, inviteTemplatePayload } from '@/lib/platform/invite';

interface Setup {
  days: number | null;
  templateStatus: string | null;
}

/** Platform page: send a sign-up invite from your own Chatzi inbox. Operator-facing, English only. */
export function InboxInviteDialog({ email, onClose }: { email: string; onClose: () => void }) {
  const [setup, setSetup] = useState<Setup | null>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch(`/api/platform/invite-whatsapp?email=${encodeURIComponent(email)}`, { cache: 'no-store' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error(data.error ?? 'Could not load the invite.');
      return;
    }
    setSetup({ days: data.days, templateStatus: data.templateStatus });
    setName((v) => v || data.name);
    setPhone((v) => v || data.phone);
  }, [email]);

  useEffect(() => {
    void load();
  }, [load]);

  async function submitTemplate() {
    setBusy(true);
    try {
      const res = await fetch('/api/whatsapp/templates/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(inviteTemplatePayload()),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? 'Could not send the template.');
      toast.success('Template sent to Meta for approval.');
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not send the template.');
    } finally {
      setBusy(false);
    }
  }

  async function send() {
    setBusy(true);
    try {
      const res = await fetch('/api/platform/invite-whatsapp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, name, phone }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? 'Could not send the invite.');
      toast.success(data.sentAs === 'template' ? 'Invite sent as a template.' : 'Invite sent. It is in your inbox.');
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not send the invite.');
    } finally {
      setBusy(false);
    }
  }

  const preview = setup?.days
    ? inboxInviteText(inviteParams(name, setup.days, window.location.origin, email))
    : null;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Send invite from Chatzi inbox</DialogTitle>
          <DialogDescription>{email}</DialogDescription>
        </DialogHeader>

        {!setup ? (
          <Loader2 className="size-4 animate-spin text-muted-foreground" />
        ) : (
          <div className="space-y-3">
            <div className="space-y-1">
              <Label htmlFor="invite-name">Name</Label>
              <Input id="invite-name" value={name} maxLength={100} placeholder="Friend's name" onChange={(e) => setName(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="invite-phone">WhatsApp number</Label>
              <Input id="invite-phone" type="tel" value={phone} placeholder="+91 98765 43210" onChange={(e) => setPhone(e.target.value)} />
            </div>
            {preview ? (
              <p className="whitespace-pre-line rounded-lg bg-muted p-3 text-sm [overflow-wrap:anywhere]">{preview}</p>
            ) : (
              <p className="text-sm text-muted-foreground">Set the free trial days first, then send the invite.</p>
            )}
            {setup.templateStatus === 'APPROVED' ? (
              <p className="text-sm text-muted-foreground">The template is approved, so this reaches them at any time.</p>
            ) : setup.templateStatus && setup.templateStatus !== 'DRAFT' ? (
              <p className="text-sm text-muted-foreground">
                The template is {setup.templateStatus.toLowerCase()} at Meta. Until it is approved, this only reaches someone who messaged you in the last 24 hours.
              </p>
            ) : (
              <div className="space-y-2">
                <p className="text-sm text-muted-foreground">
                  Right now this only reaches someone who messaged you in the last 24 hours. For everyone else, Meta must approve this wording once.
                </p>
                <Button variant="outline" size="sm" onClick={() => void submitTemplate()} disabled={busy}>
                  Send the template to Meta
                </Button>
              </div>
            )}
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={() => void send()} disabled={busy || !preview || !phone.trim()}>
            {busy && <Loader2 className="size-4 animate-spin" />}
            Send
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
