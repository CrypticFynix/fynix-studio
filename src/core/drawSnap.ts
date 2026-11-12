import * as THREE from 'three'
import type { PlaneFrame, Uv } from './drawPlane.ts'
import { snapToLattice } from './gridLayout.ts'
import { projectUv } from './drawPlane.ts'
import { meshEdges } from './mesh.ts'
import { worldMatrix } from './spatial.ts'
import type { DrawTool, SceneState, Vec3 } from './types.ts'

/** Straight segments snap when they sit within this many degrees of a plane axis. */
export const AXIS_SNAP_DEGREES = 5
export const ACQUIRE_DWELL_MS = 180
export const MAX_ACQUIRED = 4
const PLANE_TOLERANCE = 0.03

export type RefKind = 'endpoint' | 'midpoint' | 'center'
export type DrawSnapKind = RefKind | 'guide' | 'intersection' | 'axis' | 'grid' | null

export type DrawRef = {
  id: string
  uv: Uv
  kind: RefKind
}

export type AcquireState = {
  points: DrawRef[]
  hoverId: string | null
  hoverSince: number
}

const STRAIGHT_TOOLS: DrawTool[] = ['line', 'rectangle', 'polygon', 'circle', 'arc']

export type GuideSegment = { from: Uv; to: Uv }

export function emptyAcquire(): AcquireState {
  return { points: [], hoverId: null, hoverSince: 0 }
}

export function snapStraightSegment(anchor: Uv, cursor: Uv, maxDegrees = AXIS_SNAP_DEGREES): { uv: Uv; axis: 'horizontal' | 'vertical' } | null {
  const du = cursor.u - anchor.u
  const dv = cursor.v - anchor.v
  if (du * du + dv * dv < 1e-10) return null
  const angle = Math.atan2(dv, du)
  const steps = Math.round(angle / (Math.PI / 2))
  const snapped = steps * (Math.PI / 2)
  const delta = Math.abs(wrapPi(angle - snapped))
  if (delta > (maxDegrees * Math.PI) / 180 + 1e-6) return null
  if (Math.abs(steps) % 2 === 0) return { uv: { u: cursor.u, v: anchor.v }, axis: 'horizontal' }
  return { uv: { u: anchor.u, v: cursor.v }, axis: 'vertical' }
}

export function snapTrackingGuides(
  cursor: Uv,
  acquired: Uv[],
  radius: number,
): { uv: Uv; kind: 'guide' | 'intersection' } | null {
  let bestU: { value: number; distance: number } | null = null
  let bestV: { value: number; distance: number } | null = null
  for (const point of acquired) {
    const du = Math.abs(cursor.u - point.u)
    const dv = Math.abs(cursor.v - point.v)
    if (du <= radius && (!bestU || du < bestU.distance)) bestU = { value: point.u, distance: du }
    if (dv <= radius && (!bestV || dv < bestV.distance)) bestV = { value: point.v, distance: dv }
  }
  if (bestU && bestV) return { uv: { u: bestU.value, v: bestV.value }, kind: 'intersection' }
  if (bestU) return { uv: { u: bestU.value, v: cursor.v }, kind: 'guide' }
  if (bestV) return { uv: { u: cursor.u, v: bestV.value }, kind: 'guide' }
  return null
}

export function snapReferencePoint(cursor: Uv, points: DrawRef[], radius: number): DrawRef | null {
  let best: DrawRef | null = null
  let bestDistance = radius
  for (const point of points) {
    const distance = Math.hypot(point.uv.u - cursor.u, point.uv.v - cursor.v)
    if (distance > bestDistance) continue
    best = point
    bestDistance = distance
  }
  return best
}

