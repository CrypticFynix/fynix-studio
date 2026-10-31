import type { DrawPlane, EditorMode, Vec3 } from './types.ts'

/** World ground grid: lies on XZ, Y is up. */
export const WORLD_GRID_UP: Vec3 = { x: 0, y: 1, z: 0 }
export const WORLD_GRID_POSITION: Vec3 = { x: 0, y: 0, z: 0 }

export type GridPose = {
  position: Vec3
  up: Vec3
}

export function defaultGridPose(): GridPose {
  return { position: { ...WORLD_GRID_POSITION }, up: { ...WORLD_GRID_UP } }
}

/** Up axis used while a drawing plane is active. XZ (the ground, sometimes called ZX) tips the view up to +Z. */
export function gridUpForDrawPlane(plane: DrawPlane): Vec3 {
  if (plane.kind === 'face') return { ...WORLD_GRID_UP }
  if (plane.plane === 'XY') return { x: 0, y: 1, z: 0 }
  if (plane.plane === 'XZ') return { x: 0, y: 0, z: 1 }
  return { x: 0, y: 0, z: 1 }
}

export function gridPose(editorMode: EditorMode, plane: DrawPlane | null): GridPose {
  if (editorMode !== 'draw' || !plane) return defaultGridPose()
  const position = plane.kind === 'axis' ? { ...plane.origin } : { ...WORLD_GRID_POSITION }
  return { position, up: gridUpForDrawPlane(plane) }
}

export function gridPoseAfterDrawExit(): GridPose {
  return defaultGridPose()
}

export function shouldRestoreGrid(previousMode: EditorMode, nextMode: EditorMode) {
  return previousMode === 'draw' && nextMode !== 'draw'
}
