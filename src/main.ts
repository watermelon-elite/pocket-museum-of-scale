import './style.css'
import './balance.css'
import type { Today, Round } from './types.ts'
import { esc } from './artwork.ts'
import { score, type Pick, type Mark } from './rules.ts'
import { getToday, getRound, Expired, newSeed } from './session.ts'
import { readPassport, saveAnswer, resetPassport, PASSPORT_KEY, type Stamp } from './passport.ts'
import { shareText, copyText, shareResult } from './share.ts'
import { question, mountStage, units } from './stage.ts'
import { nav, icon } from './ui.ts'
import {
  help, inspection, passport, previous, results, practiceRooms, practiceResult, sessionNotice, zoomControls,
} from './visits.ts'

const game = document.querySelector('main')!
const header = document.querySelector('nav')!
const dialog = document.querySelector('dialog')!
const notice = document.querySelector<HTMLElement>('#notice')!
const footer = document.querySelector('footer')!

let controller = new AbortController()
let today: Today | undefined
let round: Round | undefined
let book = readPassport()
let practice = ''
let marks: Mark[] = []
let locked = false
let clockOffset = 0
let openingTimer: number | undefined
let message = ''
let archived: Stamp | undefined
let passportScroll = 0

function inform(note = '') {
  message = note
  notice.textContent = [message, book.persistent ? '' : sessionNotice].filter(Boolean).join(' ')
}

function release(container: HTMLElement) {
  container.querySelectorAll('img, image').forEach(node => {
    node.remove()
    node.removeAttribute('src')
    node.removeAttribute('href')
  })
  container.replaceChildren()
}

function clear() {
  controller.abort()
  controller = new AbortController()
  if (dialog.open) dialog.close()
  release(dialog)
  release(game)
  round = undefined
  locked = false
  return controller.signal
}

function display(html: string, focus = true) {
  release(game)
  game.removeAttribute('style')
  game.className = ''
  game.innerHTML = html
  if (focus && !dialog.open) {
    window.scrollTo({ top: 0, behavior: 'instant' })
    game.querySelector('h1')?.focus({ preventScroll: true })
  }
}

function chrome() {
  header.innerHTML = nav(Boolean(practice))
  footer.innerHTML = `<a href="https://www.metmuseum.org/hubs/open-access" target="_blank" rel="noopener noreferrer">${icon('Landmark',16)} The Met Open Access ${icon('ArrowUpRight',13)}</a>
  <button data-do="about">About the museum</button>`
}

function modal(title: string, body: string, kind = '') {
  release(dialog)
  dialog.className = kind
  dialog.innerHTML = `<div class="modal-top"><h2 id="modal-title" tabindex="-1">${esc(title)}</h2>
    <button aria-label="Close" data-do="close">${icon('X',22)}</button></div>${body}`
  if (!dialog.open) dialog.showModal()
  dialog.scrollTop = 0
  dialog.querySelector('h2')?.focus({ preventScroll: true })
}

function updateClock(day: Today) {
  clockOffset = Date.parse(day.now) - Date.now()
  window.clearTimeout(openingTimer)
  openingTimer = window.setTimeout(() => void openDay(true),
    Math.max(500, Date.parse(day.closes) - Date.parse(day.now) + 120))
}

function countdown() {
  const timer = document.getElementById('countdown')
  if (!timer || !today) return
  const s = Math.max(0, Math.ceil((Date.parse(today.closes) - Date.now() - clockOffset) / 1000))
  timer.textContent = '· ' + [Math.floor(s / 3600), Math.floor(s % 3600 / 60), s % 60].map(n => String(n).padStart(2,'0')).join(':')
}

function failed() {
  clear()
  display(`<div class="results"><h1 tabindex="-1">Gallery <em>paused</em></h1>
    <p>We couldn’t load this exhibition. Your saved answers are safe.</p>
    <button class="primary" data-do="retry">${icon('RotateCcw')} Try again</button>
    <button class="text-link" data-do="practice">${practice ? "Change room" : "Practice instead"}</button></div>`)
}

