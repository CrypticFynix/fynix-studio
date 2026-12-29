import * as THREE from 'three'
import { faceTriangleCorners } from './mesh.ts'
import { worldMatrix } from './spatial.ts'
import type { SceneState, Vec3 } from './types.ts'

export type OcclusionHit = {
  objectId: string
  faceIndex: number
  distance: number
  point: Vec3
}

type Triangle = {
  objectId: string
  faceIndex: number
  ax: number
  ay: number
  az: number
  bx: number
  by: number
  bz: number
  cx: number
  cy: number
  cz: number
  minx: number
  miny: number
  minz: number
  maxx: number
  maxy: number
  maxz: number
}

type BvhNode = {
  minx: number
  miny: number
  minz: number
  maxx: number
  maxy: number
  maxz: number
  left?: BvhNode
  right?: BvhNode
  items?: Triangle[]
}

export type OcclusionIndex = {
  root: BvhNode | null
  triangles: Triangle[]
}

const LEAF = 8
const indexCache = new WeakMap<SceneState, { key: string; index: OcclusionIndex }>()

function sceneOcclusionKey(scene: SceneState) {
  return Object.values(scene.objects).map((object) => `${object.id}:${object.visible ? 1 : 0}:${object.mesh?.faces.length ?? 0}:${object.mesh?.positions.length ?? 0}:${object.transform.position.x}:${object.transform.rotation.y}:${object.transform.scale.x}`).join('|')
}

export function occlusionIndexFor(scene: SceneState) {
  const key = sceneOcclusionKey(scene)
  const cached = indexCache.get(scene)
  if (cached && cached.key === key) return cached.index
  const index = buildOcclusionIndex(scene)
  indexCache.set(scene, { key, index })
  return index
}

export function occlusionTolerance(distance: number) {
  return Math.max(1e-4, distance * 0.0025)
}

export function buildOcclusionIndex(scene: SceneState): OcclusionIndex {
  const triangles: Triangle[] = []
  for (const object of Object.values(scene.objects)) {
    if (object.kind !== 'mesh' || !object.mesh || !object.visible) continue
    const matrix = worldMatrix(scene, object.id)
    object.mesh.faces.forEach((_, faceIndex) => {
      for (const [a, b, c] of faceTriangleCorners(object.mesh!, faceIndex)) {
        const va = new THREE.Vector3(a.x, a.y, a.z).applyMatrix4(matrix)
        const vb = new THREE.Vector3(b.x, b.y, b.z).applyMatrix4(matrix)
        const vc = new THREE.Vector3(c.x, c.y, c.z).applyMatrix4(matrix)
        triangles.push({
          objectId: object.id,
          faceIndex,
          ax: va.x, ay: va.y, az: va.z,
          bx: vb.x, by: vb.y, bz: vb.z,
          cx: vc.x, cy: vc.y, cz: vc.z,
          minx: Math.min(va.x, vb.x, vc.x),
          miny: Math.min(va.y, vb.y, vc.y),
          minz: Math.min(va.z, vb.z, vc.z),
          maxx: Math.max(va.x, vb.x, vc.x),
          maxy: Math.max(va.y, vb.y, vc.y),
          maxz: Math.max(va.z, vb.z, vc.z),
        })
      }
    })
  }
  return { root: triangles.length ? buildNode(triangles) : null, triangles }
}

export function closestSceneHit(scene: SceneState, origin: Vec3, target: Vec3, index = occlusionIndexFor(scene)): OcclusionHit | null {
  const from = new THREE.Vector3(origin.x, origin.y, origin.z)
  const to = new THREE.Vector3(target.x, target.y, target.z)
  const direction = to.clone().sub(from)
  const length = direction.length()
  if (length < 1e-8) return null
  direction.multiplyScalar(1 / length)
  return closestHit(index, origin, { x: direction.x, y: direction.y, z: direction.z }, length + occlusionTolerance(length))
}

/** A sample is visible when the first surface along the camera ray is that sample, not a nearer face. */
export function sampleVisible(scene: SceneState, origin: Vec3, point: Vec3, objectId: string, epsilon?: number, index?: OcclusionIndex) {
  const expected = Math.hypot(point.x - origin.x, point.y - origin.y, point.z - origin.z)
  const hit = closestSceneHit(scene, origin, point, index ?? occlusionIndexFor(scene))
  if (!hit) return true
  if (hit.objectId !== objectId) return false
  return Math.abs(hit.distance - expected) <= (epsilon ?? occlusionTolerance(expected))
}

export function sampleVisibleIndexed(
  index: OcclusionIndex,
  origin: Vec3,
  point: Vec3,
  objectId: string,
  ignoreFace?: number,
) {
  const expected = Math.hypot(point.x - origin.x, point.y - origin.y, point.z - origin.z)
  if (expected < 1e-8) return true
  const direction = {
    x: (point.x - origin.x) / expected,
    y: (point.y - origin.y) / expected,
    z: (point.z - origin.z) / expected,
  }
  const hit = closestHit(index, origin, direction, expected + occlusionTolerance(expected), objectId, ignoreFace)
  if (!hit) return true
  if (hit.objectId !== objectId) return hit.distance + occlusionTolerance(expected) >= expected
  return hit.distance + occlusionTolerance(expected) >= expected
}

