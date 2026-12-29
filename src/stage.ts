import { esc } from './artwork.ts'
import { actualPosition, fitBalance, locationPercent, ratioText } from './balance.ts'
import { relativeError, totals, type Mark, type Pick } from './rules.ts'
import type { Piece, Round } from './types.ts'
import { icon, sun, dayNumber } from './ui.ts'

function progress(round: Round, marks: Mark[]) {
  const dots = Array.from({ length: 5 }, (_, i) =>
    `<span class="${marks[i] ? 'done' : i === round.index ? 'active' : ''}"></span>`).join('')
  return `<div class="meta">
    <div class="edition">${sun}<span>${round.edition ? 'Daily <span class="wide">exhibition </span>#' + dayNumber(round.edition) : 'Practice'}</span>
    <b>·</b>${round.edition ? '<span>' + esc(round.theme) + '</span>' :
        '<button class="room-picker" data-do="practice" aria-haspopup="dialog">' + esc(round.theme) +
        icon('ChevronDown',15) + '<span class="sr">Change practice room</span></button>'}</div>
    <div class="progress">${marks.length ? `<span class="tally">${totals(marks).score}/500</span>` : ''}
    <span>Round ${round.index + 1} <span class="wide">of </span><span class="narrow">/ </span>5</span>
    <span class="dots" aria-hidden="true">${dots}</span></div></div>`
}

function displayCase(piece: Piece, index: number) {
  const name = esc(piece.title)
  const origin = piece.fact.split(' · ')
  const clue = origin.length === 2 && origin[0].length < 26 && piece.clue !== origin[0]
    ? origin[0] + ' · ' + piece.clue : piece.clue
  return `<div class="case side-${index}">
    <div class="display">
      <span class="letter">${index ? 'B' : 'A'}</span>
      <span class="ticks" aria-hidden="true"></span>
      <div class="shelf"><div class="specimen"><img draggable="false" alt="${name}" src="${piece.cutout!.src}"></div></div>
    </div>
    <div class="caption"><strong>${name}</strong><div class="clue">${esc(clue)}</div></div>
    <button data-do="inspect" data-id="${index}" aria-label="Inspect ${name}" title="Inspect ${name}">${icon('ZoomIn',19)}</button>
  </div>`
}

function ratioLabel(position: number) {
  return position === 0 ? 'Equal size' : (position < 0 ? 'A' : 'B') + ' is ' + ratioText(position) + ' as big'
}

function handle() {
  return `<svg width="25" height="20" viewBox="0 0 25 20" aria-hidden="true">
    <path d="m7 5-5 5 5 5M18 5l5 5-5 5M12.5 4v12" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>`
}

export function question(round: Round, marks: Mark[]) {
  const [a,b] = round.pair.map(piece => esc(piece.axis.toLowerCase()))
  const axes = a === b ? 'their ' + a + 's' : 'A’s ' + a + ' with B’s ' + b
  return `${progress(round,marks)}
  <div class="intro">
    <h1 tabindex="-1">Which is <em>bigger?</em></h1>
    <p id="instruction">Compare ${axes}. <span>Slide to adjust their sizes.</span></p>
  </div>
  <div class="cases">${round.pair.map(displayCase).join('')}<span class="versus" aria-hidden="true">vs</span></div>
  <div class="balance">
    <div class="legend">
      <span>${icon('ArrowLeft',16)} A bigger</span>
      <output for="guess" class="live-value" aria-live="off">Equal size</output>
      <span>B bigger ${icon('ArrowRight',16)}</span>
    </div>
    <div class="scale">
      <div class="rail" aria-hidden="true">
        <div class="accent-line"></div>
        ${[-3,-2,-1,0,1,2,3].map(n => `<span class="notch" style="left:${locationPercent(n)}%"><span>${ratioText(n)}</span></span>`).join('')}
        <div class="knob">${handle()}</div>
        <div class="pin"></div>
      </div>
      <input id="guess" type="range" min="-3" max="3" step="0.01" value="0" aria-label="Balance the objects" aria-valuetext="Equal size" aria-describedby="instruction" />
    </div>
  </div>
  <div class="reveal-zone">
    <div class="slide">
      <span class="slide-text" aria-hidden="true">Slide to reveal</span>
      <div class="slide-path" aria-hidden="true">
        <span class="slide-knob">${icon('ChevronRight',23)}${handle()}</span>
      </div>
      <input id="reality" aria-label="Slide to reveal" aria-valuetext="Your guess" type="range" min="0" max="100" step="1" value="0">
    </div>
    <div class="scrub-labels" hidden><span>Your guess</span><span>Actual size</span></div>
    <p role="alert" class="validation"></p>
  </div>
  <div class="after" hidden></div>`
}

