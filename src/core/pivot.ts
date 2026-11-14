import * as THREE from 'three'
import { eulerFromDegrees } from './spatial.ts'
import type { EditableMesh, Transform, Vec3 } from './types.ts'

export function pivotOf(pivot: Vec3 | undefined): Vec3 {
  return pivot ? { ...pivot } : { x: 0, y: 0, z: 0 }
}

export function shiftMesh(mesh: EditableMesh, delta: Vec3): EditableMesh {
  if (delta.x === 0 && delta.y === 0 && delta.z === 0) return mesh
  return {
    ...mesh,
    positions: mesh.positions.map((position) => ({
      x: position.x + delta.x,
      y: position.y + delta.y,
      z: position.z + delta.z,
    })),
  }
}

/** Geometry is stored relative to the pivot, so a rebuilt primitive is shifted back by it. */
export function applyStoredPivot(mesh: EditableMesh, pivot: Vec3 | undefined): EditableMesh {
  const offset = pivotOf(pivot)
  return shiftMesh(mesh, { x: -offset.x, y: -offset.y, z: -offset.z })
}

/** Parent-space movement of the pivot when its local offset changes by `delta`. */
export function pivotParentDelta(transform: Transform, delta: Vec3): Vec3 {
  const vector = new THREE.Vector3(delta.x * transform.scale.x, delta.y * transform.scale.y, delta.z * transform.scale.z)
  vector.applyEuler(eulerFromDegrees(transform.rotation))
  return { x: vector.x, y: vector.y, z: vector.z }
}
