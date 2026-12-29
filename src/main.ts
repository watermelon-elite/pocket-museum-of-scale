import './style.css'
import type { Today, Round } from './types.ts'
import { esc } from './artwork.ts'
import { score, type Gap, type Side, type Mark } from './rules.ts'
import { getToday, getRound, Expired, newSeed } from './session.ts'
import { readPassport, saveAnswer, resetPassport, PASSPORT_KEY, type Stamp } from './passport.ts'
import { shareText, copyText, shareResult } from './share.ts'
import { question, answer, animateRuler, switchUnits } from './stage.ts'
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
  dialog.innerHTML = `<div class="modal-top"><h2 id="modal-title">${esc(title)}</h2>
    <button aria-label="Close" data-do="close">${icon('X',22)}</button></div>${body}`
  if (!dialog.open) dialog.showModal()
  dialog.scrollTop = 0
  dialog.querySelector('button')?.focus({ preventScroll: true })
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
    <button class="text-link" data-do="practice">Practice instead</button></div>`)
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
  const stamp = book.stamps.find(s => s.date === today?.date)
  if (!practice && stamp && today) {
    display(results(today, stamp), focus)
    countdown()
    return
  }
  display('<p class="loading" role="status">Arranging the next pair…</p>', false)
  try {
    const date = practice || !today ? new Date(Date.now() + clockOffset).toISOString().slice(0,10) : today.date
    const next = await getRound(date, marks.length, practice, signal)
    if (signal.aborted) return
    round = next
    updateClock(next)
    display(question(next, marks), focus)
  } catch (e) {
    if (signal.aborted) return
    if (e instanceof Expired) await openDay(true)
    else failed()
  }
}

async function reveal(form: HTMLFormElement) {
  if (locked || !round) return
  const current = round
  const data = new FormData(form)
  const side = data.get('object') as Side
  const gap = data.get('gap') as Gap
  const warning = form.querySelector('.validation')!
  if (!side || !gap) {
    warning.textContent = !side && !gap ? 'Choose an object and a size gap first.'
      : !side ? 'Choose the bigger object first.' : 'Choose how much bigger it is first.'
    form.querySelector<HTMLInputElement>(`[name="${side ? 'gap' : 'object'}"]`)?.focus()
    return
  }

  locked = true
  const signal = controller.signal
  form.inert = true
  try {
    const [a,b] = current.pair
    const pick = { side, gap }
    const mark = score(a.mm, b.mm, pick)
    if (!practice) {
      const fresh = await getToday(signal)
      if (signal.aborted) return
      if (fresh.date !== current.date || fresh.edition !== current.edition) return void openDay(true)
      updateClock(fresh)
      const saved = await saveAnswer(fresh, current.index, { pick, mark })
      if (signal.aborted) return
      book = saved
      const answers = saved.run?.answers
      const stamp = saved.stamps.find(s => s.date === fresh.date)
      marks = stamp?.marks ?? answers?.map(a => a.mark) ?? []
      const actual = marks[current.index]
      if (marks.length !== current.index + 1 || !actual || actual.gap !== mark.gap || actual.object !== mark.object ||
        (answers && answers[current.index].pick.gap !== gap)) return void openDay()
      inform()
    } else marks.push(mark)

    if (!matchMedia('(prefers-reduced-motion: reduce)').matches && form.animate) {
      try {
        await form.animate([{ opacity:1 }, { opacity:0 }], { duration:150, fill:'forwards' }).finished
      } catch { /* An unsupported effect must still lead to this round's answer. */ }
    }
    if (signal.aborted) return
    display(answer(current, marks, pick))
    animateRuler(game, false)
  } catch (error) {
    if (signal.aborted) return
    if (error instanceof Expired) return void openDay(true)
    if (marks.length > current.index) return void advance()
    locked = false
    form.inert = false
    warning.textContent = 'Couldn’t check the exhibition. Try revealing again.'
  }
}

function beginPractice(room: number) {
  practice = newSeed(room)
  marks = []
  chrome()
  inform()
  void advance()
}

function displayPassport() {
  book = readPassport(today)
  modal('Museum Passport', passport(book, today?.edition ?? book.stamps[0]?.edition ?? 1), 'passport')
}

async function share(stamp: Stamp, copy: boolean, container: Element) {
  const text = shareText(stamp)
  if (!copy && await shareResult(text) !== 'fallback') return
  const feedback = container.querySelector<HTMLElement>('.feedback')!
  if (copy && await copyText(text)) {
    feedback.textContent = 'Copied to clipboard.'
    return
  }
  archived = stamp
  modal('Share result', `<p>Copy the spoiler-free scorecard to share it with friends.</p>
    <textarea aria-label="Result text" readonly rows="10">${esc(text)}</textarea>
    <button class="primary" data-do="manual">${icon('Copy')} Copy text</button><p class="feedback" role="status"></p>`)
  dialog.querySelector('textarea')?.select()
}

const about = `<p>In the Pocket Museum of Scale, you compare real objects by their longest cataloged measurement. Every exhibition has six pieces and five rounds.</p>
  <p>Images and collection records come from <a href="https://www.metmuseum.org/hubs/open-access" target="_blank" rel="noopener noreferrer">The Metropolitan Museum of Art’s Open Access collection</a> (CC0). The museum hosts the photographs. This independent game is unaffiliated with The Met.</p>
  <p>The daily game uses UTC. Stamps, scores and unfinished progress are saved in this browser. The game doesn’t save photos in your passport. Your browser may cache them normally.</p>
  <p>Set in Fraunces, DM Sans and IBM Plex Mono, with icons from Lucide. <a href="/credits.txt" target="_blank" rel="noopener">Licenses</a></p>`

async function action(button: HTMLButtonElement) {
  const id = Number(button.dataset.id)
  const stamp = book.stamps.find(s => s.edition === id)
  switch (button.dataset.do) {
    case 'inspect':
      if (round) {
        const piece = round.pair[id]
        modal(piece.title, inspection(piece), 'inspect')
        dialog.dataset.piece = String(id)
        zoomControls(dialog)
      }
      break
    case 'units':
      if (round) switchUnits(game, round.pair, button)
      break
    case 'replay':
      if (button.textContent === 'Skip') game.getAnimations({ subtree:true }).forEach(a => a.finish())
      else animateRuler(game, true)
      break
    case 'next':
      if (practice && marks.length === 5) {
        const theme = round!.theme
        clear()
        display(practiceResult(marks, theme))
      } else await advance()
      break
    case 'help': modal('How to play', help(today)); break
    case 'practice': modal('Practice rooms', practiceRooms()); break
    case 'room': beginPractice(id); break
    case 'again': beginPractice(Number(practice[0])); break
    case 'daily': await openDay(); break
    case 'retry': if (practice) await advance(); else await openDay(); break
    case 'about': modal('About the museum', about); break
    case 'close': dialog.close(); break
    case 'passport': displayPassport(); break
    case 'history': if (stamp) modal(stamp.theme, previous(stamp)); break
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
    case 'copy':
      if (stamp) await share(stamp, button.dataset.do === 'copy', button.closest('main, dialog')!)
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
game.addEventListener('submit', event => { event.preventDefault(); void reveal(event.target as HTMLFormElement) })
game.addEventListener('change', () => {
  const form = game.querySelector('form')
  if (form) form.querySelector('.validation')!.textContent = ''
})
// Match the empty space around portrait and landscape photographs to the
// studio backdrop at their edges. The full image stays at its original ratio.
function fitPhoto(image: HTMLImageElement) {
  const box = image.closest<HTMLElement>('.photograph')
  if (!box || !image.naturalWidth) return
  box.classList.toggle('landscape', image.naturalWidth * box.clientHeight > image.naturalHeight * box.clientWidth)
  box.style.setProperty('--backdrop', 'url(' + JSON.stringify(image.src) + ')')
}
document.addEventListener('load', e => {
  if (e.target instanceof HTMLImageElement) fitPhoto(e.target)
}, true)
window.addEventListener('resize', () => game.querySelectorAll<HTMLImageElement>('.photograph img').forEach(fitPhoto))
document.addEventListener('error', event => {
  const item = event.target
  if (!(item instanceof Element)) return
  const holder = item.closest('.photo')
  if (holder) {
    holder.classList.add('missing')
    const fallback = holder.querySelector<HTMLElement>('.no-image')!
    const button = holder.closest('button')
    if (button) {
      fallback.textContent = 'Retry'
      button.setAttribute('aria-label', 'Retry photo for ' + button.getAttribute('aria-label')?.slice(8))
    }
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
