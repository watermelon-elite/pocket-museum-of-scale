// A deployment contains temporary silhouette data, never the original
// photographs. Only retrieve the current day's sheet and one pair ahead.
import { applyMask, validMask, type Mask } from './mask.ts'
import { rooms } from './themes.ts'
import type { Piece, Cutout, Round, Today, Exhibition } from './types.ts'

const dayMs = 86_400_000
const utcDate = () => new Date().toISOString().slice(0,10)
type Masks = Record<number, Mask>
type Gallery = {
  game: Exhibition
  cutouts: Map<number, Cutout>
  masks: Promise<Masks>
}
let gallery: Gallery | undefined
let practice: (Gallery & {seed:string}) | undefined
const openingGames = new Map<number, {date: string; ids: number[]}>()
let thread: Worker | undefined
let queue = Promise.resolve()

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
async function prepare(piece: Piece, signal?: AbortSignal, sheet?: Promise<Masks>): Promise<Piece | undefined> {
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
    const mask = sheet && (await sheet)[piece.id]
    signal?.throwIfAborted()
    const masked = mask && await applyMask(piece,bytes,mask)
    // An absent sheet or changed JPEG only affects this particular image.
    const cutout = masked ?? await isolate(piece,bytes,signal)
    if (cutout) return {...piece,cutout}
    return
  }
}

async function catalogGame(date: string, edition: number, room: number, seed: string, signal?: AbortSignal) {
  // Practice and emergency rollover when a scheduled publication was missed.
  // Inference is serial, even when the next photograph is in flight.
  const [{candidates},{curate}] = await Promise.all([import('./exhibitions.ts'),import('./curate.ts')])
  for (const choice of room ? [room,0] : [0]) {
    const opening = room && choice === room ? openingGames.get(room) : undefined
    const pool = candidates(choice,seed)
      .filter(p=>opening?.date !== date || !opening.ids.includes(p.id))
      .slice(0,choice ? 24 : 30)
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

// The date in each filename lets yesterday's tab roll over safely even
// while a new Pages deployment is propagating. Missing sheets are optional.
async function data<T>(path: string, signal?: AbortSignal): Promise<T | undefined> {
  try {
    const deadline = AbortSignal.timeout(6500)
    const response = await fetch(import.meta.env.BASE_URL + path, {
      cache:'no-store', signal: signal ? AbortSignal.any([signal,deadline]) : deadline,
    })
    if (response.ok) return await response.json() as T
  } catch { signal?.throwIfAborted() }
}

async function dailyMasks(date: string): Promise<Masks> {
  const doc = await data<{ date:string; masks:Masks }>('scale-' + date + '.json')
  return doc?.date === date && doc.masks || {}
}

async function practiceGame(date: string, seed: string, signal: AbortSignal): Promise<Gallery> {
  const room = Number(seed[0])
  // Start each room with a fresh, published selection. Return visits deal
  // from the full 800-object catalog. Other rooms are never prefetched.
  if (openingGames.get(room)?.date !== date) {
    const [doc,{candidates},{curate}] = await Promise.all([
      data<{date:string;ids:number[];masks:Masks}>('practice-' + room + '.json',signal),
      import('./exhibitions.ts'), import('./curate.ts'),
    ])
    if (doc && Array.isArray(doc.ids) && doc.masks && Math.abs(Date.parse(date)-Date.parse(doc.date)) <= 2*dayMs) {
      const pool = candidates(room,seed).filter(p=>doc.ids.includes(p.id) && validMask(doc.masks[p.id],p))
      try {
        const pairs = curate(pool,seed)
        signal.throwIfAborted()
        openingGames.set(room,{date,ids:doc.ids})
        const game = {date,edition:0,theme:rooms[room][1],pairs}
        return {game,cutouts:new Map(),masks:Promise.resolve(doc.masks)}
      } catch (error) {
        if (!(error instanceof RangeError)) throw error
      }
    }
  }
  const game = await catalogGame(date,0,room,seed,signal)
  return {game,cutouts:new Map(),masks:Promise.resolve({})}
}

export async function today(signal?: AbortSignal): Promise<Today> {
  const date = utcDate()
  if (gallery?.game.date !== date) {
    practice = undefined
    const masks = dailyMasks(date)
    const document = await data<{days:Exhibition[]}>('schedule.json?day=' + date,signal)
    const published = document?.days?.find(item => item.date === date)
    const edition = Math.max(1, 1 + (Date.parse(date)-Date.parse('2026-12-29'))/dayMs)
    const game = published ?? (edition === 1 ? (await import('./exhibitions.ts')).featured(date) :
      await catalogGame(date,edition,edition % rooms.length,'catalog-v2/' + date,signal))
    signal?.throwIfAborted()
    gallery = {game,cutouts:new Map(),masks}
  }
  return clock(gallery.game)
}

export async function round(date: string, index: number, seed: string, signal: AbortSignal): Promise<Round> {
  let current: Gallery
  if (seed) {
    if (practice?.seed !== seed || practice.game.date !== date) {
      const next = await practiceGame(date,seed,signal)
      signal.throwIfAborted()
      practice = {seed,...next}
    }
    current = practice
  } else {
    practice = undefined
    if (!gallery || gallery.game.date !== utcDate()) await today(signal)
    current = gallery!
  }
  const {game,cutouts,masks} = current
  const pair = await Promise.all(game.pairs[index].map(async piece => {
    const cached = cutouts.get(piece.id)
    if (cached) return {...piece,cutout:cached}
    const prepared = await prepare(piece,signal,masks)
    signal.throwIfAborted()
    if (!prepared?.cutout) throw Error('Scheduled photograph unavailable')
    cutouts.set(piece.id,prepared.cutout)
    return prepared
  }))
  return {...clock(game),index,pair:[pair[0],pair[1]]}
}
