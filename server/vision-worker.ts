import { parentPort } from 'node:worker_threads'
import type { Piece } from '../src/types.ts'
import { isolate } from './vision.ts'

// One job at a time. The parent owns the queue and aborts stale work before
// dispatch. No photographs leave this process or get written to disk.
parentPort!.on('message', async ({ piece, bytes }: { piece: Piece; bytes: Uint8Array }) => {
  const jpeg = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const cutout = await isolate(piece, jpeg)
  parentPort!.postMessage(cutout)
})
