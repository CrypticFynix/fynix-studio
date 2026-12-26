export type ClickSelectMode = 'replace' | 'add' | 'remove' | 'toggle'

export function clickSelectMode(event: { ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean }): ClickSelectMode {
  const ctrl = Boolean(event.ctrlKey || event.metaKey)
  if (ctrl && event.altKey) return 'remove'
  if (ctrl) return 'toggle'
  return 'replace'
}

export function marqueeSelectMode(event: { ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean }): ClickSelectMode {
  const ctrl = Boolean(event.ctrlKey || event.metaKey)
  if (ctrl && event.altKey) return 'remove'
  if (ctrl) return 'add'
  return 'replace'
}

export function selectThrough(event: { shiftKey?: boolean }) {
  return Boolean(event.shiftKey)
}
