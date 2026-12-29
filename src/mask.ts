import { axisSpan, eligible } from './geometry.ts'
import type { Cutout, Piece } from './types.ts'

/** Temporary calibration for a specific museum JPEG. Never contains RGB samples. */
export interface Mask {
  id: number
  imageWidth: number
  imageHeight: number
  left: number
  top: number
  width: number
  height: number
  span: number
  sha256: string
  alpha: string
}

const numbers = ['id', 'imageWidth', 'imageHeight', 'left', 'top', 'width', 'height', 'span'] as const
const fields = [...numbers, 'sha256', 'alpha'] as const

// Only accept the publisher's grayscale + alpha PNGs. Reject embedded
// metadata, unexpected chunks or trailing bytes before decoding the mask.
function alphaPng({ alpha, width, height }: Mask): boolean {
  if (typeof alpha !== 'string' || alpha.length < 60 || alpha.length > 32_768 ||
      alpha.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(alpha)) return false
  const bytes = Uint8Array.from(atob(alpha), c => c.charCodeAt(0))
  const header = new DataView(bytes.buffer)
  if (header.getUint32(0) !== 0x89504e47 || header.getUint32(4) !== 0x0d0a1a0a ||
      header.getUint32(8) !== 13 || header.getUint32(12) !== 0x49484452 ||
      header.getUint32(16) !== width || header.getUint32(20) !== height ||
      bytes[24] !== 8 || bytes[25] !== 4) return false
  let hasPixels = false
  for (let offset = 33; offset + 12 <= bytes.length;) {
    const size = header.getUint32(offset)
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8))
    offset += size + 12
    if (type === 'IEND') return hasPixels && size === 0 && offset === bytes.length
    if (type === 'IDAT') hasPixels = true
    else if (type !== 'pHYs' || size !== 9) return false
  }
  return false
}

export function validMask(value: unknown, piece: Piece): value is Mask {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).length !== fields.length || !fields.every(key => Object.hasOwn(value, key))) return false
  const mask = value as Mask
  const { id, imageWidth, imageHeight, left, top, width, height, span, sha256 } = mask
  return numbers.every(key => Number.isSafeInteger(mask[key])) && id === piece.id &&
    imageWidth >= 120 && imageHeight >= 120 && imageWidth <= 560 && imageHeight <= 560 &&
    left >= 3 && top >= 3 && width >= 22 && height >= 22 &&
    left + width <= imageWidth - 3 && top + height <= imageHeight - 3 &&
    span === axisSpan(piece, width, height) &&
    typeof sha256 === 'string' && /^[a-f0-9]{64}$/.test(sha256) && alphaPng(mask)
}

async function digest(bytes: ArrayBuffer) {
  const hash = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(hash), value => value.toString(16).padStart(2, '0')).join('')
}

function encode(canvas: HTMLCanvasElement): Promise<string | undefined> {
  return new Promise(resolve => {
    canvas.toBlob(blob => {
      if (!blob || !['image/webp', 'image/png'].includes(blob.type)) return resolve(undefined)
      const reader = new FileReader()
      reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : undefined)
      reader.readAsDataURL(blob)
    }, 'image/webp', .9)
  })
}

// Draw directly into the cropped frame. The mask's only role is to multiply
// the JPEG's opacity. A mismatch leaves the original buffer available to the
// caller for a full worker pass on the current photograph.
export async function applyMask(piece: Piece, bytes: ArrayBuffer, mask: Mask): Promise<Cutout | undefined> {
  let original: ImageBitmap | undefined
  let opacity: ImageBitmap | undefined
  try {
    if (!eligible(piece, bytes.byteLength) || !validMask(mask, piece) ||
        await digest(bytes) !== mask.sha256) return
    const { width, height, span, imageWidth, imageHeight } = mask
    const png = Uint8Array.from(atob(mask.alpha), c => c.charCodeAt(0))
    opacity = await createImageBitmap(new Blob([png], { type: 'image/png' }))
    if (opacity.width !== width || opacity.height !== height) return
    original = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }))
    const factor = Math.min(1, 560 / Math.max(original.width, original.height))
    if (original.width * original.height > 5_000_000 ||
        Math.abs(original.width * factor - imageWidth) > 1 ||
        Math.abs(original.height * factor - imageHeight) > 1) return
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(original, -mask.left, -mask.top, imageWidth, imageHeight)
    ctx.globalCompositeOperation = 'destination-in'
    ctx.drawImage(opacity, 0, 0)
    const src = await encode(canvas)
    if (!src) return
    return { width, height, span, src }
  } catch {
    return
  } finally {
    opacity?.close()
    original?.close()
  }
}
