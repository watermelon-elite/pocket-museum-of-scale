import { resolve } from 'node:path'
import sharp from 'sharp'

// U²-Net small, in the source model's RGB / channel-first input convention.
// Share weights between curations. Never keep a feed, result or photograph.
async function loadModel() {
  process.env.ORT_DISABLE_TELEMETRY = '1'
  const { InferenceSession, Tensor } = await import('onnxruntime-node')
  const session = await InferenceSession.create(resolve('models/u2netp.onnx'), {
    executionProviders: ['cpu'], intraOpNumThreads: 2, interOpNumThreads: 1,
  })
  return {session, Tensor}
}
let runtime: ReturnType<typeof loadModel> | undefined

export async function foreground(bytes: Buffer, width: number, height: number): Promise<Uint8Array> {
  const size = 320
  const plane = size * size
  const { session, Tensor } = await (runtime ??= loadModel())
  const rgb = await sharp(bytes, { limitInputPixels: 5_000_000 }).resize(size,size,{ fit:'fill' })
    .toColourspace('srgb').removeAlpha().raw().toBuffer()
  let peak = 1
  for (const byte of rgb) peak = Math.max(peak,byte)
  const input = new Float32Array(3 * plane)
  for (let i = 0; i < plane; i++) {
    input[i] = (rgb[i*3] / peak - .485) / .229
    input[i+plane] = (rgb[i*3+1] / peak - .456) / .224
    input[i+2*plane] = (rgb[i*3+2] / peak - .406) / .225
  }
  const output = session.outputNames[0]
  const pred = await session.run({[session.inputNames[0]]: new Tensor('float32', input, [1,3,size,size])}, [output])
  const values = pred[output].data as Float32Array
  let lo = 1, hi = 0
  for (const v of values) { lo = Math.min(lo,v); hi = Math.max(hi,v) }
  if (hi - lo < .25) return new Uint8Array(width * height)
  const mask = Buffer.alloc(plane)
  for (let i=0; i<plane; i++) mask[i] = Math.round((values[i]-lo)*255/(hi-lo))
  return sharp(mask, {raw:{width:size, height:size, channels:1}})
    .resize(width,height,{ fit:'fill' }).greyscale().raw().toBuffer()
}
