import * as THREE from 'three'
import { worldMatrix } from './spatial.ts'
import type { SceneState, Vec3 } from './types.ts'

export type OcclusionHit = {
  objectId: string
  distance: number
  point: Vec3
}

export function closestSceneHit(scene: SceneState, origin: Vec3, target: Vec3): OcclusionHit | null {
  const from = new THREE.Vector3(origin.x, origin.y, origin.z)
  const to = new THREE.Vector3(target.x, target.y, target.z)
  const direction = to.clone().sub(from)
  const length = direction.length()
  if (length < 1e-8) return null
  direction.multiplyScalar(1 / length)
  const ray = new THREE.Ray(from, direction)
  let best: OcclusionHit | null = null
  for (const object of Object.values(scene.objects)) {
    if (object.kind !== 'mesh' || !object.mesh || !object.visible) continue
    const matrix = worldMatrix(scene, object.id)
    for (const face of object.mesh.faces) {
      if (face.length < 3) continue
      for (let i = 1; i < face.length - 1; i += 1) {
        const a = object.mesh.positions[face[0]]
        const b = object.mesh.positions[face[i]]
        const c = object.mesh.positions[face[i + 1]]
        const va = new THREE.Vector3(a.x, a.y, a.z).applyMatrix4(matrix)
        const vb = new THREE.Vector3(b.x, b.y, b.z).applyMatrix4(matrix)
        const vc = new THREE.Vector3(c.x, c.y, c.z).applyMatrix4(matrix)
        const hit = ray.intersectTriangle(va, vb, vc, false, new THREE.Vector3())
        if (!hit) continue
        const distance = hit.distanceTo(from)
        if (distance > length + 0.02) continue
        if (!best || distance < best.distance) {
          best = { objectId: object.id, distance, point: { x: hit.x, y: hit.y, z: hit.z } }
        }
      }
    }
  }
  return best
}

/** A sample is visible only when the first surface along the camera ray is that sample, not a nearer face. */
export function sampleVisible(scene: SceneState, origin: Vec3, point: Vec3, objectId: string, epsilon = 0.03) {
  const expected = Math.hypot(point.x - origin.x, point.y - origin.y, point.z - origin.z)
  const hit = closestSceneHit(scene, origin, point)
  if (!hit) return true
  if (hit.objectId !== objectId) return false
  return Math.abs(hit.distance - expected) <= epsilon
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
