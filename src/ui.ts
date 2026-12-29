import {
  createElement, ArrowRight, ArrowUpRight, ArrowLeft, Flame, Check, ChevronDown, ChevronRight,
  CircleHelp, Copy, Landmark, Minus, Plus, RotateCcw, Share2, Shuffle,
  X, ZoomIn, CalendarDays, LibraryBig, Ruler, Gem, Amphora,
  Swords, Music, Armchair, Coffee, Bird,
} from 'lucide'

const glyphs = {
  ArrowRight, ArrowUpRight, ArrowLeft, Flame, Check, ChevronDown, ChevronRight,
  CircleHelp, Copy, Landmark, Minus, Plus, RotateCcw, Share2, Shuffle,
  X, ZoomIn, CalendarDays, LibraryBig, Ruler, Gem, Amphora,
  Swords, Music, Armchair, Coffee, Bird,
}
export type Glyph = keyof typeof glyphs
export function icon(name: Glyph, size = 18) {
  return createElement(glyphs[name], {
    width: size, height: size, 'stroke-width': 1.8, 'aria-hidden': 'true', class: 'icon',
  }).outerHTML
}

export const dayNumber = (edition: number) => String(edition).padStart(3, '0')
export function fullDate(date: string) {
  return new Date(date).toLocaleDateString('en-US', {
    month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC',
  })
}
export function localTime(closes: string) {
  return new Date(closes).toLocaleTimeString(undefined, {
    hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
  })
}

export const sun = `<svg class="sun" width="21" height="21" viewBox="-12 -12 24 24" aria-hidden="true">
  ${Array.from({ length: 12 }, (_, i) => `<path d="M0 -2 V-11" stroke="currentColor" stroke-width="2.1" transform="rotate(${30 * i})"/>`).join('')}
  <circle r="3" fill="currentColor"/></svg>`
export const nav = (practice: boolean, streak: number) =>
  `<button data-do="help" aria-label="How to play">${icon('CircleHelp', 19)}<span>How to play</span></button>
   ${practice
     ? `<button data-do="daily" aria-label="Daily game">${icon('CalendarDays', 19)}<span>Daily<span class="wide"> game</span></span></button>`
     : `<button data-do="practice" aria-label="Practice">${icon('Shuffle', 18)}<span>Practice</span></button>`}
   <span class="streak" role="status" aria-atomic="true" title="Finish each daily exhibition to keep your streak">
     ${icon('Flame',21)}<b>${streak}</b><span class="wide">day streak</span><span class="sr narrow">day streak</span>
   </span>`
