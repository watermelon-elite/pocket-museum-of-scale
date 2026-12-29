import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import sharp from 'sharp'
import { daily } from '../src/exhibitions.ts'
import { MetClient, metPiece, selectLive, Throttled } from '../server/met.ts'
import { createPublisher } from '../server/publication.ts'
import { createService } from '../server/service.ts'

const date = '2026-12-29'
const tomorrow = '2026-12-30'
const midnight = Date.parse(tomorrow)

async function temporary(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), 'museum-test-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  return directory
}

test('take the longest overall axis and reject ambiguous records, rights or sources', () => {
  const overall = { elementName: 'Overall', elementMeasurements: { Height: 15.875031, Width: 9, Depth: 1 } }
  const entry = {
    objectID: 123, title: 'Pendant', medium: 'Gold', objectDate: '16th century', isPublicDomain: true,
    objectURL: 'https://www.metmuseum.org/art/collection/search/123',
    primaryImageSmall: 'https://images.metmuseum.org/CRDImages/ao/web-large/DP123.jpg',
    measurements: [overall], dimensions: '6 1/4 × 3 9/16 × 3/8 in. (15.9 × 9 × 1 cm)',
  }
  const piece = metPiece(entry, 123, 'Adornments')
  assert.equal(piece?.mm, 158.75031)
  assert.equal(piece?.axis, 'Height')
  for (const changed of [
    { objectID: 321 }, { isPublicDomain: false }, { title: 'Small Pendant' },
    { primaryImageSmall: 'https://example.com/DP123.jpg' }, { objectURL: '' },
    { measurements: [overall, overall] }, { measurements: [{ ...overall, elementDescription: 'base' }] },
    { measurements: [{ ...overall, elementMeasurements: { Height: -4 } }] },
    { measurements: [{ ...overall, elementMeasurements: { Unknown: 5 } }] },
    { dimensions: '15.9 × 9 × 1 mm' }, { dimensions: '15.9 × 3 × 1 cm' },
    { dimensions: '3 × 2 × 1 in. (15.9 × 9 × 1 cm)' },
    { dimensions: 'Framed (15.9 × 9 × 1 cm)' }, { medium: '' }, { objectDate: '' },
  ]) assert.equal(metPiece({ ...entry, ...changed }, 123, 'Adornments'), undefined)
})

test('upstream throttling stops all queued searches', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 429 }))
  await assert.rejects(selectLive(tomorrow, 2, new AbortController().signal, false, []), Throttled)
  assert.equal(fetch.mock.callCount(), 1)
})

test('decode photos through The Met CDN redirect, rejecting escaped hosts, corrupt files and oversize bodies', async t => {
  const image = 'https://images.metmuseum.org/CRDImages/ao/web-large/DP123.jpg'
  const cdn = image.replace('images.', 'images2.')
  const fixture = await sharp({ create: {
    width: 200, height: 200, background: 'white', channels: 3,
  } }).jpeg().toBuffer()
  const replies = [
    Response.redirect('https://example.com/DP123.jpg'),
    new Response(new Uint8Array([255, 216, 17])),
    new Response('large', { headers: { 'Content-Length': '4000001' } }),
    Response.redirect(cdn),
    new Response(new Uint8Array(fixture)),
  ]
  const fetch = t.mock.method(globalThis, 'fetch', async () => replies.shift())
  for (const expected of [false, false, false, true]) {
    const client = new MetClient(new AbortController().signal)
    assert.equal(await client.validImage(image), expected)
  }
  assert.deepEqual(fetch.mock.calls.map(call => call.arguments[0]), [image, image, image, image, cdn])
})

test('one publication across simultaneous requests and workers, no saved objects, pause on mismatch', async t => {
  const directory = await temporary(t)
  let reads = 0
  const options = {
    now: () => midnight - 1, directory,
    catalog: (date: string, edition: number) => { reads++; return daily(date, edition) },
  }
  const a = createPublisher(options)
  const b = createPublisher(options)
  t.after(() => { a.close(); b.close() })
  const first = a.today()
  assert.equal(a.today(), first)
  const [left, right] = await Promise.all([first, b.today()])
  assert.deepEqual(left, right)
  assert.equal(left.edition, 1)
  assert.ok(reads <= 3)
  assert.deepEqual(await readdir(directory), [date + '.json'])
  const saved = JSON.parse(await readFile(join(directory, date + '.json'), 'utf8'))
  assert.deepEqual(Object.keys(saved).sort(), ['date', 'edition', 'fingerprint', 'seed', 'theme', 'version'])
  assert.equal(saved.fingerprint.length, 64)
  assert.doesNotMatch(JSON.stringify(saved), /560634|metmuseum|Faience/)
  const changed = createPublisher({ ...options, catalog: (date, edition) => {
    const game = structuredClone(daily(date, edition))
    game.pairs[0]![0].mm++
    return game
  } })
  t.after(changed.close)
  await assert.rejects(changed.today(), /changed/)
  assert.equal(changed.failures.recovery, 1)
})