async function openDay(changed = false, first = false) {
  const signal = clear()
  practice = ''
  marks = []
  chrome()
  display('<p class="loading" role="status">Opening the exhibition…</p>', false)
  try {
    const day = await getToday(signal)
    if (signal.aborted) return
    const expired = changed || (!!book.run && book.run.date < day.date)
    today = day
    updateClock(day)
    book = readPassport(day)
    inform(expired ? 'A new exhibition has opened at midnight UTC. Previous answers stay with their original day.' : '')
    marks = book.run?.answers.map(a => a.mark) ?? []
    await advance(!first)
  } catch {
    if (!signal.aborted) failed()
  }
}

async function advance(focus = true) {
  const signal = clear()
  const stamp = book.stamps.find(s => !s.legacy && s.date === today?.date)
  if (!practice && stamp && today) {
    display(results(today, stamp), focus)
    countdown()
    return
  }
  display(practice && !marks.length ? '<div class="loading" role="status">Preparing your collection…<small>Checking silhouettes and matching measurements.</small></div>' : '<p class="loading" role="status">Arranging the next pair…</p>', false)
  try {
    const date = practice || !today ? new Date(Date.now() + clockOffset).toISOString().slice(0,10) : today.date
    const next = await getRound(date, marks.length, practice, signal)
    if (signal.aborted) return
    round = next
    updateClock(next)
    display(question(next, marks), focus)
    mountStage(game,next,signal,reveal)
  } catch (e) {
    if (signal.aborted) return
    if (e instanceof Expired) await openDay(true)
    else failed()
  }
}

async function reveal(pick: Pick): Promise<Mark[] | undefined> {
  if (locked || !round) return
  locked = true
  const current = round
  const signal = controller.signal
  // The clock is synchronized on entry, on each round and on visibility
  // changes. No server or model work is required during either gesture.
  if (Date.now() + clockOffset >= Date.parse(current.closes)) {
    void openDay(true)
    return
  }
  const [a,b] = current.pair
  const mark = score(a.mm,b.mm,pick)
  if (practice) {
    marks.push(mark)
    return marks
  }
  const saved = await saveAnswer(current,current.index,{pick,mark})
  if (signal.aborted) return
  book = saved
  const answers = saved.run?.answers
  const stamp = saved.stamps.find(s => !s.legacy && s.date === current.date)
  marks = stamp?.marks ?? answers?.map(a => a.mark) ?? []
  if (marks.length !== current.index+1 || marks[current.index]?.points !== mark.points ||
    (answers && answers[current.index]?.pick.position !== pick.position)) {
    void openDay()
    return
  }
  inform()
  return marks
}

function beginPractice(room: number) {
  practice = newSeed(room)
  marks = []
  chrome()
  inform()
  void advance()
}

function displayPassport(restore?: number) {
  book = readPassport(today)
  modal('Museum Passport', passport(book, today?.edition ?? book.stamps[0]?.edition ?? 1), 'passport')
  if (restore) {
    dialog.scrollTop = passportScroll
    dialog.querySelector<HTMLElement>(`[data-do="history"][data-id="${restore}"]`)?.focus({preventScroll:true})
  }
}

async function share(stamp: Stamp, container: Element) {
  const text = shareText(stamp)
  if (await shareResult(text) !== 'fallback') return
  const feedback = container.querySelector<HTMLElement>('.feedback')!
  if (await copyText(text)) {
    feedback.textContent = 'Result copied. Paste it to share.'
    return
  }
  archived = stamp
  modal('Share result', `<p>Select and copy your scorecard to share it.</p>
    <textarea aria-label="Result text" readonly rows="10">${esc(text)}</textarea>
    <button class="primary" data-do="manual">${icon('Copy')} Copy text</button><p class="feedback" role="status"></p>`)
  dialog.querySelector('textarea')?.select()
}

const about = `<p>In the Pocket Museum of Scale, you compare real objects by their longest cataloged measurement. Every exhibition has six pieces and five rounds.</p>
  <p>Images and collection records come from <a href="https://www.metmuseum.org/hubs/open-access" target="_blank" rel="noopener noreferrer">The Metropolitan Museum of Art’s Open Access collection</a> (CC0). The museum hosts the photographs. Photos are isolated temporarily with U²-Net. The scale is based on catalog dimensions. This independent game is unaffiliated with The Met.</p>
  <p>The daily game uses UTC. Stamps, scores and unfinished progress are saved in this browser. The game doesn’t save photos in your passport. Your browser may cache them normally.</p>
  <p>Set in Fraunces, DM Sans and IBM Plex Mono, with icons from Lucide. <a href="/credits.txt" target="_blank" rel="noopener">Licenses</a></p>`

