import { totals, type Mark, type Pick } from './rules.ts'

export type Edition = { edition: number; date: string; theme: string }
export type Answer = { pick: Pick; mark: Mark }
export type Run = Edition & { answers: Answer[] }
export type Stamp = Edition & { marks: Mark[]; streak: number }
export type Passport = { run: Run | null; stamps: Stamp[]; persistent: boolean }

export const PASSPORT_KEY = 'pocket-museum:passport:v1'

// Explicit projections here prevent a Round (which also satisfies Edition)
// from carrying museum records or photo URLs into saved progress.
function header({ edition, date, theme }: Edition): Edition {
  return { edition, date, theme }
}

function mark({ object, gap }: Mark): Mark {
  return { object, gap }
}

function answer({ pick, mark: result }: Answer): Answer {
  return { pick: { side: pick.side, gap: pick.gap }, mark: mark(result) }
}

function validEdition(value: Edition) {
  return value && Number.isSafeInteger(value.edition) && value.edition > 0 &&
    typeof value.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value.date) &&
    typeof value.theme === 'string'
}

function validMark(value: Mark) {
  return value && typeof value.object === 'boolean' && typeof value.gap === 'boolean'
}

function validAnswer(value: Answer) {
  return value && validMark(value.mark) &&
    ['left', 'right'].includes(value.pick?.side) &&
    ['close', 'double', 'triple'].includes(value.pick?.gap)
}

// One stamp per published edition. Calendar gaps between published editions
// are intentional when the museum is closed.
function ordered(stamps: readonly Stamp[]): Stamp[] {
  const unique = new Map(stamps.map(stamp => [stamp.edition, stamp]))
  return [...unique.values()].sort((a, b) => b.edition - a.edition)
}

export function stats(stamps: readonly Stamp[], todayEdition: number) {
  const history = ordered(stamps)
  const visits = history.length
  let current = 0
  let best = 0
  let points = 0
  let perfect = 0
  for (let i = visits - 1; i >= 0; i--) {
    const stamp = history[i]!
    current = history[i + 1]?.edition === stamp.edition - 1 ? current + 1 : 1
    best = Math.max(best, current)
    const { score } = totals(stamp.marks)
    points += score
    if (score === 10) perfect++
  }
  if (history.length && history[0]!.edition < todayEdition - 1) current = 0
  return { current, best, visits, average: visits ? points / visits : 0, perfect, objects: 6 * visits }
}

function decode(raw: string | null): Passport {
  const empty: Passport = { stamps: [], run: null, persistent: true }
  if (!raw) return empty
  try {
    const saved = JSON.parse(raw)
    const stamps: Stamp[] = Array.isArray(saved?.stamps) ? saved.stamps
      .filter((s: Stamp) => validEdition(s) && Number.isSafeInteger(s.streak) && s.streak > 0 &&
        Array.isArray(s.marks) && s.marks.length === 5 && s.marks.every(validMark))
      .map((s: Stamp) => ({ ...header(s), marks: s.marks.map(mark), streak: s.streak })) : []
    const run: Run = saved?.run
    const active = validEdition(run) && Array.isArray(run.answers) &&
      run.answers.length < 5 && run.answers.every(validAnswer) &&
      !stamps.some(stamp => stamp.edition >= run.edition)
    return {
      run: active ? { ...header(run), answers: run.answers.map(answer) } : null,
      stamps: ordered(stamps),
      persistent: true,
    }
  } catch {
    return empty
  }
}

// Keep an in-memory copy if site data is disabled or the write quota is full.
let memory: Passport | undefined

function load(): Passport {
  if (memory) return memory
  try {
    return decode(window.localStorage.getItem(PASSPORT_KEY))
  } catch {
    return memory = { run: null, stamps: [], persistent: false }
  }
}

function save(run: Run | null, stamps: Stamp[]): Passport {
  if (!memory) {
    try {
      if (run || stamps.length) window.localStorage.setItem(PASSPORT_KEY, JSON.stringify({ run, stamps }))
      else window.localStorage.removeItem(PASSPORT_KEY)
      return { run, stamps, persistent: true }
    } catch {
      // Private browsing can allow reads but deny writes.
    }
  }
  return memory = { run, stamps, persistent: false }
}

// Re-read inside a Web Lock so two tabs cannot append the same round twice.
async function update(action: (book: Passport) => Passport): Promise<Passport> {
  let started = false
  const perform = () => {
    started = true
    return action(load())
  }
  try {
    const locks = typeof window !== 'undefined' && window.navigator?.locks
    if (locks) return await locks.request(PASSPORT_KEY, perform)
  } catch (error) {
    // An opaque origin can deny access to Web Locks. Only retry if the
    // browser rejected the lock before the mutation began.
    if (started) throw error
  }
  return perform()
}

export function readPassport(today?: Edition): Passport {
  const book = load()
  if (!today || !book.run) return book
  if (book.run.date === today.date && book.run.edition === today.edition) return book
  if (book.run.date < today.date) {
    // A different tab might have started today's run before this lock is granted.
    void update(latest => latest.run && latest.run.date < today.date ? save(null, latest.stamps) : latest)
  }
  return { ...book, run: null }
}

export async function saveAnswer(today: Edition, roundIndex: number, choice: Answer): Promise<Passport> {
  if (!validEdition(today) || !validAnswer(choice)) throw new TypeError('Invalid daily answer.')
  return update(book => {
    const { run, stamps } = book
    if (stamps.length && stamps[0]!.edition >= today.edition) return book
    if (run && (run.edition > today.edition || run.date > today.date)) return book
    const previous = run?.edition === today.edition && run.date === today.date ? run.answers : []
    if (previous.length !== roundIndex) return book
    const answers = [...previous, answer(choice)]
    if (answers.length < 5) return save({ ...header(today), answers }, stamps)
    const streak = stats(stamps, today.edition).current + 1
    const stamp: Stamp = { ...header(today), marks: answers.map(a => a.mark), streak }
    return save(null, [stamp, ...stamps])
  })
}

export async function resetPassport(): Promise<Passport> {
  return update(() => {
    // Removing an older saved run can still succeed after a quota failure.
    memory = undefined
    return save(null, [])
  })
}
