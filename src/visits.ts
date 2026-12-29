import { esc, photo } from './artwork.ts'
import { stats, type Passport, type Stamp } from './passport.ts'
import { totals, type Mark } from './rules.ts'
import { rooms } from './themes.ts'
import type { Piece, Today } from './types.ts'
import { dayNumber, fullDate, icon, localTime, sun, type Glyph } from './ui.ts'

const emblems: Glyph[] = ['LibraryBig', 'Bird', 'Gem', 'Amphora', 'Swords', 'Landmark', 'Music', 'Armchair', 'Coffee']
export const sessionNotice = 'Storage is unavailable. You can play and share, but this visit will only last while the page is open.'

function seal(stamp: Stamp) {
  const index = rooms.findIndex(([, theme]) => theme === stamp.theme)
  return `<span class="seal ink-${stamp.edition % 3}">
    <span>Pocket Museum</span>${icon(emblems[index] || 'Flower2', 34)}
    <span>${esc(fullDate(stamp.date))}</span></span>`
}

function stampID(s: Stamp) { return s.legacy ? -s.edition : s.edition }

function grid(marks: Mark[], legacy=false) {
  const { score } = totals(marks)
  return `<div class="summary">
    <div class="points"><strong>${score}</strong> / ${legacy ? 10 : 500}</div>
    <ol aria-label="Round scores" class="round-scores">${marks.map(({points},i) =>
      `<li><small><span class="sr">Round </span>${i+1}</small><b class="${points === (legacy ? 2 : 100) ? 'perfect' : ''}">${points}</b><span class="sr"> points</span></li>`
    ).join('')}</ol>
  </div>`
}

function shareButtons(stamp: Stamp) {
  return `<div class="result-actions">
    <button class="primary" data-do="share" data-id="${stampID(stamp)}">${icon('Share2')} Share result</button>
  </div><div role="status" class="feedback"></div>`
}

export function results(today: Today, stamp: Stamp) {
  return `<section class="results">
    <div class="eyebrow">${sun} Daily exhibition #${dayNumber(stamp.edition)} · ${esc(stamp.theme)}</div>
    <h1 tabindex="-1" aria-describedby="score-summary">Visit <em>complete!</em></h1>
    <p class="sr" id="score-summary">${esc(fullDate(stamp.date))}. ${totals(stamp.marks).score} out of 500. ${stamp.streak}-day streak.</p>
    <div class="ticket">
      <button class="stamp-link" data-do="passport" title="View passport"><span class="sr">View passport</span>
        ${seal(stamp)}<span>${stamp.streak}-day streak ${icon('ArrowUpRight',14)}</span>
      </button>
      ${grid(stamp.marks, stamp.legacy)}
    </div>
    ${shareButtons(stamp)}
    <p>Next exhibition at ${esc(localTime(today.closes))} <span id="countdown"></span></p>
    <button class="text-link" data-do="practice">${icon('Shuffle',17)} Keep playing in practice</button>
  </section>`
}

export function practiceResult(marks: Mark[], theme: string) {
  return `<section class="results">
    <div class="eyebrow">${sun} Practice · ${esc(theme)}</div>
    <h1 tabindex="-1" aria-describedby="score-summary">Practice <em>complete!</em></h1>
    <p class="sr" id="score-summary">${totals(marks).score} out of 500.</p>
    <div class="ticket practice-ticket">${grid(marks)}</div>
    <div class="result-actions">
      <button class="primary" data-do="again">Play again ${icon('RotateCcw', 17)}</button>
      <button class="secondary" data-do="practice">Change room</button>
    </div>
  </section>`
}

export function practiceRooms(current?: string) {
  return `<p>${current ? 'Changing rooms starts a new practice game.' : 'Choose a room for five rounds. Practice leaves your daily score untouched.'}</p>
  <div class="rooms">${rooms.map(([,name],i) => name === current
    ? `<button data-do="close" aria-current="true">${icon(emblems[i],20)}${name}<span class="sr">Current room</span>${icon('Check',16)}</button>`
    : `<button data-do="room" data-id="${i}">${icon(emblems[i],20)}${name}${icon('ChevronRight',16)}</button>`).join('')}</div>`
}

export function passport(book: Passport, edition: number) {
  const { current, best, visits, average, perfect, objects } = stats(book.stamps, edition)
  return `<div class="stats">${[
    [current, 'Day streak'], [best, 'Best streak'], [visits, 'Visits'],
    [visits ? Math.round(average) + '/500' : '—', 'Average'], [perfect, 'Perfect games'], [objects, 'Objects seen'],
  ].map(([n,title]) => `<div><b>${n}</b>${title}</div>`).join('')}</div>
  <h3>Exhibition stamps</h3>
  ${!visits ? `<div class="empty">${icon('BookOpen', 32)}<p>Finish today’s five rounds to earn your first stamp. Every score counts.</p></div>` :
    `<div class="stamps">${book.stamps.map(stamp => `<button data-do="history" data-id="${stampID(stamp)}">
      ${seal(stamp)}<strong>${esc(stamp.theme)}</strong>
      <span>${totals(stamp.marks).score}/${stamp.legacy ? 10 : 500}</span></button>`).join('')}</div>`}
    <p class="note">${book.persistent ? 'This browser saves your progress, stamps and scores. Clearing its site data erases your passport.' : sessionNotice}</p>
    ${visits || book.run ? '<button class="text-link" data-do="reset">Reset passport</button>' : ''}`
}

