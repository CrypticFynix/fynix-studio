import type { LogEntry } from '../core/types.ts'

export const ERROR_TOAST_MS = 3000

/** The latest failed command, unless a later successful command already superseded it. */
export function activeCommandError(log: LogEntry[]): LogEntry | null {
  for (let index = log.length - 1; index >= 0; index -= 1) {
    const entry = log[index]
    if (entry.command === 'undo' || entry.command === 'redo') continue
    if (entry.ok) return null
    return entry
  }
  return null
}

export function errorToastVisible(elapsedMs: number, dismissed: boolean) {
  if (dismissed) return false
  return elapsedMs < ERROR_TOAST_MS
}
