import sharp from 'sharp'
import type { Cutout, Piece } from '../src/types.ts'
import { foreground } from './foreground.ts'

import { eligible, measureForeground } from '../src/geometry.ts'

export { axisSpan, measureForeground } from '../src/geometry.ts'

export async function isolate(piece: Piece, bytes: Buffer): Promise<Cutout | undefined> {
  if (!eligible(piece, bytes.length)) return
  if (piece.cutout) return piece.cutout
  try {
    const { data, info } = await sharp(bytes, { limitInputPixels: 5_000_000 })
      .resize(560, 560, { fit: 'inside', withoutEnlargement: true })
      .toColourspace('srgb').removeAlpha().raw().toBuffer({ resolveWithObject: true })
    if (Math.min(info.width, info.height) < 120) return
    const saliency = await foreground(bytes, info.width, info.height)
    const measurement = measureForeground(piece, info.width, info.height, data, saliency)
    if (!measurement) return
    const { width, height, span, pixels } = measurement
    const encoded = await sharp(pixels, { raw: { width, height, channels: 4 } })
      .webp({ quality: 90, alphaQuality: 98, effort: 2 }).toBuffer()
    return { src: 'data:image/webp;base64,' + encoded.toString('base64'), width, height, span }
  } catch {
    return
  }
}
