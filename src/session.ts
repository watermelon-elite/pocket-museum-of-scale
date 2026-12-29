import type { Today, Round } from './types.ts'

export class Expired extends Error {}

async function fetchAPI<T>(endpoint: string, signal?: AbortSignal) {
  const timeout = AbortSignal.timeout(150_000)
  const response = await fetch('/api/' + endpoint, {
    cache: 'no-store', signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
  })
  if (response.status === 409) throw new Expired()
  if (!response.ok || !response.headers.get('Content-Type')?.includes('application/json')) {
    throw new Error('Exhibition unavailable')
  }
  return await response.json() as T
}

export async function getToday(signal?: AbortSignal) {
  if (import.meta.env.MODE === 'pages') return (await import('./pages.ts')).today(signal)
  return fetchAPI<Today>('today',signal)
}

export async function getRound(date: string, index: number, practiceSeed: string, signal: AbortSignal) {
  if (import.meta.env.MODE === 'pages') {
    const next = await (await import('./pages.ts')).round(date,index,practiceSeed,signal)
    if (next.date !== date) throw new Expired()
    return next
  }
  const params = new URLSearchParams({ date, index: String(index) })
  if (practiceSeed) params.set('practice', practiceSeed)
  const round = await fetchAPI<Round>('round?' + params, signal)
  if (round.date !== date || round.index !== index) throw new Expired()
  if (round.pair.some(p => !p.cutout?.src.startsWith('data:image/webp;base64,') ||
    !(p.cutout.span > 0) || !(p.cutout.width > 0) || !(p.cutout.height > 0))) throw Error('Missing calibration')
  return round
}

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
