import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import sharp from 'sharp'
import { candidates, featured } from '../src/exhibitions.ts'
import { compare, MAX_RATIO } from '../src/rules.ts'
import { curate } from '../src/curate.ts'
import type { Piece } from '../src/types.ts'
import { calibratedPairs, MetClient, metPiece, selectLive, Throttled } from '../server/met.ts'
import { createPublisher } from '../server/publication.ts'
import { createService } from '../server/service.ts'

const date = '2026-12-29'
const tomorrow = '2026-12-30'
const midnight = Date.parse(tomorrow)
const marker = (directory: string) => join(directory, 'balance-v2')
const mockCutout = (piece: Piece) => ({
  src: 'data:image/webp;base64,' + Buffer.from(String(piece.id)).toString('base64'),
  width: 250, height: 300, span: 290,
})
const calibrated = async (piece: Piece) => mockCutout(piece)

function openingFixture(date: string, edition: number) {
  assert.equal(edition, 1)
  const game = structuredClone(featured(date))
  for (const piece of game.pairs.flat()) piece.cutout = mockCutout(piece)
  return game
}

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
  assert.deepEqual(piece?.dimensions, { Height: 158.75031, Width: 90, Depth: 10 })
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
  // All three searches are enqueued at the same instant, independently of
  // wall-clock delays while the test runner initializes the fetch runtime.
  const response = new Response(null, { status: 429 })
  const time = Date.now()
  t.mock.method(Date, 'now', () => time)
  const fetch = t.mock.method(globalThis, 'fetch', async () => response)
  await assert.rejects(selectLive(tomorrow, 2, new AbortController().signal, false, []), Throttled)
  assert.equal(fetch.mock.callCount(), 1)
})

test('both slider endpoints remain reachable and an isolated outlier cannot force an impossible pair', () => {
  const pieces = candidates(0, 'range').slice(0, 6)
  const pool = [1, 8, 9, 16, 20, 30].map((mm, i) => ({ ...pieces[i], mm }))
  const ratios = curate(pool, 'endpoints').map(([a,b]) => compare(a.mm, b.mm).ratio)
  assert.ok(ratios.includes(MAX_RATIO))
  assert.ok(ratios.every(ratio => ratio <= MAX_RATIO))
  pool[0].mm = 0.9999
  assert.throws(() => curate(pool, 'unreachable'), RangeError)
})

test('replace rejected or malformed cutouts and reuse the calibrated objects in memory rounds', async () => {
  const pool = candidates(0, 'retry').slice(0, 24)
  const rejected = pool.slice(0, 6)
  const calls = new Set<number>()
  const pairs = await calibratedPairs(pool, 'retry', async piece => {
    assert.ok(!calls.has(piece.id))
    calls.add(piece.id)
    if (piece === rejected[0]) return { ...mockCutout(piece), span: 0 }
    if (piece === rejected[1]) return { ...mockCutout(piece), src: piece.image }
    if (rejected.includes(piece)) return
    return mockCutout(piece)
  }, new AbortController().signal)
  assert.ok(pairs)
  const firstSix = pairs.slice(0, 3).flat()
  assert.ok(calls.size >= 12)
  assert.ok(pairs.flat().every(p => p.cutout && !rejected.some(bad => bad.id === p.id)))
  assert.ok(pairs.slice(3).flat().every(piece => firstSix.includes(piece)))
  assert.ok(pool.every(piece => !piece.cutout))
})

test('live curation rejects unsuitable photos before pairing, then recovers the selected seed', async t => {
  const pool = candidates(3, 'vessels').slice(0, 18)
  const excluded = new Set(pool.slice(0, 4).map(piece => piece.id))
  t.mock.method(MetClient.prototype, 'sample', async () => pool.map(piece => piece.id))
  t.mock.method(MetClient.prototype, 'piece', async (id: number) => pool.find(piece => piece.id === id))
  t.mock.method(MetClient.prototype, 'cutout', async (piece: Piece) =>
    excluded.has(piece.id) ? undefined : mockCutout(piece))
  const signal = new AbortController().signal
  const first = await selectLive(tomorrow, 2, signal, false, [])
  assert.equal(first.game.pairs.length, 5)
  assert.ok(first.game.pairs.flat().every(piece => !!piece.cutout && !excluded.has(piece.id)))
  const second = await selectLive(tomorrow, 2, signal, false, [], {
    seed: first.seed, theme: first.game.theme,
  })
  assert.deepEqual(second, first)
})

test('an unavailable vision pipeline fails closed and never publishes an uncalibrated set', async t => {
  const directory = await temporary(t)
  const server = createPublisher({ directory, now: () => midnight, live: false, calibrate: async () => undefined })
  t.after(server.close)
  await assert.rejects(server.today(), /Too few calibrated/)
  assert.deepEqual(await readdir(marker(directory)), [])
  await assert.rejects(server.practice(tomorrow, '1study', new AbortController().signal), /Too few calibrated/)
})

