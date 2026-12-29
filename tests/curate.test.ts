import assert from 'node:assert/strict'
import test from 'node:test'
import { curate, shuffle } from '../src/curate.ts'
import { compare } from '../src/rules.ts'
import type { Piece } from '../src/types.ts'

function piece(mm: number, id: number): Piece {
  return {
    mm, id, title: 'Object ' + id, axis: 'Height', source: 'source/' + id,
    image: 'image/' + id, clue: 'Bronze', fact: '1800', theme: 'From the vault',
  }
}
const example = [37, 200, 82, 44, 120, 289].map(piece)
const catalog = Array.from({ length: 480 }, (_, i) => piece(10 + (i * 17) % 455, i))

function check(pairs: [Piece, Piece][]) {
  assert.equal(pairs.length, 5)
  const ids = pairs.flat().map(piece => piece.id)
  assert.equal(new Set(ids.slice(0, 6)).size, 6)
  assert.equal(new Set(ids.slice(6)).size, 4)
  assert.equal(new Set(ids).size, 6)
  assert.equal(new Set(pairs.map(pair => pair.map(p => p.id).sort().join(':'))).size, 5)
  const answers = pairs.map(([a, b]) => compare(a.mm, b.mm))
  assert.equal(new Set(answers.map(answer => answer.gap)).size, 3)
  assert.ok([2, 3].includes(answers.filter(answer => answer.side === 'left').length))
}

test('seeded shuffling and curation are deterministic and leave inputs intact', () => {
  const deck = [...example]
  const pairs = curate(deck, 'test')
  check(pairs)
  assert.deepEqual(deck, example)
  assert.deepEqual(curate(shuffle(deck, 'sample'), 'test'), pairs)
  assert.deepEqual(curate([...deck, ...deck], 'test'), pairs)
  assert.notDeepEqual(curate(deck, 'another seed'), pairs)
})

test('a year of seeds yields varied, balanced, distinct games, avoiding yesterday', () => {
  const seen = new Set<number>()
  let previous: number[] = []
  for (let i = 0; i < 365; i++) {
    const pairs = curate(catalog, String(i), previous)
    check(pairs)
    const ids = pairs.slice(0, 3).flat().map(p => p.id)
    for (const id of ids) {
      assert.ok(!previous.includes(id))
      seen.add(id)
    }
    previous = ids
  }
  assert.ok(seen.size > 440)
})

test('impossible pools fail safely, and avoidance yields when needed', () => {
  check(curate(example, 'test', [1, 2, 3]))
  assert.throws(() => curate([...example.slice(1), example[1]!], 'bad'))
  assert.throws(() => curate(example.map(p => ({ ...p, image: 'same' })), 'bad'))
  assert.throws(() => curate(example.map(p => ({ ...p, mm: 1 })), 'bad'))
  assert.throws(() => curate(example.map(p => ({ ...p, mm: p.id + 9 })), 'bad'))
  for (const mm of [0, -1, NaN, Infinity]) {
    assert.throws(() => curate([piece(mm, 0), ...example.slice(1)], 'bad'))
  }
})
