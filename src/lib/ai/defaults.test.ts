import { describe, expect, it } from 'vitest'
import { buildSystemPrompt, HANDOFF_SENTINEL } from './defaults'

describe('buildSystemPrompt general knowledge', () => {
  it('is off by default: no general answers, plain handoff rule', () => {
    const p = buildSystemPrompt({ userPrompt: 'We are a shop.', mode: 'auto_reply', knowledge: ['Open 9 to 6'] })
    expect(p).not.toContain('General questions:')
    expect(p).toContain('the request needs information you do not have')
    expect(p).toContain(`if they don't cover the question, do not guess - reply with exactly ${HANDOFF_SENTINEL}`)
  })

  it('when on, allows general answers but still hands off on own specifics', () => {
    const p = buildSystemPrompt({
      userPrompt: 'We are a consultancy.',
      mode: 'auto_reply',
      knowledge: ['Fees depend on scope'],
      generalKnowledge: true,
    })
    expect(p).toContain('General questions:')
    expect(p).toContain('do not state exact fees, deadlines or processing times')
    expect(p).not.toContain('the request needs information you do not have')
    expect(p).toContain("needs this business's own details")
    expect(p).toContain('you may answer it from general knowledge')
    expect(p).toContain(`do not guess - reply with exactly ${HANDOFF_SENTINEL}`)
  })

  it('draft mode with it on says it will check for own specifics', () => {
    const p = buildSystemPrompt({ userPrompt: null, mode: 'draft', knowledge: ['x'], generalKnowledge: true })
    expect(p).toContain('General questions:')
    expect(p).toContain("say you'll check and follow up")
    expect(p).not.toContain(HANDOFF_SENTINEL)
  })
})
