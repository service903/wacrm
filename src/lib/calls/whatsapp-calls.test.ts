import { describe, expect, it } from 'vitest'

import { callLogText, formatCallDuration, isPlausibleSdp, parseCallEvents } from './whatsapp-calls'

const SDP = 'v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n'

describe('parseCallEvents', () => {
  it('reads an incoming call with its offer', () => {
    const events = parseCallEvents({
      calls: [
        {
          id: 'wacid.1',
          from: '919000000000',
          to: '919074511603',
          event: 'connect',
          timestamp: '1700000000',
          direction: 'USER_INITIATED',
          session: { sdp_type: 'offer', sdp: SDP },
        },
      ],
    })
    expect(events).toEqual([
      {
        kind: 'connect',
        callId: 'wacid.1',
        direction: 'inbound',
        customerPhone: '919000000000',
        customerUserId: null,
        sdpType: 'offer',
        sdp: SDP,
        at: new Date(1_700_000_000_000).toISOString(),
      },
    ])
  })

  it('works out the length of a finished call from its times', () => {
    const [ev] = parseCallEvents({
      calls: [
        {
          id: 'wacid.2',
          event: 'terminate',
          direction: 'BUSINESS_INITIATED',
          status: 'COMPLETED',
          start_time: '1700000000',
          end_time: '1700000125',
          duration: 480,
        },
      ],
    })
    expect(ev).toMatchObject({ kind: 'terminate', direction: 'outbound', durationSeconds: 125, failed: false })
  })

  it('reads call statuses and ignores junk', () => {
    expect(
      parseCallEvents({ statuses: [{ id: 'wacid.3', type: 'call', status: 'RINGING' }, { id: 'wamid', status: 'read' }] }),
    ).toEqual([{ kind: 'status', callId: 'wacid.3', status: 'RINGING' }])
    expect(parseCallEvents(null)).toEqual([])
    expect(parseCallEvents({ calls: [{ event: 'connect' }] })).toEqual([])
  })

  it('drops an SDP that is not SDP', () => {
    const [ev] = parseCallEvents({
      calls: [{ id: 'wacid.4', event: 'connect', session: { sdp_type: 'offer', sdp: '<script>' } }],
    })
    expect(ev).toMatchObject({ sdp: null })
    expect(isPlausibleSdp(SDP)).toBe(true)
  })
})

describe('call log text', () => {
  it('describes each outcome', () => {
    expect(formatCallDuration(187)).toBe('3:07')
    expect(formatCallDuration(3729)).toBe('1:02:09')
    expect(callLogText({ direction: 'inbound', status: 'completed', durationSeconds: 65 })).toBe(
      '📞 Incoming voice call - 1:05',
    )
    expect(callLogText({ direction: 'inbound', status: 'missed', durationSeconds: null })).toBe('📞 Missed voice call')
    expect(callLogText({ direction: 'outbound', status: 'rejected', durationSeconds: null })).toBe(
      '📞 Voice call declined by customer',
    )
  })
})
