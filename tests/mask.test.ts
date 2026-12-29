import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { before, test } from 'node:test'
import sharp from 'sharp'
import { makeMask } from '../server/mask.ts'
import { applyMask, validMask, type Mask } from '../src/mask.ts'
import type { Piece } from '../src/types.ts'

const piece: Piece = {
  id: 101, title: 'Oval', theme: 'Sculpture', clue: 'Clay', fact: 'Test fixture',
  image: '', source: '', axis: 'Height', mm: 120, dimensions: { Height: 120, Width: 80 },
}
let jpeg: Buffer
let mask: Mask
before(async () => {
  // A deliberately colorful, off-center subject against a plain field.
  jpeg = await sharp(Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="400">' +
    '<rect width="300" height="400" fill="#fffffb"/>' +
    '<ellipse cx="135" cy="185" rx="80" ry="120" fill="#702314"/></svg>',
  )).jpeg().toBuffer()
  const generated = await makeMask(piece, jpeg)
  assert.ok(generated)
  mask = generated
})

test('the transient mask preserves crop and axis coordinates without photo colors', async () => {
  assert.ok(validMask(mask, piece))
  assert.equal(mask.sha256, createHash('sha256').update(jpeg).digest('hex'))
  assert.deepEqual([mask.imageWidth, mask.imageHeight], [300, 400])
  assert.ok(Math.abs(mask.left - 55) <= 4)
  assert.ok(Math.abs(mask.top - 65) <= 4)
  assert.ok(Math.abs(mask.span - 240) <= 4)
  assert.equal(mask.span, mask.height)
  assert.ok(JSON.stringify(mask).length < 10_000)
  const png = sharp(Buffer.from(mask.alpha, 'base64'))
  const info = await png.metadata()
  assert.equal(info.format, 'png')
  assert.equal(info.channels, 2)
  assert.equal(info.hasAlpha, true)
  assert.equal(info.exif, undefined)
  assert.deepEqual([info.width, info.height], [mask.width, mask.height])
  const rgba = await png.raw().toBuffer()
  assert.ok(rgba.every((v, i) => i % 4 === 3 || v === 255))
  assert.equal(rgba[3], 0)
  const middle = Math.floor(mask.height / 2) * mask.width + Math.floor(mask.width / 2)
  assert.equal(rgba[middle * 4 + 3], 255)
})

test('the mask field list and calibration are constrained', () => {
  for (const bad of [
    { id: 102 }, { left: -1 }, { top: 1.5 }, { left: 200 }, { imageWidth: 50_000 },
    { span: mask.span + 1 }, { alpha: 'invalid' }, { alpha: jpeg.toString('base64') },
    { alpha: mask.alpha.slice(0, -4) },
    { alpha: Buffer.concat([Buffer.from(mask.alpha, 'base64'), jpeg]).toString('base64') },
    { height: 12 }, { sha256: '0' }, { src: 'unintended field' }, { pixels: [] },
  ]) assert.equal(validMask({ ...mask, ...bad }, piece), false)
  assert.equal(validMask(null, piece), false)
  assert.equal(validMask(mask, { ...piece, axis: 'Depth' }), false)
})

test('an updated photograph is rejected without consuming the fallback buffer', async () => {
  const changed = Uint8Array.from(jpeg)
  changed[10] ^= 1
  const copy = changed.slice()
  assert.equal(await applyMask(piece, changed.buffer, mask), undefined)
  assert.deepEqual(changed, copy)
  assert.equal(await makeMask(piece, Buffer.from('invalid')), undefined)
  assert.equal(await makeMask({ ...piece, axis: 'Thickness' }, jpeg), undefined)
})
