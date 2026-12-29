import assert from 'node:assert/strict'
import test from 'node:test'
import { copyText, shareResult, shareText } from '../src/share.ts'

const browser = {
  location: { origin: 'https://game.example', pathname: '/', search: '?practice=123' },
  isSecureContext: true,
}
Object.defineProperty(globalThis, 'window', { value: browser })
const result = {
  edition: 42, theme: 'Animal Shapes', date: '2026-10-01', streak: 12,
  marks: [100, 75, 90, 25, 50].map(points => ({ points })),
}

test('share text includes per-round scores without revealing answers, guesses or query strings', () => {
  assert.equal(shareText(result), [
    'Pocket Museum #042 · Animal Shapes',
    '340 of 500 · 12-day streak',
    'Round 1 · 100/100', 'Round 2 · 75/100', 'Round 3 · 90/100', 'Round 4 · 25/100', 'Round 5 · 50/100',
    'https://game.example/',
  ].join('\n'))
})

test('cancelling avoids fallbacks, clipboard denial leaves text for manual copying', async () => {
  const text = shareText(result)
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
