import sharp from 'sharp'
import type { Cutout, Piece } from '../src/types.ts'
import { foreground } from './foreground.ts'

type Box = { x: number; y: number; width: number; height: number }
type Component = Box & { pixels: number; confidence: number; mask: Uint8Array }

// Ignore specks, but reject frames with multiple substantial subjects. Eight
// neighbors preserve diagonals without joining adjacent unrelated subjects.
function subject(saliency: Uint8Array, width: number, height: number): Component | undefined {
  const labels = new Int32Array(saliency.length)
  const stack = new Int32Array(saliency.length)
  const offsets = [-width - 1, -width, -width + 1, -1, 1, width - 1, width, width + 1]
  let component = 0, winner = 0, second = 0
  let best: Omit<Component, 'mask'> | undefined
  for (let first = 0; first < saliency.length; first++) {
    if (saliency[first] < 129 || labels[first]) continue
    component++
    let end = 1
    stack[0] = first
    labels[first] = component
    let left = width, right = 0, top = height, bottom = 0, strength = 0
    for (let cursor = 0; cursor < end; cursor++) {
      const index = stack[cursor]
      const x = index % width
      const y = (index / width) | 0
      left = Math.min(left, x)
      top = Math.min(top, y)
      right = Math.max(right, x)
      bottom = Math.max(bottom, y)
      strength += saliency[index]
      if (!x || !y || x === width - 1 || y === height - 1) continue
      for (let k = 0; k < 8; k++) {
        const next = index + offsets[k]
        if (saliency[next] < 129 || labels[next]) continue
        labels[next] = component
        stack[end++] = next
      }
    }
    if (end <= (best?.pixels ?? 0)) {
      second = Math.max(second, end)
      continue
    }
    second = best?.pixels ?? 0
    winner = component
    best = {
      x: left, y: top, width: right - left + 1, height: bottom - top + 1,
      pixels: end, confidence: strength / (end * 255),
    }
  }
  if (!best || second > best.pixels * .08 || best.confidence < .88 ||
      best.x < 3 || best.y < 3 || best.x + best.width > width - 3 || best.y + best.height > height - 3 ||
      best.width < 22 || best.height < 22 || best.pixels < width * height * .025 ||
      best.pixels < best.width * best.height * .23) return
  const mask = new Uint8Array(labels.length)
  for (let i = 0; i < mask.length; i++) mask[i] = Number(labels[i] === winner)
  return { ...best, mask }
}

// The catalog specifies an axis in millimeters. Compare projected aspect
// against independently reported measurements before assigning that span.
// A single photograph cannot establish camera pose or supply a hidden depth.
export function axisSpan(piece: Piece, width: number, height: number): number | undefined {
  const { axis, mm, dimensions: dims = {} } = piece
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return
  if (!Number.isFinite(mm) || mm <= 0 || (dims[axis] != null && dims[axis] !== mm)) return
  if (Object.values(dims).some(n => !Number.isFinite(n) || n <= 0 || n > mm)) return
  const aspect = width / height
  if (axis === 'Diameter') {
    // A circular rim viewed at an elevation projects to an ellipse. Only
    // accept a broad horizontal view, never a foreshortened upright disk.
    if (aspect < .90) return
    if (dims.Height && height / width < .80 * dims.Height / mm) return
    return width
  }
  if (axis === 'Height') {
    if (aspect > 1.13) return
    const across = dims.Width || dims.Diameter || dims.Length
    if (across) {
      const expected = across / mm
      // A tall object with a wide base is particularly susceptible to a
      // top-down view that lengthens the projected silhouette.
      const minimum = expected > .8 ? .84 : .78
      if (aspect < expected * minimum || aspect > expected * 1.30) return
    }
    return height
  }
  if (axis === 'Width') {
    if (aspect < .9) return
    const vertical = dims.Height || dims.Length
    if (vertical && Math.abs(height / width - vertical / mm) > .14) return
    return width
  }
  if (axis === 'Length') {
    const span = Math.max(width, height)
    const other = Math.min(width, height)
    const cross = Math.max(dims.Width || 0, dims.Height || 0, dims.Diameter || 0)
    if (cross && Math.abs(other / span - cross / mm) > .16) return
    if (!cross && span / other < 1.45) return
    return span
  }
}

// Measure the principal direction of a slender shape. A diagonal photograph
// of a blade or flute cannot be scaled from its bounding rectangle alone.
function tilted(box: Component, stride: number) {
  let xx = 0, xy = 0, yy = 0, sx = 0, sy = 0
  for (let y = 0; y < box.height; y++) {
    const row = (box.y + y) * stride + box.x
    for (let x = 0; x < box.width; x++) {
      if (!box.mask[row + x]) continue
      sx += x
      sy += y
      xx += x * x
      xy += x * y
      yy += y * y
    }
  }
  xx -= sx * sx / box.pixels
  xy -= sx * sy / box.pixels
  yy -= sy * sy / box.pixels
  const anisotropy = Math.hypot(xx - yy, 2 * xy) / (xx + yy)
  return anisotropy > .50 && Math.abs(xy) > .25 * Math.abs(xx - yy)
}

