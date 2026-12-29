// Public static deployment. The daily manifest contains only museum records.
// Pixel data lives in the tab for the active day or practice session.
import { curate } from './curate.ts'
import { candidates, featured } from './exhibitions.ts'
import { rooms } from './themes.ts'
import type { Piece, Cutout, Round, Today, Exhibition } from './types.ts'

const dayMs = 86_400_000
const utcDate = () => new Date().toISOString().slice(0,10)
let gallery: Exhibition | undefined
let practice: { seed: string; game: Exhibition } | undefined
let thread: Worker | undefined
let queue = Promise.resolve()
const cutouts = new Map<number, Cutout>()

function isolate(piece: Piece, bytes: ArrayBuffer, signal?: AbortSignal) {
  const result = queue.then(() => new Promise<Cutout | undefined>((resolve, reject) => {
    signal?.throwIfAborted()
    const worker = thread ??= new Worker(new URL('./image-worker.ts', import.meta.url), {type:'module'})
    const timer = setTimeout(failed, 90_000)
    function clean() {
      clearTimeout(timer)
      worker.onmessage = worker.onerror = null
    }
    function failed() {
      clean()
      thread = undefined
      worker.terminate()
      reject(new Error('Unable to load the image processor'))
    }
    worker.onerror = failed
    worker.onmessage = ({ data }) => {
      if (data.error) return failed()
      clean()
      resolve(data.cutout)
    }
    worker.postMessage({piece,bytes}, [bytes])
  }))
  queue = result.then(() => {}, () => {})
  return result
}

// The museum's first host redirects. Its final CDN host permits browser
// access to the pixels required by the model.
async function prepare(piece: Piece, signal?: AbortSignal): Promise<Piece | undefined> {
  if (piece.cutout) return piece
  const host = 'https://images.metmuseum.org/CRDImages/'
  if (!piece.image.startsWith(host)) return
  const url = piece.image.replace('https://images.', 'https://images2.')
  for (let attempt = 0; attempt < 2; attempt++) {
    let bytes: ArrayBuffer
    try {
      const timeout = AbortSignal.timeout(15_000)
      const response = await fetch(url, {
        signal: signal ? AbortSignal.any([signal,timeout]) : timeout,
        redirect:'error', referrerPolicy:'no-referrer', cache:'no-store',
      })
      if (!response.ok) {
        if (response.status === 429 || response.status === 403) throw Error('Museum is busy')
        if (response.status >= 500) continue
        return
      }
      if (Number(response.headers.get('content-length')) > 4_000_000) return
      bytes = await response.arrayBuffer()
    } catch {
      signal?.throwIfAborted()
      continue
    }
    if (bytes.byteLength < 2 || new DataView(bytes).getUint16(0) !== 0xffd8) return
    const cutout = await isolate(piece,bytes,signal)
    if (cutout) return {...piece,cutout}
    return
  }
}

async function catalogGame(date: string, edition: number, room: number, seed: string, signal?: AbortSignal) {
  // Practice and emergency rollover when a scheduled publication was missed.
  // Inference is serial, even when the next photograph is in flight.
  for (const choice of room ? [room,0] : [0]) {
    const pool = candidates(choice,seed).slice(0,choice ? 24 : 30)
    const ready: Piece[] = []
    for (let i=0; i<pool.length;) {
      signal?.throwIfAborted()
      const batch = pool.slice(i,i+Math.min(3,Math.max(2,6-ready.length)))
      i += batch.length
      const pieces = await Promise.all(batch.map(piece => prepare(piece,signal)))
      signal?.throwIfAborted()
      for (const piece of pieces) if (piece) ready.push(piece)
      if (ready.length < 6) continue
      try {
        const pairs = curate(ready,seed)
        return { date, edition, theme: rooms[choice][1], pairs }
      } catch (error) {
        if (!(error instanceof RangeError)) throw error
      }
    }
  }
  throw Error('No calibrated exhibition')
}

function clock({date,edition,theme}: Exhibition): Today {
  return {date,edition,theme,now:new Date().toISOString(),closes:new Date(Date.parse(date)+dayMs).toISOString()}
}

async function scheduled(date: string, signal?: AbortSignal): Promise<Exhibition | undefined> {
  try {
    const response = await fetch(import.meta.env.BASE_URL + 'schedule.json?day=' + date, {
      cache:'no-store', signal: signal ? AbortSignal.any([signal,AbortSignal.timeout(9000)]) : AbortSignal.timeout(9000),
    })
    if (response.ok) {
      const {days} = await response.json() as {days:Exhibition[]}
      return days.find(item=>item.date===date)
    }
  } catch { signal?.throwIfAborted() }
}

export async function today(signal?: AbortSignal): Promise<Today> {
  const date = utcDate()
  if (gallery?.date !== date) {
    cutouts.clear()
    practice = undefined
    const edition = Math.max(1, 1 + (Date.parse(date)-Date.parse('2026-12-29'))/dayMs)
    const game = await scheduled(date,signal) ?? (edition === 1 ? featured(date) :
      await catalogGame(date,edition,edition % rooms.length,'catalog-v2/' + date,signal))
    signal?.throwIfAborted()
    gallery = game
  }
  return clock(gallery)
}

export async function round(date: string, index: number, seed: string, signal: AbortSignal): Promise<Round> {
  if (seed) {
    if (practice?.seed !== seed || practice.game.date !== date) {
      const next = await catalogGame(date,0,Number(seed[0]),seed,signal)
      signal.throwIfAborted()
      practice = {seed,game:next}
    }
    return {...clock(practice.game), index, pair:practice.game.pairs[index]}
  }
  practice = undefined
  if (!gallery || gallery.date !== utcDate()) await today(signal)
  const game = gallery!
  const pair = await Promise.all(game.pairs[index].map(async piece => {
    const cached = cutouts.get(piece.id)
    if (cached) return {...piece,cutout:cached}
    const prepared = await prepare(piece,signal)
    signal.throwIfAborted()
    if (!prepared?.cutout) throw Error('Scheduled photograph unavailable')
    cutouts.set(piece.id,prepared.cutout)
    return prepared
  }))
  return {...clock(game),index,pair:[pair[0],pair[1]]}
}