export function nextAcquire(state: AcquireState, hover: DrawRef | null, now: number, dwellMs = ACQUIRE_DWELL_MS): AcquireState {
  if (!hover) return state.hoverId == null ? state : { ...state, hoverId: null, hoverSince: now }
  if (hover.id !== state.hoverId) return { ...state, hoverId: hover.id, hoverSince: now }
  if (now - state.hoverSince < dwellMs) return state
  if (state.points.some((point) => point.id === hover.id)) return state
  const points = [...state.points, { ...hover, uv: { ...hover.uv } }]
  while (points.length > MAX_ACQUIRED) points.shift()
  return { ...state, points }
}

export function resolveDrawSnap(input: {
  cursor: Uv
  radius: number
  tool: DrawTool
  alt: boolean
  anchor: Uv | null
  refs: DrawRef[]
  acquired: Uv[]
  gridStep: number | null
  /** Lattice phase so snap lands on the same crossings as the visible grid. */
  gridPhase?: Uv | null
  closeTo: Uv | null
}): { uv: Uv; kind: DrawSnapKind; closeable: boolean; axis: 'horizontal' | 'vertical' | null; guides: GuideSegment[] } {
  const cursor = { ...input.cursor }
  if (input.alt) return { uv: cursor, kind: null, closeable: false, axis: null, guides: [] }
  if (input.closeTo && Math.hypot(input.closeTo.u - cursor.u, input.closeTo.v - cursor.v) <= input.radius) {
    return { uv: { ...input.closeTo }, kind: 'endpoint', closeable: true, axis: null, guides: [] }
  }
  const direct = snapReferencePoint(cursor, input.refs, input.radius)
  if (direct) return { uv: { ...direct.uv }, kind: direct.kind, closeable: false, axis: null, guides: [] }
  const grid = input.gridStep && input.gridStep > 0 ? input.gridStep : null
  const phase = input.gridPhase ?? { u: 0, v: 0 }
  if (input.anchor) {
    const aligned = alignToReferences(cursor, input.radius, input.anchor, input.tool, referencePoints(input.refs, input.acquired), grid, phase)
    if (aligned) return aligned
  } else {
    const guide = snapTrackingGuides(cursor, input.acquired, input.radius)
    if (guide) {
      const uv = guide.kind === 'intersection' ? guide.uv : snapFreeAxes(cursor, guide.uv, grid, phase)
      return { uv, kind: guide.kind, closeable: false, axis: null, guides: [] }
    }
  }
  if (grid) {
    return {
      uv: { u: snapToLattice(cursor.u, grid, phase.u), v: snapToLattice(cursor.v, grid, phase.v) },
      kind: 'grid',
      closeable: false,
      axis: null,
      guides: [],
    }
  }
  return { uv: cursor, kind: null, closeable: false, axis: null, guides: [] }
}

/** Keep an axis or element lock, and snap whichever coordinate is still free onto the grid. */
function snapFreeAxes(cursor: Uv, locked: Uv, grid: number | null, phase: Uv): Uv {
  const lockU = Math.abs(locked.u - cursor.u) > 1e-6
  const lockV = Math.abs(locked.v - cursor.v) > 1e-6
  if (!grid) return { ...locked }
  return {
    u: lockU ? locked.u : snapToLattice(cursor.u, grid, phase.u),
    v: lockV ? locked.v : snapToLattice(cursor.v, grid, phase.v),
  }
}

type AxisLock = { value: number; from: Uv; distance: number }

