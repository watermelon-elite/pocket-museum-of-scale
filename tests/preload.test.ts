import assert from 'node:assert/strict'
import test from 'node:test'
import { createPreloader } from '../src/preload.ts'
import { Expired } from '../src/session.ts'
import type { Piece, Round } from '../src/types.ts'

const date = '2027-01-01'
const tomorrow = '2027-01-02'
const signal = () => new AbortController().signal

function round(index: number, day = date): Round {
  const piece: Piece = {
    id: 1, mm: 10, title: 'Pin', axis: 'Width', image: '', source: '', clue: '', theme: 'Jewelry', fact: '',
  }
  return {
    date: day, edition: 1, theme: 'Jewelry', index,
    now: day + 'T12:00:00Z', closes: new Date(Date.parse(day) + 86_400_000).toISOString(),
    pair: [piece, { ...piece, id: 2, mm: 20 }],
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}

test('one ahead, one fetch, one decode, including while the foreground is waiting', async () => {
  const calls: number[] = []
  const response = deferred<Round>()
  const images = deferred<HTMLImageElement[]>()
  const seen: number[] = []
  const queue = createPreloader(async (_date, index) => {
    calls.push(index)
    return response.promise
  }, async data => {
    seen.push(data.index)
    return images.promise
  })
  queue.warm(round(0), '')
  queue.warm(round(0), '')
  assert.deepEqual(calls, [1])
  const waiting = queue.take(date, 1, '', signal())
  response.resolve(round(1))
  images.resolve([])
  const ready = await waiting
  assert.equal(ready.images, await images.promise)
  assert.equal(ready.round, await response.promise)
  assert.deepEqual(calls, [1])
  assert.deepEqual(seen, [1])
})

test('skips background work on the last round and when data saving is enabled', async () => {
  const calls: number[] = []
  const queue = createPreloader(async (_date, index) => {
    calls.push(index)
    return round(index)
  })
  queue.warm(round(4), '')
  queue.warm(round(0), '', true)
  assert.deepEqual(calls, [])
  const current = await queue.take(date, 1, '', signal())
  assert.equal(current.round.index, 1)
  assert.deepEqual(calls, [1])
})

test('stale work is aborted when the day, room, seed or expected index changes', async () => {
  for (const [nextDate, index, seed] of [
    [tomorrow, 1, '5abc'], [date, 1, ''], [date, 1, '5def'], [date, 1, '4abc'], [date, 3, '5abc'],
  ] as const) {
    const requests: AbortSignal[] = []
    const queue = createPreloader(async (day, i, _seed, abort) => {
      requests.push(abort)
      return round(i, day)
    }, async () => [])
    queue.warm(round(0), '5abc')
    const next = await queue.take(nextDate, index, seed, signal())
    assert.equal(next.round.date, nextDate)
    assert.equal(next.round.index, index)
    assert.equal(requests.length, 2)
    assert.equal(requests[0]?.aborted, true)
  }
})

test('a foreground abort during speculative work never triggers another request', async () => {
  const waiting = deferred<Round>()
  const requests: AbortSignal[] = []
  const queue = createPreloader(async (_date, _index, _seed, abort) => {
    requests.push(abort)
    return waiting.promise
  }, async () => [])
  const controller = new AbortController()
  queue.warm(round(0), '')
  const pending = queue.take(date, 1, '', controller.signal)
  controller.abort()
  waiting.resolve(round(1))
  await assert.rejects(pending, { name: 'AbortError' })
  assert.equal(requests[0]?.aborted, true)
  assert.equal(requests.length, 1)
})

test('reset aborts a pending decode and discards it even if it completes later', async () => {
  const started = deferred<AbortSignal>()
  const finish = deferred<HTMLImageElement[]>()
  let requests = 0
  const queue = createPreloader(async (_date, index) => {
    requests++
    return round(index)
  }, async (_pair, abort) => {
    started.resolve(abort)
    return finish.promise
  })
  queue.warm(round(0), '')
  const pending = await started.promise
  queue.reset()
  assert.equal(pending.aborted, true)
  finish.resolve([])
  const next = await queue.take(date, 1, '', signal())
  assert.equal(next.images, undefined)
  assert.equal(requests, 2)
})

test('a speculative failure retries on demand once, and unavailable decode reuses good data', async () => {
  let requests = 0
  const queue = createPreloader(async (_date, index) => {
    if (++requests === 1) throw Error('Temporarily unavailable')
    return round(index)
  }, async () => { throw Error('Browser cannot pre-decode') })
  queue.warm(round(0), '')
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(requests, 1)
  assert.equal((await queue.take(date, 1, '', signal())).round.index, 1)
  assert.equal(requests, 2)
  queue.warm(round(1), '')
  assert.equal((await queue.take(date, 2, '', signal())).round.index, 2)
  assert.equal(requests, 3)
})

test('an expired response rolls over on demand without retrying yesterday', async () => {
  let requests = 0
  const queue = createPreloader(async () => {
    requests++
    throw new Expired()
  })
  queue.warm(round(0), '')
  await new Promise(resolve => setImmediate(resolve))
  await assert.rejects(queue.take(date, 1, '', signal()), Expired)
  assert.equal(requests, 1)
})
