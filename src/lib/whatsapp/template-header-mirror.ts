import { buildMediaPath, MEDIA_MAX_BYTES } from '@/lib/storage/upload-media'
import { PUBLIC_MEDIA_BUCKET, type MirrorStorage } from './mirror-inbound-media'

/**
 * Keep a permanent copy of a template's sample header media.
 *
 * Templates created outside this app (Odoo, WhatsApp Manager) arrive via
 * "Sync from Meta" with only `example.header_handle` - a signed,
 * short-lived CDN link to the sample image Meta reviewed. It can't be
 * used at send time (it expires), so without a stored
 * `header_media_url` every broadcast of such a template needs a link
 * pasted by hand. Copying the sample into our own public bucket during
 * sync, while the link is still valid, lets those templates send with
 * the same media they were approved with.
 *
 * Best-effort: any failure returns null and the sync carries on.
 */

export const TEMPLATE_HEADER_FOLDER = 'template-headers'

const EXT_BY_MIME: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'video/mp4': 'mp4',
  'application/pdf': 'pdf',
}

export interface MirrorTemplateHeaderArgs {
  /** Service-role `supabase.storage`. */
  storage: MirrorStorage
  accountId: string
  templateName: string
  language: string
  /** Meta's `example.header_handle[0]` - only http(s) links are fetched. */
  sampleUrl: string | null | undefined
  /** Injectable for tests. */
  fetchImpl?: typeof fetch
}

export function isFetchableSampleUrl(value: string | null | undefined): value is string {
  if (!value) return false
  try {
    const u = new URL(value)
    return u.protocol === 'https:' || u.protocol === 'http:'
  } catch {
    return false
  }
}

export async function mirrorTemplateHeaderSample(
  args: MirrorTemplateHeaderArgs,
): Promise<string | null> {
  const { storage, accountId, templateName, language, sampleUrl } = args
  const fetchImpl = args.fetchImpl ?? fetch
  if (!isFetchableSampleUrl(sampleUrl)) return null

  try {
    const res = await fetchImpl(sampleUrl, { signal: AbortSignal.timeout(15_000) })
    if (!res.ok) {
      console.warn(`[template-header] sample for ${templateName} returned ${res.status}`)
      return null
    }
    const mime = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
    const ext = EXT_BY_MIME[mime]
    if (!ext) {
      console.warn(`[template-header] sample for ${templateName} has unsupported type "${mime}"`)
      return null
    }
    const buffer = Buffer.from(await res.arrayBuffer())
    if (buffer.byteLength === 0 || buffer.byteLength > MEDIA_MAX_BYTES) {
      console.warn(`[template-header] sample for ${templateName} is ${buffer.byteLength} bytes; skipping`)
      return null
    }

    // Language first so two languages of one template never collide
    // after buildMediaPath trims the name.
    const path = buildMediaPath(
      accountId,
      `${language}_${templateName}.${ext}`,
      null,
      TEMPLATE_HEADER_FOLDER,
    )
    const { error } = await storage.from(PUBLIC_MEDIA_BUCKET).upload(path, buffer, {
      contentType: mime,
      cacheControl: '3600',
      upsert: true,
    })
    if (error) {
      console.warn(`[template-header] upload failed for ${templateName}:`, error.message)
      return null
    }
    const {
      data: { publicUrl },
    } = storage.from(PUBLIC_MEDIA_BUCKET).getPublicUrl(path)
    return publicUrl || null
  } catch (err) {
    console.warn(
      `[template-header] could not copy sample for ${templateName}:`,
      err instanceof Error ? err.message : err,
    )
    return null
  }
}
