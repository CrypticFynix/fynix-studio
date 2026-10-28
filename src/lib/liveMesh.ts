import * as THREE from 'three'
import { meshToTriangles } from '../core/mesh.ts'
import { geometryFromMesh } from '../core/sceneMesh.ts'
import type { EditableMesh } from '../core/types.ts'

export type LiveMeshTarget = {
  apply: (mesh: EditableMesh) => void
  restore: () => void
}

const targets = new Map<string, Set<LiveMeshTarget>>()

export function registerLiveMesh(id: string, target: LiveMeshTarget) {
  let bucket = targets.get(id)
  if (!bucket) {
    bucket = new Set()
    targets.set(id, bucket)
  }
  bucket.add(target)
  return () => {
    bucket.delete(target)
    if (bucket.size === 0) targets.delete(id)
  }
}

export function pushLiveMesh(id: string, mesh: EditableMesh) {
  const bucket = targets.get(id)
  if (!bucket) return
  for (const target of bucket) target.apply(mesh)
}

export function restoreLiveMesh(id: string) {
  const bucket = targets.get(id)
  if (!bucket) return
  for (const target of bucket) target.restore()
}

export function writeMeshGeometry(geometry: THREE.BufferGeometry, mesh: EditableMesh) {
  const triangles = meshToTriangles(mesh)
  const position = geometry.getAttribute('position') as THREE.BufferAttribute | undefined
  const needed = triangles.length * 3
  if (!position || position.count !== needed) return geometryFromMesh(mesh)
  const pos = position.array as Float32Array
  let offset = 0
  for (const [a, b, c] of triangles) {
    pos[offset++] = a.x
    pos[offset++] = a.y
    pos[offset++] = a.z
    pos[offset++] = b.x
    pos[offset++] = b.y
    pos[offset++] = b.z
    pos[offset++] = c.x
    pos[offset++] = c.y
    pos[offset++] = c.z
  }
  position.needsUpdate = true
  geometry.computeVertexNormals()
  geometry.computeBoundingBox()
  geometry.computeBoundingSphere()
  return geometry
}