let imperial = false
function measure(piece:Piece) {
  const mm = piece.mm
  const metric = Number((mm / 10).toPrecision(5)) + ' cm'
  return piece.axis + ' · ' + (imperial ? '≈ ' + Number((mm / 25.4).toFixed(2)) + ' in' : metric)
}

export function units(stage:HTMLElement, round:Round, toggle = true) {
  if (toggle) imperial = !imperial
  stage.querySelectorAll<HTMLElement>('.caption .clue').forEach((el,i) => {
    el.textContent = measure(round.pair[i])
  })
  stage.querySelector('[data-do="units"]')!.innerHTML = icon('Ruler', 16) + (imperial ? 'Show metric' : 'Show inches')
}

function info(position:number) {
  if (position === 0) return 'Equal size'
  return position > 0 ? 'B = ' + ratioText(position) + ' A' : 'A = ' + ratioText(position) + ' B'
}

function outcome(stage: HTMLElement, round:Round, pick: Pick, marks: Mark[], truth:number) {
  const points = marks[round.index].points
  const error = relativeError(round.pair[0].mm,round.pair[1].mm,pick)
  stage.querySelector('.meta')!.outerHTML = progress(round,marks)
  const h1 = stage.querySelector('h1')!
  const headline = points === 100 ? 'Full marks!' : points >= 75 ? 'Great estimate!'
    : points >= 50 ? 'Close call!' : ''
  const award = '<em>+' + points + '</em>'
  h1.innerHTML = headline ? headline + ' ' + award : award + (points === 1 ? ' point' : ' points')
  const accuracy = error < .00005 ? 'Exact match!' : 'Off by ' + Number((error*100).toFixed(1)) + '%.'
  stage.querySelector('#instruction')!.textContent = accuracy + ' Slide to compare the two views.'
  h1.setAttribute('aria-describedby', 'instruction measurements')

  // After release the locked estimate and true ratio become the two
  // endpoints. Keep the scrubber mounted for uninterrupted pointer input.
  stage.querySelector<HTMLElement>('.balance')!.hidden = true
  stage.querySelector('.scrub-labels')!.innerHTML = `<span>Your guess<b>${info(pick.position)}</b></span>
    <span>Actual size<b>${info(truth)}</b></span>`
  stage.querySelectorAll('.caption').forEach((caption,i) => {
    const piece = round.pair[i]
    const link = document.createElement('a')
    link.href = piece.source
    link.target = '_blank'
    link.rel = 'noopener noreferrer'
    link.innerHTML = `${esc(piece.fact)}<span class="sr">View ${esc(piece.title)} at The Met</span>${icon('ArrowUpRight',14)}`
    caption.append(link)
  })
  const after = stage.querySelector<HTMLElement>('.after')!
  after.innerHTML = `<span class="sr" id="measurements">${round.pair.map(p=>esc(p.title)+' '+esc(p.axis)+' '+p.mm+' millimeters.').join(' ')}
    Your estimate was ${ratioLabel(pick.position)}. ${ratioLabel(truth)} at true scale.</span>
    <button data-do="units"></button>
    <button data-do="next" class="primary">${round.index===4 ? 'See results':'Next round'} ${icon('ArrowRight')}</button>`
  after.hidden = false
  units(stage,round,false)
  const slide = stage.querySelector<HTMLInputElement>('#reality')!
  slide.setAttribute('aria-label','Scrub between your guess and reality')
  slide.setAttribute('aria-describedby','measurements')
  stage.classList.add('solved')
}

