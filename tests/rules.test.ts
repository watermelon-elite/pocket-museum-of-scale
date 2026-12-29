import assert from 'node:assert/strict'
import test from 'node:test'
import { compare, MAX_POSITION, MAX_RATIO, relativeError, score, totals, type Gap, type Side } from '../src/rules.ts'

test('Animal Shapes measurements retain their curation categories and allow a perfect slider game', () => {
  const rounds: [number, number, Side, Gap, string][] = [
    [37, 200, 'right', 'triple', '5.41'],
    [82, 44, 'left', 'double', '1.86'],
    [120, 289, 'right', 'double', '2.41'],
    [120, 82, 'left', 'close', '1.46'],
    [37, 44, 'right', 'close', '1.19'],
  ]
  for (const [a, b, winner, expectedGap, ratio] of rounds) {
    for (const [l, r] of [[a, b], [b, a]] as const) {
      const expectedSide = l === a ? winner : winner === 'left' ? 'right' : 'left'
      const result = compare(l, r)
      assert.equal(result.ratio.toFixed(2), ratio)
      assert.equal(result.gap, expectedGap)
      assert.equal(result.side, expectedSide)
      const exact = { position: Math.log2(r / l) }
      assert.equal(relativeError(l, r, exact), 0)
      assert.equal(score(l, r, exact).points, 100)
    }
  }
})

test('exact thresholds, even when binary floats or rounded display values disagree', () => {
  for (const [a, b, expected] of [
    [149, 100, 'close'], [150, 100, 'double'],
    [299, 100, 'double'], [300, 100, 'triple'],
    [2.99999, 1, 'double'], [1.49999, 1, 'close'],
    [0.3, 0.2, 'double'], [0.3, 0.1, 'triple'], [1.5e-8, 1e-8, 'double'],
  ] as const) {
    assert.equal(compare(a, b).gap, expected)
    assert.equal(compare(b, a).gap, expected)
  }
})

test('ties and unmeasurable objects cannot score', () => {
  for (const invalid of [42, 0, -5, NaN, Infinity, -Infinity]) {
    assert.throws(() => compare(42, invalid), RangeError)
    assert.throws(() => compare(invalid, 42), RangeError)
  }
})

test('each slider stop is a doubling of right relative to left, with equal size in the middle', () => {
  assert.equal(MAX_POSITION, 3)
  assert.equal(MAX_RATIO, 8)
  assert.equal(relativeError(100, 200, { position: 0 }), 1)
  assert.equal(relativeError(100, 200, { position: 1 }), 0)
  assert.equal(relativeError(100, 200, { position: -1 }), 3)
  assert.equal(score(800, 100, { position: -3 }).points, 100)
  assert.equal(score(100, 800, { position: 3 }).points, 100)
  assert.equal(score(800, 100, { position: 3 }).points, 0)
  for (const position of [NaN, Infinity, -Infinity, -3.001, 3.001]) {
    assert.throws(() => score(100, 200, { position }), RangeError)
  }
})

test('inclusive tiers are symmetric for reciprocal misses and swapped sides', () => {
  for (const [error, points] of [
    [0, 100], [0.05, 100], [0.050001, 90], [0.1, 90], [0.100001, 75],
    [0.25, 75], [0.250001, 50], [0.50, 50], [0.500001, 49], [1, 25], [2, 12],
  ] as const) {
    const offset = Math.log2(1 + error)
    for (const position of [1 + offset, 1 - offset]) {
      assert.equal(relativeError(100, 200, { position }), error)
      assert.equal(relativeError(200, 100, { position: -position }), error)
      assert.equal(score(100, 200, { position }).points, points)
      assert.equal(score(200, 100, { position: -position }).points, points)
    }
  }
})

test('larger errors never earn more points along the full slider', () => {
  let previous = 0
  for (let step = -300; step <= 300; step++) {
    const position = step / 100
    const { points } = score(1, 8, { position })
    assert.ok(Number.isInteger(points) && points >= previous && points <= 100)
    assert.equal(points, score(8, 1, { position: -position }).points)
    previous = points
  }
})

test('five rounds are scored out of 500', () => {
  assert.deepEqual(totals([100, 90, 75, 50, 25].map(points => ({ points }))), { score: 340 })
  assert.deepEqual(totals(Array(5).fill({ points: 100 })), { score: 500 })
  assert.deepEqual(totals([]), { score: 0 })
})