async function action(button: HTMLButtonElement) {
  const id = Number(button.dataset.id)
  const stamp = book.stamps.find(s => (s.legacy ? -s.edition : s.edition) === id)
  switch (button.dataset.do) {
    case 'inspect':
      if (round) {
        const piece = round.pair[id]
        modal(piece.title, inspection(piece), 'inspect')
        dialog.dataset.piece = String(id)
        zoomControls(dialog)
      }
      break
    case 'units': if (round) units(game,round); break
    case 'next':
      if (practice && marks.length === 5) {
        const theme = round!.theme
        clear()
        display(practiceResult(marks, theme))
      } else await advance()
      break
    case 'help': modal('How to play', help(today)); break
    case 'practice': modal('Practice rooms', practiceRooms(practice && marks.length < 5 ? round?.theme : undefined)); break
    case 'room': beginPractice(id); break
    case 'again': beginPractice(Number(practice[0])); break
    case 'daily': await openDay(); break
    case 'retry': if (practice) await advance(); else await openDay(); break
    case 'about': modal('About the museum', about); break
    case 'close': dialog.close(); break
    case 'passport': displayPassport(id); break
    case 'history':
      if (stamp) {
        passportScroll = dialog.scrollTop
        modal(stamp.theme, previous(stamp))
      }
      break
    case 'reset':
      modal('Reset passport?', `<p>This erases your stamps, scores, streaks and daily progress in this browser. This can’t be undone.</p>
        <div class="result-actions"><button class="secondary" data-do="passport">Cancel</button>
        <button class="primary" data-do="confirm">Reset passport</button></div>`)
      break
    case 'confirm':
      book = await resetPassport()
      await openDay()
      break
    case 'share':
      if (stamp) await share(stamp, button.closest('main, dialog')!)
      break
    case 'manual':
      if (archived) {
        const copied = await copyText(shareText(archived))
        if (!copied) dialog.querySelector('textarea')?.select()
        dialog.querySelector('.feedback')!.textContent = copied ? 'Copied to clipboard.' : 'Text selected. Use your device’s Copy command.'
      }
  }
}

document.addEventListener('click', event => {
  const button = (event.target as Element).closest<HTMLButtonElement>('button[data-do]')
  if (button) void action(button)
  if (event.target === dialog) {
    const rect = dialog.getBoundingClientRect()
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dialog.close()
  }
})
dialog.onclose = () => { if (!dialog.open) { release(dialog); archived = undefined } }
document.addEventListener('error', event => {
  const item = event.target
  if (!(item instanceof Element)) return
  const holder = item.closest('.photo')
  if (holder) {
    holder.classList.add('missing')
    const fallback = holder.querySelector<HTMLElement>('.no-image')!
    if (holder.classList.contains('full-photo')) {
      const tools = dialog.querySelector<HTMLElement>('.tools')!
      const retry = document.createElement('button')
      retry.className = 'secondary retry'
      retry.dataset.do = 'inspect'
      retry.dataset.id = dialog.dataset.piece
      retry.textContent = 'Retry photo'
      tools.replaceChildren(retry)
      dialog.querySelector('.note')!.textContent = 'You can still compare the objects using their names and materials.'
    }
    fallback.hidden = false
  }
}, true)
window.addEventListener('storage', event => {
  if (event.key && event.key !== PASSPORT_KEY) return
  if (practice) book = readPassport(today)
  else void openDay()
})
document.addEventListener('visibilitychange', async () => {
  if (document.hidden || !today) return
  const active = controller.signal
  try {
    const check = await getToday(active)
    if (active.aborted) return
    if (check.date !== today.date) void openDay(true)
    else updateClock(check)
  } catch {
    if (!active.aborted && Date.now() + clockOffset >= Date.parse(today.closes)) void openDay(true)
  }
})
window.addEventListener('pagehide', () => { clear(); window.clearTimeout(openingTimer) })
window.addEventListener('pageshow', event => { if (event.persisted) void openDay() })
window.setInterval(countdown, 1000)
void openDay(false, true)
