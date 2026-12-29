import * as THREE from 'three'
import { roundTo } from './canonical.ts'
import { localBounds } from './geometry.ts'
import { meshBounds } from './mesh.ts'
import { childrenOf } from './graph.ts'
import type { Bounds, GeometryParams, SceneState, Transform, Vec3 } from './types.ts'

export function roundVec(value: Vec3, places = 5): Vec3 {
  return { x: roundTo(value.x, places), y: roundTo(value.y, places), z: roundTo(value.z, places) }
}

export function roundTransform(transform: Transform, places = 5): Transform {
  return {
    position: roundVec(transform.position, places),
    rotation: roundVec(transform.rotation, places),
    scale: roundVec(transform.scale, places),
  }
}

export function eulerFromDegrees(rotation: Vec3): THREE.Euler {
  return new THREE.Euler(
    THREE.MathUtils.degToRad(rotation.x),
    THREE.MathUtils.degToRad(rotation.y),
    THREE.MathUtils.degToRad(rotation.z),
    'XYZ',
  )
}

export function matrixFromTransform(transform: Transform): THREE.Matrix4 {
  const position = new THREE.Vector3(transform.position.x, transform.position.y, transform.position.z)
  const quaternion = new THREE.Quaternion().setFromEuler(eulerFromDegrees(transform.rotation))
  const scale = new THREE.Vector3(transform.scale.x, transform.scale.y, transform.scale.z)
  return new THREE.Matrix4().compose(position, quaternion, scale)
}

export function decomposeMatrix(matrix: THREE.Matrix4): Transform {
  const position = new THREE.Vector3()
  const quaternion = new THREE.Quaternion()
  const scale = new THREE.Vector3()
  matrix.decompose(position, quaternion, scale)
  const euler = new THREE.Euler().setFromQuaternion(quaternion, 'XYZ')
  return {
    position: { x: position.x, y: position.y, z: position.z },
    rotation: {
      x: THREE.MathUtils.radToDeg(euler.x),
      y: THREE.MathUtils.radToDeg(euler.y),
      z: THREE.MathUtils.radToDeg(euler.z),
    },
    scale: { x: scale.x, y: scale.y, z: scale.z },
  }
}

export function boxCorners(min: Vec3, max: Vec3): Vec3[] {
  const corners: Vec3[] = []
  for (const x of [min.x, max.x]) {
    for (const y of [min.y, max.y]) {
      for (const z of [min.z, max.z]) corners.push({ x, y, z })
    }
  }
  return corners
}

export function makeBounds(min: Vec3, max: Vec3): Bounds {
  return {
    min,
    max,
    center: { x: (min.x + max.x) / 2, y: (min.y + max.y) / 2, z: (min.z + max.z) / 2 },
    size: { x: max.x - min.x, y: max.y - min.y, z: max.z - min.z },
  }
}

export function worldMatrix(scene: SceneState, id: string): THREE.Matrix4 {
  const chain: string[] = []
  const seen = new Set<string>()
  let current: string | null = id
  while (current) {
    if (seen.has(current)) break
    seen.add(current)
    chain.push(current)
    current = scene.objects[current]?.parentId ?? null
  }
  chain.reverse()
  const matrix = new THREE.Matrix4()
  for (const objectId of chain) {
    const obj = scene.objects[objectId]
    if (!obj) continue
    matrix.multiply(matrixFromTransform(obj.transform))
  }
  return matrix
}

export function worldPosition(scene: SceneState, id: string): Vec3 {
  const position = new THREE.Vector3().setFromMatrixPosition(worldMatrix(scene, id))
  return { x: position.x, y: position.y, z: position.z }
}

export function worldBounds(scene: SceneState, id: string, seen = new Set<string>()): Bounds {
  const obj = scene.objects[id]
  if (!obj || seen.has(id)) {
    const point = obj ? worldPosition(scene, id) : { x: 0, y: 0, z: 0 }
    return makeBounds(point, point)
  }
  seen.add(id)
  if (obj.kind === 'mesh' && obj.mesh) {
    return transformBounds(meshBounds(obj.mesh), worldMatrix(scene, id))
  }
  if (obj.kind === 'mesh' && obj.geometry) {
    return transformBounds(localBounds(obj.geometry), worldMatrix(scene, id))
  }
  if (obj.kind === 'image' && obj.image) {
    const longSide = 2
    const width = obj.image.width >= obj.image.height ? longSide : longSide * (obj.image.width / Math.max(1, obj.image.height))
    const height = obj.image.height > obj.image.width ? longSide : longSide * (obj.image.height / Math.max(1, obj.image.width))
    return transformBounds({ min: { x: -width / 2, y: -height / 2, z: 0 }, max: { x: width / 2, y: height / 2, z: 0 } }, worldMatrix(scene, id))
  }
  const kids = childrenOf(scene, id)
  if (kids.length === 0) {
    const point = worldPosition(scene, id)
    return makeBounds(point, point)
  }
  let min = { x: Infinity, y: Infinity, z: Infinity }
  let max = { x: -Infinity, y: -Infinity, z: -Infinity }
  for (const child of kids) {
    const bounds = worldBounds(scene, child.id, seen)
    min = {
      x: Math.min(min.x, bounds.min.x),
      y: Math.min(min.y, bounds.min.y),
      z: Math.min(min.z, bounds.min.z),
    }
    max = {
      x: Math.max(max.x, bounds.max.x),
      y: Math.max(max.y, bounds.max.y),
      z: Math.max(max.z, bounds.max.z),
    }
  }
  return makeBounds(min, max)
}

