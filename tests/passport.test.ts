import assert from 'node:assert/strict'
import test from 'node:test'
import {
  PASSPORT_KEY, readPassport, resetPassport, saveAnswer, stats,
  type Answer, type Edition, type Stamp,
} from '../src/passport.ts'

const storage = new Map<string, string>()
let denyWrites = false
const browser = {
  localStorage: {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem(key: string, value: string) {
      if (denyWrites) throw new Error('Quota exceeded')
      storage.set(key, value)
    },
    removeItem: (key: string) => storage.delete(key),
  },
  navigator: { locks: { request: async (_key: string, fn: () => unknown) => fn() } },
}
Object.defineProperty(globalThis, 'window', { value: browser, configurable: true })

function day(edition: number, date = edition): Edition {
  return { edition, date: '2026-12-' + String(date).padStart(2, '0'), theme: 'Animal Shapes' }
}
const miss: Answer = { pick: { position: -3 }, mark: { points: 0 } }
const hit: Answer = { pick: { position: 1.25 }, mark: { points: 100 } }

async function finish(today: Edition, answer: Answer) {
  for (let i = 0; i < 5; i++) await saveAnswer(today, i, answer)
  return readPassport(today)
}

test('saved progress contains only choices and marks, then drops choices after round five', async () => {
  await resetPassport()
  const today = { ...day(1), pair: [{ image: 'https://museum.example/photo', mm: 420 }] }
  const prediction = { ...hit, pick: { ...hit.pick, source: 'https://museum.example/1' } }
  await saveAnswer(today, 0, prediction)
  assert.deepEqual(readPassport().run, { ...day(1), answers: [hit] })
  assert.doesNotMatch(storage.get(PASSPORT_KEY)!, /photo|source|420|pair|museum\.example/)
  for (let i = 1; i < 5; i++) await saveAnswer(today, i, prediction)
  const { stamps, run } = readPassport()
  assert.equal(run, null)
  assert.equal(stamps.length, 1)
  assert.deepEqual(stamps[0]?.marks, Array(5).fill(hit.mark))
  assert.doesNotMatch(storage.get(PASSPORT_KEY)!, /pick|position|answers|photo|source|420|pair|museum\.example/)
})

test('a repeated reveal or stale tab cannot add points or stamps', async () => {
  await resetPassport()
  const today = day(2)
  await saveAnswer(today, 1, hit)
  assert.equal(readPassport().run, null)
  for (let i = 0; i < 5; i++) {
    await Promise.all([saveAnswer(today, i, miss), saveAnswer(today, i, hit)])
  }
  const saved = await saveAnswer(today, 0, hit)
  assert.deepEqual(saved, {
    run: null, persistent: true,
    stamps: [{ ...today, marks: Array(5).fill(miss.mark), streak: 1 }],
  })
})

test('a new day expires partial progress without losing stamps or overwriting the next run', async () => {
  await resetPassport()
  await finish(day(1), hit)
  await saveAnswer(day(2), 0, hit)
  assert.equal(readPassport(day(3)).run, null)
  assert.equal(readPassport().run, null)
  await saveAnswer(day(3), 0, miss)
  assert.equal(readPassport(day(2)).run, null)
  await saveAnswer(day(2), 1, hit)
  assert.deepEqual(readPassport().run, { ...day(3), answers: [miss] })
  assert.equal(readPassport().stamps.length, 1)
})

test('stats use unique editions, bridge closed dates, and keep historical streaks', async () => {
  await resetPassport()
  await finish(day(1, 1), miss)
  const { stamps } = await finish(day(2, 3), hit)
  assert.equal(stamps[0]?.streak, 2)
  assert.deepEqual(stats([...stamps, ...stamps], 3), {
    current: 2, best: 2, visits: 2, average: 250, perfect: 1, objects: 12,
  })
  assert.equal(stats(stamps, 4).current, 0)
  const latest = await finish(day(4, 5), hit)
  assert.deepEqual(latest.stamps.map(s => s.streak), [1, 2, 1])
  assert.equal(stats(latest.stamps, 4).best, 2)
  assert.equal(stats(latest.stamps, 4).current, 1)
  const cleared = await resetPassport()
  assert.deepEqual(cleared, { stamps: [], run: null, persistent: true })
  assert.equal(storage.size, 0)
  assert.deepEqual(stats([], 5), { current: 0, best: 0, visits: 0, average: 0, perfect: 0, objects: 0 })
})

