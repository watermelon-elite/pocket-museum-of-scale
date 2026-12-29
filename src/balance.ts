import type { Cutout } from './types.ts'
import { MAX_POSITION, MAX_RATIO } from './rules.ts'

export const locationPercent = (position:number) => 50 + position * 50 / MAX_POSITION
export const actualPosition = (leftMm:number, rightMm:number) => Math.log2(rightMm / leftMm)

export function ratioText(position:number) {
  return Number((2 ** Math.abs(position)).toFixed(2)) + '×'
}

// A single pixels-per-unit scale always applies to both measured axes. The
// maximum size of each winner is set by both viewport constraints. Zoom out
// just enough to leave room for the larger object to grow as the other shrinks.
export function fitBalance(left: Cutout, right: Cutout, width: number, height: number) {
  const cap = (p:Cutout) => Math.min(width / p.width, height / p.height) * p.span
  const a = cap(left), b = cap(right)
  const equal = Math.min(a,b) * .84
  function spans(position: number): [number,number] {
    const ratio = 2 ** Math.abs(position)
    const reach = Math.min(position > 0 ? b : a, 1.75 * equal)
    const longer = equal + (reach - equal) * (1 - 1/ratio) / (1 - 1/MAX_RATIO)
    return position > 0 ? [longer / ratio, longer] : [longer, longer / ratio]
  }
  return spans
}
