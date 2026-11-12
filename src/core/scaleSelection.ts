import type { Vec3 } from './types.ts'

export type ScaleMode = 'uniform' | 'planar' | 'x' | 'y' | 'z'

export function scaleOffset(offset: Vec3, factor: number, mode: ScaleMode, normal: Vec3 | null): Vec3 {
  const safe = Math.min(50, Math.max(0.02, factor))
  if (mode === 'x') return { x: offset.x * safe, y: offset.y, z: offset.z }
  if (mode === 'y') return { x: offset.x, y: offset.y * safe, z: offset.z }
  if (mode === 'z') return { x: offset.x, y: offset.y, z: offset.z * safe }
  if (mode === 'planar' && normal) {
    const along = offset.x * normal.x + offset.y * normal.y + offset.z * normal.z
    return {
      x: normal.x * along + (offset.x - normal.x * along) * safe,
      y: normal.y * along + (offset.y - normal.y * along) * safe,
      z: normal.z * along + (offset.z - normal.z * along) * safe,
    }
  }
  return { x: offset.x * safe, y: offset.y * safe, z: offset.z * safe }
}

export function scalePoint(point: Vec3, pivot: Vec3, factor: number, mode: ScaleMode, normal: Vec3 | null): Vec3 {
  const offset = { x: point.x - pivot.x, y: point.y - pivot.y, z: point.z - pivot.z }
  const next = scaleOffset(offset, factor, mode, normal)
  return { x: pivot.x + next.x, y: pivot.y + next.y, z: pivot.z + next.z }
}

export function planarNormal(points: Vec3[], epsilon: number): Vec3 | null {
  if (points.length < 3) return null
  let x = 0
  let y = 0
  let z = 0
  for (let index = 0; index < points.length; index += 1) {
    const current = points[index]
    const next = points[(index + 1) % points.length]
    x += (current.y - next.y) * (current.z + next.z)
    y += (current.z - next.z) * (current.x + next.x)
    z += (current.x - next.x) * (current.y + next.y)
  }
  const length = Math.hypot(x, y, z)
  if (length < 1e-8) return null
  const normal = { x: x / length, y: y / length, z: z / length }
  const origin = points[0]
  const offset = normal.x * origin.x + normal.y * origin.y + normal.z * origin.z
  let span = 0
  for (const point of points) {
    span = Math.max(span, Math.hypot(point.x - origin.x, point.y - origin.y, point.z - origin.z))
    const distance = Math.abs(normal.x * point.x + normal.y * point.y + normal.z * point.z - offset)
    if (distance > Math.max(epsilon, span * 1e-4)) return null
  }
  return normal
}
