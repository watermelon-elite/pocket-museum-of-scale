import { createHash } from 'node:crypto'
import sharp from 'sharp'
import { eligible, measureForeground } from '../src/geometry.ts'
import { validMask, type Mask } from '../src/mask.ts'
import type { Piece } from '../src/types.ts'
import { foreground } from './foreground.ts'

/** Return only crop geometry, a JPEG fingerprint and the opacity channel. */
export async function makeMask(piece: Piece, bytes: Buffer): Promise<Mask | undefined> {
  if (!eligible(piece, bytes.length) || bytes[0] !== 0xff || bytes[1] !== 0xd8) return
  try {
    const { data, info } = await sharp(bytes, { limitInputPixels: 5_000_000 })
      .resize(560, 560, { fit: 'inside', withoutEnlargement: true })
      .toColourspace('srgb').removeAlpha().raw().toBuffer({ resolveWithObject: true })
    if (Math.min(info.width, info.height) < 120) return
    const saliency = await foreground(bytes, info.width, info.height)
    const cut = measureForeground(piece, info.width, info.height, data, saliency)
    if (!cut) return
    const { left, top, width, height, span } = cut

    // Construct a new two-channel raster. All luminance samples are constant,
    // including under fully transparent pixels. No original color or metadata
    // can be recovered from the PNG.
    const opacity = Buffer.alloc(width * height * 2, 255)
    for (let i = 0; i < width * height; i++) opacity[2 * i + 1] = cut.pixels[4 * i + 3]
    const png = await sharp(opacity, { raw: { width, height, channels: 2 } })
      .toColourspace('b-w').png({ compressionLevel: 9 }).toBuffer()
    const mask: Mask = {
      id: piece.id, imageWidth: info.width, imageHeight: info.height,
      left, top, width, height, span,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      alpha: png.toString('base64'),
    }
    return validMask(mask, piece) ? mask : undefined
  } catch {
    return
  }
}
