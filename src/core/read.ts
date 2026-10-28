import { fail } from './errors.ts'
import type { Vec3 } from './types.ts'

export function asRecord(value: unknown, label = 'Arguments'): Record<string, unknown> {
  if (value == null) return {}
  if (typeof value !== 'object' || Array.isArray(value)) fail(`${label} must be an object.`)
  return value as Record<string, unknown>
}

export function readString(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim()) fail(`${label} must be a non-empty string.`)
  return value.trim()
}

export function readOptionalString(value: unknown, label: string): string | undefined {
  if (value == null) return undefined
  return readString(value, label)
}

export function readNumber(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) fail(`${label} must be a finite number.`)
  return value
}

export function readOptionalNumber(value: unknown, label: string): number | undefined {
  if (value == null) return undefined
  return readNumber(value, label)
}

export function readBoolean(value: unknown, label: string): boolean {
  if (typeof value !== 'boolean') fail(`${label} must be true or false.`)
  return value
}

export function readOptionalBoolean(value: unknown, label: string): boolean | undefined {
  if (value == null) return undefined
  return readBoolean(value, label)
}

export function readStringList(value: unknown, label: string): string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string' || !item.trim())) {
    fail(`${label} must be an array of ids.`)
  }
  return value.map((item) => item.trim())
}

export function isVec3(value: unknown): value is Vec3 {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const vec = value as Vec3
  return [vec.x, vec.y, vec.z].every((n) => typeof n === 'number' && Number.isFinite(n))
}

export function readVec3(value: unknown, label: string): Vec3 {
  if (!isVec3(value)) fail(`${label} must be an object with finite x, y, and z numbers.`)
  return { x: value.x, y: value.y, z: value.z }
}

export function readPartialVec(value: unknown, label: string): Partial<Vec3> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    fail(`${label} must be an object with x, y, and/or z.`)
  }
  const record = value as Record<string, unknown>
  const out: Partial<Vec3> = {}
  for (const key of ['x', 'y', 'z'] as const) {
    if (record[key] == null) continue
    out[key] = readNumber(record[key], `${label}.${key}`)
  }
  return out
}

export function mergeVec(base: Vec3, patch?: Partial<Vec3>): Vec3 {
  return {
    x: patch?.x ?? base.x,
    y: patch?.y ?? base.y,
    z: patch?.z ?? base.z,
  }
}

export function readIdList(args: Record<string, unknown>, fallback?: string[]): string[] {
  if (typeof args.id === 'string') return [args.id]
  if (Array.isArray(args.ids)) return readStringList(args.ids, 'ids')
  if (fallback) return fallback
  fail('Provide an id or ids.')
}
