/**
 * Run with node --import tsx scripts/vision-check.ts.
 * Takes a reproducible random sample of the installed catalog. No image
 * files are created. Optional --review keeps the pairs in memory and serves
 * them on loopback until stopped, with no-store responses.
 */
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { curate, shuffle } from '../src/curate.ts'
import type { Piece } from '../src/types.ts'
import { MetClient, requestLanes } from '../server/met.ts'
import { isolate } from '../server/vision.ts'

const count = Number(process.env.SAMPLE_SIZE || 120)
const skip = Number(process.env.SAMPLE_SKIP || 0)
const seed = process.env.SAMPLE_SEED || 'pocket-museum-vision-1'
const catalog: Piece[] = JSON.parse(await readFile('catalog/pieces.json', 'utf8'))
if (!Number.isSafeInteger(count) || count < 1 || !Number.isSafeInteger(skip) || skip < 0 || count+skip > catalog.length) throw Error('Invalid sample size')

const sample = shuffle(catalog, seed).slice(skip, skip+count)
const valid: Piece[] = []
const review = process.argv.includes('--review')
const lanes = requestLanes()
const byAxis: Record<string, { accepted: number; evaluated: number }> = {}
const times: number[] = []
const pairs: string[] = []
let accepted = 0
let downloaded = 0

// Each portion shares the publisher's normal image quota and redirect policy.
for (let start = 0; start < count; start += 24) {
  const client = new MetClient(new AbortController().signal, lanes)
  const section = sample.slice(start, start + 24)
  const photos = section.map(piece => client.photo(piece.image).then(bytes => ({bytes}), error => ({error})))
  for (const [index, pending] of photos.entries()) {
    const resultPhoto = await pending
    if ('error' in resultPhoto) throw resultPhoto.error
    const photo = resultPhoto.bytes
    if (!photo) continue
    const piece = section[index]
    downloaded++
    const row = byAxis[piece.axis] ??= { accepted: 0, evaluated: 0 }
    row.evaluated++
    const before = performance.now()
    const result = await isolate(piece, photo)
    times.push(performance.now() - before)
    if (!result) continue
    row.accepted++
    accepted++
    valid.push(piece)
    if (review) pairs.push(
      '<article><b>#' + (start + index + 1) + ' · ' + piece.axis + ' · ' + piece.mm + ' mm</b>' +
      '<img src="data:image/jpeg;base64,' + photo.toString('base64') + '">' +
      '<img src="' + result.src + '"></article>'
    )
  }
}

// Resample the observed pool without replacement within each simulated draw.
// No extra photographs are requested. Include five-round pairing constraints.
function yieldAt(size: number) {
  if (size > count) return
  const acceptedIDs = new Set(valid.map(piece=>piece.id))
  let enough = 0, playable = 0
  for (let i=0; i<1000; i++) {
    const attempt = seed + '/draw/' + i
    const batch = shuffle(sample, attempt).slice(0,size).filter(piece=>acceptedIDs.has(piece.id))
    if (batch.length < 6) continue
    enough++
    try {
      curate(batch,attempt)
      playable++
    } catch (error) {
      if (!(error instanceof RangeError)) throw error
    }
  }
  return {size, attempts:1000, enough, playable}
}

times.sort((a,b) => a-b)
console.log(JSON.stringify({
  seed, skip, requested: count, downloaded, accepted, byAxis,
  simulations: [6, 12, 18, 24].map(yieldAt).filter(Boolean),
  medianMs: Math.round(times[Math.floor(times.length * .5)] || 0),
  p95Ms: Math.round(times[Math.floor(times.length * .95)] || 0),
}, null, 2))

if (review) {
  const server = createServer((req, res) => {
    if (req.url !== '/') return res.writeHead(404).end()
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:",
    })
    res.end('<title>Scale review</title><style>body{font:16px system-ui}article{display:inline-block;margin:10px}b{display:block}img{background:#466d7d;width:240px;height:240px;object-fit:contain}</style>' + pairs.join(''))
  })
  server.listen(0, '127.0.0.1', () => {
    const address = server.address()
    if (address && typeof address !== 'string') console.log('Review at http://127.0.0.1:' + address.port)
  })
}
