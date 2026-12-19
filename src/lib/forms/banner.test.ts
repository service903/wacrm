import { describe, expect, it } from 'vitest'

import { imageSize, toFlowImage } from './banner'
import { buildFlowJson } from './flow-json'
import type { FormDefinition } from './definition'

function png(width: number, height: number): Uint8Array {
  const b = new Uint8Array(33)
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const dv = new DataView(b.buffer)
  dv.setUint32(16, width)
  dv.setUint32(20, height)
  return b
}

function jpeg(width: number, height: number): Uint8Array {
  // SOI, an APP0 segment, then SOF0 with the size.
  return new Uint8Array([
    0xff, 0xd8,
    0xff, 0xe0, 0x00, 0x04, 0x00, 0x00,
    0xff, 0xc0, 0x00, 0x11, 0x08, height >> 8, height & 255, width >> 8, width & 255, 0x03,
    0, 0, 0, 0, 0, 0, 0, 0, 0,
  ])
}

const def: FormDefinition = {
  submitLabel: 'Submit',
  intro: 'Takes 3 minutes.',
  pages: [
    { title: 'Your details', fields: [{ key: 'full_name', type: 'short_text', label: 'Full name', required: true }] },
    { title: 'More', fields: [{ key: 'city', type: 'short_text', label: 'City', required: false }] },
  ],
}

type Screen = { layout: { children: Array<Record<string, unknown>> } }

describe('form banner', () => {
  it('reads PNG and JPEG sizes', () => {
    expect(imageSize(png(900, 300))).toEqual({ width: 900, height: 300 })
    expect(imageSize(jpeg(800, 400))).toEqual({ width: 800, height: 400 })
    expect(imageSize(new Uint8Array([1, 2, 3]))).toBeNull()
  })

  it('skips pictures too big for a form', () => {
    const big = new Uint8Array(400 * 1024)
    big.set(png(10, 10))
    expect(toFlowImage(big)).toBeNull()
    expect(toFlowImage(png(900, 300))?.width).toBe(900)
  })

  it('puts the banner, name and intro on the first page only', () => {
    const image = toFlowImage(png(900, 300))
    const json = buildFlowJson(def, { name: 'GeM Registration', image }) as { screens: Screen[] }
    const first = json.screens[0].layout.children
    expect(first[0]).toMatchObject({ type: 'Image', width: 300, height: 100, 'scale-type': 'contain' })
    expect(first[1]).toEqual({ type: 'TextHeading', text: 'GeM Registration' })
    expect(first[2]).toEqual({ type: 'TextBody', text: 'Takes 3 minutes.' })
    expect(json.screens[1].layout.children[0]).toMatchObject({ type: 'TextInput', name: 'city' })
  })

  it('leaves the header out when switched off or not given', () => {
    const off = buildFlowJson({ ...def, showHeader: false }, { name: 'X' }) as { screens: Screen[] }
    expect(off.screens[0].layout.children[0]).toMatchObject({ type: 'TextInput' })
    const none = buildFlowJson(def) as { screens: Screen[] }
    expect(none.screens[0].layout.children[0]).toMatchObject({ type: 'TextInput' })
  })
})
