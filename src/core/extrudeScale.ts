import { extrudeFace, faceCenter } from './mesh.ts'
import type { EditableMesh } from './types.ts'

export function extrudeFaceScaled(mesh: EditableMesh, faceIndex: number, distance: number, scale = 1): EditableMesh {
  const extruded = extrudeFace(mesh, faceIndex, distance)
  if (!Number.isFinite(scale) || Math.abs(scale - 1) < 1e-6) return extruded
  const cap = extruded.faces[faceIndex]
  if (!cap) return extruded
  const center = faceCenter(extruded, faceIndex)
  const positions = extruded.positions.map((point) => ({ ...point }))
  const indices = new Set(cap)
  for (const hole of extruded.holes?.[faceIndex] ?? []) for (const index of hole) indices.add(index)
  for (const index of indices) {
    const point = positions[index]
    positions[index] = {
      x: center.x + (point.x - center.x) * scale,
      y: center.y + (point.y - center.y) * scale,
      z: center.z + (point.z - center.z) * scale,
    }
  }
  return { ...extruded, positions, edited: true }
}
