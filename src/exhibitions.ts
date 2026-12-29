import type { Exhibition, Piece } from './types.ts'
import pieces from '../catalog/pieces.json' with { type: 'json' }
import { curate, shuffle } from './curate.ts'
import { rooms } from './themes.ts'

const catalog: Piece[] = pieces

function featured(): [Piece, Piece][] {
  const byID = (id: number) => catalog.find(piece => piece.id === id)!
  const [cat, hippo, horus, rabbit, falcon, owl] =
    [560634, 544227, 570708, 59214, 570747, 312487].map(byID)
  return [[cat, hippo], [horus, rabbit], [falcon, owl], [falcon, horus], [cat, rabbit]]
}

function exhibition(date: string, edition: number, room: number, seed: string): Exhibition {
  const [category, theme] = rooms[room] ?? rooms[0]
  const pool = catalog.filter(piece => piece.theme === category)
  if (pool.length >= 6) {
    try {
      return { edition, date, theme, pairs: curate(pool, seed) }
    } catch (error) {
      if (!(error instanceof RangeError)) throw error
    }
  }
  return { edition, date, theme: rooms[0][1], pairs: curate(catalog, seed) }
}

export function daily(date: string, edition: number): Exhibition {
  if (edition === 1) return { date, edition, theme: rooms[1][1], pairs: featured() }
  return exhibition(date, edition, edition % rooms.length, 'daily-v1-' + date)
}

export function practice(date: string, seed: string): Exhibition {
  // Deal six disjoint pools per room. Each gets a spread of sizes, so
  // consecutive visits can have fresh objects and all three kinds of gap.
  if (/^[0-8][a-f0-9]{24}[0-5]$/.test(seed)) {
    const [category, theme] = rooms[Number(seed[0])]
    const series = seed.slice(0, -1)
    const slot = Number(seed.at(-1))
    const ordered = catalog.filter(p => category === 'All' || p.theme === category)
      .sort((a,b) => a.mm - b.mm || a.id - b.id)
    const pool: Piece[] = []
    for (let i = 0; i < ordered.length; i += 6) {
      const piece = shuffle(ordered.slice(i,i+6), series + '-' + i)[slot]
      if (piece) pool.push(piece)
    }
    try {
      return { date, edition: 0, theme, pairs: curate(pool, seed) }
    } catch (error) {
      if (!(error instanceof RangeError)) throw error
    }
  }
  return exhibition(date, 0, Number(seed[0]), 'practice-v1-' + seed)
}
