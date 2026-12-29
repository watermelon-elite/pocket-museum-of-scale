import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import sharp from 'sharp'
import { buildSchedule, publishSchedule } from '../scripts/schedule.ts'
import { MetClient } from '../server/met.ts'
import { candidates } from '../src/exhibitions.ts'
import { validMask, type Mask } from '../src/mask.ts'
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

async function publication(t: TestContext) {
  photos(t)
  const schedule = await buildSchedule(start)
  // A single synthetic crop fits every item without depending on its actual photograph.
  for (const game of schedule.days) {
    for (const piece of game.pairs.flat()) {
      piece.axis = 'Height'
      piece.dimensions = { Height: piece.mm }
    }
  }
  const directory = await mkdtemp(join(tmpdir(), 'museum-sheets-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const read = (name: string) => readFile(join(directory, name), 'utf8')
  const sheet = async (date: string) => JSON.parse(await read(`scale-${date}.json`))
  return { directory, schedule, read, sheet }
}

function alpha(gray = 255) {
  const data = Buffer.alloc(48 * 48 * 2, gray)
  for (let i = 1; i < data.length; i += 2) data[i] = i % 256
  return sharp(data, { raw: { width: 48, height: 48, channels: 2 } })
    .toColourspace('b-w').png().toBuffer().then(png => png.toString('base64'))
}

function mask(id: number, bytes: Buffer, opacity: string): Mask {
  return {
    id, imageWidth: 240, imageHeight: 240, left: 80, top: 80, width: 48, height: 48, span: 48,
    sha256: createHash('sha256').update(bytes).digest('hex'), alpha: opacity,
  }
}

test('one temporary opacity sheet per day, one bounded download per distinct object, no archive', async t => {
  const { directory, schedule, read, sheet } = await publication(t)
  const original = JSON.stringify(schedule)
  const opacity = await alpha()
  let active = 0, peak = 0
  const fetch = t.mock.method(MetClient.prototype, 'photo', async (image: string) => {
    peak = Math.max(peak, ++active)
    await setImmediate()
    active--
    return Buffer.from(image)
  })
  await writeFile(join(directory, 'scale-2026-12-28.json'), 'stale')
  await writeFile(join(directory, 'scale-2026-12-28.json.tmp'), 'stale')
  await writeFile(join(directory, 'scale-logo.svg'), 'asset')
  const count = await publishSchedule(schedule, directory, async (p, bytes) => mask(p.id, bytes, opacity))
  assert.equal(count, 18)
  assert.equal(peak, 2)
  assert.deepEqual(fetch.mock.calls.map(call => call.arguments[0]),
    schedule.days.flatMap(game => game.pairs.slice(0, 3).flat().map(p => p.image)))
  assert.equal(await read('schedule.json'), original)
  assert.equal(JSON.stringify(schedule), original)
  assert.deepEqual((await readdir(directory)).sort(), [
    ...schedule.days.map(day => `scale-${day.date}.json`), 'scale-logo.svg', 'schedule.json',
  ])
  for (const game of schedule.days) {
    const data = await sheet(game.date)
    const expected = Object.fromEntries(game.pairs.slice(0, 3).flat().map(p => [
      p.id, mask(p.id, Buffer.from(p.image), opacity),
    ]))
    assert.deepEqual(data, { date: game.date, masks: expected })
    for (const piece of game.pairs.flat()) assert.ok(validMask(data.masks[piece.id], piece))
  }
})

test('failed downloads, invalid masks and grayscale data fall back per item, even on a full outage', async t => {
  const { directory, schedule, read, sheet } = await publication(t)
  const [white, gray] = await Promise.all([alpha(), alpha(90)])
  const pieces = schedule.days.flatMap(game => game.pairs.slice(0, 3).flat())
  const photos = t.mock.method(MetClient.prototype, 'photo', async (image: string) => {
    if (image === pieces[0].image) throw new Error('timeout')
    if (image === pieces[1].image) return
    return Buffer.from(image)
  })
  const written = await publishSchedule(schedule, directory, async (p, bytes) => {
    const good = mask(p.id, bytes, white)
    if (p.id === pieces[2].id) throw new Error('inference failed')
    if (p.id === pieces[3].id) return
    if (p.id === pieces[4].id) return { ...good, alpha: gray }
    if (p.id === pieces[6].id) return { ...good, sha256: '0'.repeat(64) }
    if (p.id === pieces[7].id) return { ...good, id: 0 }
    if (p.id === pieces[8].id) return { ...good, alpha: white.repeat(1000) }
    if (p.id === pieces[9].id) return { ...good, photo: 'private' }
    return good
  })
  assert.equal(written, 9)
  assert.deepEqual(Object.keys((await sheet(schedule.days[0].date)).masks), [String(pieces[5].id)])
  assert.equal(Object.keys((await sheet(schedule.days[1].date)).masks).length, 2)
  assert.equal(Object.keys((await sheet(schedule.days[2].date)).masks).length, 6)
  photos.mock.mockImplementation(async () => { throw new Error('outage') })
  assert.equal(await publishSchedule(schedule, directory), 0)
  assert.equal(await read('schedule.json'), JSON.stringify(schedule))
  for (const { date } of schedule.days) assert.deepEqual(await sheet(date), { date, masks: {} })
})