// A mounted figurine can include its plinth in the saliency map. Reject a
// narrow support or a near-rectangular base with an abrupt wider shoulder.
function pedestal(box: Component, stride: number) {
  if (box.height < box.width || box.height < 64) return false
  const widths = new Int32Array(box.height)
  for (let y = 0; y < box.height; y++) {
    const row = (box.y + y) * stride + box.x
    // Use the exterior contour. A hole ending inside a pendant is not a
    // sudden change in the silhouette.
    let left = 0, right = box.width - 1
    while (left < box.width && !box.mask[row + left]) left++
    while (right >= left && !box.mask[row + right]) right--
    widths[y] = right - left + 1
  }
  // A narrow, straight pin descending from a broad sculpture. Require a
  // sustained run to avoid treating a point or tapered foot as a stand.
  const foot = widths[box.height - 4]
  if (foot > 0 && foot < .12 * box.width) {
    let straight = 0
    for (let y = box.height - 4; y > box.height * .77; y--) {
      if (Math.abs(widths[y] - foot) > Math.max(2, foot * .25)) break
      straight++
    }
    if (straight >= Math.max(7, .055 * box.height)) return true
  }
  for (let y = Math.floor(.73 * box.height); y < box.height - 5; y++) {
    const before = widths[y - 3]
    const after = widths[y + 2]
    if (before < box.width * .09 && after > box.width * .48) return true
    if (after > before + box.width * .26 && after > box.width * .53 &&
        Math.abs(widths[box.height - 4] - after) < .1 * box.width) return true
  }
  return false
}

// Use the local image edge as a guide only within a thin band of the neural
// boundary. This keeps fine textures inside the object opaque. Estimate the
// foreground color from nearby interior pixels to avoid a bright matte halo.
function matte(box: Component, stride: number, rgb: Buffer, saliency: Uint8Array) {
  const out = Buffer.alloc(box.width * box.height * 4)
  const offsets = [-1, 1, -stride, stride]
  let perimeter = 0, clear = 0
  for (let y = 0; y < box.height; y++) {
    const row = (box.y + y) * stride + box.x
    for (let x = 0; x < box.width; x++) {
      const i = row + x, target = (y * box.width + x) * 4
      const inside = box.mask[i]
      let edge = false
      for (let k = 0; k < 4; k++) if (box.mask[i + offsets[k]] !== inside) edge = true
      if (!inside && !edge) continue
      let alpha = inside, color = i
      if (edge) {
        let fg = 0, bg = 0
        for (let k = 0; k < 4; k++) {
          const j = i + offsets[k] * 3
          if (box.mask[j]) fg = j
          else bg = j
        }
        if (fg && bg) {
          let dot = 0, power = 0
          for (let c = 0; c < 3; c++) {
            const d = rgb[fg * 3 + c] - rgb[bg * 3 + c]
            power += d * d
            dot += (rgb[i * 3 + c] - rgb[bg * 3 + c]) * d
          }
          if (power > 1200) {
            const mix = Math.max(0, Math.min(1, dot / power))
            alpha = .3 * saliency[i] / 255 + .7 * mix
            if (alpha < .80) color = fg
            clear++
          } else alpha = saliency[i] / 255
        }
        perimeter++
      }
      for (let c = 0; c < 3; c++) out[target + c] = rgb[color * 3 + c]
      out[target + 3] = Math.round(alpha * 255)
    }
  }
  return clear > .47 * perimeter ? out : undefined
}

// Visual review supplements the generic gates. Never silently replace a
// catalog measurement with an estimate for these ambiguous photographs.
const excluded = new Set([
  3164,                         // measurement label
  570747, 547804, 41461,        // display plinth, pin, or stand
  53622, 670962,                // detached lid or steep perspective
  505643, 501317, 504212,       // foreshortened axis
  23060, 200627, 50209,         // openwork, fine wire, or inner ring diameter
])

/** Pure geometry and matting stage, independently testable with known silhouettes. */
export function measureForeground(
  piece: Piece, imageWidth: number, imageHeight: number, data: Buffer, saliency: Uint8Array,
) {
  if (saliency.length !== imageWidth * imageHeight || data.length !== saliency.length * 3) return
  const box = subject(saliency, imageWidth, imageHeight)
  if (!box) return
  const { width, height } = box
  const span = axisSpan(piece, width, height)
  if (!span || tilted(box, imageWidth) || pedestal(box, imageWidth)) return
  const pixels = matte(box, imageWidth, data, saliency)
  if (pixels) return { width, height, span, pixels }
}

export async function isolate(piece: Piece, bytes: Buffer): Promise<Cutout | undefined> {
  if (excluded.has(piece.id)) return
  if (piece.cutout) return piece.cutout
  if (!['Height', 'Length', 'Width', 'Diameter'].includes(piece.axis) ||
      /\b(pair|set|group|fragments?|stand|mount|frame|pedestal|ring stone|intaglio)\b/i.test(piece.title) ||
      bytes.length > 4_000_000) return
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
