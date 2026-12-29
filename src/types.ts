// Image bounds and pixel span along the catalog axis, in a common pixel space.
export interface Cutout {
  src: string
  width: number
  height: number
  span: number
}

export interface Piece {
  id: number
  title: string
  clue: string
  fact: string
  axis: string
  mm: number
  image: string
  source: string
  theme: string
  dimensions?: Record<string, number>
  cutout?: Cutout
}

export interface Exhibition {
  edition: number
  date: string
  theme: string
  pairs: [Piece, Piece][]
}

export interface Today {
  edition: number
  date: string
  theme: string
  now: string
  closes: string
}

export interface Round extends Today {
  index: number
  pair: [Piece, Piece]
}
