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
