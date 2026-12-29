import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import pieces from '../catalog/pieces.json' with { type: 'json' }
import { MetClient } from '../server/met.ts'
import { createPublisher } from '../server/publication.ts'
import { compare, MAX_RATIO } from '../src/rules.ts'
import { rooms } from '../src/themes.ts'
import type { Exhibition, Piece } from '../src/types.ts'

const ids = new Set(pieces.map(p => p.id))

test('the playable catalog includes hundreds of distinct objects', () => {
  assert.ok(ids.size >= 200, 'The collection must support at least 200 distinct objects.')
})

test('each object has a unique source and photograph, a valid axis and spoiler-free clues', () => {
  assert.equal(ids.size, pieces.length)
  for (const field of ['source', 'image'] as const) {
    assert.equal(new Set(pieces.map(p => p[field])).size, pieces.length)
  }
  for (const p of pieces) {
    const hint = 'Check catalog ID ' + p.id
    assert.ok(Number.isSafeInteger(p.id) && p.id > 0, hint)
    assert.ok(Number.isFinite(p.mm) && p.mm > 0, hint)
    assert.match(p.axis, /^(Height|Width|Length|Depth|Diameter|Thickness)$/, hint)
    const dimensions = new Map(Object.entries(p.dimensions))
    const values = [...dimensions.values()]
    assert.ok(values.every((n): n is number => Number.isFinite(n) && Number(n) > 0), hint)
    assert.equal(dimensions.get(p.axis), p.mm, hint)
    assert.equal(Math.max(...values), p.mm, hint)
    assert.ok(!('cutout' in p), hint)
    assert.ok(rooms.some(([category]) => category === p.theme), hint)
    for (const text of [p.title, p.clue, p.fact]) {
      assert.ok(text.trim().length > 0, hint)
      assert.doesNotMatch(text, /[<>\r\n]/, hint)
    }
    assert.doesNotMatch(p.title + ' ' + p.clue, /\d\s*(mm|cm|m|inches|feet|millimeters|centimeters)\b/i, hint)

    const source = new URL(p.source)
    const image = new URL(p.image)
    for (const url of [source, image]) {
      assert.equal(url.protocol, 'https:', hint)
      assert.equal(url.username + url.password + url.port + url.search + url.hash, '', hint)
      assert.doesNotThrow(() => decodeURIComponent(url.pathname), hint)
    }
    if (source.hostname === 'www.metmuseum.org') {
      assert.equal(source.pathname, '/art/collection/search/' + p.id, hint)
      assert.equal(image.hostname, 'images.metmuseum.org', hint)
      assert.match(image.pathname, /^\/CRDImages\/[\w-]+\/web-large\/[^/]+\.jpe?g$/i, hint)
    } else {
      assert.equal(source.hostname, 'www.clevelandart.org', hint)
      assert.match(source.pathname, /^\/art\/[^/]+$/, hint)
      assert.equal(image.hostname, 'openaccess-cdn.clevelandart.org', hint)
      assert.match(image.pathname, /^\/[^/]+\/[^/]+\.jpe?g$/i, hint)
    }
  }
})

const firstDay = Date.parse('2026-12-29T12:00:00Z')
const rejected = (id: number) => id % 4 === 0

// Exercise the actual publisher, including opening selection, timed slots,
// room fallback, calibration retries and recovery markers. Replace only
// external photo work with a stable per-object outcome.
async function museum(t: TestContext, now = () => firstDay) {
  const directory = await mkdtemp(join(tmpdir(), 'collection-test-'))
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new Error('Unexpected network call') })
  const failures = new Set<number>()
  const calibrate = async (piece: Piece) => {
    if (rejected(piece.id)) {
      failures.add(piece.id)
      return undefined
    }
    return {
      src: 'data:image/webp;base64,' + Buffer.from(String(piece.id)).toString('base64'),
      width: 200, height: 300, span: piece.axis === 'Height' ? 300 : 200,
    }
  }
  t.mock.method(MetClient.prototype, 'cutout', calibrate)
  const options = { directory, now, live: false as const, calibrate }
  const publisher = createPublisher(options)
  t.after(async () => {
    publisher.close()
    await rm(directory, { recursive: true, force: true })
    assert.equal(fetch.mock.callCount(), 0)
  })
  return { publisher, options, failures }
}

