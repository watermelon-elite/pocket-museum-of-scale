import { totals } from './rules.ts'
import type { Result } from './progress.ts'

export function shareText(result: Result, url = window.location.origin + window.location.pathname): string {
  return [
    'Pocket Museum #' + String(result.edition).padStart(3, '0') + ' · ' + result.theme,
    totals(result.marks).score + ' of 500 · ' + result.streak + '-day streak',
    ...result.marks.map(({ points }, index) => 'Round ' + (index + 1) + ' · ' + points + '/100'),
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
