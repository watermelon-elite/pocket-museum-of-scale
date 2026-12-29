import type { Today, Round } from './types.ts'

export class Expired extends Error {}
let staticHost = false
let serviceConfirmed = false

function localToday() {
  const now = new Date()
  const date = now.toISOString().slice(0,10)
  const edition = Math.max(1, 1 + (Date.parse(date) - Date.parse('2026-12-29')) / 86_400_000)
  const closes = new Date(Date.parse(date) + 86_400_000).toISOString()
  return { now: now.toISOString(), date, edition, closes }
}

async function fetchAPI<T>(endpoint: string, signal?: AbortSignal) {
  const timeout = AbortSignal.timeout(90_000)
  const response = await fetch('/api/' + endpoint, {
    cache: 'no-store', signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
  })
  if (response.status === 409) throw new Expired()
  if (!serviceConfirmed && endpoint === 'today' && (response.status === 404 || (response.ok && response.headers.get('Content-Type')?.includes('text/html')))) {
    staticHost = true
    return undefined
  }
  if (!response.ok) throw new Error('Exhibition unavailable')
  const data = await response.json() as T
  serviceConfirmed = true
  return data
}

export async function getToday(signal?: AbortSignal): Promise<Today> {
  if (!staticHost) {
    const today = await fetchAPI<Today>('today', signal)
    if (today) return today
  }
  // A static-only deployment can play deterministic catalog editions.
  // Never switch to a different quiz during a service error.
  const info = localToday()
  const { daily } = await import('./exhibitions.ts')
  return { ...info, theme: daily(info.date, info.edition).theme }
}

export async function getRound(date: string, index: number, practiceSeed: string, signal: AbortSignal): Promise<Round> {
  if (!staticHost) {
    const params = new URLSearchParams({ date, index: String(index) })
    if (practiceSeed) params.set('practice', practiceSeed)
    return (await fetchAPI<Round>('round?' + params, signal))!
  }
  const info = localToday()
  if (info.date !== date) throw new Expired()
  const { daily, practice } = await import('./exhibitions.ts')
  const game = practiceSeed ? practice(date, practiceSeed) : daily(date, info.edition)
  return { ...info, edition: game.edition, theme: game.theme, index, pair: game.pairs[index] }
}

// Only a short-lived random series key and counter are needed per room.
const series = new Map<number, string>()
export function newSeed(room: number) {
  const last = series.get(room)
  const next = last && !last.endsWith('5')
    ? last.slice(0, -1) + (Number(last.at(-1)) + 1)
    : String(room) + Array.from(crypto.getRandomValues(new Uint8Array(12)),
      n => n.toString(16).padStart(2,'0')).join('') + '0'
  series.set(room, next)
  return next
}
