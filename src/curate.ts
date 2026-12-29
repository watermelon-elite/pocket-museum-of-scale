import { compare, MAX_RATIO } from './rules.ts'
import type { Piece } from './types.ts'

type Pair = [Piece, Piece]

// Stable FNV-1a seed followed by Mulberry32. Sorting IDs first makes selection
// independent of upstream page and network completion order.
function sequence(seed: string) {
  let state = 2166136261
  for (let i = 0; i < seed.length; i++) state = Math.imul(state ^ seed.charCodeAt(i), 16777619)
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let x = Math.imul(state ^ (state >>> 15), state | 1)
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61)
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296
  }
}

export function shuffle<T>(items: readonly T[], seed: string): T[] {
  const random = sequence(seed)
  const deck = [...items]
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[deck[i], deck[j]] = [deck[j]!, deck[i]!]
  }
  return deck
}

// For each possible way to introduce all six pieces, enumerate the valid two
// memory rounds. This tiny search also works with a pool of exactly six.
function layouts() {
  const edges: number[][] = []
  for (let a = 0; a < 6; a++) {
    for (let b = a + 1; b < 6; b++) edges.push([a, b])
  }
  function disjoint(count: number, available: number[]): number[][] {
    if (count === 0) return [[]]
    return available.flatMap((i, index) => {
      const rest = available.slice(index + 1).filter(j => !edges[i]!.some(n => edges[j]!.includes(n)))
      return disjoint(count - 1, rest).map(next => [i, ...next])
    })
  }
  const ids = edges.map((_, i) => i)
  const plans = disjoint(3, ids).flatMap(first =>
    disjoint(2, ids.filter(i => !first.includes(i))).map(last => [...first, ...last]),
  )
  return { edges, plans }
}

const { edges, plans } = layouts()

function arrange(pool: Piece[], seed: string): Pair[] | null {
  if (pool.length < 6) return null
  const random = sequence(seed)
  const deck = [...pool]
  let best: Pair[] | null = null
  let penalty = Infinity
  const attempts = deck.length === 6 ? 1 : 96

  for (let turn = 0; turn < attempts && penalty > 0; turn++) {
    // Draw a new six without replacement.
    for (let i = 0; i < 6; i++) {
      const j = i + Math.floor(random() * (deck.length - i))
      ;[deck[i], deck[j]] = [deck[j]!, deck[i]!]
    }
    const pairs = edges.map(([i, j]) => {
      const a = deck[i!]!
      const b = deck[j!]!
      if (a.mm === b.mm) return null
      const { gap, ratio } = compare(a.mm, b.mm)
      // Every correct answer, including the two endpoints, must be reachable.
      // Apply the limit to each pairing, not the whole pool of six.
      if (ratio > MAX_RATIO) return null
      const cost = Number(ratio < 1.08) + 2 * Number(a.title === b.title)
      return { a, b, gap, cost }
    })
    if (new Set(pairs.flatMap(p => p ? [p.gap] : [])).size < 3) continue

    for (const layout of plans) {
      const rounds = layout.map(i => pairs[i]!)
      if (rounds.some(pair => !pair) || new Set(rounds.map(pair => pair.gap)).size !== 3) continue
      const cost = rounds.reduce((sum, pair) => sum + pair.cost, 0)
      if (cost >= penalty) continue
      best = rounds.map(({ a, b }) => [a, b])
      penalty = cost
      if (!penalty) break
    }
  }
  if (!best) return null

  // Randomize both the grouping order and the side of the larger measurement.
  const order = [
    ...shuffle(best.slice(0, 3), seed + ':first'),
    ...shuffle(best.slice(3), seed + ':last'),
  ]
  const leftWins = shuffle([true, true, false, false, random() < 0.5], seed + ':side')
  return order.map(([a, b], i) => (a.mm > b.mm) === leftWins[i] ? [a, b] : [b, a])
}

export function curate(pool: readonly Piece[], seed: string, avoid: readonly number[] = []): Pair[] {
  const seen = new Set<number>()
  const images = new Set<string>()
  const eligible = [...pool].sort((a, b) => a.id - b.id).filter(piece => {
    if (!Number.isFinite(piece.mm) || piece.mm <= 0 || seen.has(piece.id) || images.has(piece.image)) return false
    seen.add(piece.id)
    images.add(piece.image)
    return true
  })
  const fresh = avoid.length ? arrange(eligible.filter(piece => !avoid.includes(piece.id)), seed) : null
  const pairs = fresh ?? arrange(eligible, seed)
  if (!pairs) throw new RangeError('No balanced exhibition could be curated from this pool.')
  return pairs
}
