import { describe, expect, it } from 'vitest'
import { MetaApiError, describeMetaError } from './meta-api'

describe('describeMetaError', () => {
  it('adds the user facing reason Meta hides behind "Invalid parameter"', () => {
    const e = new MetaApiError('Invalid parameter', {
      httpStatus: 400,
      userMessage: 'Too many variables for message length: Add more words or remove a variable.',
    })
    expect(describeMetaError(e, 'x')).toBe(
      'Invalid parameter: Too many variables for message length: Add more words or remove a variable.',
    )
  })
  it('falls back to WhatsApp details, then the bare message', () => {
    expect(describeMetaError(new MetaApiError('Bad', { httpStatus: 400, details: 'Name taken' }), 'x')).toBe('Bad: Name taken')
    expect(describeMetaError(new MetaApiError('Bad', { httpStatus: 400 }), 'x')).toBe('Bad')
    expect(describeMetaError(new Error('plain'), 'x')).toBe('plain')
    expect(describeMetaError('weird', 'fallback')).toBe('fallback')
  })
})
