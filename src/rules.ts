export type Side = 'left' | 'right'
export type Gap = 'close' | 'double' | 'triple'
export type Pick = { position: number }
export type Mark = { points: number }
export const MAX_POSITION = 3
export const MAX_RATIO = 2 ** MAX_POSITION

// Recover the decimal written in the catalog, including scientific notation.
// Align both exponents before making the two exact threshold comparisons.
function decimal(mm: number) {
  const [mantissa, exponent = '0'] = String(mm).split('e')
  const [whole, fraction = ''] = mantissa!.split('.')
  return { digits: BigInt(whole + fraction), power: Number(exponent) - fraction.length }
}

export function compare(leftMm: number, rightMm: number): { side: Side; gap: Gap; ratio: number } {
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

export function relativeError(leftMm: number, rightMm: number, { position }: Pick): number {
  if (!Number.isFinite(position) || Math.abs(position) > MAX_POSITION) {
    throw new RangeError('The balance position is outside the slider range.')
  }
  // Position is log₂(right / left). Orient both ratios toward the larger
  // piece so swapping sides produces the very same floating-point operations.
  const { side, ratio } = compare(leftMm, rightMm)
  const guess = 2 ** (side === 'left' ? -position : position)
  const factor = Math.max(guess / ratio, ratio / guess)
  // Ignore the last few binary rounding bits where a tier is inclusive.
  return Number((factor - 1).toFixed(14))
}

export function score(leftMm: number, rightMm: number, pick: Pick): Mark {
  const error = relativeError(leftMm, rightMm, pick)
  if (error <= 0.05) return { points: 100 }
  if (error <= 0.10) return { points: 90 }
  if (error <= 0.25) return { points: 75 }
  if (error <= 0.50) return { points: 50 }
  // A miss by a factor of two earns 25 points. Greater misses decay to zero.
  return { points: Math.floor(25 / error) }
}

export function totals(marks: readonly Mark[]) {
  return { score: marks.reduce((sum, mark) => sum + mark.points, 0) }
}
