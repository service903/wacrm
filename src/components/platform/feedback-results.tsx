'use client';

import { useEffect, useState } from 'react';
import { MessageSquareHeart, Star } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { FeedbackDialog } from '@/components/feedback/feedback-dialog';
import type { FeedbackRow } from '@/app/api/platform/feedback/route';

const EASE: Record<string, string> = { very_easy: 'Very easy', easy: 'Easy', okay: 'Okay', difficult: 'Difficult' };
const PAY: Record<string, string> = { yes: 'Would pay', maybe: 'Maybe, with more features', no: 'Would not pay' };

/** Platform page: what customers said about the app. Operator-facing, English only. */
export function FeedbackResults() {
  const [answers, setAnswers] = useState<FeedbackRow[] | null>(null);
  const [preview, setPreview] = useState(false);

  useEffect(() => {
    fetch('/api/platform/feedback', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setAnswers(d?.answers ?? []))
      .catch(() => setAnswers([]));
  }, []);

  return (
    <section className="space-y-3 rounded-lg border border-border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-base font-semibold">
          <MessageSquareHeart className="h-5 w-5" /> Customer feedback
        </h2>
        <Button variant="outline" size="sm" onClick={() => setPreview(true)}>
          See the feedback box
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">
        Each account owner is asked 30 days after the account is made. Demo companies and your own account are not asked.
      </p>
      {answers?.length === 0 && <p className="text-sm">No answers yet.</p>}
      {answers?.map((a) => (
        <div key={a.id} className="space-y-1 rounded-md border border-border p-3 text-sm">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="font-semibold">{a.accountName}</span>
            {a.ownerName && <span className="text-muted-foreground">{a.ownerName}</span>}
            <span className="flex items-center gap-1">
              <Star className="h-4 w-4 fill-amber-400 text-amber-500" /> {a.rating} of 5
            </span>
            <span>{EASE[a.ease] ?? a.ease}</span>
            <span>{PAY[a.wouldPay] ?? a.wouldPay}</span>
            <span className="text-muted-foreground">{new Date(a.submittedAt).toLocaleDateString('en-IN')}</span>
          </div>
          {a.liked && <p><span className="font-semibold">Liked:</span> {a.liked}</p>}
          {a.improve && <p><span className="font-semibold">To improve:</span> {a.improve}</p>}
          <p className="text-muted-foreground">{a.canQuote ? 'You may quote this with their name.' : 'Do not quote publicly.'}</p>
        </div>
      ))}
      {preview && <FeedbackDialog open preview onClose={() => setPreview(false)} />}
    </section>
  );
}
