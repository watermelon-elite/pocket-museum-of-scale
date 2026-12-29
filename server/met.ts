import { setTimeout as delay } from 'node:timers/promises'
import { resolve } from 'node:path'
import { Worker } from 'node:worker_threads'
import sharp from 'sharp'
import { curate, shuffle } from '../src/curate.ts'
import type { Cutout, Exhibition, Piece } from '../src/types.ts'

// The Met v1.1 search returns IDs. Only v1 object records carry the
// public-domain flag and structured overall measurements in centimetres.
const base = 'https://collectionapi.metmuseum.org/public/collection'
const themes = new Map([
  ['Animal Shapes', ['bird', 'lion', 'horse']],
  ['Vessels', ['vase', 'bottle', 'jar']],
  ['Adornments', ['pendant', 'necklace', 'bracelet']],
  ['Sculpture', ['figure', 'statuette', 'bust']],
  ['At the Table', ['cup', 'plate', 'spoon']],
  ['Arms & Armor', ['helmet', 'dagger', 'sword']],
  ['Mixed Collection', ['amulet', 'bowl', 'statue']],
])

function clean(value: unknown) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : ''
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function agreeWithInches(label: string, metric: number[]) {
  const imperial = label.split(/[();]/).filter(part => /\b(?:in|inch|inches)\b/i.test(part))
  if (!imperial.length) return true
  const sizes = imperial.flatMap(part => part.match(/(?:\d+\s+)?\d+\/\d+|\d+(?:\.\d+)?/g) ?? [])
  return sizes.length === metric.length && sizes.every((value, index) => {
    const [whole, fraction] = value.includes(' ') ? value.split(' ') : ['0', value]
    const [numerator, denominator = 1] = fraction.split('/').map(Number)
    const cm = (Number(whole) + numerator / denominator) * 2.54
    // Printed inches are commonly rounded to the nearest 1/8 inch.
    return Math.abs(cm - metric[index]) <= 0.21
  })
}

function longestSpan(elements: unknown, printed: string) {
  if (!Array.isArray(elements) || elements.length !== 1) return
  const element: unknown = elements[0]
  if (!record(element) || element.elementName !== 'Overall' || element.elementDescription) return
  const axes = element.elementMeasurements
  if (!record(axes) || !/\bcm\b/i.test(printed) ||
      /\b(?:frame[d]?|base|lid|stand|each|pair|set|mount|without|fragment|estimated|approx|mm)\b/i.test(printed)) return

  // Check the structured values against the rounded metric label. Reject
  // ambiguous multi-part labels instead of guessing which part is pictured.
  const parts = printed.split(/[();]/).filter(part => /\bcm\b/i.test(part))
  if (parts.length !== 1 || /\bin\b/i.test(parts[0])) return
  const values = (parts[0].match(/\d+(?:\.\d+)?/g) ?? []).map(Number)
  if (!agreeWithInches(printed, values)) return
  let largest = 0
  let axis = ''
  const dimensions: Record<string, number> = {}
  for (const [name, value] of Object.entries(axes)) {
    if (name === 'Weight') continue
    if (!['Height', 'Length', 'Width', 'Depth', 'Diameter', 'Thickness'].includes(name) ||
        typeof value !== 'number' || !Number.isFinite(value) || value < 0.001) return
    const index = values.findIndex(printedValue => Math.abs(printedValue - value) < 0.051)
    if (index < 0) return
    values.splice(index, 1)
    dimensions[name] = Number(`${value}e1`)
    if (value > largest) {
      largest = value
      axis = name
    }
  }
  if (!axis || values.length || largest < 0.01 || largest > 10000) return
  // Decimal shift before parsing avoids e.g. 5.1 × 10 floating point noise.
  return { axis, mm: dimensions[axis], dimensions }
}