test('prepare at 23:30, broaden once, publish only at midnight, recover only the saved seed', async t => {
  const directory = await temporary(t)
  let time = midnight - 30 * 60_000 - 1
  const attempts: string[] = []
  const live: typeof selectLive = async (day, edition, _signal, mixed, previous, recipe) => {
    attempts.push(recipe?.seed ?? (mixed ? 'mixed' : 'normal'))
    if (!recipe && !mixed) throw new Error('Too few objects')
    if (!recipe) assert.equal(new Set(previous).size, 6)
    const game = { ...daily(date, 1), date: day, edition, theme: 'Mixed Collection' }
    return { game, seed: recipe?.seed ?? 'chosen-seed' }
  }
  const options = { now: () => time, directory, live }
  const service = createPublisher(options)
  t.after(service.close)
  await service.tick()
  assert.equal(attempts.length, 0)
  time++
  await Promise.all([service.tick(), service.tick()])
  assert.deepEqual(attempts, ['normal'])
  time += 5 * 60_000
  await service.tick()
  assert.deepEqual(attempts, ['normal', 'mixed'])
  assert.deepEqual(await readdir(directory), [date + '.json'])
  time = midnight
  const active = await service.today()
  assert.equal(active.edition, 2)
  assert.equal(active.date, tomorrow)
  assert.deepEqual(await readdir(directory), [tomorrow + '.json'])
  const restart = createPublisher(options)
  t.after(restart.close)
  assert.deepEqual(await restart.today(), active)
  assert.deepEqual(attempts, ['normal', 'mixed', 'chosen-seed'])
})

test('throttled preparation falls back to one catalog quiz without retrying or overwriting a published day', async t => {
  const directory = await temporary(t)
  let time = midnight - 30 * 60_000
  let calls = 0
  const service = createPublisher({
    directory, now: () => time,
    live: async () => { calls++; throw new Throttled() },
  })
  t.after(service.close)
  await service.tick()
  time = midnight - 1
  await service.tick()
  assert.equal(calls, 1)
  assert.equal(service.failures.preparation, 1)
  time++
  const chosen = await service.today()
  assert.deepEqual(chosen, daily(tomorrow, 2))
  const recovery = createPublisher({ directory, now: () => time, live: false })
  t.after(recovery.close)
  assert.deepEqual(await recovery.today(), chosen)
})

test('an invalid catalog never consumes a publication marker', async t => {
  const directory = await temporary(t)
  const service = createPublisher({
    directory, now: () => midnight - 1, live: false,
    catalog: (date, edition) => {
      const game = daily(date, edition)
      game.pairs[4] = game.pairs[0]
      return game
    },
  })
  t.after(service.close)
  await assert.rejects(service.today(), /Unbalanced/)
  assert.deepEqual(await readdir(directory), [])
})

test('a paused day backs off under concurrent visitors, then accepts the original quiz once recovered', async t => {
  const directory = await temporary(t)
  let time = midnight - 3_600_000
  let reads = 0
  const service = createPublisher({
    directory, now: () => time, live: false,
    catalog: (date, edition) => {
      if (++reads < 3) throw new Error('Temporary outage')
      return daily(date, edition)
    },
  })
  t.after(service.close)
  await assert.rejects(service.today(), /Temporary/)
  assert.equal(service.retryAfter(), 120)
  await Promise.all(Array.from({ length: 10 }, () => assert.rejects(service.today(), /Temporary/)))
  assert.equal(reads, 1)
  time += 120_000
  await assert.rejects(service.today(), /Temporary/)
  assert.equal(service.retryAfter(), 600)
  time += 600_000
  assert.deepEqual(await service.today(), daily(date, 1))
  assert.equal(service.failures.recovery, 2)
})

test('HTTP API exposes only one round and rejects bad input or yesterday’s tab', async t => {
  let time = midnight - 100
  const api = createService({ now: () => time, directory: await temporary(t), live: false })
  t.after(api.close)
  async function get(url: string, expected: number) {
    let body = ''
    let status = 0
    const response = {
      writeHead(code: number, headers: Record<string, string>) {
        status = code
        assert.equal(headers['Cache-Control'], 'no-store')
      },
      end(value: string) { body = value },
    }
    await api.handle({ method: 'GET', url } as IncomingMessage, response as unknown as ServerResponse)
    assert.equal(status, expected)
    return JSON.parse(body)
  }
  const info = await get('/api/today', 200)
  assert.equal(info.date, date)
  assert.equal(info.closes, tomorrow + 'T00:00:00.000Z')
  assert.equal(info.pair, undefined)
  const query = '/api/round?date=' + date + '&index='
  const first = await get(query + '0', 200)
  assert.equal(first.pair.length, 2)
  assert.equal(first.pairs, undefined)
  assert.deepEqual(first.pair.map((piece: { mm: number }) => piece.mm), [37, 200])
  await get(query + '5', 400)
  await get(query + '2&practice=x-y', 400)
  const practice = query + '3&practice=0differentGame'
  const result = await get(practice, 200)
  assert.equal(result.edition, 0)
  assert.deepEqual(await get(practice, 200), result)
  time = midnight
  await get(query + '0', 409)
  assert.equal((await get('/api/today', 200)).edition, 2)
})
