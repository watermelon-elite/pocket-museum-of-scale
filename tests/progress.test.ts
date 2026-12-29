import assert from 'node:assert/strict'
import test from 'node:test'
import {
  PROGRESS_KEY, readProgress, saveAnswer,
  type Answer, type Edition, type Result,
} from '../src/progress.ts'

const oldKey = 'pocket-museum:passport:v1'
const storage = new Map<string, string>()
const browser = {
  localStorage: {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  },
  navigator: { locks: { request: async (_key: string, fn: () => unknown) => fn() } },
}
Object.defineProperty(globalThis, 'window', { value: browser, configurable: true })
test.beforeEach(() => storage.clear())

function day(edition: number): Edition {
  const date = new Date(Date.UTC(2026, 11, 29 + edition)).toISOString().slice(0, 10)
  return { edition, date, theme: 'Animal Shapes' }
}
const miss: Answer = { pick: { position: -3 }, mark: { points: 0 } }
const hit: Answer = { pick: { position: 1.25 }, mark: { points: 100 } }
const result = (edition: number, streak: number, answer = hit): Result =>
  ({ ...day(edition), marks: Array(5).fill(answer.mark), streak })

async function finish(today: Edition, answer: Answer) {
  for (let i = 0; i < 5; i++) await saveAnswer(today, i, answer)
  return readProgress(today)
}

test('only current progress persists, with no predictions or museum records after completion', async () => {
  const today = { ...day(1), pair: [{ image: 'https://museum.example/photo', mm: 420 }] }
  const prediction = { ...hit, pick: { ...hit.pick, source: 'https://museum.example/1' } }
  await saveAnswer(today, 0, prediction)
  assert.deepEqual(readProgress().run, { ...day(1), answers: [hit] })
  assert.doesNotMatch(storage.get(PROGRESS_KEY)!, /photo|source|420|pair|museum\.example/)
  const completed = await finish(today, prediction)
  assert.deepEqual(completed, { run: null, result: result(1, 1), streak: 1, persistent: true })
  assert.doesNotMatch(storage.get(PROGRESS_KEY)!, /pick|position|answers|photo|source|420|pair|museum\.example/)
  assert.deepEqual(await finish(today, miss), completed)
})

test('concurrent tabs, out-of-order answers and a zero score still yield exactly one completed day', async () => {
  const today = day(2)
  await saveAnswer(today, 1, hit)
  assert.equal(readProgress().run, null)
  for (let i = 0; i < 5; i++) {
    await Promise.all([saveAnswer(today, i, miss), saveAnswer(today, i, hit)])
  }
  assert.deepEqual(await saveAnswer(today, 0, hit), {
    run: null, persistent: true, result: result(2, 1, miss), streak: 1,
  })
})

test('streak survives the next unplayed UTC date, rolls across years and resets after a missed day', async () => {
  await finish(day(1), hit)
  const next = readProgress(day(2))
  assert.deepEqual(next, { persistent: true, result: null, run: null, streak: 1 })
  assert.doesNotMatch(storage.get(PROGRESS_KEY)!, /marks|theme|answers|Animal Shapes/)
  assert.equal((await finish(day(2), miss)).streak, 2)
  assert.equal((await finish(day(3), hit)).streak, 3)
  assert.equal(readProgress(day(4)).streak, 3)
  await saveAnswer(day(4), 0, hit)
  const missed = readProgress(day(5))
  assert.deepEqual(missed, { persistent: true, result: null, run: null, streak: 0 })
  assert.equal(storage.size, 0)
  assert.equal((await finish(day(5), hit)).streak, 1)
})

test('a stale tab cannot overwrite a newer day and practice leaves daily progress unchanged', async () => {
  await finish(day(1), hit)
  await saveAnswer(day(2), 0, hit)
  await saveAnswer(day(3), 0, miss)
  const saved = storage.get(PROGRESS_KEY)
  assert.equal(readProgress(day(2)).run, null)
  await saveAnswer(day(2), 1, hit)
  await finish({ ...day(7), edition: 0 }, hit)
  assert.equal(storage.get(PROGRESS_KEY), saved)
  assert.deepEqual(readProgress(day(3)).run, { ...day(3), answers: [miss] })
})

