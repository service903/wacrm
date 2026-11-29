import { describe, expect, it } from 'vitest'
import { isFacebookOrigin, parseSignupMessage } from './embedded-signup-message'

describe('isFacebookOrigin', () => {
  it.each([
    ['https://www.facebook.com', true],
    ['https://facebook.com', true],
    ['https://business.facebook.com', true],
    ['http://www.facebook.com', false],
    ['https://evilfacebook.com', false],
    ['https://facebook.com.evil.io', false],
    ['null', false],
    ['', false],
  ])('%s -> %s', (origin, expected) => {
    expect(isFacebookOrigin(origin)).toBe(expected)
  })
})

describe('parseSignupMessage', () => {
  const wrap = (event: string, data: unknown) =>
    JSON.stringify({ type: 'WA_EMBEDDED_SIGNUP', event, data })

  it('reads the ids from FINISH', () => {
    expect(
      parseSignupMessage(wrap('FINISH', { phone_number_id: '111', waba_id: '222', business_id: '3' })),
    ).toEqual({ kind: 'finish', phoneNumberId: '111', wabaId: '222' })
  })

  it('accepts an already-parsed object', () => {
    expect(
      parseSignupMessage({
        type: 'WA_EMBEDDED_SIGNUP',
        event: 'FINISH',
        data: { phone_number_id: '1', waba_id: '2' },
      }),
    ).toEqual({ kind: 'finish', phoneNumberId: '1', wabaId: '2' })
  })

  it('treats a FINISH without ids as an error', () => {
    expect(parseSignupMessage(wrap('FINISH', { waba_id: '2' }))).toEqual({ kind: 'error', message: null })
  })

  it('recognises coexistence onboarding', () => {
    expect(parseSignupMessage(wrap('FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING', { waba_id: '9' }))).toEqual({
      kind: 'finish_business_app',
      wabaId: '9',
    })
  })

  it('reads CANCEL and ERROR', () => {
    expect(parseSignupMessage(wrap('CANCEL', { current_step: 'PHONE_NUMBER_SETUP' }))).toEqual({
      kind: 'cancel',
      step: 'PHONE_NUMBER_SETUP',
    })
    expect(parseSignupMessage(wrap('ERROR', { error_message: 'boom' }))).toEqual({
      kind: 'error',
      message: 'boom',
    })
  })

  it.each([
    ['not json', '{oops'],
    ['other type', JSON.stringify({ type: 'SOMETHING', event: 'FINISH' })],
    ['unknown event', JSON.stringify({ type: 'WA_EMBEDDED_SIGNUP', event: 'FINISH_ONLY_WABA' })],
    ['number', 42],
    ['null', null],
  ])('ignores %s', (_label, raw) => {
    expect(parseSignupMessage(raw)).toBeNull()
  })
})