export function previous(stamp: Stamp) {
  return `<div class="older">
    <p>Daily #${dayNumber(stamp.edition)} · ${esc(fullDate(stamp.date))} · ${stamp.streak}-day streak</p>
    ${grid(stamp.marks, stamp.legacy)} ${shareButtons(stamp)}
    <button class="text-link" data-do="passport" data-id="${stampID(stamp)}">${icon('ArrowLeft', 16)} Back to passport</button>
    </div>`
}

export function help(today?: Today) {
  return `<p>Compare six museum objects over five rounds. Each object's longest recorded dimension sets its size.</p>
    <ol class="directions">
      <li><strong>Set the balance.</strong> Slide toward the larger object. The center means equal size. Each big tick doubles the ratio.</li>
      <li><strong>Slide to reveal.</strong> The first movement locks your guess. Release to see the answer, then slide back to compare.</li>
    </ol>
    <details><summary>Scoring · up to 500 points</summary>
      <div class="tiers"><span>≤5%<b>100</b></span><span>≤10%<b>90</b></span><span>≤25%<b>75</b></span><span>≤50%<b>50</b></span><span>&gt;50%<b>0–49</b></span></div>
      <p class="note">We divide the larger B-to-A ratio by the smaller one and subtract 1. Guessing 2× when the answer is 2.5× gives 25% error and earns 75 points.</p>
    </details>
    <details><summary>Tap and keyboard controls</summary>
      <p class="note">Tap either track or use the arrow keys. Page Up and Page Down move one full tick. Enter moves from the balance to the reveal slider, then reveals the answer or switches views.</p>
    </details>
    <p>Finish all five daily rounds to earn a stamp. ${today ? 'The next game opens at ' + esc(localTime(today.closes)) + '.' : 'A new game opens at midnight UTC.'}</p>`
}

export function inspection(piece: Piece) {
  return `<p>${esc(piece.clue)}</p><div class="loupe">${photo(piece)}</div>
    <div class="tools"><button data-do="minus" aria-label="Zoom out" disabled>${icon('Minus')}</button>
    <button data-do="fit" title="Reset zoom">100%</button><button data-do="plus" aria-label="Zoom in">${icon('Plus')}</button></div>
    <p class="note">Tap to zoom and center a detail. Drag or use the arrow keys to move.</p>`
}

export function zoomControls(root: HTMLDialogElement) {
  const field = root.querySelector<HTMLElement>('.loupe')!
  const img = field.querySelector('img')!
  const more = root.querySelector<HTMLButtonElement>('[data-do="plus"]')!
  const less = root.querySelector<HTMLButtonElement>('[data-do="minus"]')!
  const fit = root.querySelector<HTMLButtonElement>('[data-do="fit"]')!
  let z = 1, x = 0, y = 0
  function render() {
    const maxX = (z - 1) * field.clientWidth / 2
    const maxY = (z - 1) * field.clientHeight / 2
    x = Math.min(maxX, Math.max(-maxX, x))
    y = Math.min(maxY, Math.max(-maxY, y))
    img.style.transform = `translate(${x}px, ${y}px) scale(${z})`
    field.style.cursor = z > 1 ? 'grab' : 'zoom-in'
    fit.textContent = z * 100 + '%'
    more.disabled = z >= 4
    less.disabled = z === 1
  }
  more.onclick = () => { z += .5; render() }
  less.onclick = () => { z -= .5; render() }
  fit.onclick = () => { z = 1; render() }
  img.draggable = false
  field.tabIndex = 0
  field.setAttribute('aria-label', 'Inspect image. Arrow keys move a zoomed photo.')
  field.onkeydown = e => {
    if (!e.key.startsWith('Arrow')) return
    e.preventDefault()
    x += e.key === 'ArrowLeft' ? 40 : e.key === 'ArrowRight' ? -40 : 0
    y += e.key === 'ArrowUp' ? 40 : e.key === 'ArrowDown' ? -40 : 0
    render()
  }
  let moved = false
  field.onpointerdown = event => {
    moved = false
    field.setPointerCapture(event.pointerId)
    const fromX = event.clientX - x, fromY = event.clientY - y
    field.onpointermove = e => {
      if (Math.hypot(e.clientX - event.clientX, e.clientY - event.clientY) > 4) moved = true
      if (moved) { x = e.clientX - fromX; y = e.clientY - fromY; render() }
    }
  }
  field.onlostpointercapture = () => { field.onpointermove = null }
  field.onclick = e => {
    if (moved) return
    const box = field.getBoundingClientRect()
    const factor = z === 1 ? 2 : 1
    z *= factor
    x = (x + box.left + box.width / 2 - e.clientX) * factor
    y = (y + box.top + box.height / 2 - e.clientY) * factor
    render()
  }
  render()
}
