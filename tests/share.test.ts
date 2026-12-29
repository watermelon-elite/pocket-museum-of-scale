import assert from 'node:assert/strict'
import test from 'node:test'
import { copyText, shareResult, shareText } from '../src/share.ts'

const browser = {
  location: { origin: 'https://game.example', pathname: '/', search: '?practice=123' },
  isSecureContext: true,
}
Object.defineProperty(globalThis, 'window', { value: browser })
const stamp = {
  edition: 42, theme: 'Animal Shapes', date: '2026-10-01', streak: 12,
  marks: [100, 75, 90, 25, 50].map(points => ({ points })),
}

test('share text includes per-round scores without revealing answers, guesses or query strings', () => {
  assert.equal(shareText(stamp), [
    'Pocket Museum #042 · Animal Shapes',
    '340 of 500 · 12-day streak',
    'Round 1 · 100/100', 'Round 2 · 75/100', 'Round 3 · 90/100', 'Round 4 · 25/100', 'Round 5 · 50/100',
    'https://game.example/',
  ].join('\n'))
})

test('a historical ten-point stamp shares the original spoiler-free grid', () => {
  const marks = [0, 1, 2, 3, 4].map(i => ({ object: i !== 3, gap: i !== 1, points: i === 1 || i === 3 ? 1 : 2 }))
  assert.equal(shareText({ ...stamp, legacy: true, marks }), [
    'Pocket Museum #042 · Animal Shapes',
    '8 of 10 · 12-day streak',
    'Object + gap',
    '🟩🟩', '🟩⬜', '🟩🟩', '⬜🟩', '🟩🟩',
    'https://game.example/',
  ].join('\n'))
})

test('cancelling avoids fallbacks, clipboard denial leaves text for manual copying', async () => {
  const text = shareText(stamp)
  let received = ''
  const api = {
    share: async ({ text }: { text: string }) => { received = text },
    clipboard: { writeText: async (value: string) => { received = value } },
  }
  Object.defineProperty(globalThis, 'navigator', { value: api, configurable: true })
  assert.equal(await shareResult(text), 'shared')
  assert.equal(received, text)
  api.share = async () => { throw new DOMException('Cancelled', 'AbortError') }
  assert.equal(await shareResult(text), 'cancelled')
  received = ''
  api.share = async () => { throw new Error('Denied') }
  assert.equal(await shareResult(text), 'fallback')
  assert.equal(received, '')
  assert.equal(await copyText(text), true)
  assert.equal(received, text)
  api.clipboard.writeText = async () => { throw new Error('Denied') }
  assert.equal(await copyText(text), false)
  browser.isSecureContext = false
  assert.equal(await shareResult(text), 'fallback')
})
