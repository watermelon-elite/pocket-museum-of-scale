import type { Piece } from './types.ts'

// Display frames for the six inaugural exhibits. Each SVG viewport is fitted
// independently, in the original photograph's own coordinates. The inspection
// view always shows the complete, unmasked museum image.
type Frame = [number, number, string, string]
const frames: Record<number, Frame> = {
  560634: [500, 625, '174 126 174 389',
    'M185 500 L186 481 Q185 477 191 471 Q191 452 205 442 C215 417 217 378 223 346 C224 327 215 313 226 277 L234 238 Q227 233 229 226 Q217 218 228 192 Q222 179 232 169 L227 147 Q224 120 262 153 L277 154 Q281 131 296 140 Q306 144 306 163 Q318 187 314 214 Q336 230 311 269 C308 298 328 313 331 355 Q348 411 330 449 L326 463 Q345 475 331 494 Q264 516 185 500Z'],
  544227: [468,625, '39 187 393 282',
    'M76 389 C75 348 63 322 59 306 Q50 267 90 232 C153 182 207 201 266 230 Q324 217 353 239 L366 238 L372 253 Q395 273 379 281 Q379 322 405 348 Q423 366 393 381 Q372 397 323 394 Q304 392 304 372 Q304 355 289 362 Q286 402 276 418 Q303 445 272 445 L245 444 Q231 439 231 390 Q227 368 222 403 L220 432 Q244 455 203 455 Q173 457 174 448 L168 413 Q137 413 135 407 L134 371 L120 366 Q120 389 127 409 Q133 420 96 419 Q72 417 72 410 Z'],
  570708: [499,624,'115 81 290 383',
    'M124 455 L126 418 L144 415 Q144 403 158 394 C222 353 231 275 290 228 L314 195 L307 100 Q309 84 320 97 Q334 81 346 99 L346 120 Q371 137 372 159 L380 172 Q394 185 379 181 Q372 192 373 204 Q393 230 375 228 L361 256 Q358 301 339 318 Q318 401 328 404 L393 418 L394 455Z M191 416 C198 404 259 354 276 354 L284 380 Q288 386 303 386 L302 406 Q238 418 191 416Z'],
  59214: [599,399,'166 90 281 231',
    'M268 307 L267 295 Q236 301 205 294 L203 287 C165 251 182 194 182 165 Q180 139 201 118 Q220 84 250 116 L272 151 C327 143 356 165 395 189 C442 231 441 274 425 298 Q422 303 415 297 Q396 310 364 301 L350 307 Q321 297 304 308 Q267 315 268 307Z'],
  570747: [600,450,'145 57 277 281',
    'M156 290 Q151 282 169 275 L214 251 C248 205 257 148 321 100 Q345 60 385 67 Q422 70 403 119 Q438 163 369 210 L340 262 Q331 289 332 311 L342 306 L348 311 Q370 300 366 314 L337 322 Q268 338 278 313 L286 313 L287 258 L276 254 L277 244 Q255 251 232 287 Q223 295 156 290Z M300 316 L315 312 L320 259 L308 258Z'],
  312487: [600,569,'26 33 549 520',
    'M176 205 L207 182 L214 120 Q182 89 232 58 Q232 47 249 47 Q300 37 334 56 Q359 51 359 74 L357 180 L376 199 Q397 180 410 186 L502 207 Q529 214 460 256 L549 238 Q594 242 459 289 Q470 328 417 379 L417 402 Q438 459 426 496 Q436 545 379 543 Q330 535 349 504 Q344 424 328 425 L242 423 Q229 460 178 441 Q150 434 181 401 Q104 355 111 274 Q112 260 96 250 C22 216 25 172 91 168 Q118 166 144 187 L146 197Z'],
}

export const esc = (text: string) => text.replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]!))

export function museum(piece: Piece) {
  return piece.source.startsWith('https://www.clevelandart.org/') ? 'Cleveland Museum of Art' : 'The Met'
}

export function photo(piece: Piece, full = false) {
  const frame = frames[piece.id]
  const src = esc(piece.image)
  const alt = esc(piece.title + ', ' + piece.clue)
  const fallback = `<span class="no-image" hidden>Photo unavailable<br>${esc(piece.clue)}</span>`
  if (frame && !full) {
    const [w, h, box, outline] = frame
    return `<span class="photo plate plate-${piece.id}">
      <svg viewBox="${box}" role="img" aria-label="${alt}">
        <defs><clipPath id="edge-${piece.id}"><path clip-rule="evenodd" d="${outline}"/></clipPath></defs>
        <image href="${src}" width="${w}" height="${h}" clip-path="url(#edge-${piece.id})"/>
      </svg>${fallback}</span>`
  }
  return `<span class="photo ${full ? 'full-photo' : 'photograph'}">
    <img referrerpolicy="no-referrer" src="${src}" alt="${alt}" />${fallback}</span>`
}
