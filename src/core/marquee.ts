import * as THREE from 'three'
import { faceCenter, faceTriangleCorners, meshEdges } from './mesh.ts'
import { occlusionIndexFor, sampleVisibleIndexed, type OcclusionIndex } from './occlusion.ts'
import { worldMatrix } from './spatial.ts'
import type { EditableMesh, SceneState, SubElementKind, Vec3 } from './types.ts'

export type ScreenPoint = { x: number; y: number }
export type ScreenRect = { x0: number; y0: number; x1: number; y1: number }

export type ProjectFn = (point: Vec3) => ScreenPoint | null
export type VisibleFn = (point: Vec3, objectId: string, kind: SubElementKind | 'object', index: number) => boolean

export type MarqueeCamera = {
  origin: Vec3
  project: ProjectFn
  /** Optional clip-space projector that keeps points behind the near plane for clipping. */
  projectClip?: (point: Vec3) => { x: number; y: number; z: number; w: number } | null
}

export function normalizeRect(a: ScreenPoint, b: ScreenPoint): ScreenRect {
  return {
    x0: Math.min(a.x, b.x),
    y0: Math.min(a.y, b.y),
    x1: Math.max(a.x, b.x),
    y1: Math.max(a.y, b.y),
  }
}

export function pointInRect(point: ScreenPoint, rect: ScreenRect) {
  return point.x >= rect.x0 && point.x <= rect.x1 && point.y >= rect.y0 && point.y <= rect.y1
}

export function rectsOverlap(a: ScreenRect, b: ScreenRect) {
  return a.x0 <= b.x1 && a.x1 >= b.x0 && a.y0 <= b.y1 && a.y1 >= b.y0
}

export function worldPoint(scene: SceneState, objectId: string, point: Vec3): Vec3 {
  const world = new THREE.Vector3(point.x, point.y, point.z).applyMatrix4(worldMatrix(scene, objectId))
  return { x: world.x, y: world.y, z: world.z }
}

export function marqueeObjectIds(
  scene: SceneState,
  rect: ScreenRect,
  project: ProjectFn,
  visible: VisibleFn,
  through: boolean,
  camera?: MarqueeCamera,
): string[] {
  const ids: string[] = []
  const index = through ? null : occlusionIndexFor(scene)
  for (const object of Object.values(scene.objects)) {
    if (!object.visible) continue
    if (object.kind === 'image' && object.image) {
      if (imageHitsMarquee(scene, object.id, rect, project, visible, through, camera, index)) ids.push(object.id)
      continue
    }
    if (object.kind !== 'mesh' || !object.mesh) continue
    if (meshHitsMarquee(scene, object.id, object.mesh, rect, project, visible, through, camera, index)) ids.push(object.id)
  }
  return ids
}

export function marqueeSubElements(
  scene: SceneState,
  objectId: string,
  kind: SubElementKind,
  rect: ScreenRect,
  project: ProjectFn,
  visible: VisibleFn,
  through: boolean,
  camera?: MarqueeCamera,
): number[] {
  const object = scene.objects[objectId]
  const mesh = object?.mesh
  if (!mesh) return []
  const hits: number[] = []
  const index = through ? null : occlusionIndexFor(scene)
  if (kind === 'vertex') {
    mesh.positions.forEach((point, vertexIndex) => {
      const world = worldPoint(scene, objectId, point)
      const screen = projectPoint(world, project, camera)
      if (!screen || !pointInRect(screen, rect)) return
      if (!through && !sampleVisiblePoint(camera, index, world, objectId, visible, 'vertex', vertexIndex)) return
      hits.push(vertexIndex)
    })
    return hits
  }
  if (kind === 'edge') {
    meshEdges(mesh).forEach((edge) => {
      const a = worldPoint(scene, objectId, mesh.positions[edge.a])
      const b = worldPoint(scene, objectId, mesh.positions[edge.b])
      const samples = segmentSamplesInRect(a, b, rect, project, camera)
      if (samples.length === 0) return
      if (!through && !samples.some((point) => sampleVisiblePoint(camera, index, point, objectId, visible, 'edge', edge.index))) return
      hits.push(edge.index)
    })
    return hits
  }
  mesh.faces.forEach((_, faceIndex) => {
    const samples = faceSamplesInRect(scene, objectId, mesh, faceIndex, rect, project, camera)
    if (samples.length === 0) return
    const probes = faceVisibilitySamples(scene, objectId, mesh, faceIndex, samples)
    if (!through && !probes.some((point) => sampleVisiblePoint(camera, index, point, objectId, visible, 'face', faceIndex))) return
    hits.push(faceIndex)
  })
  return hits
}