test('recovery recognizes a changed mask or span without storing either in the marker', async t => {
  const directory = await temporary(t)
  const options = { directory, now: () => midnight, live: false as const, calibrate: calibrated }
  const server = createPublisher(options)
  t.after(server.close)
  await server.today()
  const raw = await readFile(join(marker(directory), tomorrow + '.json'), 'utf8')
  assert.doesNotMatch(raw, /webp|base64|span|width|image|cutout|mm|metmuseum/)
  for (const changed of [{span: 289}, {src: 'data:image/webp;base64,dGVzdA=='}]) {
    const recovered = createPublisher({
      ...options, calibrate: async piece => ({ ...mockCutout(piece), ...changed }),
    })
    t.after(recovered.close)
    await assert.rejects(recovered.today(), /changed/)
  }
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
    assert.equal(Boolean(await client.photo(image)), expected)
  }
  assert.deepEqual(fetch.mock.calls.map(call => call.arguments[0]), [image, image, image, image, cdn])
})

test('one publication across simultaneous requests and workers, no saved objects, pause on mismatch', async t => {
  const directory = await temporary(t)
  let reads = 0
  const options = {
    now: () => midnight - 1, directory,
    catalog: (date: string, edition: number) => { reads++; return openingFixture(date, edition) },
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
  assert.deepEqual(await readdir(marker(directory)), [date + '.json'])
  const saved = JSON.parse(await readFile(join(marker(directory), date + '.json'), 'utf8'))
  assert.deepEqual(Object.keys(saved).sort(), ['date', 'edition', 'fingerprint', 'seed', 'theme', 'version'])
  assert.equal(saved.fingerprint.length, 64)
  assert.doesNotMatch(JSON.stringify(saved), /560634|metmuseum|Faience/)
  const changed = createPublisher({ ...options, catalog: (date, edition) => {
    const game = openingFixture(date, edition)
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
    const game = { ...openingFixture(date, 1), date: day, edition, theme: 'Mixed Collection' }
    return { game, seed: recipe?.seed ?? 'chosen-seed' }
  }
  const options = { now: () => time, directory, live, catalog: openingFixture }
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
  assert.deepEqual(await readdir(marker(directory)), [date + '.json'])
  time = midnight
  const active = await service.today()
  assert.equal(active.edition, 2)
  assert.equal(active.date, tomorrow)
  assert.deepEqual(await readdir(marker(directory)), [tomorrow + '.json'])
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
    directory, now: () => time, calibrate: calibrated, catalog: openingFixture,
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
  assert.equal(chosen.edition, 2)
  assert.ok(chosen.pairs.flat().every(p => p.cutout))
  const recovery = createPublisher({ directory, now: () => time, live: false, calibrate: calibrated })
  t.after(recovery.close)
  assert.deepEqual(await recovery.today(), chosen)
})

test('an invalid catalog never consumes a publication marker', async t => {
  const directory = await temporary(t)
  const service = createPublisher({
    directory, now: () => midnight - 1, live: false,
    catalog: date => {
      const game = openingFixture(date, 1)
      game.pairs[4] = game.pairs[0]
      return game
    },
  })
  t.after(service.close)
  await assert.rejects(service.today(), /Unbalanced/)
  assert.deepEqual(await readdir(marker(directory)), [])
})

test('a paused day backs off under concurrent visitors, then accepts the original quiz once recovered', async t => {
  const directory = await temporary(t)
  let time = midnight - 3_600_000
  let reads = 0
  const service = createPublisher({
    directory, now: () => time, live: false,
    catalog: (date, edition) => {
      if (++reads < 3) throw new Error('Temporary outage')
      return openingFixture(date, edition)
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
  assert.deepEqual(await service.today(), openingFixture(date, 1))
  assert.equal(service.failures.recovery, 2)
})

test('HTTP API exposes only one round and rejects bad input or yesterday’s tab', async t => {
  let time = midnight - 3_600_000
  let reads = 0
  const api = createService({ now: () => time, directory: await temporary(t), live: false, catalog: openingFixture,
    calibrate: piece => { reads++; return calibrated(piece) },
  })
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
  assert.equal(reads, 0)
  await get(query + '5', 400)
  await get(query + '2&practice=x-y', 400)
  const practice = query + '3&practice=0differentGame'
  const [result, duplicate] = await Promise.all([get(practice, 200), get(practice, 200)])
  assert.equal(result.edition, 0)
  assert.deepEqual(duplicate, result)
  assert.equal(result.pair[0].cutout.span, 290)
  const prepared = reads
  assert.ok(prepared >= 6 && prepared <= 30)
  assert.deepEqual(await get(practice, 200), result)
  await get(query + '4&practice=0differentGame', 200)
  assert.equal(reads, prepared)
  time += 21 * 60_000
  await get(practice, 200)
  assert.equal(reads, 2 * prepared)
  time = midnight
  await get(query + '0', 409)
  assert.equal((await get('/api/today', 200)).edition, 2)
})
