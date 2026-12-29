import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { buildSchedule } from '../scripts/schedule.ts'
import { MetClient } from '../server/met.ts'
import { candidates } from '../src/exhibitions.ts'
import type { Piece } from '../src/types.ts'

const url = 'https://watermelon-elite.github.io/pocket-museum-of-scale/schedule.json'
const start = Date.parse('2026-12-29T23:59:59Z')
const day = 86_400_000

function photos(t: TestContext) {
  return t.mock.method(MetClient.prototype, 'cutout', async (piece: Piece) => ({
    width: 360, height: 410, span: 410,
    src: 'data:image/webp;base64,' + Buffer.from(String(piece.id)).toString('base64'),
    mask: 'private',
  }))
}

test('first Pages build publishes only the metadata of three calibrated UTC days', async t => {
  const calibrated = photos(t)
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 404 }))
  const schedule = await buildSchedule(start, url)
  assert.equal(fetch.mock.callCount(), 1)
  assert.ok(calibrated.mock.callCount() >= 18)
  assert.deepEqual(schedule.days.map(day => day.date), ['2026-12-29', '2026-12-30', '2026-12-31'])
  assert.deepEqual(schedule.days.map(day => day.edition), [1, 2, 3])
  assert.deepEqual(schedule.days[0].pairs[0].map(p => p.mm), [37, 200])
  for (const game of schedule.days) {
    assert.equal(game.pairs.length, 5)
    assert.equal(new Set(game.pairs.flat().map(piece => piece.id)).size, 6)
  }
  assert.doesNotMatch(JSON.stringify(schedule), /cutout|data:|base64|mask|span|private/i)
})

test('same-day runs reuse all questions, and rolling forward keeps overlapping dates byte-identical', async t => {
  const calibrated = photos(t)
  const previous = await buildSchedule(start)
  const count = calibrated.mock.callCount()
  t.mock.method(globalThis, 'fetch', async () => Response.json(previous))
  const sample = t.mock.method(MetClient.prototype, 'sample', async () => [])
  assert.deepEqual(await buildSchedule(start, url), previous)
  assert.equal(calibrated.mock.callCount(), count)
  assert.equal(sample.mock.callCount(), 0)
  const next = await buildSchedule(start + day, url)
  assert.equal(JSON.stringify(next.days.slice(0, 2)), JSON.stringify(previous.days.slice(1)))
  assert.equal(next.days[2].date, '2027-01-01')
  assert.ok(sample.mock.callCount() > 0)
  assert.ok(calibrated.mock.callCount() >= count + 6)
})

test('a successful live search supplies the third day, still without image payloads', async t => {
  photos(t)
  const previous = await buildSchedule(start)
  t.mock.method(globalThis, 'fetch', async () => Response.json(previous))
  const pool = candidates(5, 'new-day').slice(0, 18)
  t.mock.method(MetClient.prototype, 'sample', async () => pool.map(p => p.id))
  t.mock.method(MetClient.prototype, 'piece', async (id: number) => pool.find(p => p.id === id))
  const next = await buildSchedule(start + day, url)
  const last = next.days[2]
  assert.ok(last.pairs.flat().every(p => pool.some(item => p.id === item.id) && !p.cutout))
  assert.equal(last.edition, 4)
})

test('invalid origins, unavailable manifests and malformed records stop publication', async t => {
  const calibrated = photos(t)
  const previous = await buildSchedule(start)
  const count = calibrated.mock.callCount()
  let response = new Response(null, { status: 503 })
  const fetch = t.mock.method(globalThis, 'fetch', async () => response)
  for (const location of ['http://localhost/schedule.json', url + '?next=x', url.replace('.io/', '.io.example/')]) {
    await assert.rejects(buildSchedule(start, location))
  }
  assert.equal(fetch.mock.callCount(), 0)
  await assert.rejects(buildSchedule(start, url))
  for (const bad of [new Response('<!DOCTYPE html>'), new Response('x'.repeat(150_000)),
    Response.json({ days: [previous.days[0], previous.days[0], previous.days[2]] })]) {
    response = bad
    await assert.rejects(buildSchedule(start, url))
  }
  for (const changes of [
    { image: 'https://example.com/x.jpg' }, { source: 'javascript:alert(1)' },
    { title: '<script>' }, { dimensions: { Height: 9000 } }, { cutout: {} }, { mm: -1 },
  ]) {
    const invalid = structuredClone(previous)
    Object.assign(invalid.days[0].pairs[0][0], changes)
    response = Response.json(invalid)
    await assert.rejects(buildSchedule(start, url))
  }
  assert.equal(calibrated.mock.callCount(), count)
})
