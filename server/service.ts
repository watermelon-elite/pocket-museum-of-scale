import type { IncomingMessage, ServerResponse } from 'node:http'
import { practice } from '../src/exhibitions.ts'
import type { Today, Round } from '../src/types.ts'
import { createPublisher, utcDate, type PublisherOptions } from './publication.ts'

export function createService(options: PublisherOptions = {}) {
  const now = options.now ?? Date.now
  const publisher = createPublisher(options)
  const timer = setInterval(() => void publisher.tick(), 30_000)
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
      const game = seed ? practice(date, seed) : await publisher.today()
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
    publisher.close()
  }
  return { handle, close, failures: publisher.failures }
}