export function meshSamplePoints(mesh: EditableMesh): Vec3[] {
  return mesh.positions
}

function meshHitsMarquee(
  scene: SceneState,
  objectId: string,
  mesh: EditableMesh,
  rect: ScreenRect,
  project: ProjectFn,
  visible: VisibleFn,
  through: boolean,
  camera: MarqueeCamera | undefined,
  index: OcclusionIndex | null,
) {
  for (let faceIndex = 0; faceIndex < mesh.faces.length; faceIndex += 1) {
    const samples = faceSamplesInRect(scene, objectId, mesh, faceIndex, rect, project, camera)
    if (samples.length === 0) continue
    const probes = faceVisibilitySamples(scene, objectId, mesh, faceIndex, samples)
    if (through || probes.some((point) => sampleVisiblePoint(camera, index, point, objectId, visible, 'object', faceIndex))) return true
  }
  for (const wire of mesh.wires ?? []) {
    for (let i = 0; i < wire.length - 1; i += 1) {
      const a = worldPoint(scene, objectId, mesh.positions[wire[i]])
      const b = worldPoint(scene, objectId, mesh.positions[wire[i + 1]])
      const samples = segmentSamplesInRect(a, b, rect, project, camera)
      if (samples.length === 0) continue
      if (through || samples.some((point) => sampleVisiblePoint(camera, index, point, objectId, visible, 'object', i))) return true
    }
  }
  if (mesh.faces.length === 0) {
    for (let i = 0; i < mesh.positions.length; i += 1) {
      const world = worldPoint(scene, objectId, mesh.positions[i])
      const screen = projectPoint(world, project, camera)
      if (!screen || !pointInRect(screen, rect)) continue
      if (through || sampleVisiblePoint(camera, index, world, objectId, visible, 'object', i)) return true
    }
  }
  return false
}

function imageHitsMarquee(
  scene: SceneState,
  objectId: string,
  rect: ScreenRect,
  project: ProjectFn,
  visible: VisibleFn,
  through: boolean,
  camera: MarqueeCamera | undefined,
  index: OcclusionIndex | null,
) {
  const object = scene.objects[objectId]
  const image = object?.image
  if (!object || !image) return false
  const size = imagePlaneSize(image.width, image.height)
  const corners = [
    { x: -size.width / 2, y: -size.height / 2, z: 0 },
    { x: size.width / 2, y: -size.height / 2, z: 0 },
    { x: size.width / 2, y: size.height / 2, z: 0 },
    { x: -size.width / 2, y: size.height / 2, z: 0 },
  ].map((point) => worldPoint(scene, objectId, point))
  const samples = polygonSamplesInRect(corners, rect, project, camera)
  if (samples.length === 0) return false
  if (through) return true
  return samples.some((point) => sampleVisiblePoint(camera, index, point, objectId, visible, 'object', 0))
}

function imagePlaneSize(width: number, height: number) {
  const longSide = 2
  if (width >= height) return { width: longSide, height: longSide * (height / Math.max(1, width)) }
  return { width: longSide * (width / Math.max(1, height)), height: longSide }
}

function faceVisibilitySamples(scene: SceneState, objectId: string, mesh: EditableMesh, faceIndex: number, overlapSamples: Vec3[]) {
  const center = worldPoint(scene, objectId, faceCenter(mesh, faceIndex))
  const inset = overlapSamples.map((point) => ({
    x: center.x + (point.x - center.x) * 0.82,
    y: center.y + (point.y - center.y) * 0.82,
    z: center.z + (point.z - center.z) * 0.82,
  }))
  return uniquePoints([center, ...inset])
}

function faceSamplesInRect(
  scene: SceneState,
  objectId: string,
  mesh: EditableMesh,
  faceIndex: number,
  rect: ScreenRect,
  project: ProjectFn,
  camera?: MarqueeCamera,
) {
  const samples: Vec3[] = []
  for (const [a, b, c] of faceTriangleCorners(mesh, faceIndex)) {
    const triangle = [a, b, c].map((point) => worldPoint(scene, objectId, point))
    samples.push(...polygonSamplesInRect(triangle, rect, project, camera))
  }
  if (samples.length === 0) {
    const center = worldPoint(scene, objectId, faceCenter(mesh, faceIndex))
    const screen = projectPoint(center, project, camera)
    if (screen && pointInRect(screen, rect)) samples.push(center)
  }
  return samples
}