test('unreadable data cannot make the game unplayable, and valid stamps survive malformed ones', () => {
  storage.set(PASSPORT_KEY, '{')
  assert.deepEqual(readPassport().stamps, [])
  const stamp: Stamp = { ...day(1), marks: Array(5).fill(hit.mark), streak: 1 }
  storage.set(PASSPORT_KEY, JSON.stringify({
    stamps: [null, stamp, { ...day(2), marks: [false] }, stamp],
    run: { ...day(2), answers: [miss, {}] },
  }))
  assert.deepEqual(readPassport(), { stamps: [stamp], run: null, persistent: true })
})

test('older scores retain their ten-point scale, history and streak across a same-day upgrade', async () => {
  const old = (edition: number, correct: boolean) => ({
    ...day(edition), streak: edition, marks: Array(5).fill({ object: true, gap: correct }),
  })
  storage.set(PASSPORT_KEY, JSON.stringify({ stamps: [old(2, false), old(1, true)], run: null }))
  const initial = readPassport(day(2))
  assert.equal(initial.stamps[0]?.legacy, true)
  assert.deepEqual(initial.stamps[0]?.marks[0], { object: true, gap: false, points: 1 })
  assert.deepEqual(stats(initial.stamps, 2), {
    current: 2, best: 2, visits: 2, average: 375, perfect: 1, objects: 12,
  })
  await saveAnswer(day(2), 0, miss)
  assert.deepEqual(readPassport(day(2)).run?.answers, [miss])
  await finish(day(2), miss)
  const history = readPassport(day(2)).stamps
  assert.deepEqual(history.map(s => [s.edition, Boolean(s.legacy), s.streak]), [
    [2, false, 2], [2, true, 2], [1, true, 1],
  ])
  assert.deepEqual(stats(history, 2), {
    current: 2, best: 2, visits: 2, average: 250, perfect: 1, objects: 12,
  })
  assert.deepEqual((await finish(day(2), hit)).stamps, history)
  assert.equal((await finish(day(3), hit)).stamps[0]?.streak, 3)
})

test('old partial runs restart and invalid slider answers cannot be saved', async () => {
  const previous = { pick: { side: 'left', gap: 'close' }, mark: { object: true, gap: false } }
  storage.set(PASSPORT_KEY, JSON.stringify({ stamps: [], run: { ...day(3), answers: [previous] } }))
  assert.equal(readPassport(day(3)).run, null)
  for (const position of [NaN, Infinity, 3.01, -3.01]) {
    await assert.rejects(saveAnswer(day(3), 0, { ...hit, pick: { position } }), TypeError)
  }
  for (const points of [NaN, Infinity, -1, 3.5, 101]) {
    await assert.rejects(saveAnswer(day(3), 0, { ...hit, mark: { points } }), TypeError)
  }
  const fresh = await saveAnswer(day(3), 0, hit)
  assert.deepEqual(fresh.run?.answers, [hit])
})

test('blocked Web Locks fall back to ordinary storage without losing or doubling a round', async t => {
  await resetPassport()
  t.mock.method(browser.navigator.locks, 'request', async () => {
    throw new DOMException('Access denied', 'SecurityError')
  })
  const today = day(1)
  await saveAnswer(today, 0, hit)
  await saveAnswer(today, 0, miss)
  assert.deepEqual(readPassport().run?.answers, [hit])
  const { stamps, persistent } = await finish(today, hit)
  assert.equal(stamps.length, 1)
  assert.equal(persistent, true)
  await resetPassport()
  assert.equal(storage.size, 0)
})

test('reset removes the persisted run if a later write hit the quota', async () => {
  await resetPassport()
  await saveAnswer(day(1), 0, hit)
  assert.ok(storage.has(PASSPORT_KEY))
  denyWrites = true
  try {
    assert.equal((await saveAnswer(day(1), 1, miss)).persistent, false)
    await resetPassport()
    assert.equal(storage.has(PASSPORT_KEY), false)
  } finally {
    denyWrites = false
  }
  const fresh = await saveAnswer(day(1), 0, miss)
  assert.equal(fresh.persistent, true)
  assert.deepEqual(fresh.run?.answers, [miss])
})

test('a blocked write still permits playing the entire exhibition in memory', async () => {
  await resetPassport()
  denyWrites = true
  const { stamps, persistent } = await finish(day(1), miss)
  assert.equal(persistent, false)
  assert.equal(stamps.length, 1)
  assert.equal(storage.size, 0)
  assert.equal((await resetPassport()).stamps.length, 0)
})
