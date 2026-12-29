import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import sharp from 'sharp'
import { makeMask } from '../server/mask.ts'
import { MetClient, selectLive, validCutout } from '../server/met.ts'
import { createPublisher, utcDate } from '../server/publication.ts'
import { validMask, type Mask } from '../src/mask.ts'
import { compare, MAX_RATIO } from '../src/rules.ts'
import { rooms } from '../src/themes.ts'
import type { Exhibition, Piece } from '../src/types.ts'

const origin = 'https://watermelon-elite.github.io/pocket-museum-of-scale/schedule.json'
const day = 86_400_000
const first = Date.parse('2026-12-29')
const editionFor = (date: string) => Math.max(1, 1 + (Date.parse(date) - first) / day)
const limit = 128 * 1024

function check(ok: unknown): asserts ok {
  if (!ok) throw new Error('Invalid schedule. Refusing to replace published games.')
}

function label(value: string) {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= 128 &&
    !/[<>\x00-\x1f]|data:|https?:/i.test(value)
}

// Project onto a small allowlist for newly curated and carried-over days.
// Photos, alpha masks and pixel measurements never enter schedule.json.
function metadata(piece: Piece, fresh: boolean): Piece {
  check(piece && typeof piece === 'object')
  const { id, title, clue, fact, axis, mm, image, source, theme, dimensions } = piece
  check(fresh ? validCutout(piece.cutout) : !('cutout' in piece))
  check(Number.isSafeInteger(id) && id > 0 && [title, clue, fact].every(label))
  check(rooms.some(([category, name]) => theme === name || theme === category))
  check(source === `https://www.metmuseum.org/art/collection/search/${id}`)
  check(typeof image === 'string' && image.length <= 500 &&
    /^https:\/\/images\.metmuseum\.org\/CRDImages\/[\w-]+\/web-large\/(?:[\w.,() '-]|%20)+\.jpe?g$/i.test(image))
  check(['Height', 'Width', 'Length', 'Diameter'].includes(axis) && dimensions && dimensions[axis] === mm)
  for (const [key, value] of Object.entries(dimensions)) {
    check(['Height', 'Width', 'Length', 'Diameter', 'Depth', 'Thickness'].includes(key))
    check(Number.isFinite(value) && value > 0 && value <= mm)
  }
  return { id, title, clue, fact, axis, mm, image, source, theme, dimensions }
}

function verified(game: Exhibition, fresh: boolean): Exhibition {
  check(game && typeof game === 'object')
  const { date, edition, theme } = game
  check(typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) && editionFor(date) === edition)
  check(utcDate(Date.parse(date)) === date && rooms.some(([, name]) => theme === name))
  check(Array.isArray(game.pairs) && game.pairs.length === 5)
  const objects = new Map<number, Piece>()
  const pairs = game.pairs.map((pair): [Piece, Piece] => {
    check(Array.isArray(pair) && pair.length === 2)
    const [a, b] = pair.map(piece => metadata(piece, fresh))
    for (const p of [a, b]) {
      check(!objects.has(p.id) || isDeepStrictEqual(objects.get(p.id), p))
      objects.set(p.id, p)
    }
    return [a, b]
  })
  const ids = pairs.flat().map(p => p.id)
  const answers = pairs.map(([a, b]) => compare(a.mm, b.mm))
  check(objects.size === 6 && new Set([...objects.values()].map(p => p.image)).size === 6)
  check(new Set(ids.slice(0, 6)).size === 6 && new Set(ids.slice(6)).size === 4)
  check(new Set(pairs.map(([a, b]) => [a.id, b.id].sort().join('/'))).size === 5)
  check(answers.every(answer => answer.ratio <= MAX_RATIO))
  check(new Set(answers.map(answer => answer.gap)).size === 3)
  check([2, 3].includes(answers.filter(answer => answer.side === 'left').length))
  return { date, edition, theme, pairs }
}

function program(entries: Exhibition[]): Exhibition[] {
  check(Array.isArray(entries) && entries.length === 3)
  const days = entries.map(entry => verified(entry, false))
  for (let i = 1; i < days.length; i++) check(Date.parse(days[i].date) - Date.parse(days[i-1].date) === day)
  return days
}

async function previous(url?: string): Promise<Exhibition[]> {
  if (!url) return []
  check(url === origin)
  const response = await fetch(url + '?build=' + Date.now(), {
    signal: AbortSignal.timeout(15_000), redirect: 'error', cache: 'no-store',
  })
  // A first deployment has no schedule yet. An outage is different: keep
  // the current deployment intact instead of silently changing today's quiz.
  if (response.status === 404) {
    await response.body?.cancel()
    return []
  }
  check(response.ok && response.body && Number(response.headers.get('content-length')) <= limit)
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const bytes of response.body) {
    size += bytes.byteLength
    check(size <= limit)
    chunks.push(bytes)
  }
  let value
  try {
    value = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new Error('Unable to read previous schedule.')
  }
  return program(value?.days)
}

export async function buildSchedule(now: number, previousUrl?: string, live = true) {
  const existing = await previous(previousUrl)
  const directory = await mkdtemp(join(tmpdir(), 'pocket-museum-pages-'))
  let time = now
  const publisher = createPublisher({ directory, now: () => time, live: false })
  const days: Exhibition[] = []
  try {
    for (let offset = 0; offset < 3; offset++) {
      time = now + offset * day
      const date = utcDate(time)
      const published = existing.find(game => game.date === date)
      if (published) {
        days.push(published)
        continue
      }
      // Cold boot uses the verified catalog to keep setup fast. A routine
      // refresh gets one bounded live search for the newly added third day.
      if (offset === 2 && live && existing.some(game => game.date === days[0].date)) {
        try {
          const avoid = days[1].pairs.slice(0, 3).flat().map(p => p.id)
          const result = await selectLive(date, editionFor(date), AbortSignal.timeout(85_000), false, avoid)
          days.push(verified(result.game, true))
          continue
        } catch {
          console.warn('Live curation unavailable. Checking catalog photographs instead.')
        }
      }
      days.push(verified(await publisher.today(), true))
    }
    return { days }
  } finally {
    publisher.close()
    await rm(directory, { recursive: true, force: true })
  }
}

export async function writeJson(path: string, text: string) {
  await writeFile(path + '.tmp', text)
  await rename(path + '.tmp', path)
}

export async function prepareMask(piece: Piece, client: MetClient, encode = makeMask) {
  const bytes = await client.photo(piece.image)
  if (!bytes) return
  const mask = await encode(piece, bytes)
  if (!validMask(mask, piece) || createHash('sha256').update(bytes).digest('hex') !== mask.sha256) return
  // Even a valid grayscale PNG could include the original photograph's
  // luminance. Only opacity may vary in a published sheet.
  const { data, info } = await sharp(Buffer.from(mask.alpha, 'base64'), { limitInputPixels: 560 * 560 })
    .raw().toBuffer({ resolveWithObject: true })
  if (info.channels !== 4) return
  for (let i = 0; i < data.length; i += 4) {
    if (data[i] !== 255 || data[i + 1] !== 255 || data[i + 2] !== 255) return
  }
  return mask
}

export async function publishSchedule(schedule: { days: Exhibition[] }, directory: string, encode = makeMask) {
  const days = program(schedule.days)
  const text = JSON.stringify({ days })
  check(Buffer.byteLength(text) <= limit)
  await mkdir(directory, { recursive: true })
  const client = new MetClient(AbortSignal.timeout(110_000))
  const files = new Set<string>()
  let count = 0
  for (const { date, pairs } of days) {
    const masks: Record<string, Mask> = {}
    // The first three rounds cover all six objects. Share one throttled
    // client, keep only two JPEGs in flight, and let missing entries fall
    // back to browser inference without disrupting the shared program.
    for (const pair of pairs.slice(0, 3)) {
      const batch = await Promise.allSettled(pair.map(piece => prepareMask(piece, client, encode)))
      for (const result of batch) {
        if (result.status === 'fulfilled' && result.value) masks[result.value.id] = result.value
      }
    }
    const name = `scale-${date}.json`
    files.add(name)
    count += Object.keys(masks).length
    await writeJson(join(directory, name), JSON.stringify({ date, masks }))
  }
  // Running schedule twice without a clean build must not create an archive.
  for (const name of await readdir(directory)) {
    if (/^scale-\d{4}-\d{2}-\d{2}\.json(?:\.tmp)?$/.test(name) && !files.has(name)) {
      await rm(join(directory, name), { force: true })
    }
  }
  await writeJson(join(directory, 'schedule.json'), text)
  return count
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const schedule = await buildSchedule(Date.now(), process.env.PREVIOUS_SCHEDULE_URL, process.env.MUSEUM_LIVE !== '0')
  const count = await publishSchedule(schedule, 'dist')
  console.log(`Verified three daily exhibitions starting ${schedule.days[0].date} with ${count}/18 temporary masks.`)
}
