import assert from 'node:assert/strict'
import test from 'node:test'
import sharp from 'sharp'
import { axisSpan, isolate, measureForeground } from '../server/vision.ts'
import type { Piece } from '../src/types.ts'

const piece: Piece = {
  id:1, title:'Vase', theme:'Vessels', clue:'Clay', fact:'Rome', image:'', source:'',
  axis:'Height',mm:120, dimensions:{Height:120, Width:80},
}

test('the scale anchor follows the catalog axis, not the diagonal of a photograph', () => {
  assert.equal(axisSpan(piece,200,300),300)
  assert.equal(axisSpan({...piece,axis:'Width',dimensions:{Width:120,Height:80}},300,200),300)
  const blade={...piece,axis:'Length',dimensions:{Length:120,Width:20}}
  assert.equal(axisSpan(blade,300,50),300)
  assert.equal(axisSpan(blade,50,300),300)
  assert.equal(axisSpan({...piece,axis:'Diameter',dimensions:{Diameter:120,Height:30}},280,90),280)
})

test('unknown depth, conflicting measurements and unlikely projections cannot be calibrated', () => {
  for(const axis of ['Depth','Thickness','Unknown'])assert.equal(axisSpan({...piece,axis,dimensions:{}},300,400),undefined)
  assert.equal(axisSpan({...piece,mm:40},200,300),undefined)
  assert.equal(axisSpan({...piece,dimensions:{Height:120,Width:170}},200,300),undefined)
  assert.equal(axisSpan(piece,60,300),undefined)
  assert.equal(axisSpan({...piece,axis:'Length',dimensions:{Length:120,Width:15}},300,300),undefined)
  assert.equal(axisSpan({...piece,axis:'Diameter',dimensions:{Diameter:120}},90,280),undefined)
})

test('a missing image and a photo with no subject are ignored', async () => {
  assert.equal(await isolate(piece,Buffer.from('invalid image')),undefined)
  const plain=await sharp({create:{width:300,height:400,channels:3,background:'#fff'}}).jpeg().toBuffer()
  assert.equal(await isolate(piece,plain),undefined)
})

test('the full model returns a tightly cropped transparent WebP for a known oval', async () => {
  const oval = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="400">' +
    '<rect width="300" height="400" fill="#fffffb"/>' +
    '<ellipse cx="150" cy="200" rx="80" ry="120" fill="#702314"/></svg>',
  )
  const jpeg = await sharp(oval).jpeg().toBuffer()
  const result = await isolate(piece, jpeg)
  assert.ok(result)
  assert.equal(result.span, result.height)
  assert.ok(Math.abs(result.span - 240) <= 4)
  assert.ok(Math.abs(result.width - 160) <= 4)
  assert.match(result.src, /^data:image\/webp;base64,/)
  const { data, info } = await sharp(Buffer.from(result.src.split(',')[1], 'base64'))
    .raw().toBuffer({ resolveWithObject: true })
  assert.equal(info.channels, 4)
  assert.equal(data[3], 0)
  const center = Math.floor(info.height / 2) * info.width + Math.floor(info.width / 2)
  assert.equal(data[4 * center + 3], 255)
  assert.equal(await isolate({ ...piece, id: 570747 }, jpeg), undefined)
})

// Construct geometric test masks in memory. No museum asset is required.
function measure(shape: (x: number, y: number) => boolean, object = piece) {
  const saliency = Uint8Array.from({ length: 200 * 200 }, (_, i) =>
    shape(i % 200, Math.floor(i / 200)) ? 255 : 0,
  )
  const rgb = Buffer.alloc(saliency.length * 3, 255)
  for (let i = 0; i < saliency.length; i++) {
    if (saliency[i]) rgb.fill(55, i * 3, i * 3 + 3)
  }
  return measureForeground(object, 200, 200, rgb, saliency)
}

test('a known silhouette returns its exact axis and transparent holes, excluding dust', () => {
  const result = measure((x, y) => {
    const outer = x >= 60 && x < 140 && y >= 40 && y < 160
    const center = x >= 85 && x < 115 && y >= 75 && y < 125
    return (x === 4 && y === 4) || (outer && !center)
  })
  assert.ok(result)
  assert.deepEqual([result.width, result.height, result.span], [80, 120, 120])
  assert.equal(result.pixels[(60 * 80 + 40) * 4 + 3], 0)
  assert.equal(result.pixels[(60 * 80 + 10) * 4 + 3], 255)
})

test('clipped, divided, diagonal and supported subjects never set the scale', () => {
  const free = { ...piece, dimensions: undefined }
  assert.equal(measure((x, y) => x < 80 && y >= 40 && y < 160), undefined)
  assert.equal(measure((x, y) => y >= 40 && y < 160 &&
    ((x >= 10 && x < 90) || (x >= 110 && x < 190))), undefined)
  assert.equal(measure((x, y) => y >= 25 && y < 175 && Math.abs(x - y * .52 - 45) < 23, free), undefined)
  assert.equal(measure((x, y) => y >= 25 && y < 175 && Math.abs(x - 100) < (y < 145 ? 45 : 3), free), undefined)
  assert.equal(measure((x, y) => y >= 25 && y < 175 && Math.abs(x - 100) < (y < 145 ? 24 : 52), free), undefined)
})