function polygonSamplesInRect(points: Vec3[], rect: ScreenRect, project: ProjectFn, camera?: MarqueeCamera) {
  const projected = points.map((point) => ({ world: point, screen: projectPoint(point, project, camera) }))
  if (projected.some((item) => item.screen == null) && camera?.projectClip) {
    const clipped = clipPolygonToNear(points, camera)
    if (clipped.length >= 3) return polygonSamplesInRect(clipped, rect, project, { ...camera, projectClip: undefined })
  }
  const screen = projected.map((item) => item.screen).filter((point): point is ScreenPoint => point != null)
  if (screen.length < 3) {
    return projected.filter((item) => item.screen && pointInRect(item.screen, rect)).map((item) => item.world)
  }
  if (!polygonOverlapsRect(screen, rect)) return []
  const samples: Vec3[] = []
  for (const item of projected) {
    if (item.screen && pointInRect(item.screen, rect)) samples.push(item.world)
  }
  const centroid = average(points)
  const centroidScreen = projectPoint(centroid, project, camera)
  if (centroidScreen && pointInRect(centroidScreen, rect)) samples.push(centroid)
  for (let i = 0; i < points.length; i += 1) {
    const next = points[(i + 1) % points.length]
    samples.push(...segmentSamplesInRect(points[i], next, rect, project, camera))
  }
  const rectCenter = {
    x: (rect.x0 + rect.x1) * 0.5,
    y: (rect.y0 + rect.y1) * 0.5,
  }
  if (pointInPolygon(rectCenter, screen)) {
    const world = unprojectOnPolygon(points, rectCenter, project, camera)
    if (world) samples.push(world)
  }
  return uniquePoints(samples)
}

function segmentSamplesInRect(a: Vec3, b: Vec3, rect: ScreenRect, project: ProjectFn, camera?: MarqueeCamera) {
  const sa = projectPoint(a, project, camera)
  const sb = projectPoint(b, project, camera)
  if (!sa || !sb) {
    if (camera?.projectClip) {
      const clipped = clipSegmentToNear(a, b, camera)
      if (clipped) return segmentSamplesInRect(clipped[0], clipped[1], rect, project, { ...camera, projectClip: undefined })
    }
    return []
  }
  const clipped = clipSegmentToRect(sa, sb, rect)
  if (!clipped) return []
  const samples: Vec3[] = []
  for (const t of [clipped.t0, (clipped.t0 + clipped.t1) * 0.5, clipped.t1]) {
    samples.push({
      x: a.x + (b.x - a.x) * t,
      y: a.y + (b.y - a.y) * t,
      z: a.z + (b.z - a.z) * t,
    })
  }
  return samples
}

function sampleVisiblePoint(
  camera: MarqueeCamera | undefined,
  index: OcclusionIndex | null,
  point: Vec3,
  objectId: string,
  visible: VisibleFn,
  kind: SubElementKind | 'object',
  elementIndex: number,
) {
  if (camera && index) {
    const origin = camera.origin
    if (sampleVisibleIndexed(index, origin, point, objectId)) return true
    const toward = {
      x: point.x + (origin.x - point.x) * 0.002,
      y: point.y + (origin.y - point.y) * 0.002,
      z: point.z + (origin.z - point.z) * 0.002,
    }
    return sampleVisibleIndexed(index, origin, toward, objectId)
  }
  return visible(point, objectId, kind, elementIndex)
}

function projectPoint(point: Vec3, project: ProjectFn, camera?: MarqueeCamera) {
  if (camera?.projectClip) {
    const clip = camera.projectClip(point)
    if (!clip || clip.w <= 1e-6) return null
  }
  return project(point)
}

function clipPolygonToNear(points: Vec3[], camera: MarqueeCamera) {
  if (!camera.projectClip) return points
  const output: Vec3[] = []
  for (let i = 0; i < points.length; i += 1) {
    const current = points[i]
    const next = points[(i + 1) % points.length]
    const a = camera.projectClip(current)
    const b = camera.projectClip(next)
    const aIn = Boolean(a && a.w > 1e-6 && a.z >= -a.w)
    const bIn = Boolean(b && b.w > 1e-6 && b.z >= -b.w)
    if (aIn && bIn) output.push(next)
    else if (aIn && !bIn) output.push(intersectNear(current, next, camera))
    else if (!aIn && bIn) {
      output.push(intersectNear(current, next, camera))
      output.push(next)
    }
  }
  return output
}