const invalidTitle = /\b(?:small|ring stone|intaglio|large|miniature|tiny|giant|life.size|pair|set|fragment|part of|two|group|untitled|unknown)\b|\d\s*(?:cm|mm|in\b|ft\b|["″])/i

export function metPiece(data: unknown, id: number, theme: string): Piece | undefined {
  if (!record(data) || data.objectID !== id || data.isPublicDomain !== true || data.rightsAndReproduction) return
  const source = `https://www.metmuseum.org/art/collection/search/${id}`
  const image = clean(data.primaryImageSmall)
  if (data.objectURL !== source ||
      !/^https:\/\/images\.metmuseum\.org\/CRDImages\/[a-z0-9]+\/web-large\/[^/\\?#]+\.jpe?g$/i.test(image)) return

  const span = longestSpan(data.measurements, clean(data.dimensions))
  const fullTitle = clean(data.title)
  if (!span || invalidTitle.test(fullTitle) || !fullTitle) return
  const title = fullTitle.length > 42 ? clean(data.objectName) : fullTitle
  if (!title || title.length > 42 || invalidTitle.test(title)) return

  const origin = clean(data.culture) || clean(data.country)
  const material = clean(data.medium).split(';')[0].trim()
  const clue = material && material.length <= 44 ? material : origin
  const period = clean(data.objectDate) || clean(data.period)
  if (!clue || invalidTitle.test(clue) || clue.length > 44 || !period || period.length > 68) return
  const fact = origin && origin !== clue && origin.length <= 28 ? `${origin} · ${period}` : period
  return { id, title, clue, fact, ...span, image, source, theme }
}

// Bound bytes even on chunked responses. No record bodies, URLs, or image
// bytes go into logs, server storage or errors sent back to players.
class Oversize extends Error {}

async function readBytes(response: Response, limit: number) {
  if (!response.body || Number(response.headers.get('content-length')) > limit) {
    await response.body?.cancel()
    throw new Oversize()
  }
  let size = 0
  const chunks: Uint8Array[] = []
  for await (const chunk of response.body) {
    size += chunk.byteLength
    if (size > limit) throw new Oversize()
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

export class Throttled extends Error {}

// ONNX's native CPU work can block the event loop for seconds. Dispatch
// exactly one image at a time on a reusable thread while Node fetches the
// rest of the batch and answers requests for already prepared rounds.
let worker: Worker | undefined
let queue = Promise.resolve()
let idle: NodeJS.Timeout | undefined
function extract(piece: Piece, bytes: Buffer, signal: AbortSignal) {
  const result = queue.then(() => new Promise<Cutout | undefined>((accept, reject) => {
    signal.throwIfAborted()
    clearTimeout(idle)
    if (!worker) {
      // Native ORT reads the process environment before the first session.
      // Set this on the main thread, before the worker imports the runtime.
      process.env.ORT_DISABLE_TELEMETRY = '1'
      worker = new Worker(resolve('server/vision-worker.ts'), { execArgv: [] })
    }
    const thread = worker
    function clear() {
      thread.off('message', complete)
      thread.off('exit', failed)
      thread.off('error', failed)
      thread.unref()
    }
    function complete(cutout?: Cutout) {
      clear()
      idle = setTimeout(() => {
        worker = undefined
        void thread.terminate()
      }, 120_000)
      idle.unref()
      if (signal.aborted) reject(signal.reason)
      else accept(cutout)
    }
    function failed() {
      clear()
      worker = undefined
      reject(new Error('Foreground worker unavailable'))
    }
    thread.ref()
    thread.once('message', complete)
    thread.once('exit', failed)
    thread.once('error', failed)
    thread.postMessage({ piece, bytes })
  }))
  queue = result.then(() => {}, () => {})
  return result
}

// All jobs in one publisher share both lanes, including requests made by
// different practice visitors. A redirect consumes its own slot.
export function requestLanes() {
  return {
    api: { interval: 1000, next: 0, paused: 0 },
    images: { interval: 250, next: 0, paused: 0 },
  }
}

export class MetClient {
  private remaining = 90
  private signal: AbortSignal
  private stop = new AbortController()
  private lanes: ReturnType<typeof requestLanes>
  private firstPhoto?: Promise<void>
  constructor(signal: AbortSignal, lanes = requestLanes()) {
    this.signal = AbortSignal.any([signal, this.stop.signal, AbortSignal.timeout(150_000)])
    this.lanes = lanes
  }

  private async request(url: string): Promise<Response> {
    this.signal.throwIfAborted()
    if (--this.remaining < 0) this.stop.abort(new Error('Request budget reached'))
    // Reserve slots before awaiting so parallel batches cannot race.
    const lane = url.startsWith(base) ? this.lanes.api : this.lanes.images
    const now = Date.now()
    const wait = Math.max(0, lane.next - now)
    lane.next = now + wait + lane.interval
    if (wait) await delay(wait, undefined, { signal: this.signal })
    if (lane.paused > Date.now()) this.stop.abort(new Throttled())
    this.signal.throwIfAborted()
    const response = await fetch(url, {
      redirect: 'manual',
      signal: AbortSignal.any([this.signal, AbortSignal.timeout(9000)]),
    })
    if (response.status === 429 || response.status === 403) {
      lane.paused = Date.now() + Math.max(60, Number(response.headers.get('retry-after')) || 0) * 1000
      this.stop.abort(new Throttled())
      this.signal.throwIfAborted()
    }
    return response
  }

  private async get(url: string, limit: number) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        let response = await this.request(url)
        if (response.status >= 300 && response.status < 400) {
          // The Met redirects its image URLs to its second CDN host.
          // Follow only that exact host swap, preserving the requested path.
          await response.body?.cancel()
          const destination = response.headers.get('location')
          const cdn = url.replace('https://images.metmuseum.org/', 'https://images2.metmuseum.org/')
          if (cdn === url || destination !== cdn) return
          response = await this.request(cdn)
        }
        if (response.ok) return await readBytes(response, limit)
        await response.body?.cancel()
        if (response.status < 500) break
      } catch (error) {
        this.signal.throwIfAborted()
        if (error instanceof Oversize) return
      }
      if (!attempt) await delay(500, undefined, { signal: this.signal })
    }
    this.signal.throwIfAborted()
    return undefined
  }

  private async json(path: string): Promise<unknown> {
    const bytes = await this.get(base + path, 200_000)
    if (!bytes) return
    try {
      return JSON.parse(bytes.toString('utf8'))
    } catch {
      return undefined
    }
  }

  async sample(term: string, seed: string) {
    const ids = new Set<number>()
    for (const offset of [0, 500]) {
      const result = await this.json(`/v1.1/search?hasImages=true&title=true&q=${encodeURIComponent(term)}&offset=${offset}&limit=500`)
      if (!record(result) || !Array.isArray(result.objectIDs)) break
      for (const id of result.objectIDs) {
        if (Number.isSafeInteger(id) && id > 0) ids.add(id)
      }
      if (result.objectIDs.length < 500) break
    }
    return shuffle([...ids].sort((a, b) => a - b), seed + term).slice(0, 16)
  }

  async piece(id: number, theme: string) {
    const data = await this.json(`/v1/objects/${id}`)
    return metPiece(data, id, theme)
  }

  async photo(image: string) {
    if (!/^https:\/\/images\.metmuseum\.org\/CRDImages\/[\w-]+\/web-large\/[^/\\?#]+\.jpe?g$/i.test(image)) return
    // Let the first redirect finish before reserving more slots. Inference
    // can then start while the rest of the batch is still downloading.
    if (this.firstPhoto) await this.firstPhoto
    const download = this.get(image, 4_000_000)
    this.firstPhoto ??= download.then(() => {}, () => {})
    const bytes = await download
    if (!bytes || bytes[0] !== 0xff || bytes[1] !== 0xd8) return
    try {
      const photo = sharp(bytes, { limitInputPixels: 5_000_000, failOn: 'warning' })
      const { width, height } = await photo.metadata()
      if (Math.min(width, height) < 180) return
      return bytes
    } catch {
      return
    }
  }

  async cutout(piece: Piece) {
    const bytes = await this.photo(piece.image)
    if (!bytes) return
    this.signal.throwIfAborted()
    return extract(piece, bytes, this.signal)
  }
}

export type Calibrate = (piece: Piece) => Promise<Cutout | undefined>

export function validCutout(cutout?: Cutout) {
  if (!cutout) return false
  const { src, width, height, span } = cutout
  return /^data:image\/webp;base64,.+/.test(src) && Number.isSafeInteger(width) &&
    Number.isSafeInteger(height) && width > 0 && height > 0 &&
    Number.isFinite(span) && span > 0 && span <= Math.hypot(width, height)
}

// Calibrate each candidate at most once, consume parallel work in seeded
// order, and only draw rounds from successfully isolated objects. The source
// pool is never mutated. Masks from discarded candidates die with this job.
export async function calibratedPairs(
  pool: readonly Piece[], seed: string, calibrate: Calibrate, signal: AbortSignal,
): Promise<Exhibition['pairs'] | undefined> {
  const candidates = pool.filter(piece => !['Depth', 'Thickness'].includes(piece.axis))
  const ready: Piece[] = []
  for (let start = 0; start < candidates.length;) {
    signal.throwIfAborted()
    const batch = candidates.slice(start, start + (ready.length < 6 ? 6 - ready.length : 2))
    start += batch.length
    const cutouts = await Promise.all(batch.map(piece => calibrate(piece)))
    signal.throwIfAborted()
    for (const [index, piece] of batch.entries()) {
      const cutout = cutouts[index]
      if (validCutout(cutout)) ready.push({ ...piece, cutout })
    }
    if (ready.length < 6) continue
    try {
      return curate(ready, seed)
    } catch (error) {
      if (!(error instanceof RangeError)) throw error
    }
  }
}

// A fresh selection can try several shuffles to avoid yesterday's six.
// Recovery replays only the winning seed, without retaining any prior IDs.
export type Recipe = { theme: string; seed: string }
export type Selection = { game: Exhibition; seed: string }

export async function selectLive(
  date: string, edition: number, signal: AbortSignal, mixed: boolean, previous: number[], saved?: Recipe,
  lanes = requestLanes(),
): Promise<Selection> {
  const rotation = [...themes.keys()]
  const theme = saved?.theme ?? (mixed ? 'Mixed Collection' : rotation[(edition - 1) % rotation.length])
  const terms = themes.get(theme)
  if (!terms) throw new Error('Unknown theme')
  const client = new MetClient(signal, lanes)
  const baseSeed = `live-v2/${date}/${theme}`
  const groups = await Promise.all(terms.map(term => client.sample(term, baseSeed)))
  const ids = [...new Set(shuffle(groups.flat(), baseSeed))]
  const pool: Piece[] = []
  const seen = new Set<string>()
  for (let start = 0; start < ids.length && pool.length < 18; start += 3) {
    const batch = await Promise.all(ids.slice(start, start + 3).map(id => client.piece(id, theme)))
    for (const piece of batch) {
      if (!piece || seen.has(piece.image) || ['Depth', 'Thickness'].includes(piece.axis)) continue
      seen.add(piece.image)
      pool.push(piece)
    }
  }

  const cutouts = new Map<number, Promise<Cutout | undefined>>()
  const read: Calibrate = piece => {
    if (!cutouts.has(piece.id)) cutouts.set(piece.id, client.cutout(piece))
    return cutouts.get(piece.id)!
  }
  const seeds = saved ? [saved.seed] : Array.from({ length: 5 }, (_, index) => `${baseSeed}/${index}`)
  let best: Selection | undefined
  let repeats = Infinity
  for (const seed of seeds) {
    const pairs = await calibratedPairs(shuffle(pool.slice(0, 18), seed), seed, read, signal)
    if (!pairs) continue
    const count = pairs.slice(0, 3).flat().filter(piece => previous.includes(piece.id)).length
    if (count < repeats) {
      best = { seed, game: { date, edition, theme, pairs } }
      repeats = count
    }
    if (!repeats) break
  }
  if (!best) throw new Error('No calibrated exhibition')
  return best
}
