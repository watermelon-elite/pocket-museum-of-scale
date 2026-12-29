import type { Exhibition, Piece } from '../src/types.ts'
import { candidates } from '../src/exhibitions.ts'
import { calibratedPairs, MetClient, validCutout } from './met.ts'

// Even the personally reviewed opening views go through the current model.
// A museum image may be replaced after review. Never use a stored outline.
export async function opening(
  game: Exhibition, signal: AbortSignal, client = new MetClient(signal),
): Promise<Exhibition> {
  const ready = new Map<number, Piece>()
  const openingPieces = game.pairs.slice(0,3).flat()
  await Promise.all(openingPieces.map(async piece => {
    const cutout = await client.cutout(piece)
    if (validCutout(cutout)) ready.set(piece.id, { ...piece,cutout })
  }))
  signal.throwIfAborted()
  if (ready.size === 6) {
    return {...game, pairs: game.pairs.map(([a,b]) => [ready.get(a.id)!,ready.get(b.id)!])}
  }
  const reserve = candidates(1,'opening').filter(p=>!openingPieces.some(candidate=>p.id===candidate.id))
  const pool = [...openingPieces.filter(p=>ready.has(p.id)), ...reserve.slice(0,30)]
  const pairs = await calibratedPairs(pool, 'opening', async piece => ready.get(piece.id)?.cutout ?? client.cutout(piece),signal)
  if (!pairs) throw new Error('Unable to isolate six objects')
  return { ...game, pairs }
}
