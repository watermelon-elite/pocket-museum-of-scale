import type { Exhibition, Piece } from './types.ts'
import pieces from '../catalog/pieces.json' with { type: 'json' }
import { shuffle } from './curate.ts'
import { rooms } from './themes.ts'

const catalog = pieces as unknown as Piece[]

// Deal each room in six passes. Interleave different object sizes within a
// pass so even a small first batch has a chance of giving a balanced quiz.
export function candidates(room: number, seed: string): Piece[] {
  const [category] = rooms[room] ?? rooms[0]
  const inSeries = /^[0-8][a-f0-9]{24}[0-5]$/.test(seed)
  const key = inSeries ? seed.slice(0,-1) : seed
  const start = inSeries ? Number(seed.at(-1)) : 0
  const ordered = catalog.filter(p => (category === 'All' || p.theme === category)
    && p.axis !== 'Thickness' && p.axis !== 'Depth')
    .sort((a,b) => a.mm - b.mm || a.id - b.id)
  const passes = Array.from({ length: 6 }, () => [] as Piece[])
  for (let i = 0; i < ordered.length; i += 6) {
    shuffle(ordered.slice(i,i+6), key + '-' + i).forEach((p,j) => passes[j].push(p))
  }
  return passes.flatMap((_,i) => {
    const pool = passes[(i+start)%6]
    const ordered: Piece[] = []
    const n = Math.ceil(pool.length/4)
    for (let j=0; j<n; j++) {
      const batch = pool.filter((_,k) => k%n === j)
      ordered.push(...shuffle(batch,seed+'-'+j).sort((a,b) =>
        Number(Object.keys(b.dimensions ?? {}).length > 1) - Number(Object.keys(a.dimensions ?? {}).length > 1)))
    }
    return ordered
  })
}

// The curator still has to isolate these six views before the opening.
export function featured(date: string): Exhibition {
  const byID = (id: number) => catalog.find(piece => piece.id === id)!
  const [cat, hippo, dragon, head, frog, owl] =
    [560634, 544227, 781809, 570730, 313023, 2405].map(byID)
  return {
    date, edition: 1, theme: rooms[1][1],
    pairs: [[cat, hippo], [dragon, head], [frog, owl], [owl, dragon], [frog, head]],
  }
}