// Resize by the span along the catalog axis, preserving the photographed
// aspect ratio. Pixel dimensions are recomputed on resize, not on input.
export function mountStage(stage:HTMLElement, round:Round, signal:AbortSignal,
  commit:(pick: Pick) => Promise<Mark[] | undefined>) {
  const balance = stage.querySelector<HTMLInputElement>('#guess')!
  const reveal = stage.querySelector<HTMLInputElement>('#reality')!
  const label = stage.querySelector<HTMLElement>('.live-value')!
  const shelf = stage.querySelector<HTMLElement>('.shelf')!
  const images = [...stage.querySelectorAll<HTMLElement>('.specimen')]
  const [a,b] = round.pair
  const truth = actualPosition(a.mm,b.mm)
  let fit:ReturnType<typeof fitBalance>
  let pick:Pick | undefined
  let frame=0
  let releasePending=false
  let saved:Mark[]|undefined
  let final=false
  let position=0

  function scale(p:number) {
    position=p
    const spans = fit(p)
    for (const [i,element] of images.entries()) {
      const shot = round.pair[i].cutout!
      element.style.transform = `translateX(-50%) scale(${spans[i]/shot.span})`
    }
    stage.style.setProperty('--pos', locationPercent(p)+'%')
  }
  function resize() {
    const {width,height} = shelf.getBoundingClientRect()
    fit=fitBalance(a.cutout!,b.cutout!,width,height)
    for(const [i,element] of images.entries()) {
      const shot = round.pair[i].cutout!
      element.style.width=shot.width+'px'
      element.style.height=shot.height+'px'
    }
    scale(position)
  }
  const observer = new ResizeObserver(resize)
  resize()
  observer.observe(shelf)
  signal.addEventListener('abort', () => {
    observer.disconnect()
    cancelAnimationFrame(frame)
  },{once:true})
  balance.oninput = () => {
    if (pick) return
    const value = balance.valueAsNumber
    scale(value)
    label.textContent = ratioLabel(value)
    balance.setAttribute('aria-valuetext',ratioLabel(value))
  }
  balance.onkeydown = e => {
    if (e.key === 'Enter') { e.preventDefault(); reveal.focus() }
    if (e.key === 'PageUp' || e.key === 'PageDown') {
      e.preventDefault()
      balance.valueAsNumber += e.key === 'PageUp' ? 1 : -1
      balance.dispatchEvent(new Event('input'))
    }
  }

  function scrub(fraction:number) {
    if (!pick) return
    stage.style.setProperty('--scrub',fraction*100+'%')
    const value = pick.position + (truth-pick.position)*fraction
    scale(value)
    if (!final) label.textContent = ratioLabel(value)
    reveal.setAttribute('aria-valuetext',`${Math.round(fraction*100)}% toward reality, ${ratioLabel(value)}`)
  }
  function settle() {
    if (!saved || final || signal.aborted) return
    final=true
    outcome(stage, round, pick!, saved, truth)
    const start = performance.now()
    const from = reveal.valueAsNumber / 100
    const duration = from === 1 || matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 500
    const animate = (now:number) => {
      const progress = duration ? Math.min(1, (now-start)/duration) : 1
      const value = 1-(1-from)*(1-progress)**3
      reveal.valueAsNumber = value * 100
      scrub(value)
      if (progress < 1) frame=requestAnimationFrame(animate)
    }
    animate(start)
    if (document.activeElement === reveal) stage.querySelector('h1')?.focus({preventScroll:true})
  }
  function start() {
    if (pick || signal.aborted) return
    pick = {position:balance.valueAsNumber}
    balance.disabled=true
    stage.style.setProperty('--guess',locationPercent(pick.position)+'%')
    stage.style.setProperty('--truth',locationPercent(truth)+'%')
    stage.classList.add('committed')
    stage.querySelector<HTMLElement>('.scrub-labels')!.hidden = false
    void commit(pick).then(result=>{
      if(signal.aborted) return
      if (!result) {
        // Once the answer is visible, never let a retry change the estimate.
        stage.querySelector('.validation')!.textContent = 'Could not save this round. Refresh to resume.'
        return
      }
      saved=result
      if(releasePending) settle()
    })
  }
  // Hand control straight back if the visitor starts scrubbing mid-animation.
  reveal.onpointerdown = () => { if (final) cancelAnimationFrame(frame) }
  reveal.oninput=()=>{
    cancelAnimationFrame(frame)
    if (reveal.valueAsNumber > 0) start()
    scrub(reveal.valueAsNumber/100)
  }
  function release() {
    if (!pick || final) return
    releasePending=true
    settle()
  }
  reveal.onchange=release
  reveal.onpointerup=release
  reveal.onpointercancel=release
  reveal.onkeydown=e=>{
    if (e.key !== 'Enter' && e.key !== ' ') return
    e.preventDefault()
    if (final) {
      cancelAnimationFrame(frame)
      reveal.value = reveal.valueAsNumber < 50 ? '100' : '0'
      scrub(reveal.valueAsNumber/100)
    } else {start();release()}
  }
}
