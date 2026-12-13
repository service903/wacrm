'use client';

import { useCallback, useEffect, useState } from 'react';
import { BookOpen, Loader2, Pencil, Plus, Sparkles, Trash2 } from 'lucide-react';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { BODY_MAX, TITLE_MAX } from '@/lib/news/template';

interface Item {
  id: string;
  title: string;
  body: string;
  topic: string;
  published: boolean;
  published_at: string | null;
}

interface Form {
  id: string | null;
  topic: string;
  title: string;
  body: string;
  published: boolean;
}

const EMPTY: Form = { id: null, topic: '', title: '', body: '', published: false };

/**
 * Operator controls for the news library (migration 098): updates that
 * every business sees on its News page and can send to its own clients
 * under its own name. Check every fact before publishing. English only,
 * like the rest of the Platform page.
 */
export function NewsLibraryControls() {
  const [items, setItems] = useState<Item[] | null>(null);
  const [failed, setFailed] = useState('');
  const [form, setForm] = useState<Form | null>(null);
  const [busy, setBusy] = useState(false);
  const [writing, setWriting] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch('/api/platform/news-library', { cache: 'no-store' });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) {
      setFailed(d.error ?? 'Could not load the library.');
      return;
    }
    setItems(d.items ?? []);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function write(f: Form) {
    setWriting(true);
    try {
      const res = await fetch('/api/news/draft', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ topic: f.topic }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(d.error ?? 'The AI could not write a draft.');
        return;
      }
      setForm((cur) => (cur ? { ...cur, title: d.title || cur.title, body: d.body || cur.body } : cur));
      toast.success('Draft written. Check every fact before publishing.');
    } finally {
      setWriting(false);
    }
  }

  async function save(f: Form) {
    if (f.published && !window.confirm('Publish this to every business on the CRM? Make sure the facts, dates and rates are correct.')) return;
    setBusy(true);
    try {
      const res = await fetch(f.id ? `/api/platform/news-library/${f.id}` : '/api/platform/news-library', {
        method: f.id ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: f.title, body: f.body, topic: 'tax', published: f.published }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(d.error ?? 'Could not save the update.');
        return;
      }
      toast.success(f.published ? 'Published to every business.' : 'Saved as a draft.');
      setForm(null);
      await load();
    } finally {
      setBusy(false);
    }
  }

  async function remove(it: Item) {
    if (!window.confirm(`Delete "${it.title}" from the library?`)) return;
    await fetch(`/api/platform/news-library/${it.id}`, { method: 'DELETE' });
    await load();
  }

  return (
    <section className="space-y-3 rounded-xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <BookOpen className="size-4 text-primary" />
            Tax news library
          </h2>
          <p className="text-xs text-muted-foreground">
            Updates every business sees on its News page under &quot;Ready updates from Legalright&quot; and can send to its own clients.
          </p>
        </div>
        <Button size="sm" onClick={() => setForm({ ...EMPTY })}>
          <Plus className="size-4" />
          New library update
        </Button>
      </div>

      {form && (
        <div className="space-y-3 rounded-lg border border-border p-3">
          <div className="space-y-1.5">
            <Label htmlFor="lib-topic" className="text-xs">Write with AI (optional)</Label>
            <div className="flex gap-2">
              <Input
                id="lib-topic"
                value={form.topic}
                placeholder="For example: CBDT extends ITR due date for audit cases to 15 November"
                onChange={(e) => setForm({ ...form, topic: e.target.value })}
              />
              <Button variant="outline" disabled={writing || form.topic.trim().length < 5} onClick={() => void write(form)}>
                {writing ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
                Write
              </Button>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="lib-title" className="text-xs">Title</Label>
            <Input id="lib-title" value={form.title} maxLength={TITLE_MAX} onChange={(e) => setForm({ ...form, title: e.target.value })} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="lib-body" className="text-xs">Update</Label>
            <Textarea id="lib-body" rows={8} value={form.body} maxLength={BODY_MAX} onChange={(e) => setForm({ ...form, body: e.target.value })} />
          </div>
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-2 text-sm">
              <Switch checked={form.published} onCheckedChange={(v) => setForm({ ...form, published: v })} aria-label="Published" />
              Published (every business can see it)
            </div>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" onClick={() => setForm(null)}>
                Cancel
              </Button>
              <Button size="sm" disabled={busy || !form.title.trim()} onClick={() => void save(form)}>
                {busy && <Loader2 className="size-4 animate-spin" />}
                Save
              </Button>
            </div>
          </div>
        </div>
      )}

      {failed ? (
        <p className="text-sm text-destructive">{failed}</p>
      ) : !items ? (
        <Loader2 className="size-4 animate-spin text-primary" />
      ) : items.length === 0 ? (
        <p className="text-xs text-muted-foreground">No library updates yet.</p>
      ) : (
        <div className="divide-y divide-border rounded-lg border border-border">
          {items.map((it) => (
            <div key={it.id} className="flex items-start justify-between gap-3 px-3 py-2">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-foreground">{it.title}</p>
                <p className="line-clamp-1 text-xs text-muted-foreground">{it.body}</p>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <Badge variant={it.published ? 'default' : 'secondary'}>{it.published ? 'Published' : 'Draft'}</Badge>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label="Edit"
                  onClick={() => setForm({ id: it.id, topic: '', title: it.title, body: it.body, published: it.published })}
                >
                  <Pencil className="size-3.5" />
                </Button>
                <Button size="icon-sm" variant="ghost" aria-label="Delete" onClick={() => void remove(it)}>
                  <Trash2 className="size-3.5" />
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
