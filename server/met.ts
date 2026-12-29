import { setTimeout as delay } from 'node:timers/promises'
import sharp from 'sharp'
import { curate, shuffle } from '../src/curate.ts'
import type { Exhibition, Piece } from '../src/types.ts'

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
  for (const [name, value] of Object.entries(axes)) {
    if (name === 'Weight') continue
    if (!['Height', 'Length', 'Width', 'Depth', 'Diameter', 'Thickness'].includes(name) ||
        typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return
    const index = values.findIndex(printedValue => Math.abs(printedValue - value) < 0.051)
    if (index < 0) return
    values.splice(index, 1)
    if (value > largest) {
      largest = value
      axis = name
    }
  }
  if (!axis || values.length || largest < 0.01 || largest > 10000) return
  // Decimal shift before parsing avoids e.g. 5.1 × 10 floating point noise.
  return { axis, mm: Number(`${largest}e1`) }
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

export class MetClient {
  private remaining = 90
  private nextRequest = 0
  private signal: AbortSignal
  private stop = new AbortController()
  constructor(signal: AbortSignal) {
    this.signal = AbortSignal.any([signal, this.stop.signal, AbortSignal.timeout(150_000)])
  }

  private async request(url: string): Promise<Response> {
    this.signal.throwIfAborted()
    if (--this.remaining < 0) this.stop.abort(new Error('Request budget reached'))
    // Reserve slots before awaiting. Even parallel batches and retries
    // share one conservative one-request-per-second allowance.
    const now = Date.now()
    const wait = Math.max(0, this.nextRequest - now)
    this.nextRequest = now + wait + 1000
    if (wait) await delay(wait, undefined, { signal: this.signal })
    return fetch(url, {
      redirect: 'manual',
      signal: AbortSignal.any([this.signal, AbortSignal.timeout(9000)]),
    })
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
        if (response.status === 429 || response.status === 403) this.stop.abort(new Throttled())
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

  async validImage(image: string) {
    const bytes = await this.get(image, 4_000_000)
    if (!bytes || bytes[0] !== 0xff || bytes[1] !== 0xd8) return false
    try {
      const photo = sharp(bytes, { limitInputPixels: 5_000_000, failOn: 'warning' })
      const { width, height } = await photo.metadata()
      if (Math.min(width, height) < 180) return false
      await photo.resize(32).raw().toBuffer()
      return true
    } catch {
      return false
    }
  }
}

// A fresh selection can try several shuffles to avoid yesterday's six.
// Recovery replays only the winning seed, without retaining any prior IDs.
export type Recipe = { theme: string; seed: string }
export type Selection = { game: Exhibition; seed: string }

export async function selectLive(
  date: string, edition: number, signal: AbortSignal, mixed: boolean, previous: number[], saved?: Recipe,
): Promise<Selection> {
  const rotation = [...themes.keys()]
  const theme = saved?.theme ?? (mixed ? 'Mixed Collection' : rotation[(edition - 1) % rotation.length])
  const terms = themes.get(theme)
  if (!terms) throw new Error('Unknown theme')
  const client = new MetClient(signal)
  const baseSeed = `live-v1/${date}/${theme}`
  const groups = await Promise.all(terms.map(term => client.sample(term, baseSeed)))
  const ids = [...new Set(shuffle(groups.flat(), baseSeed))]
  const pool: Piece[] = []
  const seen = new Set<string>()
  for (let start = 0; start < ids.length && pool.length < 15; start += 3) {
    const batch = await Promise.all(ids.slice(start, start + 3).map(id => client.piece(id, theme)))
    for (const piece of batch) {
      if (!piece || seen.has(piece.image)) continue
      seen.add(piece.image)
      pool.push(piece)
    }
  }

  const seeds = saved ? [saved.seed] : Array.from({ length: 5 }, (_, index) => `${baseSeed}/${index}`)
  const options = seeds.flatMap(seed => {
    try {
      const pairs = curate(pool, seed)
      const objects = pairs.slice(0, 3).flat()
      const repeats = objects.filter(item => previous.includes(item.id)).length
      return [{ seed, pairs, objects, repeats }]
    } catch (error) {
      if (error instanceof RangeError) return []
      throw error
    }
  }).sort((a, b) => a.repeats - b.repeats)

  const checked = new Map<number, boolean>()
  for (const { objects, pairs, seed } of options) {
    for (const piece of objects) {
      if (!checked.has(piece.id)) checked.set(piece.id, await client.validImage(piece.image))
      if (!checked.get(piece.id)) break
    }
    if (objects.every(piece => checked.get(piece.id))) return { game: { date, edition, theme, pairs }, seed }
  }
  throw new Error('No photo-verified exhibition')
}
