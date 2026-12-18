'use client';

import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { Loader2, Upload } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import {
  uploadAccountMedia,
  MEDIA_MAX_BYTES_BY_KIND,
} from '@/lib/storage/upload-media';
import {
  MEDIA_HEADER_SPECS,
  type MediaHeaderKind,
} from '@/lib/whatsapp/media-header-types';

/**
 * A readable file name for a header media link, so people see
 * "brochure.pdf" instead of a long storage URL. Uploads are stored as
 * `<timestamp>-<name>.<ext>`, so the timestamp prefix is dropped.
 */
export function mediaFileLabel(url: string | null | undefined): string {
  const value = (url ?? '').trim();
  if (!value) return '';
  let path = value;
  try {
    path = new URL(value).pathname;
  } catch {
    // Not a full URL: use the text as it is.
  }
  const last = path.split('/').filter(Boolean).pop() ?? value;
  let name = last;
  try {
    name = decodeURIComponent(last);
  } catch {
    // Keep the raw segment when it is not valid percent encoding.
  }
  return name.replace(/^\d{10,}-/, '');
}

interface HeaderMediaUploadProps {
  kind: MediaHeaderKind;
  /** Called with the public link and the original file name. */
  onUploaded: (publicUrl: string, fileName: string) => void;
  /** Button text; defaults to "Upload image/video/document". */
  label?: string;
  disabled?: boolean;
  showHint?: boolean;
}

/**
 * Upload button for a template header file (IMAGE, VIDEO or DOCUMENT).
 * Same checks and bucket as the template manager: the file goes to the
 * account's chat-media bucket and its public link is handed back.
 */
export function HeaderMediaUpload({
  kind,
  onUploaded,
  label,
  disabled,
  showHint = true,
}: HeaderMediaUploadProps) {
  const t = useTranslations('Settings.templates');
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);

  // Explicit key maps so the catalogue scanner can see every key.
  const labelKey = {
    image: 'uploadImage',
    video: 'uploadVideo',
    document: 'uploadDocument',
  } as const;
  const hintKey = {
    image: 'uploadHint',
    video: 'uploadHintVideo',
    document: 'uploadHintDocument',
  } as const;
  const invalidKey = {
    image: 'toastInvalidImage',
    video: 'toastInvalidVideo',
    document: 'toastInvalidDocument',
  } as const;

  async function handleFile(file: File) {
    if (!MEDIA_HEADER_SPECS[kind].mimeTypes.includes(file.type)) {
      toast.error(t(invalidKey[kind]));
      return;
    }
    const maxBytes = MEDIA_MAX_BYTES_BY_KIND[kind];
    if (file.size > maxBytes) {
      toast.error(
        t('toastMediaTooLarge', {
          size: (file.size / 1024 / 1024).toFixed(1),
          max: Math.round(maxBytes / 1024 / 1024),
        }),
      );
      return;
    }
    setUploading(true);
    try {
      const { publicUrl } = await uploadAccountMedia('chat-media', file);
      onUploaded(publicUrl, file.name);
      toast.success(t('toastUploadSuccess'));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('toastUploadFailed'));
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <input
        ref={inputRef}
        type="file"
        accept={MEDIA_HEADER_SPECS[kind].mimeTypes.join(',')}
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleFile(f);
          e.target.value = '';
        }}
      />
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={disabled || uploading}
        onClick={() => inputRef.current?.click()}
      >
        {uploading ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
        ) : (
          <Upload className="h-3.5 w-3.5" />
        )}
        {label ?? t(labelKey[kind])}
      </Button>
      {showHint && (
        <span className="text-[11px] text-muted-foreground">{t(hintKey[kind])}</span>
      )}
    </div>
  );
}
