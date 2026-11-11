import type { AxisPlaneName, EditableMesh, Vec3 } from './types.ts'

export type { AxisPlaneName }

export type PlaneFrame = {
  origin: Vec3
  normal: Vec3
  u: Vec3
  v: Vec3
}

export type Uv = { u: number; v: number }

export function dot(a: Vec3, b: Vec3) {
  return a.x * b.x + a.y * b.y + a.z * b.z
}

export function add(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z }
}

export function sub(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z }
}

export function scaleVec(a: Vec3, scalar: number): Vec3 {
  return { x: a.x * scalar, y: a.y * scalar, z: a.z * scalar }
}

export function cross(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  }
}

export function normalize(a: Vec3): Vec3 {
  const length = Math.hypot(a.x, a.y, a.z) || 1
  return scaleVec(a, 1 / length)
}

/** Axis-aligned drawing plane passing through `origin`. XY holds Z constant, and the others match. */
export function axisPlaneFrame(plane: AxisPlaneName, origin: Vec3): PlaneFrame {
  if (plane === 'XY') return { origin: { ...origin }, normal: { x: 0, y: 0, z: 1 }, u: { x: 1, y: 0, z: 0 }, v: { x: 0, y: 1, z: 0 } }
  if (plane === 'XZ') return { origin: { ...origin }, normal: { x: 0, y: 1, z: 0 }, u: { x: 1, y: 0, z: 0 }, v: { x: 0, y: 0, z: -1 } }
  return { origin: { ...origin }, normal: { x: 1, y: 0, z: 0 }, u: { x: 0, y: 1, z: 0 }, v: { x: 0, y: 0, z: 1 } }
}

export function frameFromFace(mesh: EditableMesh, faceIndex: number): PlaneFrame | null {
  const face = mesh.faces[faceIndex]
  if (!face || face.length < 3) return null
  const origin = mesh.positions[face[0]]
  const normal = polygonNormal(face.map((index) => mesh.positions[index]))
  let tangent = sub(mesh.positions[face[1]], origin)
  if (Math.hypot(tangent.x, tangent.y, tangent.z) < 1e-8) {
    tangent = sub(mesh.positions[face[2]], origin)
  }
  const u = normalize(cross(cross(normal, tangent), normal))
  const v = normalize(cross(normal, u))
  return { origin: { ...origin }, normal, u, v }
}

export function projectUv(point: Vec3, frame: PlaneFrame): Uv {
  const delta = sub(point, frame.origin)
  return { u: dot(delta, frame.u), v: dot(delta, frame.v) }
}

export function placeUv(uv: Uv, frame: PlaneFrame): Vec3 {
  return add(frame.origin, add(scaleVec(frame.u, uv.u), scaleVec(frame.v, uv.v)))
}

/** Drop the component along the normal so the point lies on the plane. */
export function projectPointToPlane(point: Vec3, frame: PlaneFrame): Vec3 {
  return placeUv(projectUv(point, frame), frame)
}

export function rayHitPlane(origin: Vec3, direction: Vec3, frame: PlaneFrame): { uv: Uv; point: Vec3; t: number } | null {
  const denom = dot(direction, frame.normal)
  if (Math.abs(denom) < 1e-8) return null
  const t = dot(sub(frame.origin, origin), frame.normal) / denom
  if (!Number.isFinite(t)) return null
  const point = add(origin, scaleVec(direction, t))
  const uv = projectUv(point, frame)
  return { uv, point: placeUv(uv, frame), t }
}

export function cameraUpForNormal(normal: Vec3): Vec3 {
  if (Math.abs(normal.y) > 0.85) return { x: 0, y: 0, z: -1 }
  return { x: 0, y: 1, z: 0 }
}

function polygonNormal(loop: Vec3[]): Vec3 {
  let x = 0
  let y = 0
  let z = 0
  for (let i = 0; i < loop.length; i += 1) {
    const current = loop[i]
    const next = loop[(i + 1) % loop.length]
    x += (current.y - next.y) * (current.z + next.z)
    y += (current.z - next.z) * (current.x + next.x)
    z += (current.x - next.x) * (current.y + next.y)
  }
  return normalize({ x, y, z })
}
