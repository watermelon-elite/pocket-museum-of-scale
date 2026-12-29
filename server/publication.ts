import { createHash, randomUUID } from 'node:crypto'
import { link, mkdir, readdir, readFile, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { candidates, featured } from '../src/exhibitions.ts'
import { compare, MAX_RATIO } from '../src/rules.ts'
import { rooms } from '../src/themes.ts'
import type { Exhibition } from '../src/types.ts'
import {
  calibratedPairs, MetClient, requestLanes, selectLive, Throttled, validCutout,
  type Calibrate, type Selection,
} from './met.ts'

const day = 86_400_000
const opening = Date.parse('2026-12-29T00:00:00Z')
const editionFor = (date: string) => Math.max(1, 1 + (Date.parse(date) - opening) / day)
export const utcDate = (time: number) => new Date(time).toISOString().slice(0, 10)

type Publication = {
  date: string
  edition: number
  theme: string
  seed: string
  version: number
  fingerprint: string
}

function publication({ game, seed }: Selection): Publication {
  const { date, edition, theme, pairs } = game
  const ids = pairs.flat().map(piece => piece.id)
  const combinations = pairs.map(pair => pair.map(piece => piece.id).sort().join('/'))
  const answers = pairs.map(([left, right]) => compare(left.mm, right.mm))
  const leftWins = answers.filter(answer => answer.side === 'left').length
  if (pairs.length !== 5 || answers.some(answer => answer.ratio > MAX_RATIO) ||
      new Set(ids).size !== 6 || new Set(ids.slice(0, 6)).size !== 6 ||
      new Set(ids.slice(6)).size !== 4 || new Set(combinations).size !== 5 ||
      new Set(answers.map(answer => answer.gap)).size !== 3 || leftWins < 2 || leftWins > 3)
    throw new Error('Unbalanced exhibition')
  if (pairs.flat().some(piece => !validCutout(piece.cutout)))
    throw new Error('Missing object calibration')
  // Include the visible photograph and calibration in the fingerprint.
  // No image, measurements, object ID or URL is written to the marker.
  const ordered = pairs.map(pair => pair.map(piece => [
    piece.id, piece.image, piece.source, piece.title, piece.clue, piece.fact, piece.axis, piece.mm, piece.theme,
    Object.entries(piece.dimensions ?? {}).sort(),
    piece.cutout && [piece.cutout.width, piece.cutout.height, piece.cutout.span,
      createHash('sha256').update(piece.cutout.src).digest('hex')],
  ]))
  const fingerprint = createHash('sha256').update(JSON.stringify(ordered)).digest('hex')
  return { date, edition, theme, seed, version: 2, fingerprint }
}

async function readPublication(file: string): Promise<Publication | undefined> {
  try {
    return JSON.parse(await readFile(file, 'utf8'))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
}

// A hard link publishes the entire small marker atomically and cannot
// overwrite a winner, even if two server workers cross midnight together.
async function tryPublish(file: string, data: Publication) {
  const temporary = file + '.' + randomUUID()
  await writeFile(temporary, JSON.stringify(data), { flag: 'wx', flush: true })
  try {
    await link(temporary, file)
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    return false
  } finally {
    await unlink(temporary)
  }
}

type Tomorrow = {
  date: string
  attempts: number
  retryAt: number
  controller: AbortController
  selection?: Selection
}

export interface PublisherOptions {
  directory?: string
  now?: () => number
  live?: typeof selectLive | false
  catalog?: (date: string, edition: number) => Exhibition
  calibrate?: Calibrate
}

export function createPublisher(options: PublisherOptions = {}) {
  const directory = join(options.directory ?? process.env.MUSEUM_STATE_DIR ?? '.museum', 'balance-v2')
  const now = options.now ?? Date.now
  const lanes = requestLanes()
  const live = options.live ?? (process.env.MUSEUM_LIVE === '0' ? false : selectLive)
  let active: { date: string; game: Promise<Exhibition>; controller: AbortController } | undefined
  let tomorrow: Tomorrow | undefined
  let retryAt = 0
  let recoveryAttempts = 0
  let closed = false
  const failures = { preparation: 0, recovery: 0 }

  async function fromCatalog(
    date: string, edition: number, signal: AbortSignal, saved?: Publication, practiceSeed?: string,
  ): Promise<Selection> {
    const seed = practiceSeed ?? 'catalog-v2/' + date
    if (edition === 1) {
      if (options.catalog) return { game: options.catalog(date, edition), seed }
      const { opening } = await import('./opening.ts')
      return { game: await opening(featured(date), signal, new MetClient(signal, lanes)), seed }
    }
    const room = saved ? rooms.findIndex(([, theme]) => theme === saved.theme)
      : practiceSeed ? Number(practiceSeed[0]) || 0 : edition % rooms.length
    const firstRoom = rooms[room] ? room : 0
    const client = new MetClient(signal, lanes)
    const calibrate = options.calibrate ?? (piece => client.cutout(piece))
    // A recovering publication uses only the saved room. A new selection
    // may broaden to the mixed collection if this room has too few keepers.
    const choices = firstRoom && !saved ? [firstRoom, 0] : [firstRoom]
    for (const index of choices) {
      const pool = candidates(index, seed).slice(0, index ? 24 : 30)
      const pairs = await calibratedPairs(pool, seed, calibrate, signal)
      if (pairs) return { game: { date, edition, theme: rooms[index][1], pairs }, seed }
    }
    throw new Error('Too few calibrated museum objects')
  }

  async function practice(date: string, seed: string, signal: AbortSignal) {
    if (closed) throw new Error('Publisher closed')
    const { game } = await fromCatalog(date, 0, signal, undefined, seed)
    return game
  }

  async function open(date: string, signal: AbortSignal, prepared?: Selection) {
    const edition = editionFor(date)
    const file = join(directory, date + '.json')
    await mkdir(directory, { recursive: true })
    for (const name of await readdir(directory)) {
      if (/^\d{4}-\d{2}-\d{2}\.json(?:\.[0-9a-f-]{36})?$/.test(name) && name < date) {
        await unlink(join(directory, name)).catch((error: NodeJS.ErrnoException) => {
          if (error.code !== 'ENOENT') throw error
        })
      }
    }

    let saved = await readPublication(file)
    if (!saved) {
      const choice = prepared ?? await fromCatalog(date, edition, signal)
      signal.throwIfAborted()
      if (await tryPublish(file, publication(choice))) return choice.game
      saved = await readPublication(file)
    }

    // A restart may not silently replace an already published quiz.
    if (!saved || saved.date !== date || saved.edition !== edition || saved.version !== 2)
      throw new Error('Invalid publication')
    let selection: Selection
    if (saved.seed === 'catalog-v2/' + date) selection = await fromCatalog(date, edition, signal, saved)
    else if (live) selection = await live(date, edition, signal, false, [], saved, lanes)
    else throw new Error('Live recovery unavailable')
    const result = publication(selection)
    if (result.fingerprint !== saved.fingerprint || result.seed !== saved.seed || result.theme !== saved.theme)
      throw new Error('Exhibition changed')
    return selection.game
  }

  function today(): Promise<Exhibition> {
    if (closed) return Promise.reject(new Error('Publisher closed'))
    const time = now()
    const date = utcDate(time)
    if (active?.date === date && time < retryAt) return active.game
    if (active?.date !== date) recoveryAttempts = 0
    active?.controller.abort()
    const controller = new AbortController()
    const prepared = tomorrow?.date === date ? tomorrow.selection : undefined
    if (tomorrow && tomorrow.date <= date) {
      tomorrow.controller.abort()
      tomorrow = undefined
    }
    retryAt = Infinity
    const game = open(date, controller.signal, prepared).catch(error => {
      if (!controller.signal.aborted) {
        failures.recovery++
        // A changed live record may take the rest of the day to resolve.
        // Repeated visitors must not each trigger another search.
        const minutes = [2, 10, 30, 60][recoveryAttempts++] ?? 180
        retryAt = now() + Math.max(minutes, error instanceof Throttled ? 60 : 0) * 60_000
      }
      throw error
    })
    active = { date, controller, game }
    return game
  }

  async function tick() {
    if (closed) return
    // Keep today's six warm even when there is no traffic at midnight.
    const current = await today().catch(() => undefined)
    const time = now()
    const tomorrowDate = utcDate(time + day)
    if (closed || time < opening || time % day < day - 30 * 60_000) return
    const job = tomorrow ??= {
      date: tomorrowDate, attempts: 0, retryAt: 0, controller: new AbortController(),
    }
    if (job.selection || time < job.retryAt) return
    job.retryAt = Infinity
    job.attempts++
    const previous = current?.pairs.slice(0, 3).flat().map(piece => piece.id) ?? []
    const edition = editionFor(job.date)
    const signal = job.controller.signal
    try {
      const selection = live && job.attempts <= 2
        ? await live(job.date, edition, signal, job.attempts > 1, previous, undefined, lanes)
        : await fromCatalog(job.date, edition, signal)
      publication(selection)
      job.selection = selection
    } catch (error) {
      failures.preparation++
      // Try mixed live curation once, then the catalog. If the collection
      // throttles us, stop querying it and prepare from metadata instead.
      if (error instanceof Throttled) job.attempts = Math.max(job.attempts, 2)
      if (job.attempts < (live ? 3 : 1)) job.retryAt = now() + 5 * 60_000
    }
  }

  function close() {
    closed = true
    active?.controller.abort()
    tomorrow?.controller.abort()
    active = undefined
    tomorrow = undefined
  }
  function retryAfter() {
    const time = now()
    const remaining = Math.min(retryAt - time, day - time % day)
    return Math.max(1, Math.ceil(remaining / 1000))
  }
  return { today, practice, tick, close, failures, retryAfter }
}
