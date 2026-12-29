import { esc, museum, photo } from './artwork.ts'
import { compare, totals, type Gap, type Mark, type Pick } from './rules.ts'
import type { Piece, Round } from './types.ts'
import { icon, sun, bounds, names, dayNumber } from './ui.ts'

function progress(round: Round, marks: Mark[]) {
  const dots = Array.from({ length: 5 }, (_, i) => {
    const mark = marks[i]
    const state = mark ? 'done pts' + (Number(mark.object) + Number(mark.gap)) : i === round.index ? 'active' : ''
    return `<span class="${state}"></span>`
  }).join('')
  return `<div class="meta">
    <div class="edition">${sun}<span>${round.edition ? 'Daily <span class="wide">exhibition </span>#' + dayNumber(round.edition) : 'Practice'}</span>
    <b>·</b><span>${esc(round.theme)}</span></div>
    <div class="progress">${marks.length ? `<span class="tally">${totals(marks).score}/10 <span class="wide">pts</span></span>` : ''}
    <span>Round ${round.index + 1} <span class="wide">of </span><span class="narrow">/ </span>5</span>
    <span class="dots" aria-hidden="true">${dots}</span></div></div>`
}

function displayCase(piece: Piece, index: number) {
  const name = esc(piece.title)
  const letter = index ? 'B' : 'A'
  const origin = piece.fact.split(' · ')
  const clue = origin.length === 2 && origin[0].length < 26 && piece.clue !== origin[0]
    ? origin[0] + ' · ' + piece.clue : piece.clue
  return `<div class="case side-${index}">
    <label>
      <input class="sr" type="radio" name="object" value="${index ? 'right' : 'left'}" aria-label="${letter}, ${name}, ${esc(clue)}" />
      <span class="display">
        <span class="letter">${letter}</span>
        <span class="ticks" aria-hidden="true"></span>${photo(piece)}
      </span>
      <span class="caption">
        <strong>${name}</strong>
        <span class="clue">${esc(clue)}</span>
      </span>
      <span class="chosen">${icon('Check')}</span>
    </label>
    <button type="button" data-do="inspect" data-id="${index}" aria-label="Inspect ${name}" title="Inspect ${name}">${icon('ZoomIn', 19)}</button>
  </div>`
}

// Two miniature fluted columns sit on a shared baseline.
function columns(i: number) {
  const column = (x: number, h: number, fill: string) => `<g transform="translate(${x} ${38 - h})" fill="${fill}">
    <path d="M0 0h14l-1 2H1zM1.5 3h11v1h-11zM2.7 5h8.6l.8 ${h-8}H2zM1 ${h-2}h12v2H1z"/>
    <path d="M5 5v${h-8}m4 0V5" stroke="var(--card)" stroke-width="1.2"/></g>`
  return `<svg class="columns" aria-hidden="true" width="42" height="40" viewBox="0 0 38 40">${column(2,[27,18,11][i],'var(--ink)')}${column(22,35,'var(--accent)')}</svg>`
}

export function question(round: Round, marks: Mark[]) {
  return `${progress(round, marks)}
  <div class="intro">
    <h1 tabindex="-1">Which object is <em>bigger?</em></h1>
    <p>Photos aren’t to scale. Compare each object’s longest dimension.</p>
  </div>
  <form>
    <fieldset>
      <legend class="sr">Which object is bigger?</legend>
      <div class="cases">${round.pair.map(displayCase).join('')}<span class="versus" aria-hidden="true">vs</span></div>
    </fieldset>
    <fieldset>
      <legend class="sr">How much bigger?</legend>
      <h2 class="gap-title" aria-hidden="true">How much bigger?</h2>
      <div class="gaps">
        ${(Object.keys(names) as Gap[]).map((key,i) => `<label class="gap">
          <input class="sr" type="radio" name="gap" value="${key}" />
          ${columns(i)}
          <span><strong>${names[key]}</strong><small>${bounds[key]}</small></span>
          <span class="chosen">${icon('Check',14)}</span>
        </label>`).join('')}
      </div>
    </fieldset>
    <div class="cta">
      <button type="submit" class="primary">Reveal answer ${icon('ArrowRight', 20)}</button>
      <p class="validation" role="alert"></p>
    </div>
  </form>`
}

let imperial = false

function length(value: number, divisor: number) {
  return String(Number((value / divisor).toPrecision(10)))
}

function difference(pair: [Piece, Piece]) {
  const mm = Math.abs(pair[0].mm - pair[1].mm)
  if (imperial) return mm < .254 ? 'Under 0.01 in' : '≈ ' + Number((mm/25.4).toFixed(2)) + ' in'
  return mm < 100 ? length(mm, 1) + ' mm' : length(mm, 10) + ' cm'
}

function title(piece: Piece, pair: [Piece, Piece]) {
  const prefix = pair[0].title === pair[1].title ? (piece === pair[0] ? 'A · ' : 'B · ') : ''
  return prefix + piece.title
}

export function switchUnits(stage: HTMLElement, pair: [Piece, Piece], button: HTMLButtonElement) {
  imperial = !imperial
  stage.querySelector('.ruler')!.outerHTML = ruler(pair, pair[0].mm > pair[1].mm ? pair[0] : pair[1])
  stage.querySelector('.difference')!.textContent = difference(pair)
  button.innerHTML = unitsLabel()
}