/** One dotted segment per active alignment. A horizontal guide can meet a vertical one. */
function alignToReferences(cursor: Uv, radius: number, anchor: Uv, tool: DrawTool, points: Uv[], grid: number | null, phase: Uv) {
  let lockU: AxisLock | null = null
  let lockV: AxisLock | null = null
  for (const point of points) {
    const du = Math.abs(cursor.u - point.u)
    const dv = Math.abs(cursor.v - point.v)
    if (du <= radius) lockU = nearerLock(lockU, { value: point.u, from: point, distance: du })
    if (dv <= radius) lockV = nearerLock(lockV, { value: point.v, from: point, distance: dv })
  }
  if (STRAIGHT_TOOLS.includes(tool)) {
    const axis = snapStraightSegment(anchor, cursor)
    if (axis?.axis === 'vertical') lockU = nearerLock(lockU, { value: anchor.u, from: anchor, distance: 0 })
    if (axis?.axis === 'horizontal') lockV = nearerLock(lockV, { value: anchor.v, from: anchor, distance: 0 })
  }
  if (lockV && !lockU) {
    const guided = { u: cursor.u, v: lockV.value }
    if (STRAIGHT_TOOLS.includes(tool)) {
      const axis = snapStraightSegment(anchor, guided)
      if (axis?.axis === 'vertical') lockU = nearerLock(lockU, { value: anchor.u, from: anchor, distance: 0 })
    }
    for (const point of points) {
      const distance = Math.abs(guided.u - point.u)
      if (distance <= radius) lockU = nearerLock(lockU, { value: point.u, from: point, distance })
    }
  }
  if (lockU && !lockV) {
    const guided = { u: lockU.value, v: cursor.v }
    if (STRAIGHT_TOOLS.includes(tool)) {
      const axis = snapStraightSegment(anchor, guided)
      if (axis?.axis === 'horizontal') lockV = nearerLock(lockV, { value: anchor.v, from: anchor, distance: 0 })
    }
    for (const point of points) {
      const distance = Math.abs(guided.v - point.v)
      if (distance <= radius) lockV = nearerLock(lockV, { value: point.v, from: point, distance })
    }
  }
  if (!lockU && !lockV) return null
  const uv = {
    u: lockU ? lockU.value : grid ? snapToLattice(cursor.u, grid, phase.u) : cursor.u,
    v: lockV ? lockV.value : grid ? snapToLattice(cursor.v, grid, phase.v) : cursor.v,
  }
  const guides = [lockU, lockV]
    .filter((lock): lock is AxisLock => lock != null)
    .filter((lock) => Math.hypot(lock.from.u - uv.u, lock.from.v - uv.v) > 1e-4)
    .map((lock) => ({ from: { ...lock.from }, to: { ...uv } }))
  const axis: 'horizontal' | 'vertical' | null = lockU && lockV ? null : lockU ? 'vertical' : 'horizontal'
  const fromAnchor = (lockU != null && lockU.from === anchor) || (lockV != null && lockV.from === anchor)
  const kind: DrawSnapKind = lockU && lockV ? 'intersection' : axis && fromAnchor ? 'axis' : 'guide'
  return { uv, kind, closeable: false, axis, guides }
}

function nearerLock(current: AxisLock | null, next: AxisLock) {
  if (!current || next.distance < current.distance) return next
  return current
}

function referencePoints(refs: DrawRef[], acquired: Uv[]) {
  const points = refs.map((ref) => ref.uv)
  for (const point of acquired) points.push(point)
  return points
}

