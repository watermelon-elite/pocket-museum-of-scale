import { Expired, getRound } from './session.ts'
import type { Round } from './types.ts'

type Prepared = { round: Round; images?: HTMLImageElement[] }
type Pending = {
  date: string
  index: number
  seed: string
  controller: AbortController
  ready: Promise<Prepared | Expired | undefined>
}

async function decodePair(round: Round, signal: AbortSignal) {
  const images = round.pair.map(piece => {
    const image = new Image()
    image.draggable = false
    image.alt = piece.title
    image.src = piece.cutout!.src
    return image
  })
  const discard = () => images.forEach(image => image.removeAttribute('src'))
  signal.addEventListener('abort', discard, { once: true })
  try {
    await Promise.all(images.map(image => image.decode()))
    return images
  } finally {
    signal.removeEventListener('abort', discard)
  }
}

// A single pending pair belongs to a specific daily exhibition or practice
// seed. The current stage can be disposed without cancelling its successor.
export function createPreloader(request = getRound, decode = decodePair) {
  let pending: Pending | undefined

  function reset() {
    pending?.controller.abort()
    pending = undefined
  }

  async function prepare(date: string, index: number, seed: string, signal: AbortSignal) {
    try {
      const round = await request(date, index, seed, signal)
      signal.throwIfAborted()
      // An unavailable decode API should never cause a second network request.
      const images = await decode(round, signal).catch(() => undefined)
      if (!signal.aborted) return { round, images }
    } catch (error) {
      // Keep rollover distinct from a transient failure, which gets one
      // ordinary foreground attempt when the player actually advances.
      if (error instanceof Expired) return error
    }
  }

  function warm(round: Round, seed: string, saveData = false) {
    const { date } = round
    const index = round.index + 1
    if (saveData || index >= 5) return reset()
    if (pending?.date === date && pending.index === index && pending.seed === seed) return
    reset()
    const controller = new AbortController()
    pending = { date, index, seed, controller, ready: prepare(date, index, seed, controller.signal) }
  }

  async function take(date: string, index: number, seed: string, signal: AbortSignal): Promise<Prepared> {
    signal.throwIfAborted()
    const slot = pending
    if (slot && slot.date === date && slot.index === index && slot.seed === seed) {
      pending = undefined
      const abort = () => slot.controller.abort()
      signal.addEventListener('abort', abort, { once: true })
      try {
        const ready = await slot.ready
        signal.throwIfAborted()
        if (ready instanceof Expired) throw ready
        if (ready) return ready
      } finally {
        signal.removeEventListener('abort', abort)
      }
    } else reset()
    return { round: await request(date, index, seed, signal) }
  }

  return { warm, take, reset }
}
