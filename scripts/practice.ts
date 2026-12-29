import { mkdir, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { makeMask } from '../server/mask.ts'
import { MetClient, requestLanes, Throttled } from '../server/met.ts'
import { utcDate } from '../server/publication.ts'
import { curate } from '../src/curate.ts'
import { candidates } from '../src/exhibitions.ts'
import type { Mask } from '../src/mask.ts'
import { rooms } from '../src/themes.ts'
import type { Piece } from '../src/types.ts'
import { prepareMask, writeJson } from './schedule.ts'

// Store exactly the six chosen IDs. The browser can reshuffle that set with
// any visit seed without drawing a different subset or fetching extra masks.
function select(pool: Piece[], seed: string) {
  if (pool.length < 6) return
  try {
    return curate(pool, seed).slice(0, 3).flat().map(piece => piece.id)
  } catch (error) {
    if (!(error instanceof RangeError)) throw error
  }
}

export async function publishPractice(
  now: number, directory: string, encode = makeMask, deadline = AbortSignal.timeout(300_000),
) {
  const date = utcDate(now)
  const lanes = requestLanes()
  const stop = new AbortController()
  const signal = AbortSignal.any([deadline, stop.signal])
  const pooled: Piece[] = []
  const masks = new Map<number, Mask>()
  const path = (room: number) => join(directory, `practice-${room}.json`)
  let written = 0

  await mkdir(directory, { recursive: true })
  // A failed refresh must not leave an earlier day's packs in a reused build.
  for (const room of rooms.keys()) {
    await rm(path(room), { force: true })
    await rm(path(room) + '.tmp', { force: true })
  }
  async function write(room: number, ids: number[]) {
    const selected = Object.fromEntries(ids.map(id => [id, masks.get(id)]))
    await writeJson(path(room), JSON.stringify({ date, ids, masks: selected }))
    written++
  }

  for (let room = 1; room < rooms.length && !signal.aborted; room++) {
    const client = new MetClient(signal, lanes)
    const seed = `practice/${date}/${room}`
    const deck = candidates(room, seed).slice(0, 16)
    const ready: Piece[] = []
    for (let i = 0; i < deck.length && !signal.aborted; i += 2) {
      const pair = deck.slice(i, i + 2)
      const results = await Promise.allSettled(pair.map(piece => prepareMask(piece, client, encode)))
      for (const [j, result] of results.entries()) {
        if (result.status === 'rejected') {
          // A 403/429 stops the entire job, including subsequent rooms.
          if (result.reason instanceof Throttled) stop.abort()
          continue
        }
        if (!result.value) continue
        masks.set(pair[j].id, result.value)
        ready.push(pair[j])
        pooled.push(pair[j])
      }
      const ids = select(ready, seed)
      if (ids) {
        await write(room, ids)
        break
      }
    }
  }
  // Even a room that could not form a game can contribute to this pool.
  const mixed = select(pooled, `practice/${date}/0`)
  if (mixed) await write(0, mixed)
  return written
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const count = await publishPractice(Date.now(), 'dist')
  console.log(`Prepared ${count}/${rooms.length} practice rooms. Other rooms use browser inference.`)
}
