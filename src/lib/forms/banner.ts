/**
 * The picture shown at the top of every WhatsApp form (and later on the
 * chat message that carries it). One per account, kept private; when
 * there is none, the invoice logo is used instead.
 */

import type { SupabaseClient } from '@supabase/supabase-js'

import { imageType, loadLogo } from '@/lib/invoices/issue'
import { PRIVATE_FILES_BUCKET } from '@/lib/storage/private-files'

export function bannerPath(accountId: string): string {
  return `account-${accountId}/forms/banner`
}

/** The browser shrinks banners before upload; this is a safety cap. */
export const BANNER_MAX_BYTES = 2 * 1024 * 1024
/** Meta advises images in a Flow stay under 300 KB. */
export const FLOW_IMAGE_MAX_BYTES = 300 * 1024

export async function loadBanner(db: SupabaseClient, accountId: string): Promise<Uint8Array | null> {
  const { data, error } = await db.storage.from(PRIVATE_FILES_BUCKET).download(bannerPath(accountId))
  if (error || !data) return null
  const bytes = new Uint8Array(await data.arrayBuffer())
  return imageType(bytes) ? bytes : null
}

/** Width and height of a PNG or JPEG, read from its header. */
export function imageSize(b: Uint8Array): { width: number; height: number } | null {
  const type = imageType(b)
  if (type === 'image/png') {
    if (b.length < 24) return null
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength)
    return { width: dv.getUint32(16), height: dv.getUint32(20) }
  }
  if (type === 'image/jpeg') {
    let i = 2
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) {
        i++
        continue
      }
      const marker = b[i + 1]
      const len = (b[i + 2] << 8) | b[i + 3]
      // SOF0..SOF15 except DHT (C4), JPG (C8) and DAC (CC)
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { height: (b[i + 5] << 8) | b[i + 6], width: (b[i + 7] << 8) | b[i + 8] }
      }
      i += 2 + len
    }
  }
  return null
}

export interface FlowImage {
  /** Base64 PNG or JPEG. */
  src: string
  width: number
  height: number
}

/** Bytes > the Image component Meta expects, or null if unusable. */
export function toFlowImage(bytes: Uint8Array | null): FlowImage | null {
  if (!bytes || bytes.length > FLOW_IMAGE_MAX_BYTES) return null
  const size = imageSize(bytes)
  if (!size || !size.width || !size.height) return null
  return { src: Buffer.from(bytes).toString('base64'), ...size }
}

/** The account's form picture: the banner, else the invoice logo. */
export async function loadFormImage(db: SupabaseClient, accountId: string): Promise<FlowImage | null> {
  const banner = toFlowImage(await loadBanner(db, accountId))
  if (banner) return banner
  return toFlowImage(await loadLogo(db, accountId))
}
