export type AxisLock = 'x' | 'y' | 'z' | null

export function parseTypedNumber(text: string): number | null {
  if (!text || text === '-' || text === '.' || text === '-.') return null
  const value = Number(text)
  return Number.isFinite(value) ? value : null
}

export function appendTypedChar(current: string, key: string) {
  if (key === 'Backspace') return current.slice(0, -1)
  if (key === '-' && current.length === 0) return '-'
  if (key === '.' && !current.includes('.')) return `${current}.`
  if (/^[0-9]$/.test(key)) return `${current}${key}`
  return current
}

export function snapAngle(degrees: number, step: number | null) {
  if (step == null || step <= 0) return degrees
  return Math.round(degrees / step) * step
}

export function rotateDelta(startAngle: number, currentAngle: number) {
  let delta = currentAngle - startAngle
  while (delta > Math.PI) delta -= Math.PI * 2
  while (delta < -Math.PI) delta += Math.PI * 2
  return (delta * 180) / Math.PI
}

export function pointerAngle(pivot: { x: number; y: number }, pointer: { x: number; y: number }) {
  return Math.atan2(pointer.y - pivot.y, pointer.x - pivot.x)
}

export function lockedRotation(degrees: number, lock: AxisLock): { x: number; y: number; z: number } {
  return {
    x: lock === 'x' || lock == null ? degrees : 0,
    y: lock === 'y' || lock == null ? degrees : 0,
    z: lock === 'z' || lock == null ? degrees : 0,
  }
}

export function lockedTranslation(delta: { x: number; y: number; z: number }, lock: AxisLock) {
  if (!lock) return delta
  return {
    x: lock === 'x' ? delta.x : 0,
    y: lock === 'y' ? delta.y : 0,
    z: lock === 'z' ? delta.z : 0,
  }
}
