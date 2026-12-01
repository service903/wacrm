import { getTokenAppId } from '@/lib/whatsapp/meta-api'

/**
 * Legalright CRM talks to Meta through up to two apps:
 *
 * - `META_APP_ID` - the operator's original app, used by numbers that
 *   were connected by pasting a token into Settings > WhatsApp.
 * - `META_ES_APP_ID` - the Tech Provider app behind the "Connect
 *   WhatsApp" (Embedded Signup) button. Its secret is
 *   `META_ES_APP_SECRET`, its Facebook Login for Business configuration
 *   is `META_ES_CONFIG_ID`.
 *
 * Both can be live at once, so anything app-scoped has to pick the app
 * the customer's token actually belongs to.
 */

export interface EmbeddedSignupConfig {
  appId: string
  appSecret: string
  configId: string
}

function clean(value: string | undefined): string | null {
  const v = value?.trim()
  return v ? v : null
}

/** Null unless all three Embedded Signup env vars are set. */
export function embeddedSignupConfig(): EmbeddedSignupConfig | null {
  const appId = clean(process.env.META_ES_APP_ID)
  const appSecret = clean(process.env.META_ES_APP_SECRET)
  const configId = clean(process.env.META_ES_CONFIG_ID)
  if (!appId || !appSecret || !configId) return null
  return { appId, appSecret, configId }
}

/** Every Meta app id this deployment is configured with, de-duplicated. */
export function configuredMetaAppIds(): string[] {
  const ids = [clean(process.env.META_APP_ID), clean(process.env.META_ES_APP_ID)]
  return [...new Set(ids.filter((id): id is string => id !== null))]
}

/**
 * The configured app a token belongs to. With a single app there is
 * nothing to ask Meta; with two, `GET /app` decides, falling back to the
 * original `META_APP_ID` when Meta won't say.
 */
export async function resolveAppIdForToken(accessToken: string): Promise<string | null> {
  const ids = configuredMetaAppIds()
  if (ids.length <= 1) return ids[0] ?? null
  const tokenApp = await getTokenAppId(accessToken)
  if (tokenApp && ids.includes(tokenApp)) return tokenApp
  return clean(process.env.META_APP_ID) ?? ids[0]
}
