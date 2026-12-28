"use client";

import { useEffect, useState } from "react";
import { Loader2, Paperclip, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cleanOptions, TEXT_CHECKS, UPLOAD_TYPES, type FormField, type FormPage } from "@/lib/forms/definition";
import { acceptedFile, WEB_MAX_FILE_BYTES, WEB_MAX_FILES_PER_FIELD, type WebFile, type WebValue } from "@/lib/forms/web";
import { createClient } from "@/lib/supabase/client";

interface FormData {
  name: string;
  business: string;
  intro: string;
  showHeader: boolean;
  submitLabel: string;
  pages: FormPage[];
}

const BOX = "h-10 w-full rounded-lg border border-input bg-background px-3 text-sm text-foreground outline-none focus-visible:border-ring";

/** A form opened from its web link: no account needed. */
export function WebForm({ token }: { token: string }) {
  const [form, setForm] = useState<FormData | null>(null);
  const [gone, setGone] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [website, setWebsite] = useState("");
  const [values, setValues] = useState<Record<string, WebValue>>({});
  const [files, setFiles] = useState<Record<string, WebFile[]>>({});
  const [uploading, setUploading] = useState(0);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<{ text: string; key: string } | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [banner, setBanner] = useState(true);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/web-forms/${token}`, { cache: "no-store" })
      .then(async (r) => {
        const j = await r.json().catch(() => ({}));
        if (cancelled) return;
        if (r.ok) setForm(j);
        else setGone(j.error ?? "This form is not available.");
      })
      .catch(() => !cancelled && setGone("Could not load the form. Check your connection and try again."));
    return () => {
      cancelled = true;
    };
  }, [token]);

  const set = (key: string, v: WebValue) => setValues((all) => ({ ...all, [key]: v }));

  const attach = async (field: FormField, list: FileList | null) => {
    setError(null);
    for (const file of Array.from(list ?? []).slice(0, WEB_MAX_FILES_PER_FIELD - (files[field.key]?.length ?? 0))) {
      if (file.size > WEB_MAX_FILE_BYTES) {
        setError({ text: "Each file can be up to 10 MB.", key: field.key });
        continue;
      }
      if (!acceptedFile(field, file.name)) {
        setError({ text: "This file type is not accepted.", key: field.key });
        continue;
      }
      setUploading((n) => n + 1);
      try {
        const res = await fetch(`/api/web-forms/${token}/upload`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ field: field.key, filename: file.name, size: file.size }),
        });
        const slot = await res.json().catch(() => ({}));
        const failed = !res.ok || (await createClient().storage.from(slot.bucket).uploadToSignedUrl(slot.path, slot.token, file)).error;
        if (failed) setError({ text: slot.error ?? "Could not attach the file.", key: field.key });
        else setFiles((all) => ({ ...all, [field.key]: [...(all[field.key] ?? []), { path: slot.path, name: file.name }] }));
      } catch {
        setError({ text: "Could not attach the file.", key: field.key });
      } finally {
        setUploading((n) => n - 1);
      }
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSending(true);
    setError(null);
    try {
      const res = await fetch(`/api/web-forms/${token}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, phone, website, values, files }),
      });
      const j = await res.json().catch(() => ({}));
      if (res.ok) setDone(j.message || "Thank you, we have received your details.");
      else {
        setError({ text: j.error ?? "Could not send. Please try again.", key: j.key ?? "" });
        if (j.key) document.getElementById(`wf-${j.key}`)?.scrollIntoView({ block: "center" });
      }
    } catch {
      setError({ text: "Could not send. Check your connection and try again.", key: "" });
    } finally {
      setSending(false);
    }
  };

  const shell = (children: React.ReactNode) => (
    <main className="min-h-dvh bg-muted/40 px-3 py-6">
      <div className="mx-auto max-w-xl overflow-hidden rounded-xl border border-border bg-card text-card-foreground">{children}</div>
    </main>
  );
  if (gone) return shell(<p className="p-6 text-center">{gone}</p>);
  if (!form) return shell(<Loader2 className="mx-auto my-10 size-6 animate-spin" />);
  if (done !== null) return shell(<p className="whitespace-pre-wrap p-6 text-center">{done}</p>);

  const note = (key: string) => error?.key === key && <p className="text-sm text-destructive">{error.text}</p>;

  const input = (f: FormField) => {
    const id = `wf-${f.key}`;
    const v = values[f.key];
    const text = typeof v === "string" ? v : "";
    if (UPLOAD_TYPES.has(f.type)) {
      return (
        <div className="space-y-2">
          {(files[f.key] ?? []).map((file, i) => (
            <div key={file.path} className="flex items-center gap-2 rounded-lg border border-border px-2 py-1.5 text-sm">
              <Paperclip className="size-4" />
              <span className="min-w-0 flex-1 truncate">{file.name}</span>
              <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove ${file.name}`} onClick={() => setFiles((all) => ({ ...all, [f.key]: all[f.key].filter((_, n) => n !== i) }))}>
                <X className="size-4" />
              </Button>
            </div>
          ))}
          <Input
            id={id}
            type="file"
            multiple
            accept={f.type === "photo" ? "image/*" : f.pdfOnly ? "application/pdf" : ".pdf,.doc,.docx,.xls,.xlsx,image/*"}
            onChange={(e) => {
              void attach(f, e.target.files);
              e.target.value = "";
            }}
          />
          <p className="text-xs text-muted-foreground">Up to 10 MB each.</p>
        </div>
      );
    }
    if (f.type === "long_text") return <Textarea id={id} rows={4} value={text} onChange={(e) => set(f.key, e.target.value)} />;
    if (f.type === "dropdown") {
      return (
        <select id={id} className={BOX} value={text} onChange={(e) => set(f.key, e.target.value)}>
          <option value="">Choose</option>
          {cleanOptions(f.options).map((o) => (
            <option key={o}>{o}</option>
          ))}
        </select>
      );
    }
    if (f.type === "single_choice" || f.type === "multi_choice") {
      const many = f.type === "multi_choice";
      const picked = Array.isArray(v) ? v : [];
      return (
        <div id={id} className="space-y-1.5">
          {cleanOptions(f.options).map((o) => (
            <label key={o} className="flex items-center gap-2 text-sm">
              <input
                type={many ? "checkbox" : "radio"}
                name={f.key}
                checked={many ? picked.includes(o) : text === o}
                onChange={(e) => set(f.key, many ? (e.target.checked ? [...picked, o] : picked.filter((p) => p !== o)) : o)}
              />
              {o}
            </label>
          ))}
        </div>
      );
    }
    const type = f.type === "date" ? "date" : f.type === "email" ? "email" : f.type === "phone" ? "tel" : "text";
    const hint = f.check ? TEXT_CHECKS[f.check].hint : undefined;
    return <Input id={id} type={type} inputMode={f.type === "number" ? "decimal" : undefined} placeholder={hint} value={text} onChange={(e) => set(f.key, e.target.value)} />;
  };

  return shell(
    <form onSubmit={(e) => void submit(e)} noValidate>
      {form.showHeader && banner && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={`/api/web-forms/${token}/banner`} alt="" className="max-h-48 w-full object-contain" onError={() => setBanner(false)} />
      )}
      <div className="space-y-5 p-5">
        <div>
          {form.business && <p className="text-sm font-semibold text-muted-foreground">{form.business}</p>}
          <h1 className="text-xl font-bold">{form.name}</h1>
          {form.intro && <p className="mt-1 whitespace-pre-wrap text-sm text-muted-foreground">{form.intro}</p>}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="wf-_name">Your name *</Label>
          <Input id="wf-_name" autoComplete="name" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
          {note("_name")}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="wf-_phone">WhatsApp number *</Label>
          <Input id="wf-_phone" type="tel" autoComplete="tel" value={phone} maxLength={20} onChange={(e) => setPhone(e.target.value)} />
          {note("_phone")}
        </div>
        {/* Hidden from people; bots fill it in. */}
        <input type="text" name="website" tabIndex={-1} autoComplete="off" aria-hidden className="hidden" value={website} onChange={(e) => setWebsite(e.target.value)} />

        {form.pages.map((page, pi) => (
          <fieldset key={pi} className="space-y-4">
            <legend className="mb-2 font-semibold">{page.title}</legend>
            {page.fields.map((f, fi) =>
              f.type === "paragraph" ? (
                <p key={fi} className="whitespace-pre-wrap text-sm">
                  {f.label}
                </p>
              ) : f.type === "consent" ? (
                <div key={f.key} className="space-y-1">
                  <label className="flex items-start gap-2 text-sm">
                    <input id={`wf-${f.key}`} type="checkbox" className="mt-1" checked={values[f.key] === true} onChange={(e) => set(f.key, e.target.checked)} />
                    <span>
                      {f.label}
                      {f.required && " *"}
                    </span>
                  </label>
                  {note(f.key)}
                </div>
              ) : (
                <div key={f.key} className="space-y-1.5">
                  <Label htmlFor={`wf-${f.key}`}>
                    {f.label}
                    {f.required && " *"}
                  </Label>
                  {f.helper && <p className="text-xs text-muted-foreground">{f.helper}</p>}
                  {input(f)}
                  {note(f.key)}
                </div>
              ),
            )}
          </fieldset>
        ))}

        {error && !error.key && <p className="text-sm text-destructive">{error.text}</p>}
        {error?.key && <p className="text-sm text-destructive">Please check the question marked above.</p>}
        <Button type="submit" className="w-full" disabled={sending || uploading > 0}>
          {(sending || uploading > 0) && <Loader2 className="size-4 animate-spin" />}
          {form.submitLabel}
        </Button>
        <p className="text-center text-xs text-muted-foreground">Your details go only to {form.business || "the business that shared this form"}.</p>
      </div>
    </form>,
  );
}
