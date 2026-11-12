import * as THREE from 'three'
import { elementVertexIndices, faceNormal } from './mesh.ts'
import { finalizeEditedMesh } from './meshCommit.ts'
import { translateWorld, worldMatrix, worldPosition } from './spatial.ts'
import type { SceneState, SubElementKind, Vec3 } from './types.ts'

export type ConstraintTarget = {
  objectId: string
  kind: 'object' | SubElementKind
  index: number
}

export type ConstraintMeasure = {
  distance: number
  delta: Vec3
}

const MIN_DISTANCE = 1e-4

export function measureConstraint(scene: SceneState, first: ConstraintTarget, second: ConstraintTarget, targetDistance: number): ConstraintMeasure {
  if (!(targetDistance > 0)) throw new Error('Distance must be greater than zero.')
  const separation = separationVector(scene, first, second)
  const length = Math.hypot(separation.x, separation.y, separation.z)
  const direction = length > MIN_DISTANCE ? scale(separation, 1 / length) : fallbackDirection(scene, first)
  const desired = scale(direction, targetDistance)
  return {
    distance: length,
    delta: { x: desired.x - separation.x, y: desired.y - separation.y, z: desired.z - separation.z },
  }
}

export function targetCentroid(scene: SceneState, target: ConstraintTarget): Vec3 {
  return centroid(samplePoints(scene, target))
}

export function applyConstraint(scene: SceneState, first: ConstraintTarget, second: ConstraintTarget, targetDistance: number) {
  const measure = measureConstraint(scene, first, second, targetDistance)
  if (Math.hypot(measure.delta.x, measure.delta.y, measure.delta.z) < 1e-8) return measure
  if (second.kind === 'object') {
    translateWorld(scene, second.objectId, measure.delta)
    return measure
  }
  const anchor = new Set(first.objectId === second.objectId && first.kind !== 'object' ? vertexIds(scene, first) : [])
  const moving = vertexIds(scene, second).filter((index) => !anchor.has(index))
  if (moving.length === 0) throw new Error('Those elements share every vertex, so the distance cannot change.')
  moveVerticesByWorldDelta(scene, second.objectId, moving, measure.delta)
  return measure
}

function separationVector(scene: SceneState, first: ConstraintTarget, second: ConstraintTarget): Vec3 {
  if (first.kind === 'face' && (second.kind === 'face' || second.kind === 'vertex' || second.kind === 'object')) {
    return alongFirstNormal(scene, first, second)
  }
  if (first.kind === 'face' && second.kind === 'edge') return fromFaceToSegment(scene, first, second)
  if (second.kind === 'face' && (first.kind === 'vertex' || first.kind === 'object' || first.kind === 'edge')) {
    const towardFirst = separationVector(scene, second, first)
    return scale(towardFirst, -1)
  }
  const a = sampleSegment(scene, first)
  const b = sampleSegment(scene, second)
  const pair = closestSegments(a[0], a[1], b[0], b[1])
  return sub(pair.b, pair.a)
}

function alongFirstNormal(scene: SceneState, first: ConstraintTarget, second: ConstraintTarget): Vec3 {
  const plane = faceFrame(scene, first)
  const point = centroid(samplePoints(scene, second))
  const signed = dot(sub(point, plane.origin), plane.normal)
  return scale(plane.normal, signed)
}

function fromFaceToSegment(scene: SceneState, face: ConstraintTarget, edge: ConstraintTarget): Vec3 {
  const plane = faceFrame(scene, face)
  const [a, b] = sampleSegment(scene, edge)
  const da = dot(sub(a, plane.origin), plane.normal)
  const db = dot(sub(b, plane.origin), plane.normal)
  const nearest = Math.abs(da) <= Math.abs(db) ? da : db
  return scale(plane.normal, nearest)
}

function moveVerticesByWorldDelta(scene: SceneState, objectId: string, indices: number[], delta: Vec3) {
  const obj = scene.objects[objectId]
  if (!obj?.mesh) throw new Error('That object has no mesh.')
  const world = worldMatrix(scene, objectId)
  const inverse = world.clone().invert()
  const shift = new THREE.Vector3(delta.x, delta.y, delta.z)
  const positions = obj.mesh.positions.map((position) => ({ ...position }))
  for (const index of indices) {
    const point = positions[index]
    if (!point) continue
    const moved = new THREE.Vector3(point.x, point.y, point.z).applyMatrix4(world).add(shift).applyMatrix4(inverse)
    positions[index] = { x: moved.x, y: moved.y, z: moved.z }
  }
  obj.mesh = finalizeEditedMesh({ ...obj.mesh, positions, faces: obj.mesh.faces.map((face) => [...face]), edited: true })
}

