import type { Piece } from './types.ts'

export const esc = (text: string) => text.replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]!))

// The inspection dialog is the only place that loads the original photograph.
// The stage uses the in-memory cutout returned with the round.
export function photo(piece: Piece) {
  return `<span class="photo full-photo">
    <img referrerpolicy="no-referrer" src="${esc(piece.image)}" alt="${esc(piece.title + ', ' + piece.clue)}" />
    <span class="no-image" hidden>Photo unavailable<br>${esc(piece.clue)}</span>
  </span>`
}
