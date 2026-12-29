import assert from 'node:assert/strict'
import test from 'node:test'
import pieces from '../catalog/pieces.json' with { type: 'json' }
import { daily, practice } from '../src/exhibitions.ts'
import { compare } from '../src/rules.ts'
import { rooms } from '../src/themes.ts'
import type { Exhibition } from '../src/types.ts'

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

function checkGame({ pairs, theme }: Exhibition, seen: Set<number>) {
  const room = rooms.find(([, name]) => name === theme)
  assert.ok(room)
  assert.equal(pairs.length, 5)
  const entries = pairs.flat()
  for (const piece of entries) {
    assert.ok(ids.has(piece.id))
    if (room[0] !== 'All') assert.equal(piece.theme, room[0])
    seen.add(piece.id)
  }
  const order = entries.map(p => p.id)
  assert.equal(new Set(order.slice(0, 6)).size, 6)
  assert.equal(new Set(order.slice(6)).size, 4)
  assert.equal(new Set(order).size, 6)
  assert.equal(new Set(pairs.map(([a, b]) => [a.id, b.id].sort().join('/'))).size, 5)
  const answers = pairs.map(([a, b]) => compare(a.mm, b.mm))
  assert.equal(new Set(answers.map(a => a.gap)).size, 3)
  assert.ok([2, 3].includes(answers.filter(answer => answer.side === 'left').length))
  return order.join('/')
}

test('the opening exhibition reproduces all five measurements from the plan', () => {
  const game = daily('2026-12-29', 1)
  assert.equal(game.theme, 'Animal Shapes')
  assert.deepEqual(game.pairs.map(pair => pair.map(p => p.mm)), [
    [37, 200], [82, 44], [120, 289], [120, 82], [37, 44],
  ])
})

test('365 published editions are repeatable, balanced and draw broadly from the collection', () => {
  const seen = new Set<number>()
  const schedules = new Set<string>()
  for (let edition = 1; edition <= 365; edition++) {
    const date = new Date(Date.UTC(2027, 0, edition)).toISOString().slice(0, 10)
    const game = daily(date, edition)
    assert.equal(game.date, date)
    assert.equal(game.edition, edition)
    assert.deepEqual(daily(date, edition), game)
    schedules.add(checkGame(game, seen))
  }
  assert.ok(seen.size >= Math.min(200, Math.ceil(ids.size * 0.8)))
  assert.ok(schedules.size >= 350)
})

test('practice varies by seed, respects room choice and leaves the daily schedule intact', () => {
  const date = '2027-01-15'
  const today = daily(date, 15)
  const seen = new Set<number>()
  const schedules = new Set<string>()
  for (const [index, [, name]] of rooms.entries()) {
    for (let n = 0; n < 24; n++) {
      const seed = String(index) + n.toString(16).padStart(15, '0')
      const game = practice(date, seed)
      assert.equal(game.edition, 0)
      assert.equal(game.date, date)
      assert.ok(game.theme === name || game.theme === rooms[0][1])
      assert.deepEqual(practice(date, seed), game)
      schedules.add(checkGame(game, seen))
    }
  }
  assert.ok(seen.size >= Math.min(200, Math.ceil(ids.size * 0.7)))
  assert.ok(schedules.size >= 20 * rooms.length)
  assert.deepEqual(daily(date, 15), today)
})

test('a six-game practice series introduces 36 unique pieces per room', () => {
  for (const [index, [, theme]] of rooms.entries()) {
    const unique = new Set<number>()
    const series = String(index) + 'ba569fedc003bc86530a1527'
    for (let slot = 0; slot < 6; slot++) {
      const game = practice('2026-12-29', series + slot)
      assert.equal(game.theme, theme)
      checkGame(game, unique)
    }
    assert.equal(unique.size, 36)
  }
})
