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
  return `<span class="seal ink-${stamp.edition % 3}" aria-hidden="true">
    <span>Pocket Museum</span>${icon(emblems[index] || 'Flower2', 34)}
    <span>${esc(fullDate(stamp.date))}</span></span>`
}

function grid(marks: Mark[]) {
  const { score, objects, gaps } = totals(marks)
  const cell = (yes: boolean) => `<span class="cell ${yes ? 'hit' : ''}">${icon(yes ? 'Check' : 'X', 15)}<span class="sr">${yes ? 'Correct' : 'Missed'}</span></span>`
  return `<div class="summary">
    <div class="points"><strong>${score}</strong> / 10</div>
    <table><thead><tr><th>Round</th>${marks.map((_,i) => `<th>${i+1}</th>`).join('')}<th>Score</th></tr></thead>
    <tbody><tr><th scope="row">Object</th>${marks.map(m => `<td>${cell(m.object)}</td>`).join('')}<td>${objects}/5</td></tr>
    <tr><th scope="row">Gap</th>${marks.map(m => `<td>${cell(m.gap)}</td>`).join('')}<td>${gaps}/5</td></tr></tbody></table>
  </div>`
}

function shareButtons(stamp: Stamp) {
  return `<div class="result-actions">
    <button class="primary" data-do="share" data-id="${stamp.edition}">${icon('Share2')} Share result</button>
    <button class="secondary" data-do="copy" data-id="${stamp.edition}">${icon('Copy')} Copy text</button>
  </div><div role="status" class="feedback"></div>`
}

export function results(today: Today, stamp: Stamp) {
  return `<section class="results">
    <div class="eyebrow">${sun} Daily exhibition #${dayNumber(stamp.edition)} · ${esc(stamp.theme)}</div>
    <h1 tabindex="-1">Visit <em>complete!</em></h1>
    <div class="ticket">
      ${seal(stamp)}${grid(stamp.marks)}
      <div class="ticket-foot"><span>${stamp.streak}-day streak</span><button data-do="passport">View passport ${icon('ArrowRight',16)}</button></div>
    </div>
    ${shareButtons(stamp)}
    <p>Next exhibition at ${esc(localTime(today.closes))} <span id="countdown"></span></p>
    <button class="text-link" data-do="practice">${icon('Shuffle',17)} Keep playing in practice</button>
  </section>`
}

export function practiceResult(marks: Mark[], theme: string) {
  return `<section class="results">
    <div class="eyebrow">${sun} Practice · ${esc(theme)}</div>
    <h1 tabindex="-1">Practice <em>complete!</em></h1>
    <div class="ticket practice-ticket">${grid(marks)}</div>
    <div class="result-actions">
      <button class="primary" data-do="again">Play again ${icon('RotateCcw', 17)}</button>
      <button class="secondary" data-do="practice">Change room</button>
    </div>
    <button class="text-link" data-do="daily">${icon('ArrowLeft', 16)} Return to the daily game</button>
  </section>`
}

export function practiceRooms() {
  return `<p>Choose a collection for five new comparisons. Play as often as you like. Your daily progress and passport stay separate.</p>
  <div class="rooms">${rooms.map(([,name],i) => `<button data-do="room" data-id="${i}">${icon(emblems[i],20)}${esc(name)}${icon('ChevronRight',16)}</button>`).join('')}</div>`
}

export function passport(book: Passport, edition: number) {
  const { current, best, visits, average, perfect, objects } = stats(book.stamps, edition)
  return `<div class="stats">${[
    [current, 'Day streak'], [best, 'Best streak'], [visits, 'Visits'],
    [visits ? average.toFixed(1) + '/10' : '—', 'Average'], [perfect, 'Perfect games'], [objects, 'Objects seen'],
  ].map(([n,title]) => `<div><b>${n}</b>${title}</div>`).join('')}</div>
  <h3>Exhibition stamps</h3>
  ${!visits ? `<div class="empty">${icon('BookOpen', 32)}<p>Finish today’s five rounds to earn your first stamp. Every score counts.</p></div>` :
    `<div class="stamps">${book.stamps.map(stamp => `<button data-do="history" data-id="${stamp.edition}">
      ${seal(stamp)}<strong>${esc(stamp.theme)}</strong>
      <span>${esc(fullDate(stamp.date))} · ${totals(stamp.marks).score}/10</span></button>`).join('')}</div>`}
    <p class="note">${book.persistent ? 'This browser saves your progress, stamps and scores. Clearing its site data erases your passport.' : sessionNotice}</p>
    ${visits || book.run ? '<button class="text-link" data-do="reset">Reset passport</button>' : ''}`
}

export function previous(stamp: Stamp) {
  return `<div class="older">
    <p>Daily #${dayNumber(stamp.edition)} · ${esc(fullDate(stamp.date))} · ${stamp.streak}-day streak</p>
    ${grid(stamp.marks)} ${shareButtons(stamp)}
    <button class="text-link" data-do="passport">${icon('ArrowLeft', 16)} Back to passport</button>
    </div>`
}

export function help(today?: Today) {
  return `<p>Six museum objects, five rounds, ten possible points. Photos are fitted separately, so they can fool your eye.</p>
    <ol class="directions">
      <li><strong>Pick the bigger object.</strong> Use its longest listed dimension, such as height, width or length. Tap the magnifying glass for a closer look.</li>
      <li><strong>Estimate the gap.</strong> Divide the bigger measurement by the smaller one. You can change either choice before you reveal.</li>
    </ol>
    <div class="demo"><div><span>5 cm</span><b></b></div><div><span>10 cm</span><b></b></div>
    <p>10 ÷ 5 = 2×, so choose <strong>Around double</strong>.</p></div>
    <p><strong>Score each guess separately.</strong> Earn one point for the object and one for the gap. The last two rounds bring back familiar pieces.</p>
    <p>Finish the daily game to collect a stamp. ${today ? 'The next one opens at ' + esc(localTime(today.closes)) + '.' : 'A new game opens at midnight UTC.'} Practice anytime without affecting your score.</p>
    <button class="primary" data-do="close">Got it ${icon('Check')}</button>`
}

export function inspection(piece: Piece) {
  return `<p>${esc(piece.clue)}</p><div class="loupe">${photo(piece, true)}</div>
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
