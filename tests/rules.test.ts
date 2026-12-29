import assert from 'node:assert/strict'
import test from 'node:test'
import { compare, score, totals, type Gap, type Side } from '../src/rules.ts'

test('Animal Shapes example, all 60 predictions including reversed pairs', () => {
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
      assert.equal(compare(l, r).ratio.toFixed(2), ratio)
      for (const side of ['left', 'right'] as const) {
        for (const gap of ['close', 'double', 'triple'] as const) {
          assert.deepEqual(score(l, r, { side, gap }), {
            object: side === expectedSide, gap: gap === expectedGap,
          })
        }
      }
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

test('winner and gap earn independent points', () => {
  const marks = [
    score(100, 300, { side: 'left', gap: 'triple' }),
    score(37, 44, { side: 'left', gap: 'close' }),
    score(12, 17, { side: 'right', gap: 'double' }),
    score(4, 5, { side: 'right', gap: 'close' }),
  ]
  assert.deepEqual(totals(marks), { objects: 2, gaps: 3, score: 5 })
  assert.deepEqual(totals([]), { objects: 0, gaps: 0, score: 0 })
})