function clipSegmentToNear(a: Vec3, b: Vec3, camera: MarqueeCamera): [Vec3, Vec3] | null {
  if (!camera.projectClip) return [a, b]
  const ca = camera.projectClip(a)
  const cb = camera.projectClip(b)
  const aIn = Boolean(ca && ca.w > 1e-6 && ca.z >= -ca.w)
  const bIn = Boolean(cb && cb.w > 1e-6 && cb.z >= -cb.w)
  if (aIn && bIn) return [a, b]
  if (!aIn && !bIn) return null
  const hit = intersectNear(a, b, camera)
  return aIn ? [a, hit] : [hit, b]
}

function intersectNear(a: Vec3, b: Vec3, camera: MarqueeCamera): Vec3 {
  const ca = camera.projectClip?.(a)
  const cb = camera.projectClip?.(b)
  if (!ca || !cb) return a
  const da = ca.z + ca.w
  const db = cb.z + cb.w
  const t = Math.abs(da - db) < 1e-8 ? 0 : da / (da - db)
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    z: a.z + (b.z - a.z) * t,
  }
}

function polygonOverlapsRect(points: ScreenPoint[], rect: ScreenRect) {
  if (points.some((point) => pointInRect(point, rect))) return true
  const corners = [
    { x: rect.x0, y: rect.y0 },
    { x: rect.x1, y: rect.y0 },
    { x: rect.x1, y: rect.y1 },
    { x: rect.x0, y: rect.y1 },
  ]
  if (corners.some((corner) => pointInPolygon(corner, points))) return true
  for (let i = 0; i < points.length; i += 1) {
    const a = points[i]
    const b = points[(i + 1) % points.length]
    if (clipSegmentToRect(a, b, rect)) return true
  }
  return false
}

function clipSegmentToRect(a: ScreenPoint, b: ScreenPoint, rect: ScreenRect) {
  let t0 = 0
  let t1 = 1
  const dx = b.x - a.x
  const dy = b.y - a.y
  const checks: Array<[number, number]> = [
    [-dx, a.x - rect.x0],
    [dx, rect.x1 - a.x],
    [-dy, a.y - rect.y0],
    [dy, rect.y1 - a.y],
  ]
  for (const [p, q] of checks) {
    if (Math.abs(p) < 1e-12) {
      if (q < 0) return null
      continue
    }
    const t = q / p
    if (p < 0) {
      if (t > t1) return null
      if (t > t0) t0 = t
    } else {
      if (t < t0) return null
      if (t < t1) t1 = t
    }
  }
  return { t0, t1 }
}

function pointInPolygon(point: ScreenPoint, polygon: ScreenPoint[]) {
  let inside = false
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const a = polygon[i]
    const b = polygon[j]
    const intersect = (a.y > point.y) !== (b.y > point.y) && point.x < ((b.x - a.x) * (point.y - a.y)) / ((b.y - a.y) || 1e-12) + a.x
    if (intersect) inside = !inside
  }
  return inside
}

function unprojectOnPolygon(points: Vec3[], screen: ScreenPoint, project: ProjectFn, camera?: MarqueeCamera) {
  const centroid = average(points)
  const projected = projectPoint(centroid, project, camera)
  if (projected && Math.hypot(projected.x - screen.x, projected.y - screen.y) < 1) return centroid
  return centroid
}

function average(points: Vec3[]): Vec3 {
  const sum = points.reduce((acc, point) => ({ x: acc.x + point.x, y: acc.y + point.y, z: acc.z + point.z }), { x: 0, y: 0, z: 0 })
  const n = points.length || 1
  return { x: sum.x / n, y: sum.y / n, z: sum.z / n }
}

function uniquePoints(points: Vec3[]) {
  const seen = new Set<string>()
  const next: Vec3[] = []
  for (const point of points) {
    const key = `${point.x.toFixed(5)}:${point.y.toFixed(5)}:${point.z.toFixed(5)}`
    if (seen.has(key)) continue
    seen.add(key)
    next.push(point)
  }
  return next
}
