import { childrenOf } from './graph.ts'
import { geometryStats } from './geometry.ts'
import { meshEdges, meshTriangleCount } from './mesh.ts'
import { decomposeMatrix, roundTransform, worldBounds, worldMatrix } from './spatial.ts'
import type { ObjectSummary, SceneState, SceneSummary, ViewState } from './types.ts'

export function summarize(scene: SceneState, view?: ViewState): SceneSummary {
  const objects = Object.values(scene.objects)
    .sort((a, b) => a.createdIndex - b.createdIndex)
    .map((obj) => summarizeObject(scene, obj.id))
  const selectedIds = scene.selection.filter((id) => scene.objects[id])
  const sub = scene.subSelection
  return {
    units: { length: 'meters', rotation: 'degrees', up: 'Y', front: '+Z' },
    objectCount: objects.length,
    selectedIds,
    primarySelection: selectedIds[selectedIds.length - 1] ?? null,
    editorMode: view?.editorMode ?? 'object',
    editTargetId: view?.editorMode === 'edit' ? view.editTargetId : null,
    drawPlane: view?.drawPlane ?? null,
    drawTool: view?.drawTool ?? 'line',
    viewMode: view?.viewMode ?? 'rendered',
    selectionMode: view?.selectionMode ?? 'object',
    subSelection: sub && scene.objects[sub.objectId] ? { ...sub, label: `${sub.kind} #${sub.index}` } : null,
    objects,
    spatialRelationships: relationships(objects),
  }
}

function summarizeObject(scene: SceneState, id: string): ObjectSummary {
  const obj = scene.objects[id]
  const world = roundTransform(decomposeMatrix(worldMatrix(scene, id)))
  const bounds = worldBounds(scene, id)
  let vertexCount = 0
  let edgeCount = 0
  let faceCount = 0
  let triangleCount = 0
  let edited = false
  if (obj.mesh) {
    vertexCount = obj.mesh.positions.length
    edgeCount = meshEdges(obj.mesh).length
    faceCount = obj.mesh.faces.length
    triangleCount = meshTriangleCount(obj.mesh)
    edited = obj.mesh.edited
  } else if (obj.kind === 'mesh' && obj.geometry) {
    const stats = geometryStats(obj.geometry)
    vertexCount = stats.vertices
    triangleCount = stats.triangles
  }
  return {
    id: obj.id,
    name: obj.name,
    kind: obj.kind,
    primitive: obj.primitive ?? null,
    parentId: obj.parentId,
    childIds: childrenOf(scene, obj.id).map((child) => child.id),
    visible: obj.visible,
    locked: obj.locked,
    transform: obj.transform,
    world,
    bounds: {
      min: roundVec(bounds.min),
      max: roundVec(bounds.max),
      center: roundVec(bounds.center),
      size: roundVec(bounds.size),
    },
    geometry: obj.geometry ?? null,
    material: obj.material ?? null,
    vertexCount,
    edgeCount,
    faceCount,
    triangleCount,
    edited,
  }
}

function roundVec(value: { x: number; y: number; z: number }) {
  const places = 4
  const factor = 10 ** places
  const round = (n: number) => Math.round(n * factor) / factor
  return { x: round(value.x), y: round(value.y), z: round(value.z) }
}

function relationships(objects: ObjectSummary[]): string[] {
  const spatial: string[] = []
  const parents: string[] = []
  const meshes = objects.filter((obj) => obj.kind === 'mesh' && obj.visible)
  for (const above of meshes) {
    if (Math.abs(above.bounds.min.y) <= 0.02) spatial.push(`${above.id} rests on the ground`)
    for (const below of meshes) {
      if (above.id === below.id) continue
      const xOverlap = above.bounds.min.x < below.bounds.max.x - 0.01 && above.bounds.max.x > below.bounds.min.x + 0.01
      const zOverlap = above.bounds.min.z < below.bounds.max.z - 0.01 && above.bounds.max.z > below.bounds.min.z + 0.01
      const touching = Math.abs(above.bounds.min.y - below.bounds.max.y) <= 0.03
      const higher = above.bounds.center.y > below.bounds.center.y
      if (xOverlap && zOverlap && touching && higher) spatial.push(`${above.id} sits on ${below.id}`)
    }
  }
  for (const obj of objects) {
    if (obj.parentId) parents.push(`${obj.id} is parented to ${obj.parentId}`)
  }
  return [...spatial, ...parents].slice(0, 48)
}
