import * as THREE from 'three'
import { faceCenter, meshEdges } from './mesh.ts'
import { worldMatrix } from './spatial.ts'
import type { EditableMesh, SceneState, SubElementKind, Vec3 } from './types.ts'

export type ScreenPoint = { x: number; y: number }
export type ScreenRect = { x0: number; y0: number; x1: number; y1: number }

export type ProjectFn = (point: Vec3) => ScreenPoint | null
export type VisibleFn = (point: Vec3, objectId: string, kind: SubElementKind | 'object', index: number) => boolean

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
): string[] {
  const ids: string[] = []
  for (const object of Object.values(scene.objects)) {
    if (object.kind !== 'mesh' || !object.mesh || !object.visible) continue
    const samples = object.mesh.positions.map((point) => worldPoint(scene, object.id, point))
    const projected = samples.map(project).filter((point): point is ScreenPoint => point != null)
    if (projected.length === 0) continue
    const bounds = {
      x0: Math.min(...projected.map((point) => point.x)),
      y0: Math.min(...projected.map((point) => point.y)),
      x1: Math.max(...projected.map((point) => point.x)),
      y1: Math.max(...projected.map((point) => point.y)),
    }
    if (!rectsOverlap(bounds, rect)) continue
    const hit = samples.some((point, index) => {
      const screen = project(point)
      if (!screen || !pointInRect(screen, rect)) return false
      return through || visible(point, object.id, 'object', index)
    })
    if (hit) ids.push(object.id)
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
): number[] {
  const object = scene.objects[objectId]
  const mesh = object?.mesh
  if (!mesh) return []
  const hits: number[] = []
  const consider = (index: number, point: Vec3) => {
    const world = worldPoint(scene, objectId, point)
    const screen = project(world)
    if (!screen || !pointInRect(screen, rect)) return
    if (!through && !visible(world, objectId, kind, index)) return
    hits.push(index)
  }
  if (kind === 'vertex') {
    mesh.positions.forEach((point, index) => consider(index, point))
  } else if (kind === 'edge') {
    meshEdges(mesh).forEach((edge) => {
      const a = mesh.positions[edge.a]
      const b = mesh.positions[edge.b]
      consider(edge.index, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 })
    })
  } else {
    mesh.faces.forEach((_, index) => consider(index, faceCenter(mesh, index)))
  }
  return hits
}

export function meshSamplePoints(mesh: EditableMesh): Vec3[] {
  return mesh.positions
}
