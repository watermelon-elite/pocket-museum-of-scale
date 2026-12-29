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
  marks: [0, 1, 2, 3, 4].map(i => ({ object: i !== 3, gap: i !== 1 })),
}

test('share text keeps the original edition, points and grid, omitting answers and query strings', () => {
  assert.equal(shareText(stamp), [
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
