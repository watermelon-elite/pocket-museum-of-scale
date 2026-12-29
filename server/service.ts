import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Exhibition, Today, Round } from '../src/types.ts'
import { createPublisher, utcDate, type PublisherOptions } from './publication.ts'

interface Practice {
  date: string
  expires: number
  controller: AbortController
  game: Promise<Exhibition>
  pending: boolean
}

export function createService(options: PublisherOptions = {}) {
  const now = options.now ?? Date.now
  const publisher = createPublisher(options)
  const sessions = new Map<string, Practice>()
  const lifetime = 20 * 60_000
  function expire() {
    const time = now()
    for (const [seed, session] of sessions) {
      if (session.expires <= time || session.date !== utcDate(time)) {
        session.controller.abort()
        sessions.delete(seed)
      }
    }
  }

  // A practice run requests its six photos once, even if multiple rounds
  // arrive concurrently. Only the six cutouts live for the short session.
  function practice(date: string, seed: string) {
    expire()
    const existing = sessions.get(seed)
    if (existing) {
      existing.expires = now() + lifetime
      return existing.game
    }
    if ([...sessions.values()].filter(session => session.pending).length >= 2)
      throw new Error('Practice queue full')
    if (sessions.size >= 8) {
      const [oldest, session] = [...sessions].filter(([, s]) => !s.pending)
        .sort(([, a], [, b]) => a.expires - b.expires)[0]
      session.controller.abort()
      sessions.delete(oldest)
    }
    const controller = new AbortController()
    const game = publisher.practice(date, seed, controller.signal)
    const session = { date, expires: now() + lifetime, controller, game, pending: true }
    sessions.set(seed, session)
    game.then(() => {
      session.pending = false
    }, () => {
      controller.abort()
      if (sessions.get(seed) === session) sessions.delete(seed)
    })
    return game
  }

  const timer = setInterval(() => {
    expire()
    void publisher.tick()
  }, 30_000)
  timer.unref()
  void publisher.tick()

  async function handle(req: IncomingMessage, res: ServerResponse) {
    function send(status: number, body: Today | Round | { error: string }) {
      res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
        'X-Content-Type-Options': 'nosniff',
      })
      res.end(JSON.stringify(body))
    }
    if (req.method !== 'GET') return send(405, { error: 'method' })
    const { pathname, searchParams } = new URL('http://localhost' + (req.url ?? '/'))
    if (pathname !== '/api/today' && pathname !== '/api/round') return send(404, { error: 'missing' })
    const round = pathname === '/api/round'
    const date = utcDate(now())
    const index = searchParams.get('index') ?? ''
    const seed = round ? searchParams.get('practice') : null
    if (round && (!/^[0-4]$/.test(index) || (seed !== null && !/^[a-z0-9]{1,40}$/i.test(seed))))
      return send(400, { error: 'invalid' })
    if (round && searchParams.get('date') !== date) return send(409, { error: 'expired' })

    try {
      // Practice stays available even while a live publication is recovering.
      const game = await (seed ? practice(date, seed) : publisher.today())
      const time = now()
      if (utcDate(time) !== date || game.date !== date) return send(409, { error: 'expired' })
      const info: Today = {
        date, edition: game.edition, theme: game.theme,
        now: new Date(time).toISOString(),
        closes: new Date(Date.parse(date) + 86_400_000).toISOString(),
      }
      if (!round) return send(200, info)
      const pair = game.pairs[Number(index)]
      if (!pair) throw new Error('Round unavailable')
      return send(200, { ...info, index: Number(index), pair })
    } catch {
      res.setHeader('Retry-After', seed ? '120' : String(publisher.retryAfter()))
      return send(503, { error: 'paused' })
    }
  }

  function close() {
    clearInterval(timer)
    for (const session of sessions.values()) session.controller.abort()
    sessions.clear()
    publisher.close()
  }
  return { handle, close, failures: publisher.failures }
}