/** Endpoints, midpoints, and circle or arc centers that lie on the drawing plane, plus the stroke. */
export function collectDrawReferences(scene: SceneState, frame: PlaneFrame, stroke: Uv[]): DrawRef[] {
  const refs: DrawRef[] = []
  const seen = new Set<string>()
  const add = (uv: Uv, kind: RefKind) => {
    const id = `${kind}:${uv.u.toFixed(4)}:${uv.v.toFixed(4)}`
    if (seen.has(id)) return
    seen.add(id)
    refs.push({ id, uv: { u: uv.u, v: uv.v }, kind })
  }
  for (const object of Object.values(scene.objects)) {
    if (!object.mesh || !object.visible) continue
    const matrix = worldMatrix(scene, object.id)
    const onPlane: Array<Uv | null> = object.mesh.positions.map((position) => {
      const world = new THREE.Vector3(position.x, position.y, position.z).applyMatrix4(matrix)
      return uvOnPlane({ x: world.x, y: world.y, z: world.z }, frame)
    })
    onPlane.forEach((uv) => {
      if (uv) add(uv, 'endpoint')
    })
    for (const edge of meshEdges(object.mesh)) {
      const a = onPlane[edge.a]
      const b = onPlane[edge.b]
      if (!a || !b) continue
      add({ u: (a.u + b.u) / 2, v: (a.v + b.v) / 2 }, 'midpoint')
    }
    object.mesh.faces.forEach((face) => {
      const loop = face.map((index) => onPlane[index]).filter((uv): uv is Uv => Boolean(uv))
      if (loop.length !== face.length) return
      const center = circleCenter(loop, 8)
      if (center) add(center, 'center')
    })
    for (const wire of object.mesh.wires ?? []) {
      const loop = wire.map((index) => onPlane[index]).filter((uv): uv is Uv => Boolean(uv))
      if (loop.length !== wire.length) continue
      const center = arcCenter(loop)
      if (center) add(center, 'center')
    }
  }
  stroke.forEach((uv, index) => {
    add(uv, 'endpoint')
    const next = stroke[index + 1]
    if (next) add({ u: (uv.u + next.u) / 2, v: (uv.v + next.v) / 2 }, 'midpoint')
  })
  return refs
}

function uvOnPlane(point: Vec3, frame: PlaneFrame): Uv | null {
  const dx = point.x - frame.origin.x
  const dy = point.y - frame.origin.y
  const dz = point.z - frame.origin.z
  const distance = Math.abs(dx * frame.normal.x + dy * frame.normal.y + dz * frame.normal.z)
  if (distance > PLANE_TOLERANCE) return null
  return projectUv(point, frame)
}

function circleCenter(points: Uv[], minimum: number): Uv | null {
  if (points.length < minimum) return null
  const center = centroid(points)
  const radii = points.map((point) => Math.hypot(point.u - center.u, point.v - center.v))
  const mean = radii.reduce((sum, radius) => sum + radius, 0) / radii.length
  if (mean < 1e-4) return null
  const deviation = Math.max(...radii.map((radius) => Math.abs(radius - mean)))
  if (deviation / mean > 0.04) return null
  return center
}

function arcCenter(points: Uv[]): Uv | null {
  if (points.length < 4) return null
  const start = points[0]
  const through = points[Math.floor(points.length / 2)]
  const end = points[points.length - 1]
  const circle = circleThrough(start, through, end)
  if (!circle || circle.radius < 1e-4) return null
  for (const point of points) {
    const radius = Math.hypot(point.u - circle.u, point.v - circle.v)
    if (Math.abs(radius - circle.radius) > circle.radius * 0.06) return null
  }
  return { u: circle.u, v: circle.v }
}

function circleThrough(a: Uv, b: Uv, c: Uv) {
  const d = 2 * (a.u * (b.v - c.v) + b.u * (c.v - a.v) + c.u * (a.v - b.v))
  if (Math.abs(d) < 1e-8) return null
  const a2 = a.u * a.u + a.v * a.v
  const b2 = b.u * b.u + b.v * b.v
  const c2 = c.u * c.u + c.v * c.v
  const u = (a2 * (b.v - c.v) + b2 * (c.v - a.v) + c2 * (a.v - b.v)) / d
  const v = (a2 * (c.u - b.u) + b2 * (a.u - c.u) + c2 * (b.u - a.u)) / d
  return { u, v, radius: Math.hypot(a.u - u, a.v - v) }
}

function centroid(points: Uv[]): Uv {
  const sum = points.reduce((acc, point) => ({ u: acc.u + point.u, v: acc.v + point.v }), { u: 0, v: 0 })
  return { u: sum.u / points.length, v: sum.v / points.length }
}

function wrapPi(angle: number) {
  let value = angle
  while (value > Math.PI) value -= Math.PI * 2
  while (value < -Math.PI) value += Math.PI * 2
  return value
}
