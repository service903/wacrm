import { describe, expect, it, vi } from 'vitest'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import { inviteMessage } from './signup-controls'

describe('invite message', () => {
  it('links to sign-up with the approved email filled in', () => {
    const text = inviteMessage('https://crm.lglright.com', 'sb+office@gmail.com')
    expect(text).toContain('https://crm.lglright.com/signup?email=sb%2Boffice%40gmail.com')
    expect(text).toContain('Sign up with this email: sb+office@gmail.com')
    expect(text).toContain('https://crm.lglright.com/login')
  })
})
