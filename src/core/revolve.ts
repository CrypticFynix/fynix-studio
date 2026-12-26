import { meshEdges } from './mesh.ts'
import type { EditableMesh, Vec3 } from './types.ts'

export type RevolveAxis = {
  origin: Vec3
  direction: Vec3
}

export type RevolveOptions = {
  angle?: number
  steps?: number
  capEnds?: boolean
  flipNormals?: boolean
  mergeAxis?: boolean
}

const EPS = 1e-6

function sub(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z }
}

function add(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z }
}

function scale(a: Vec3, s: number): Vec3 {
  return { x: a.x * s, y: a.y * s, z: a.z * s }
}

function dot(a: Vec3, b: Vec3) {
  return a.x * b.x + a.y * b.y + a.z * b.z
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return { x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x }
}

function length(a: Vec3) {
  return Math.hypot(a.x, a.y, a.z)
}

function normalize(a: Vec3): Vec3 {
  const len = length(a) || 1
  return scale(a, 1 / len)
}

export function axisFromPoints(a: Vec3, b: Vec3): RevolveAxis {
  return { origin: { ...a }, direction: normalize(sub(b, a)) }
}

export function axisFromName(name: 'x' | 'y' | 'z', origin: Vec3 = { x: 0, y: 0, z: 0 }): RevolveAxis {
  if (name === 'x') return { origin, direction: { x: 1, y: 0, z: 0 } }
  if (name === 'z') return { origin, direction: { x: 0, y: 0, z: 1 } }
  return { origin, direction: { x: 0, y: 1, z: 0 } }
}

function rotateAround(point: Vec3, axis: RevolveAxis, radians: number): Vec3 {
  const k = normalize(axis.direction)
  const v = sub(point, axis.origin)
  const cos = Math.cos(radians)
  const sin = Math.sin(radians)
  const term1 = scale(v, cos)
  const term2 = scale(cross(k, v), sin)
  const term3 = scale(k, dot(k, v) * (1 - cos))
  return add(axis.origin, add(term1, add(term2, term3)))
}

function distanceToAxis(point: Vec3, axis: RevolveAxis) {
  const v = sub(point, axis.origin)
  const k = normalize(axis.direction)
  return length(cross(v, k))
}

function samePoint(a: Vec3, b: Vec3) {
  return length(sub(a, b)) < 1e-5
}

export function halfCircleProfile(radius: number, segments: number): Vec3[] {
  const count = Math.max(2, Math.round(segments))
  const points: Vec3[] = []
  for (let i = 0; i <= count; i += 1) {
    const t = i / count
    const phi = Math.PI * t
    points.push({
      x: Math.sin(phi) * radius,
      y: -Math.cos(phi) * radius,
      z: 0,
    })
  }
  return points
}

export function revolveProfile(profile: Vec3[], axis: RevolveAxis, options: RevolveOptions = {}): EditableMesh {
  if (profile.length < 2) throw new Error('A revolve profile needs at least two points.')
  const angle = Math.max(1, Math.min(360, options.angle ?? 360))
  const steps = Math.max(3, Math.round(options.steps ?? 32))
  const closed = angle >= 359.999
  const rings = closed ? steps : steps + 1
  const mergeAxis = options.mergeAxis !== false
  const sweep = (angle * Math.PI) / 180

  const positions: Vec3[] = []
  const ringIndex: number[][] = []
  const axisVertex: Array<number | null> = profile.map(() => null)

  for (let p = 0; p < profile.length; p += 1) {
    const onAxis = mergeAxis && distanceToAxis(profile[p], axis) < 1e-5
    if (onAxis) {
      const existing = positions.findIndex((point) => samePoint(point, profile[p]))
      const index = existing >= 0 ? existing : positions.length
      if (existing < 0) positions.push({ ...profile[p] })
      axisVertex[p] = index
      ringIndex.push(Array.from({ length: rings }, () => index))
      continue
    }
    const ring: number[] = []
    for (let s = 0; s < rings; s += 1) {
      const t = closed ? s / steps : s / steps
      ring.push(positions.length)
      positions.push(rotateAround(profile[p], axis, sweep * t))
    }
    ringIndex.push(ring)
  }

  const faces: number[][] = []
  const pushFace = (face: number[]) => {
    const unique = face.filter((index, i) => face.indexOf(index) === i)
    if (unique.length >= 3) faces.push(options.flipNormals ? [...unique].reverse() : unique)
  }

  for (let p = 0; p < profile.length - 1; p += 1) {
    for (let s = 0; s < steps; s += 1) {
      const next = closed ? (s + 1) % rings : s + 1
      const a = ringIndex[p][s]
      const b = ringIndex[p][next]
      const c = ringIndex[p + 1][next]
      const d = ringIndex[p + 1][s]
      if (a === d && b === c) continue
      if (a === d) pushFace([a, b, c])
      else if (b === c) pushFace([a, b, d])
      else pushFace([a, b, c, d])
    }
  }

  const capEnds = options.capEnds !== false && !closed
  if (capEnds) {
    const start = profile.map((_, p) => ringIndex[p][0])
    const end = profile.map((_, p) => ringIndex[p][rings - 1])
    pushFace([...start].reverse())
    pushFace(end)
  }

  return { positions, faces, edited: true }
}

export function profileFromEdgeChain(mesh: EditableMesh, edgeIndices: number[]): Vec3[] {
  const edges = meshEdges(mesh)
  const chosen = edgeIndices.map((index) => edges[index]).filter(Boolean)
  if (chosen.length === 0) return []
  const unused = new Set(chosen.map((edge) => edge.index))
  const start = chosen[0]
  unused.delete(start.index)
  const points = [mesh.positions[start.a], mesh.positions[start.b]]
  let head = start.a
  let tail = start.b
  let grew = true
  while (grew && unused.size > 0) {
    grew = false
    for (const edge of chosen) {
      if (!unused.has(edge.index)) continue
      if (edge.a === tail) {
        points.push(mesh.positions[edge.b])
        tail = edge.b
        unused.delete(edge.index)
        grew = true
      } else if (edge.b === tail) {
        points.push(mesh.positions[edge.a])
        tail = edge.a
        unused.delete(edge.index)
        grew = true
      } else if (edge.a === head) {
        points.unshift(mesh.positions[edge.b])
        head = edge.b
        unused.delete(edge.index)
        grew = true
      } else if (edge.b === head) {
        points.unshift(mesh.positions[edge.a])
        head = edge.a
        unused.delete(edge.index)
        grew = true
      }
    }
  }
  return points.map((point) => ({ ...point }))
}

export function expectedSphereVertexCount(profilePoints: number, steps: number, mergeAxis = true) {
  if (!mergeAxis) return profilePoints * steps
  return 2 + Math.max(0, profilePoints - 2) * steps
}

void EPS