function vertexIds(scene: SceneState, target: ConstraintTarget) {
  if (target.kind === 'object') return []
  const mesh = scene.objects[target.objectId]?.mesh
  if (!mesh) return []
  return elementVertexIndices(mesh, target.kind, target.index)
}

function samplePoints(scene: SceneState, target: ConstraintTarget): Vec3[] {
  if (target.kind === 'object') return [worldPosition(scene, target.objectId)]
  const obj = scene.objects[target.objectId]
  const mesh = obj?.mesh
  if (!mesh) return [worldPosition(scene, target.objectId)]
  const ids = target.kind === 'face'
    ? mesh.faces[target.index] ?? []
    : elementVertexIndices(mesh, target.kind, target.index)
  const world = worldMatrix(scene, target.objectId)
  return ids.map((index) => {
    const point = mesh.positions[index]
    const next = new THREE.Vector3(point.x, point.y, point.z).applyMatrix4(world)
    return { x: next.x, y: next.y, z: next.z }
  })
}

function sampleSegment(scene: SceneState, target: ConstraintTarget): [Vec3, Vec3] {
  const points = samplePoints(scene, target)
  if (points.length === 0) {
    const origin = worldPosition(scene, target.objectId)
    return [origin, origin]
  }
  if (points.length === 1) return [points[0], points[0]]
  if (target.kind === 'edge') return [points[0], points[1]]
  return [points[0], points[points.length - 1]]
}

function faceFrame(scene: SceneState, target: ConstraintTarget) {
  const obj = scene.objects[target.objectId]
  const mesh = obj?.mesh
  const localNormal = mesh && target.kind === 'face' ? faceNormal(mesh, target.index) : { x: 0, y: 1, z: 0 }
  const world = worldMatrix(scene, target.objectId)
  const normalMatrix = new THREE.Matrix3().getNormalMatrix(world)
  const normal = new THREE.Vector3(localNormal.x, localNormal.y, localNormal.z).applyMatrix3(normalMatrix).normalize()
  const origin = centroid(samplePoints(scene, target))
  return { origin, normal: { x: normal.x, y: normal.y, z: normal.z } }
}

function fallbackDirection(scene: SceneState, first: ConstraintTarget): Vec3 {
  if (first.kind === 'face') return faceFrame(scene, first).normal
  return { x: 0, y: 1, z: 0 }
}

function closestSegments(a0: Vec3, a1: Vec3, b0: Vec3, b1: Vec3) {
  const ab = sub(a1, a0)
  const cd = sub(b1, b0)
  const ac = sub(b0, a0)
  const ab2 = dot(ab, ab)
  const cd2 = dot(cd, cd)
  const abcd = dot(ab, cd)
  const denom = ab2 * cd2 - abcd * abcd
  let s = 0
  let t = 0
  if (denom > 1e-10) {
    s = Math.max(0, Math.min(1, (abcd * dot(ac, cd) - cd2 * dot(ac, ab)) / denom))
    t = Math.max(0, Math.min(1, (ab2 * dot(ac, cd) - abcd * dot(ac, ab)) / denom))
  } else if (cd2 > 1e-10) {
    t = Math.max(0, Math.min(1, dot(ac, cd) / cd2))
  }
  return { a: add(a0, scale(ab, s)), b: add(b0, scale(cd, t)) }
}

function centroid(points: Vec3[]): Vec3 {
  if (points.length === 0) return { x: 0, y: 0, z: 0 }
  const sum = points.reduce((total, point) => add(total, point), { x: 0, y: 0, z: 0 })
  return scale(sum, 1 / points.length)
}

function add(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z }
}

function sub(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z }
}

function scale(value: Vec3, factor: number): Vec3 {
  return { x: value.x * factor, y: value.y * factor, z: value.z * factor }
}

function dot(a: Vec3, b: Vec3) {
  return a.x * b.x + a.y * b.y + a.z * b.z
}