export function faceFrontFacing(scene: SceneState, objectId: string, faceIndex: number, origin: Vec3) {
  const object = scene.objects[objectId]
  const mesh = object?.mesh
  const face = mesh?.faces[faceIndex]
  if (!mesh || !face || face.length < 3) return false
  const matrix = worldMatrix(scene, objectId)
  const a = new THREE.Vector3(mesh.positions[face[0]].x, mesh.positions[face[0]].y, mesh.positions[face[0]].z).applyMatrix4(matrix)
  const b = new THREE.Vector3(mesh.positions[face[1]].x, mesh.positions[face[1]].y, mesh.positions[face[1]].z).applyMatrix4(matrix)
  const c = new THREE.Vector3(mesh.positions[face[2]].x, mesh.positions[face[2]].y, mesh.positions[face[2]].z).applyMatrix4(matrix)
  const normal = new THREE.Vector3().crossVectors(b.clone().sub(a), c.clone().sub(a)).normalize()
  const center = a.clone().add(b).add(c).multiplyScalar(1 / 3)
  const toCamera = new THREE.Vector3(origin.x, origin.y, origin.z).sub(center)
  return normal.dot(toCamera) > 0
}

function closestHit(
  index: OcclusionIndex,
  origin: Vec3,
  direction: Vec3,
  maxDistance: number,
  ignoreObject?: string,
  ignoreFace?: number,
): OcclusionHit | null {
  if (!index.root) return null
  let best: OcclusionHit | null = null
  const stack = [index.root]
  while (stack.length) {
    const node = stack.pop()!
    if (!rayHitsBox(origin, direction, maxDistance, node)) continue
    if (node.items) {
      for (const tri of node.items) {
        const distance = hitTriangle(origin, direction, tri)
        if (distance == null || distance > maxDistance) continue
        if (ignoreObject && tri.objectId === ignoreObject && ignoreFace != null && tri.faceIndex === ignoreFace && best == null) {
          // Keep searching; the owning face is allowed to be the first hit.
        }
        if (!best || distance < best.distance - 1e-8) {
          best = {
            objectId: tri.objectId,
            faceIndex: tri.faceIndex,
            distance,
            point: {
              x: origin.x + direction.x * distance,
              y: origin.y + direction.y * distance,
              z: origin.z + direction.z * distance,
            },
          }
        }
      }
      continue
    }
    if (node.left) stack.push(node.left)
    if (node.right) stack.push(node.right)
  }
  return best
}

function hitTriangle(origin: Vec3, direction: Vec3, tri: Triangle) {
  const abx = tri.bx - tri.ax
  const aby = tri.by - tri.ay
  const abz = tri.bz - tri.az
  const acx = tri.cx - tri.ax
  const acy = tri.cy - tri.ay
  const acz = tri.cz - tri.az
  const px = direction.y * acz - direction.z * acy
  const py = direction.z * acx - direction.x * acz
  const pz = direction.x * acy - direction.y * acx
  const det = abx * px + aby * py + abz * pz
  if (Math.abs(det) < 1e-10) return null
  const inv = 1 / det
  const tx = origin.x - tri.ax
  const ty = origin.y - tri.ay
  const tz = origin.z - tri.az
  const u = (tx * px + ty * py + tz * pz) * inv
  if (u < -1e-6 || u > 1 + 1e-6) return null
  const qx = ty * abz - tz * aby
  const qy = tz * abx - tx * abz
  const qz = tx * aby - ty * abx
  const v = (direction.x * qx + direction.y * qy + direction.z * qz) * inv
  if (v < -1e-6 || u + v > 1 + 1e-6) return null
  const t = (acx * qx + acy * qy + acz * qz) * inv
  return t > 1e-6 ? t : null
}

function rayHitsBox(origin: Vec3, direction: Vec3, maxDistance: number, box: BvhNode) {
  let tmin = 0
  let tmax = maxDistance
  const axes: Array<['x' | 'y' | 'z', number, number]> = [
    ['x', box.minx, box.maxx],
    ['y', box.miny, box.maxy],
    ['z', box.minz, box.maxz],
  ]
  for (const [axis, min, max] of axes) {
    const originValue = origin[axis]
    const dir = direction[axis]
    if (Math.abs(dir) < 1e-12) {
      if (originValue < min || originValue > max) return false
      continue
    }
    let t1 = (min - originValue) / dir
    let t2 = (max - originValue) / dir
    if (t1 > t2) [t1, t2] = [t2, t1]
    tmin = Math.max(tmin, t1)
    tmax = Math.min(tmax, t2)
    if (tmin > tmax) return false
  }
  return true
}

function buildNode(items: Triangle[]): BvhNode {
  const node: BvhNode = boundsOf(items)
  if (items.length <= LEAF) {
    node.items = items
    return node
  }
  const dx = node.maxx - node.minx
  const dy = node.maxy - node.miny
  const dz = node.maxz - node.minz
  const axis = dx >= dy && dx >= dz ? 'x' : dy >= dz ? 'y' : 'z'
  const sorted = [...items].sort((a, b) => center(a, axis) - center(b, axis))
  const mid = Math.floor(sorted.length / 2)
  node.left = buildNode(sorted.slice(0, mid))
  node.right = buildNode(sorted.slice(mid))
  return node
}

function boundsOf(items: Triangle[]): BvhNode {
  const node: BvhNode = {
    minx: Infinity, miny: Infinity, minz: Infinity,
    maxx: -Infinity, maxy: -Infinity, maxz: -Infinity,
  }
  for (const item of items) {
    node.minx = Math.min(node.minx, item.minx)
    node.miny = Math.min(node.miny, item.miny)
    node.minz = Math.min(node.minz, item.minz)
    node.maxx = Math.max(node.maxx, item.maxx)
    node.maxy = Math.max(node.maxy, item.maxy)
    node.maxz = Math.max(node.maxz, item.maxz)
  }
  return node
}

function center(item: Triangle, axis: 'x' | 'y' | 'z') {
  if (axis === 'x') return (item.minx + item.maxx) * 0.5
  if (axis === 'y') return (item.miny + item.maxy) * 0.5
  return (item.minz + item.maxz) * 0.5
}
