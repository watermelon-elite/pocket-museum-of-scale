import { MAX_POSITION, type Mark, type Pick } from './rules.ts'

export type Edition = { edition: number; date: string; theme: string }
export type Answer = { pick: Pick; mark: Mark }
export type Run = Edition & { answers: Answer[] }
export type Result = Edition & { marks: Mark[]; streak: number }
export type Progress = { persistent: boolean; run: Run | null; result: Result | null; streak: number }

export const PROGRESS_KEY = 'pocket-museum:progress:v1'
const oldKey = 'pocket-museum:passport:v1'
const day = 86_400_000

// The date is enough to carry a streak forward once yesterday's score expires.
type Saved = Omit<Progress, 'persistent'> & { lastCompleted: string | null }
const empty = (): Saved => ({ run: null, result: null, streak: 0, lastCompleted: null })
let memory: Saved | undefined

// A Round also satisfies Edition. Project explicitly to keep photographs,
// measurements and all other museum data out of browser storage.
function header({ edition, date, theme }: Edition): Edition {
  return { edition, date, theme }
}

function answer({ pick, mark }: Answer): Answer {
  return { pick: { position: pick.position }, mark: { points: mark.points } }
}

function validDate(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().startsWith(value)
}

function validEdition(value: Edition) {
  return value && Number.isSafeInteger(value.edition) && value.edition > 0 &&
    validDate(value.date) && typeof value.theme === 'string'
}

function validMark(value: Mark) {
  return value && Number.isInteger(value.points) && value.points >= 0 && value.points <= 100
}

function validAnswer(value: Answer) {
  return value && validMark(value.mark) && Number.isFinite(value.pick?.position) &&
    Math.abs(value.pick.position) <= MAX_POSITION
}

function validScore(value: Result) {
  return validEdition(value) && Number.isSafeInteger(value.streak) && value.streak > 0 &&
    Array.isArray(value.marks) && value.marks.length === 5
}

function decode(data: Saved): Saved {
  const state = empty()
  if (validDate(data?.lastCompleted) && Number.isSafeInteger(data.streak) && data.streak > 0) {
    state.lastCompleted = data.lastCompleted
    state.streak = data.streak
  }
  const result = data?.result
  if (result && validScore(result) && result.marks.every(validMark)) {
    state.result = { ...header(result), streak: result.streak, marks: result.marks.map(({ points }) => ({ points })) }
    state.streak = result.streak
    state.lastCompleted = result.date
  }
  const run = data?.run
  if (run && validEdition(run) && Array.isArray(run.answers) && run.answers.length < 5 &&
      run.answers.every(validAnswer) && (!state.result || run.date > state.result.date)) {
    state.run = { ...header(run), answers: run.answers.map(answer) }
    state.result = null
  }
  return state
}

type OldResult = Result & { legacy?: boolean }

// Keep the newest completion only. A ten-point game contributes to the
// streak but cannot substitute for today's slider score.
function migrate(data: { stamps?: OldResult[]; run?: Run }): Saved {
  let state = empty()
  if (Array.isArray(data?.stamps)) {
    for (const stamp of data.stamps) {
      if (!validScore(stamp) || (state.lastCompleted && stamp.date < state.lastCompleted)) continue
      const legacy = stamp.marks.every((m: Mark & { object?: boolean; gap?: boolean }) =>
        m && typeof m.object === 'boolean' && typeof m.gap === 'boolean')
      if (legacy && stamp.date === state.lastCompleted) continue
      if (!legacy && (stamp.legacy || !stamp.marks.every(validMark))) continue
      state = { run: null, result: legacy ? null : stamp, streak: stamp.streak, lastCompleted: stamp.date }
    }
  }
  return decode({ ...state, run: data?.run ?? null })
}

function load() {
  if (memory) return { data: memory, migrating: false }
  try {
    const raw = window.localStorage.getItem(PROGRESS_KEY)
    const old = window.localStorage.getItem(oldKey)
    try {
      const data = raw ? decode(JSON.parse(raw)) : old ? migrate(JSON.parse(old)) : empty()
      return { data, migrating: old !== null }
    } catch {
      return { data: empty(), migrating: false }
    }
  } catch {
    memory = empty()
    return { data: memory, migrating: false }
  }
}

function persist(data: Saved, migrating: boolean) {
  if (!memory) {
    try {
      if (data.run || data.lastCompleted) window.localStorage.setItem(PROGRESS_KEY, JSON.stringify(data))
      else window.localStorage.removeItem(PROGRESS_KEY)
      // Only retire the archive once the replacement was successfully saved.
      if (migrating) window.localStorage.removeItem(oldKey)
      return
    } catch {
      // Private browsing can permit reads while refusing writes.
    }
  }
  memory = data
}

function visible({ run, result, streak }: Saved): Progress {
  return { run, result, streak, persistent: !memory }
}

function newerThan(data: Saved, date: string) {
  return (data.run?.date ?? '') > date || (data.lastCompleted ?? '') > date
}

function current(data: Saved, date: string): Saved {
  if (newerThan(data, date)) return data
  const run = data.run?.date === date ? data.run : null
  const result = data.result?.date === date ? data.result : null
  const expired = data.lastCompleted && Date.parse(date) - Date.parse(data.lastCompleted) > day
  if (run === data.run && result === data.result && !expired) return data
  return expired ? { ...empty(), run } : { ...data, run, result }
}

// Re-read inside a Web Lock. Two tabs submitting the same round cannot
// append it twice or award a second day to the streak.
async function update(action: (data: Saved) => Saved): Promise<Progress> {
  let started = false
  const perform = () => {
    started = true
    const { data, migrating } = load()
    const next = action(data)
    if (migrating || data !== next) persist(next, migrating)
    return visible(next)
  }
  try {
    const locks = typeof window !== 'undefined' && window.navigator?.locks
    if (locks) return await locks.request(PROGRESS_KEY, perform)
  } catch (error) {
    if (started) throw error
  }
  return perform()
}

export function readProgress(today?: Edition): Progress {
  const { data, migrating } = load()
  // Wait for the server's UTC date before expiring a saved game.
  if (!today || today.edition === 0) return visible(data)
  if (newerThan(data, today.date)) return visible(empty())
  const next = current(data, today.date)
  if (migrating || data !== next) void update(latest => current(latest, today.date))
  return visible(next)
}

export async function saveAnswer(today: Edition, index: number, choice: Answer): Promise<Progress> {
  if (today.edition === 0) return readProgress()
  if (!validEdition(today) || !validAnswer(choice)) throw new TypeError('Invalid daily answer.')
  return update(saved => {
    if (newerThan(saved, today.date)) return saved
    const data = current(saved, today.date)
    const previous = data.run?.answers ?? []
    if (data.result || index !== previous.length) return data
    const answers = [...previous, answer(choice)]
    if (answers.length < 5) return { ...data, run: { ...header(today), answers } }
    const streak = data.streak + Number(data.lastCompleted !== today.date)
    const result: Result = { ...header(today), marks: answers.map(a => a.mark), streak }
    return { run: null, result, streak, lastCompleted: today.date }
  })
}
