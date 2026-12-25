import { fail } from './errors.ts'
import { finalizeEditedMesh } from './meshCommit.ts'
import {
  bevelMesh,
  bridgeSelection,
  dissolveSelection,
  flipNormals,
  insetFaces,
  knifeCut,
  loopCutMesh,
  mergeVertices,
  subdivideMesh,
} from './modelTools.ts'
import { readNumber, readOptionalNumber } from './read.ts'
import { listedSubSelections, replaceSubSelection } from './selection.ts'
import { resolveObject } from './ids.ts'
import type { AppState, SubElementKind, Vec3 } from './types.ts'

export type ModelHandlerResult = { data?: unknown; label?: string; silent?: boolean }

function editTarget(state: AppState, args: Record<string, unknown>) {
  const items = listedSubSelections(state.scene)
  const token = typeof args.id === 'string' ? args.id : items[0]?.objectId ?? state.view.editTargetId ?? state.scene.selection[state.scene.selection.length - 1]
  if (!token) fail('Select a mesh to edit.')
  const obj = resolveObject(state.scene, token)
  if (!obj.mesh) fail(`${obj.name} has no mesh.`)
  if (obj.locked) fail(`${obj.name} is locked.`)
  return obj
}

function selectionOf(state: AppState, args: Record<string, unknown>, fallback: SubElementKind) {
  const items = listedSubSelections(state.scene)
  const kind = args.kind === 'vertex' || args.kind === 'edge' || args.kind === 'face' ? args.kind : items[0]?.kind ?? fallback
  const indices = Array.isArray(args.indices)
    ? args.indices.map((value, index) => {
      if (typeof value !== 'number' || !Number.isInteger(value)) fail(`indices[${index}] must be an index.`)
      return value
    })
    : items.filter((item) => item.kind === kind).map((item) => item.index)
  return { kind: kind as SubElementKind, indices }
}

function commit(state: AppState, id: string, mesh: ReturnType<typeof bevelMesh>, label: string): ModelHandlerResult {
  const obj = state.scene.objects[id]
  obj.mesh = finalizeEditedMesh(mesh)
  state.scene.selection = [id]
  replaceSubSelection(state.scene, null)
  return { label, data: { id, faces: obj.mesh.faces.length, vertices: obj.mesh.positions.length } }
}

function run(state: AppState, args: Record<string, unknown>, label: string, edit: (mesh: NonNullable<AppState['scene']['objects'][string]['mesh']>) => ReturnType<typeof bevelMesh>) {
  const obj = editTarget(state, args)
  try {
    return commit(state, obj.id, edit(obj.mesh!), label)
  } catch (error) {
    fail(error instanceof Error ? error.message : label)
  }
}

export function bevelCommand(state: AppState, args: Record<string, unknown>): ModelHandlerResult {
  const picked = selectionOf(state, args, 'edge')
  if (picked.indices.length === 0) fail('Select edges, vertices, or faces to bevel.')
  const width = readOptionalNumber(args.width, 'width') ?? 0.1
  const segments = Math.round(readOptionalNumber(args.segments, 'segments') ?? 3)
  const profile = readOptionalNumber(args.profile, 'profile') ?? 0.65
  return run(state, args, 'Bevel', (mesh) => bevelMesh(mesh, picked.kind, picked.indices, { width, segments, profile }))
}

export function chamferCommand(state: AppState, args: Record<string, unknown>): ModelHandlerResult {
  const picked = selectionOf(state, args, 'edge')
  if (picked.indices.length === 0) fail('Select edges, vertices, or faces to chamfer.')
  const width = readOptionalNumber(args.width, 'width') ?? 0.1
  return run(state, args, 'Chamfer', (mesh) => bevelMesh(mesh, picked.kind, picked.indices, { width, segments: 1, profile: 0 }))
}

export function loopCutCommand(state: AppState, args: Record<string, unknown>): ModelHandlerResult {
  const edge = readNumber(args.edge, 'edge')
  const cuts = Math.round(readOptionalNumber(args.cuts, 'cuts') ?? 1)
  const slide = readOptionalNumber(args.slide, 'slide') ?? 0.5
  return run(state, args, 'Loop cut', (mesh) => loopCutMesh(mesh, edge, cuts, slide))
}

export function insetCommand(state: AppState, args: Record<string, unknown>): ModelHandlerResult {
  const picked = selectionOf(state, args, 'face')
  const faces = Array.isArray(args.faces) ? args.faces.map((value) => Number(value)) : picked.indices
  if (faces.length === 0) fail('Select a face to inset.')
  const thickness = readOptionalNumber(args.thickness, 'thickness') ?? 0.1
  const depth = readOptionalNumber(args.depth, 'depth') ?? 0
  const individual = args.individual !== false
  return run(state, args, thickness < 0 ? 'Outset' : 'Inset', (mesh) => insetFaces(mesh, faces, thickness, depth, individual))
}

export function subdivideCommand(state: AppState, args: Record<string, unknown>): ModelHandlerResult {
  const picked = selectionOf(state, args, 'face')
  if (picked.indices.length === 0) fail('Select faces or edges to subdivide.')
  const cuts = Math.round(readOptionalNumber(args.cuts, 'cuts') ?? 1)
  return run(state, args, 'Subdivide', (mesh) => subdivideMesh(mesh, picked.kind, picked.indices, cuts))
}

export function mergeCommand(state: AppState, args: Record<string, unknown>): ModelHandlerResult {
  const picked = selectionOf(state, args, 'vertex')
  const mode = args.mode === 'first' || args.mode === 'last' || args.mode === 'distance' || args.mode === 'center' ? args.mode : 'center'
  const threshold = readOptionalNumber(args.threshold, 'threshold') ?? 0.001
  const indices = Array.isArray(args.indices) ? picked.indices : picked.kind === 'vertex' ? picked.indices : []
  return run(state, args, 'Merge', (mesh) => mergeVertices(mesh, indices, mode, threshold))
}

export function dissolveCommand(state: AppState, args: Record<string, unknown>): ModelHandlerResult {
  const picked = selectionOf(state, args, 'edge')
  if (picked.indices.length === 0) fail('Select vertices, edges, or faces to dissolve.')
  return run(state, args, 'Dissolve', (mesh) => dissolveSelection(mesh, picked.kind, picked.indices))
}

export function bridgeCommand(state: AppState, args: Record<string, unknown>): ModelHandlerResult {
  const picked = selectionOf(state, args, 'face')
  if (picked.indices.length === 0) fail('Select two faces or two edge loops to bridge.')
  return run(state, args, 'Bridge', (mesh) => bridgeSelection(mesh, picked.kind, picked.indices))
}

export function knifeCommand(state: AppState, args: Record<string, unknown>): ModelHandlerResult {
  if (!Array.isArray(args.points) || args.points.length < 2) fail('Knife needs at least two points.')
  const points = args.points.map((point, index) => {
    if (!point || typeof point !== 'object') fail(`points[${index}] must be a point.`)
    const record = point as Vec3
    if (![record.x, record.y, record.z].every((value) => typeof value === 'number' && Number.isFinite(value))) fail(`points[${index}] must be a point.`)
    return { x: record.x, y: record.y, z: record.z }
  })
  return run(state, args, 'Knife', (mesh) => knifeCut(mesh, points))
}

export function flipCommand(state: AppState, args: Record<string, unknown>): ModelHandlerResult {
  const picked = selectionOf(state, args, 'face')
  const faces = picked.kind === 'face' && picked.indices.length > 0 ? picked.indices : null
  return run(state, args, 'Flip normals', (mesh) => flipNormals(mesh, faces))
}