function checkGame({ pairs, theme }: Exhibition, seen: Set<number>) {
  const room = rooms.find(([, name]) => name === theme)
  assert.ok(room)
  assert.equal(pairs.length, 5)
  const entries = pairs.flat()
  for (const piece of entries) {
    assert.ok(ids.has(piece.id))
    assert.ok(!rejected(piece.id))
    assert.ok(piece.cutout && piece.cutout.span > 0)
    assert.equal(Buffer.from(piece.cutout.src.split(',')[1], 'base64').toString(), String(piece.id))
    if (room[0] !== 'All') assert.equal(piece.theme, room[0])
    seen.add(piece.id)
  }
  const order = entries.map(p => p.id)
  assert.equal(new Set(order.slice(0, 6)).size, 6)
  assert.equal(new Set(order.slice(6)).size, 4)
  assert.equal(new Set(order).size, 6)
  assert.equal(new Set(pairs.map(([a, b]) => [a.id, b.id].sort().join('/'))).size, 5)
  const answers = pairs.map(([a, b]) => compare(a.mm, b.mm))
  assert.ok(answers.every(answer => answer.ratio > 1 && answer.ratio <= MAX_RATIO))
  assert.equal(new Set(answers.map(a => a.gap)).size, 3)
  assert.ok([2, 3].includes(answers.filter(answer => answer.side === 'left').length))
  return order.join('/')
}

test('the opening exhibition uses five calibrated pairs', async t => {
  const { publisher } = await museum(t)
  const game = await publisher.today()
  checkGame(game, new Set())
  assert.equal(game.theme, 'Animal Shapes')
  assert.deepEqual(game.pairs.map(pair => pair.map(p => p.mm)), [
    [37, 200], [127, 60], [51, 171], [171, 127], [51, 60],
  ])
})

test('365 published editions recover the same balanced rounds after photo rejections', async t => {
  let time = firstDay
  const { publisher, options, failures } = await museum(t, () => time)
  const seen = new Set<number>()
  const schedules = new Set<string>()
  for (let edition = 1; edition <= 365; edition++) {
    time = firstDay + (edition - 1) * 86_400_000
    const date = new Date(time).toISOString().slice(0, 10)
    const game = await publisher.today()
    assert.equal(game.date, date)
    assert.equal(game.edition, edition)
    const restarted = createPublisher(options)
    try {
      assert.deepEqual(await restarted.today(), game)
    } finally {
      restarted.close()
    }
    schedules.add(checkGame(game, seen))
  }
  assert.ok(failures.size > 100)
  assert.ok(seen.size >= 365, 'A year should show at least one distinct object per day on average.')
  assert.equal(schedules.size, 365)
})

test('practice varies by seed, respects room choice and leaves the daily schedule intact', async t => {
  const date = '2027-01-15'
  const { publisher, failures } = await museum(t, () => Date.parse(date))
  const signal = new AbortController().signal
  const today = structuredClone(await publisher.today())
  const seen = new Set<number>()
  const schedules = new Set<string>()
  for (const [index, [, name]] of rooms.entries()) {
    for (let n = 0; n < 24; n++) {
      const seed = String(index) + Math.floor(n / 6).toString(16).padStart(24, '0') + (n % 6)
      const game = await publisher.practice(date, seed, signal)
      assert.equal(game.edition, 0)
      assert.equal(game.date, date)
      assert.ok(game.theme === name || game.theme === rooms[0][1])
      assert.deepEqual(await publisher.practice(date, seed, signal), game)
      schedules.add(checkGame(game, seen))
    }
  }
  assert.ok(failures.size > 100)
  assert.ok(seen.size >= 400)
  assert.ok(schedules.size >= 20 * rooms.length)
  assert.deepEqual(await publisher.today(), today)
})

test('a six-game practice series introduces 36 unique calibrated pieces per room', async t => {
  const { publisher } = await museum(t)
  const signal = new AbortController().signal
  for (const [index, [, theme]] of rooms.entries()) {
    const unique = new Set<number>()
    const series = String(index) + 'ba569fedc003bc86530a1527'
    for (let slot = 0; slot < 6; slot++) {
      const game = await publisher.practice('2026-12-29', series + slot, signal)
      assert.equal(game.theme, theme)
      checkGame(game, unique)
    }
    assert.equal(unique.size, 36)
  }
})
