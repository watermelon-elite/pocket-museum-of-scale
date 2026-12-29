export type Side = 'left' | 'right'
export type Gap = 'close' | 'double' | 'triple'
export type Pick = { side: Side; gap: Gap }
export type Mark = { object: boolean; gap: boolean }

// Recover the decimal written in the catalog, including scientific notation.
// Align both exponents before making the two exact threshold comparisons.
function decimal(mm: number) {
  const [mantissa, exponent = '0'] = String(mm).split('e')
  const [whole, fraction = ''] = mantissa!.split('.')
  return { digits: BigInt(whole + fraction), power: Number(exponent) - fraction.length }
}

export function compare(leftMm: number, rightMm: number): Pick & { ratio: number } {
  const large = Math.max(leftMm, rightMm)
  const small = Math.min(leftMm, rightMm)
  if (!Number.isFinite(large) || !(small > 0) || small === large) {
    throw new RangeError('A comparison requires two different, positive measurements.')
  }

  const a = decimal(large)
  const b = decimal(small)
  const unit = Math.min(a.power, b.power)
  const L = a.digits * 10n ** BigInt(a.power - unit)
  const S = b.digits * 10n ** BigInt(b.power - unit)
  const gap = 2n * L < 3n * S ? 'close' : L < 3n * S ? 'double' : 'triple'
  return { side: leftMm > rightMm ? 'left' : 'right', gap, ratio: large / small }
}

export function score(leftMm: number, rightMm: number, pick: Pick): Mark {
  const answer = compare(leftMm, rightMm)
  return { object: answer.side === pick.side, gap: answer.gap === pick.gap }
}

export function totals(marks: readonly Mark[]) {
  const objects = marks.filter(mark => mark.object).length
  const gaps = marks.filter(mark => mark.gap).length
  return { objects, gaps, score: objects + gaps }
}