function unitsLabel() {
  return icon('Ruler', 16) + (imperial ? 'Metric' : 'Inches')
}

function ruler(pair: [Piece, Piece], winner: Piece) {
  const unit = imperial ? 'in' : winner.mm >= 3000 ? 'm' : winner.mm >= 100 ? 'cm' : 'mm'
  const scale = imperial ? 25.4 : unit === 'm' ? 1000 : unit === 'cm' ? 10 : 1
  const ideal = winner.mm / scale / 4
  const magnitude = Math.pow(10, Math.floor(Math.log10(ideal)))
  const step = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find(n => n * magnitude >= ideal)! * magnitude
  const span = step * 4 * scale
  const label = (n: number) => length(n, 1)
  const measure = (mm: number) => imperial ? '≈ ' + Number((mm / scale).toFixed(2)) : label(mm/scale)
  return `<div class="ruler">
    <div class="graduations" aria-hidden="true">${[0,1,2,3,4].map(i => `<span style="left:${i * 25}%">${label(step * i)}${i === 4 ? ' ' + unit : ''}</span>`).join('')}</div>
    ${pair.map((piece, index) => `<div class="measurement ${winner === piece ? 'winner' : ''}">
      <button data-do="inspect" data-id="${index}" aria-label="Inspect ${esc(piece.title)}">${photo(piece)}</button>
      <div class="reading">
        <div class="dimension"><strong>${esc(title(piece,pair))}</strong><span>${esc(piece.axis)} · <b>${measure(piece.mm)} ${unit}</b></span></div>
        <div class="track"><div class="bar" style="width:${piece.mm * 100 / span}%"></div></div>
        <div class="fact"><span>${esc(piece.fact)}</span>
          <a target="_blank" rel="noopener noreferrer" href="${esc(piece.source)}">${museum(piece) === 'The Met' ? 'The Met' : 'Cleveland'} ${icon('ArrowUpRight', 14)}</a>
        </div>
      </div>
    </div>`).join('')}
  </div>`
}

export function answer(round: Round, marks: Mark[], pick: Pick) {
  const [left, right] = round.pair
  const correct = compare(left.mm, right.mm)
  const winner = correct.side === 'left' ? left : right
  const mark = marks[round.index]
  const points = Number(mark.object) + Number(mark.gap)
  const verdict = (what: string, prediction: string, ok: boolean) =>
    `<div class="verdict ${ok ? 'yes' : 'no'}">${icon(ok ? 'Check' : 'X')}
      <div><small>${what}</small><strong>${esc(prediction)}</strong></div>
      <b>+${ok ? 1 : 0}</b>
    </div>`
  return `${progress(round, marks)}
    <div class="intro reveal-title">
      <h1 tabindex="-1" aria-describedby="comparison breakdown">${esc(title(winner,round.pair))} <em>wins!</em></h1>
      <p id="comparison"><b>${correct.ratio.toFixed(2)}×</b> as big · ${names[correct.gap]}
      <span class="sr">${esc(title(left,round.pair))}, ${esc(left.axis)} ${left.mm} millimeters. ${esc(title(right,round.pair))}, ${esc(right.axis)} ${right.mm} millimeters.</span></p>
    </div>
    <div class="reveal">
      ${ruler(round.pair, winner)}
      <div class="ruler-controls">
        <span aria-live="polite">Difference <b class="difference">${difference(round.pair)}</b></span>
        <button data-do="units">${unitsLabel()}</button>
        <button data-do="replay">${icon('RotateCcw', 16)} Replay</button></div>
      <div class="score-line"><h2>${['No points this round', 'One point!', 'Both correct!'][points]}</h2></div>
      <div class="breakdown" id="breakdown">
        ${verdict('Your object', title(pick.side === 'left' ? left : right, round.pair), mark.object)}
        ${verdict('Your gap', names[pick.gap], mark.gap)}
      </div>
    </div>
    <div class="cta"><button class="primary" data-do="next">${round.index === 4 ? 'See results' : 'Next round'} ${icon('ArrowRight', 20)}</button></div>`
}

export function animateRuler(stage: HTMLElement, replay: boolean) {
  const button = stage.querySelector<HTMLButtonElement>('[data-do="replay"]')!
  const bars = [...stage.querySelectorAll<HTMLElement>('.bar')]
  const lines = [...stage.querySelectorAll<HTMLElement>('.dimension span')]
  const animations: Animation[] = []
  const done = () => { button.innerHTML = icon('RotateCcw', 16) + ' Replay' }
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || !button.animate) {
    button.remove()
    return
  }
  if (replay) button.focus({ preventScroll: true })
  try {
    for (const bar of bars) animations.push(bar.animate([{ transform:'scaleX(0)' }, { transform:'scaleX(1)' }],
      { duration:650, easing:'cubic-bezier(.17,.67,.32,1)', fill:'backwards' }))
    for (const line of lines) animations.push(line.animate([{ opacity:0 }, { opacity:1 }],
      { duration:150, delay:650, fill:'backwards' }))
    button.innerHTML = 'Skip'
    void Promise.allSettled(animations.map(a => a.finished)).then(done)
  } catch { animations.forEach(a => a.cancel()); done() }
}