test('migrates a current result and its earned streak, then removes all historic dates and choices', async () => {
  const today = result(4, 4)
  const archive = {
    stamps: [
      { ...today, image: 'https://example.test' },
      { ...result(1, 1), theme: 'Lost History' },
      { ...result(3, 3), marks: [false] },
      null, result(2, 2),
    ],
    run: null,
  }
  storage.set(oldKey, JSON.stringify(archive))
  const migrated = readProgress(day(4))
  assert.deepEqual(migrated, { persistent: true, run: null, result: today, streak: 4 })
  assert.equal(storage.has(oldKey), false)
  assert.doesNotMatch(storage.get(PROGRESS_KEY)!, /stamps|legacy|http|Lost History|2026/)
  assert.deepEqual(await finish(day(4), miss), migrated)
  assert.equal((await finish(day(5), hit)).streak, 5)
})

test('migrates a partial slider run with yesterday’s streak and finishes from the next question', async () => {
  const run = { ...day(3), answers: [hit, miss] }
  storage.set(oldKey, JSON.stringify({ stamps: [result(2, 2), result(1, 1)], run }))
  assert.deepEqual(readProgress(day(3)), { persistent: true, run, result: null, streak: 2 })
  assert.equal(storage.has(oldKey), false)
  assert.doesNotMatch(storage.get(PROGRESS_KEY)!, /stamps|legacy|marks/)
  const next = await finish(day(3), hit)
  assert.equal(next.streak, 3)
  assert.deepEqual(next.result?.marks, [hit.mark, miss.mark, hit.mark, hit.mark, hit.mark])
})

test('old ten-point completions carry their streak once and never show a fake slider score', async () => {
  const old = { ...day(2), streak: 2, marks: Array(5).fill({ object: true, gap: false }) }
  storage.set(oldKey, JSON.stringify({ stamps: [old], run: null }))
  assert.deepEqual(readProgress(day(2)), { persistent: true, run: null, result: null, streak: 2 })
  assert.doesNotMatch(storage.get(PROGRESS_KEY)!, /object|gap|legacy|stamps/)
  assert.deepEqual((await finish(day(2), hit)).result, result(2, 2))
  assert.equal((await finish(day(3), hit)).streak, 3)
})

test('migrating an expired archive keeps no historic results and a skipped day breaks the streak', async () => {
  storage.set(oldKey, JSON.stringify({ stamps: [result(2, 2)], run: null }))
  assert.equal(readProgress(day(4)).streak, 0)
  assert.equal(storage.size, 0)
  assert.equal((await finish(day(4), hit)).streak, 1)
})

test('malformed persisted data and invalid slider choices cannot enter a score', async () => {
  storage.set(PROGRESS_KEY, '{')
  assert.equal(readProgress(day(1)).result, null)
  storage.set(PROGRESS_KEY, JSON.stringify({ result: { ...result(1, 1), marks: [false] } }))
  assert.equal(readProgress(day(1)).result, null)
  for (const position of [NaN, Infinity, 3.01, -3.01]) {
    await assert.rejects(saveAnswer(day(1), 0, { ...hit, pick: { position } }), TypeError)
  }
  for (const points of [NaN, Infinity, -1, 3.5, 101]) {
    await assert.rejects(saveAnswer(day(1), 0, { ...hit, mark: { points } }), TypeError)
  }
  assert.deepEqual((await saveAnswer(day(1), 0, hit)).run?.answers, [hit])
})

test('blocked Web Locks fall back to ordinary storage without losing or doubling a round', async t => {
  t.mock.method(browser.navigator.locks, 'request', async () => {
    throw new DOMException('Access denied', 'SecurityError')
  })
  await saveAnswer(day(1), 0, hit)
  await saveAnswer(day(1), 0, miss)
  assert.deepEqual(readProgress().run?.answers, [hit])
  assert.equal((await finish(day(1), hit)).persistent, true)
})

test('blocked storage still allows an entire game and a streak for the current tab', async t => {
  t.mock.method(browser.localStorage, 'setItem', () => { throw new Error('Quota exceeded') })
  const completed = await finish(day(1), miss)
  assert.equal(completed.persistent, false)
  assert.equal(completed.streak, 1)
  assert.deepEqual(completed.result, result(1, 1, miss))
  assert.equal(storage.size, 0)
})
