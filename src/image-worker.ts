// The worker holds one local model. Photo bytes, masks and canvases belong to
// one request and are released as soon as its result has been posted.
import { env, InferenceSession, Tensor } from 'onnxruntime-web/wasm'
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url'
import { eligible, measureForeground } from './geometry.ts'
import type { Cutout, Piece } from './types.ts'

const root = new URL('../', self.location.href).href
const side = 320
const plane = side * side
env.wasm.proxy = false
env.wasm.numThreads = 1
// Use the loader bundled with the ESM package. Only the WASM binary needs
// a URL override. This works below a GitHub Pages repository prefix as well.
env.wasm.wasmPaths = { wasm: new URL(wasmUrl, self.location.href).href }
let runtime: Promise<InferenceSession> | undefined
function model() {
  return runtime ??= InferenceSession.create(root + 'models/u2netp.onnx', {
    executionProviders: ['wasm'],
    graphOptimizationLevel: 'all',
  }).catch(error => {
    runtime = undefined
    throw error
  })
}

function canvas(width: number, height: number) {
  const context = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })
  if (!context) throw Error('Canvas unavailable')
  context.imageSmoothingEnabled = true
  context.imageSmoothingQuality = 'high'
  return context
}

function readRgb(context: OffscreenCanvasRenderingContext2D) {
  const { width, height } = context.canvas
  const rgba = context.getImageData(0, 0, width, height).data
  const rgb = new Uint8Array(width * height * 3)
  for (let i = 0, p = 0; i < rgba.length; i += 4) {
    rgb[p++] = rgba[i]
    rgb[p++] = rgba[i + 1]
    rgb[p++] = rgba[i + 2]
  }
  return rgb
}

async function predict(bitmap: ImageBitmap, width: number, height: number) {
  const inputImage = canvas(side, side)
  inputImage.drawImage(bitmap, 0, 0, side, side)
  const rgb = readRgb(inputImage)
  const session = await model()
  let peak = 1
  for (const value of rgb) peak = Math.max(peak, value)
  const input = new Float32Array(plane * 3)
  for (let i = 0; i < plane; i++) {
    input[i] = (rgb[i * 3] / peak - .485) / .229
    input[i + plane] = (rgb[i * 3 + 1] / peak - .456) / .224
    input[i + 2 * plane] = (rgb[i * 3 + 2] / peak - .406) / .225
  }
  const tensor = new Tensor('float32', input, [1, 3, side, side])
  const name = session.outputNames[0]
  const result = await session.run({ [session.inputNames[0]]: tensor }, [name])
  try {
    const values = result[name].data as Float32Array
    let lo = 1, hi = 0
    for (const value of values) {
      lo = Math.min(lo, value)
      hi = Math.max(hi, value)
    }
    if (hi - lo < .25) return
    const small = inputImage.createImageData(side, side)
    for (let i = 0; i < plane; i++) {
      small.data[i * 4] = Math.round((values[i] - lo) * 255 / (hi - lo))
      small.data[i * 4 + 3] = 255
    }
    inputImage.putImageData(small, 0, 0)
    const scaled = canvas(width, height)
    scaled.drawImage(inputImage.canvas, 0, 0, width, height)
    const pixels = scaled.getImageData(0, 0, width, height).data
    const mask = new Uint8Array(width * height)
    for (let i = 0; i < mask.length; i++) mask[i] = pixels[i * 4]
    return mask
  } finally {
    tensor.dispose()
    result[name].dispose()
  }
}

function asDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}

interface Job { piece: Piece; bytes: ArrayBuffer }

async function isolate({ piece, bytes }: Job): Promise<Cutout | undefined> {
  if (!eligible(piece, bytes.byteLength)) return
  const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }))
  try {
    if (bitmap.width * bitmap.height > 5_000_000) return
    const factor = Math.min(1, 560 / Math.max(bitmap.width, bitmap.height))
    const w = Math.round(bitmap.width * factor)
    const h = Math.round(bitmap.height * factor)
    if (Math.min(w, h) < 120) return
    const saliency = await predict(bitmap, w, h)
    if (!saliency) return
    const source = canvas(w, h)
    source.drawImage(bitmap, 0, 0, w, h)
    const cut = measureForeground(piece, w, h, readRgb(source), saliency)
    if (!cut) return
    const { width, height, span, pixels } = cut
    const output = canvas(width, height)
    output.putImageData(new ImageData(new Uint8ClampedArray(pixels.buffer), width, height), 0, 0)
    // Browsers without WebP encoders return PNG. Both preserve transparency.
    const blob = await output.canvas.convertToBlob({ type: 'image/webp', quality: .9 })
    return { src: await asDataUrl(blob), width, height, span }
  } finally {
    bitmap.close()
  }
}

let queue = Promise.resolve()
self.onmessage = ({ data }: MessageEvent<Job>) => {
  queue = queue.then(async () => {
    try {
      self.postMessage({ cutout: await isolate(data) })
    } catch {
      self.postMessage({ error: 'Object isolation unavailable' })
    }
  })
}
