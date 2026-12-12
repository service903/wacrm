import { describe, expect, it } from 'vitest'

import { inviteMessage } from './invite'

describe('invite message', () => {
  it('links to sign-up with the approved email filled in', () => {
    const text = inviteMessage('https://crm.lglright.com', 'sb+office@gmail.com')
    expect(text).toContain('https://crm.lglright.com/signup?email=sb%2Boffice%40gmail.com')
    expect(text).toContain('Sign up with this email: sb+office@gmail.com')
    expect(text).toContain('https://crm.lglright.com/login')
  })
})
