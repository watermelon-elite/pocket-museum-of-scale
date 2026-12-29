import { totals } from './rules.ts'
import type { Stamp } from './passport.ts'

export function shareText(stamp: Stamp, url = window.location.origin + window.location.pathname): string {
  const square = (correct: boolean) => correct ? '🟩' : '⬜'
  const grid = stamp.legacy
    ? ['Object + gap', ...stamp.marks.map(({ object, gap }) => square(object) + square(gap))]
    : stamp.marks.map(({ points }, index) => 'Round ' + (index + 1) + ' · ' + points + '/100')
  return [
    'Pocket Museum #' + String(stamp.edition).padStart(3, '0') + ' · ' + stamp.theme,
    totals(stamp.marks).score + ' of ' + (stamp.legacy ? 10 : 500) + ' · ' + stamp.streak + '-day streak',
    ...grid,
    url,
  ].join('\n')
}

export async function shareResult(text: string): Promise<'shared' | 'cancelled' | 'fallback'> {
  if (!window.isSecureContext || !navigator.share) return 'fallback'
  try {
    await navigator.share({ text })
    return 'shared'
  } catch (error) {
    return error instanceof Error && error.name === 'AbortError' ? 'cancelled' : 'fallback'
  }
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}
