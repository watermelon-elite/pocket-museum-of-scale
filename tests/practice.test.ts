import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import sharp from 'sharp'
import { publishPractice } from '../scripts/practice.ts'
import { MetClient } from '../server/met.ts'
import { curate } from '../src/curate.ts'
import { candidates } from '../src/exhibitions.ts'
import { eligible } from '../src/geometry.ts'
import { validMask, type Mask } from '../src/mask.ts'
import { rooms } from '../src/themes.ts'
import type { Piece } from '../src/types.ts'

const start = Date.parse('2026-12-29T23:59:59Z')
const catalog = candidates(0, 'test')

async function setup(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), 'museum-practice-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const read = (room: number) => readFile(join(directory, `practice-${room}.json`), 'utf8')
  return { directory, read }
}

// Fake the foreground estimate but preserve real catalog proportions and
// the same PNG, checksum and crop checks as a production deployment.
async function calibrate(piece: Piece, bytes: Buffer): Promise<Mask | undefined> {
  if (!eligible(piece, bytes.length)) return
  const { dimensions: d = {}, axis, mm } = piece
  const pixels = (n = mm) => Math.max(22, Math.round(160 * n / mm))
  const width = axis === 'Height' ? pixels(d.Width || d.Diameter || d.Length) : 160
  let height = 160
  if (axis === 'Width') height = pixels(d.Height || d.Length)
  if (axis === 'Length') height = pixels(Math.max(d.Width || 0, d.Height || 0, d.Diameter || 0) || mm / 2)
  const data = Buffer.alloc(width * height * 2, 255)
  data[1] = 0
  const png = await sharp(data, { raw: { width, height, channels: 2 } }).toColourspace('b-w').png().toBuffer()
  return {
    id: piece.id, imageWidth: 200, imageHeight: 200, left: 12, top: 12, width, height, span: 160,
    sha256: createHash('sha256').update(bytes).digest('hex'), alpha: png.toString('base64'),
  }
}

test('all eight practice rooms and the mixed room get small reshufflable daily selections', async t => {
  const { directory, read } = await setup(t)
  const requested: string[] = []
  let active = 0, peak = 0
  t.mock.method(MetClient.prototype, 'photo', async (image: string) => {
    requested.push(image)
    peak = Math.max(peak, ++active)
    await setImmediate()
    active--
    return Buffer.from(image)
  })
  assert.equal(await publishPractice(start, directory, calibrate), 9)
  assert.equal(peak, 2)
  assert.equal(requested.length, new Set(requested).size)
  assert.deepEqual((await readdir(directory)).sort(), rooms.map((_, room) => `practice-${room}.json`))
  const files = await Promise.all(rooms.map((_, room) => read(room)))
  for (const [room, file] of files.entries()) {
    const data = JSON.parse(file)
    assert.deepEqual(Object.keys(data).sort(), ['date', 'ids', 'masks'])
    assert.equal(data.date, '2026-12-29')
    assert.equal(data.ids.length, 6)
    assert.equal(new Set(data.ids).size, 6)
    assert.deepEqual(Object.keys(data.masks).sort(), data.ids.map(String).sort())
    const pieces = catalog.filter(p => data.ids.includes(p.id))
    assert.equal(pieces.length, 6)
    for (const p of pieces) {
      assert.ok(requested.includes(p.image))
      assert.ok(validMask(data.masks[p.id], p))
    }
    if (room === 0) {
      assert.ok(new Set(pieces.map(p => p.theme)).size > 1)
    } else {
      const pool = catalog.filter(p => p.theme === rooms[room][0])
      assert.ok(pieces.every(p => pool.includes(p)))
      const attempts = pool.filter(p => requested.includes(p.image)).length
      assert.ok(attempts >= 6 && attempts <= 16)
    }
    for (const seed of ['first', 'second', 'third']) assert.equal(curate(pieces, seed).length, 5)
  }
  await publishPractice(start, directory, calibrate)
  assert.deepEqual(await Promise.all(rooms.map((_, room) => read(room))), files)
  await publishPractice(start + 1000, directory, calibrate)
  const next = JSON.parse(await read(0))
  assert.equal(next.date, '2026-12-30')
  assert.notDeepEqual(next.ids, JSON.parse(files[0]).ids)
})

test('one unavailable room exhausts its budget without blocking other rooms or keeping stale packs', async t => {
  const { directory, read } = await setup(t)
  await writeFile(join(directory, 'practice-1.json'), 'stale')
  let failed = 0, rejected = 0
  t.mock.method(MetClient.prototype, 'photo', async (image: string) => {
    if (catalog.find(p => p.image === image)?.theme === rooms[1][0]) {
      failed++
      throw new Error('unavailable')
    }
    return Buffer.from(image)
  })
  const written = await publishPractice(start, directory, async (piece, bytes) => {
    if (piece.theme === rooms[2][0] && rejected++ < 2) return
    return calibrate(piece, bytes)
  })
  assert.equal(failed, 16)
  assert.ok(rejected >= 8)
  assert.equal(written, 8)
  await assert.rejects(read(1), { code: 'ENOENT' })
  assert.equal(JSON.parse(await read(2)).ids.length, 6)
  assert.equal(JSON.parse(await read(0)).ids.length, 6)
})

test('an expired budget or Met throttling stops the whole practice refresh', async t => {
  const { directory } = await setup(t)
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 429 }))
  await writeFile(join(directory, 'schedule.json'), 'untouched')
  assert.equal(await publishPractice(start, directory, calibrate, AbortSignal.abort()), 0)
  assert.equal(fetch.mock.callCount(), 0)
  assert.equal(await publishPractice(start, directory, calibrate), 0)
  assert.equal(fetch.mock.callCount(), 1)
  fetch.mock.mockImplementation(async () => new Response(null, { status: 403 }))
  assert.equal(await publishPractice(start, directory, calibrate), 0)
  assert.equal(fetch.mock.callCount(), 2)
  assert.deepEqual(await readdir(directory), ['schedule.json'])
})
