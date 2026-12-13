// ============================================================
// POST /api/news/draft (admin+) - the AI writes a first draft of an
// update from a topic, using the account's own AI key (Settings > AI).
// Nothing is saved or sent: the text goes back to the editor.
// ============================================================

import { NextResponse } from 'next/server'

import { loadAiConfig } from '@/lib/ai/config'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { generateReply } from '@/lib/ai/generate'
import { AiError } from '@/lib/ai/types'
import { logAiUsage } from '@/lib/ai/usage'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'

const SYSTEM = `You write short client updates for a business (often a chartered accountant or tax consultant in India) to send to its clients on WhatsApp.

Write in plain, friendly English that a busy business owner can read in one minute.
- First line: a clear title of at most 90 characters, with no quotes and no full stop.
- Then a blank line, then the update in 2 to 5 short paragraphs: what changed, who it affects, what the client should do and by when.
- No markdown, no emojis, no hashtags, no long dashes.
- Do not invent numbers, dates, section numbers or rates. If the topic does not give a detail you need, write [check: ...] so the business fills it in.
- End with one line inviting the client to reply with any questions.`

export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')
    const limit = checkRateLimit(`news-draft:${userId}`, RATE_LIMITS.aiDraft)
    if (!limit.success) return rateLimitResponse(limit)

    const body = (await request.json().catch(() => ({}))) as { topic?: unknown }
    const topic = typeof body.topic === 'string' ? body.topic.trim().slice(0, 2000) : ''
    if (topic.length < 5) return NextResponse.json({ error: 'Write a few words about the update first.' }, { status: 400 })

    const config = await loadAiConfig(supabase, accountId).catch(() => null)
    if (!config) {
      return NextResponse.json(
        { error: 'Set up AI in Settings > AI first, or write the update yourself.', code: 'ai_not_configured' },
        { status: 400 },
      )
    }
    const { text, usage } = await generateReply({
      config,
      systemPrompt: SYSTEM,
      messages: [{ role: 'user', content: `Topic: ${topic}` }],
    })
    try {
      void logAiUsage(supabaseAdmin(), { accountId, conversationId: null, mode: 'draft', provider: config.provider, model: config.model, usage })
    } catch {
      // Logging must not stop the draft.
    }
    const clean = text.replace(/\r\n/g, '\n').trim()
    const [first, ...rest] = clean.split('\n')
    return NextResponse.json({
      title: first.replace(/^title:\s*/i, '').replace(/^["']|["']$/g, '').trim().slice(0, 120),
      body: rest.join('\n').trim().slice(0, 5000),
    })
  } catch (err) {
    if (err instanceof AiError) return NextResponse.json({ error: err.message, code: err.code }, { status: err.status })
    return toErrorResponse(err)
  }
}
