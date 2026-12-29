import test from 'node:test'
import assert from 'node:assert/strict'
import { actualPosition, fitBalance, locationPercent, ratioText } from '../src/balance.ts'
import type { Cutout } from '../src/types.ts'

function silhouette(width: number, height: number, span: number): Cutout {
  return { width, height, span, src: '' }
}

const cat = silhouette(98, 323, 323)
const hippo = silhouette(373, 215, 373)

test('the seven ruler ticks and the opening answer are on a log2 scale', () => {
  const ticks = [-3,-2,-1,0,1,2,3]
  assert.deepEqual(ticks.map(ratioText), ['8×','4×','2×','1×','2×','4×','8×'])
  assert.deepEqual(ticks.map(n => Math.round(locationPercent(n)*3)), [0,50,100,150,200,250,300])
  const position = actualPosition(37,200)
  assert.equal(ratioText(position),'5.41×')
  const [height, length] = fitBalance(cat,hippo,352,204)(position)
  assert.ok(Math.abs(height / 37 - length / 200) < 1e-10)
})

test('both measured spans fit the same shelf and move monotonically through every slider position', () => {
  const disk = silhouette(190,201,190)
  const wand = silhouette(435,25,435)
  for (const [width,height] of [[106,100],[210,170],[368,226]]) {
    for (const [a,b] of [[cat,hippo],[hippo,cat],[disk,wand],[wand,cat]]) {
      const fit = fitBalance(a,b,width,height)
      let beforeA = Infinity, beforeB = 0
      for (let step=-300; step<=300; step++) {
        const [l,r] = fit(step / 100)
        assert.ok(l <= beforeA && r >= beforeB)
        assert.ok(Math.abs(r / l - 2 ** (step / 100)) < 1e-10)
        for (const [i,photo] of [a,b].entries()) {
          const scale = [l,r][i] / photo.span
          assert.ok(photo.height * scale <= height + 1e-9)
          assert.ok(photo.width * scale <= width + 1e-9)
        }
        beforeA = l
        beforeB = r
      }
    }
  }
})

test('extra source resolution leaves physical spans unchanged', () => {
  const fit = fitBalance(cat,hippo,336,174)
  const scaled = fitBalance(silhouette(196,646,646),hippo,336,174)
  for (const p of [-3,-1,0,.3,1,3]) assert.deepEqual(fit(p),scaled(p))
})