export function transformBounds(bounds: { min: Vec3; max: Vec3 }, matrix: THREE.Matrix4): Bounds {
  let min = { x: Infinity, y: Infinity, z: Infinity }
  let max = { x: -Infinity, y: -Infinity, z: -Infinity }
  for (const corner of boxCorners(bounds.min, bounds.max)) {
    const point = new THREE.Vector3(corner.x, corner.y, corner.z).applyMatrix4(matrix)
    min = { x: Math.min(min.x, point.x), y: Math.min(min.y, point.y), z: Math.min(min.z, point.z) }
    max = { x: Math.max(max.x, point.x), y: Math.max(max.y, point.y), z: Math.max(max.z, point.z) }
  }
  return makeBounds(min, max)
}

/** Position an object's origin so its rotated bounds are centered on `focus`. */
export function centerOnFocus(geometry: GeometryParams, rotation: Vec3, scale: Vec3, focus: Vec3): Vec3 {
  const matrix = matrixFromTransform({ position: { x: 0, y: 0, z: 0 }, rotation, scale })
  const center = transformBounds(localBounds(geometry), matrix).center
  return { x: focus.x - center.x, y: focus.y - center.y, z: focus.z - center.z }
}

/** Keep the footprint centered on `focus` in XZ and rest the lowest point on Y=0. */
export function seatOnGround(geometry: GeometryParams, rotation: Vec3, scale: Vec3, focus: Vec3): Vec3 {
  const matrix = matrixFromTransform({ position: { x: 0, y: 0, z: 0 }, rotation, scale })
  const bounds = transformBounds(localBounds(geometry), matrix)
  return { x: focus.x - bounds.center.x, y: -bounds.min.y, z: focus.z - bounds.center.z }
}

export function liftToGround(geometry: GeometryParams, rotation: Vec3, scale: Vec3): number {
  const matrix = matrixFromTransform({ position: { x: 0, y: 0, z: 0 }, rotation, scale })
  return -transformBounds(localBounds(geometry), matrix).min.y
}

export function setWorldPosition(scene: SceneState, id: string, worldPos: Vec3) {
  const obj = scene.objects[id]
  if (!obj) return
  if (!obj.parentId) {
    obj.transform.position = { ...worldPos }
    return
  }
  const parentWorld = worldMatrix(scene, obj.parentId)
  const local = new THREE.Vector3(worldPos.x, worldPos.y, worldPos.z).applyMatrix4(parentWorld.clone().invert())
  obj.transform.position = { x: local.x, y: local.y, z: local.z }
}

export function setLocalFromWorldMatrix(scene: SceneState, id: string, world: THREE.Matrix4) {
  const obj = scene.objects[id]
  if (!obj) return
  const parentWorld = obj.parentId ? worldMatrix(scene, obj.parentId) : new THREE.Matrix4()
  const local = parentWorld.clone().invert().multiply(world)
  obj.transform = roundTransform(decomposeMatrix(local))
}

export function translateWorld(scene: SceneState, id: string, delta: Vec3) {
  const current = worldPosition(scene, id)
  setWorldPosition(scene, id, {
    x: current.x + delta.x,
    y: current.y + delta.y,
    z: current.z + delta.z,
  })
}

export function translateLocal(scene: SceneState, id: string, delta: Vec3) {
  const obj = scene.objects[id]
  if (!obj) return
  const vector = new THREE.Vector3(delta.x, delta.y, delta.z).applyEuler(eulerFromDegrees(obj.transform.rotation))
  obj.transform.position = {
    x: obj.transform.position.x + vector.x,
    y: obj.transform.position.y + vector.y,
    z: obj.transform.position.z + vector.z,
  }
}

export function rotateWorld(scene: SceneState, id: string, delta: Vec3) {
  const obj = scene.objects[id]
  if (!obj) return
  const current = new THREE.Quaternion().setFromEuler(eulerFromDegrees(obj.transform.rotation))
  const extra = new THREE.Quaternion().setFromEuler(eulerFromDegrees(delta))
  const next = extra.multiply(current)
  const euler = new THREE.Euler().setFromQuaternion(next, 'XYZ')
  obj.transform.rotation = roundVec({
    x: THREE.MathUtils.radToDeg(euler.x),
    y: THREE.MathUtils.radToDeg(euler.y),
    z: THREE.MathUtils.radToDeg(euler.z),
  })
}

export function placeOnGround(scene: SceneState, id: string) {
  const delta = -worldBounds(scene, id).min.y
  if (Math.abs(delta) < 1e-6) return
  translateWorld(scene, id, { x: 0, y: delta, z: 0 })
}

export function stackOn(scene: SceneState, id: string, targetId: string, alignCenters: boolean, gap: number) {
  const objectBounds = worldBounds(scene, id)
  const targetBounds = worldBounds(scene, targetId)
  translateWorld(scene, id, {
    x: alignCenters ? targetBounds.center.x - objectBounds.center.x : 0,
    y: targetBounds.max.y + gap - objectBounds.min.y,
    z: alignCenters ? targetBounds.center.z - objectBounds.center.z : 0,
  })
}

export function spawnSlot(scene: SceneState, span: number): { x: number; z: number } {
  const step = Math.max(1.6, span + 0.45)
  const points = Object.values(scene.objects).map((obj) => {
    const position = worldPosition(scene, obj.id)
    return { x: position.x, z: position.z }
  })
  for (let index = 0; index < 80; index += 1) {
    const column = index % 5
    const row = Math.floor(index / 5)
    const x = (column - 2) * step
    const z = 2.6 + row * step
    const clash = points.some((point) => Math.hypot(point.x - x, point.z - z) < step * 0.7)
    if (!clash) return { x, z }
  }
  return { x: 0, z: 2.6 }
}
