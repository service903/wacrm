import { describe, expect, it } from 'vitest'

import { inviteMessage } from './invite'

describe('invite message', () => {
  it('links to sign-up and says which email to use', () => {
    const text = inviteMessage('https://crm.lglright.com', 'sb+office@gmail.com')
    expect(text).toContain('Open this link: https://crm.lglright.com/signup\n')
    expect(text).toContain('Sign up with this email: sb+office@gmail.com')
    expect(text).toContain('https://crm.lglright.com/login')
  })
})
