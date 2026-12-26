import { extrudeFaceScaled } from './extrudeScale.ts'
import { fillMesh } from './fill.ts'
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
import type { EditOp, EditOpTool, EditStack, EditableMesh, SceneObject, SubElementKind, SubSelection, Vec3 } from './types.ts'

const PARAMETRIC = new Set<EditOpTool>(['bevel', 'chamfer', 'loopCut', 'inset', 'subdivide', 'merge', 'extrude'])

const COMMAND_TOOL: Record<string, EditOpTool> = {
  bevel: 'bevel',
  chamfer: 'chamfer',
  loop_cut: 'loopCut',
  inset_faces: 'inset',
  subdivide: 'subdivide',
  merge_vertices: 'merge',
  extrude_face: 'extrude',
  fill: 'fill',
  dissolve: 'dissolve',
  bridge: 'bridge',
  flip_normals: 'flipNormals',
  knife: 'knife',
}

const LABELS: Record<EditOpTool, string> = {
  bevel: 'Bevel',
  chamfer: 'Chamfer',
  loopCut: 'Loop Cut',
  inset: 'Inset',
  subdivide: 'Subdivide',
  merge: 'Merge',
  extrude: 'Extrude',
  fill: 'Fill',
  dissolve: 'Dissolve',
  bridge: 'Bridge',
  flipNormals: 'Flip Normals',
  knife: 'Knife',
}

export function recordEditCommand(
  object: SceneObject,
  beforeMesh: EditableMesh,
  command: string,
  args: Record<string, unknown>,
  selection: SubSelection[],
) {
  const tool = COMMAND_TOOL[command]
  if (!tool || !object.mesh) return
  if (!PARAMETRIC.has(tool) && !object.editStack) return
  const resolved = resolveArgs(tool, args, selection, object.id)
  if (!object.editStack) {
    object.editStack = { baseMesh: structuredClone(beforeMesh), ops: [], nextOp: 1 }
  }
  const stack = object.editStack
  stack.ops.push({
    id: `op_${stack.nextOp}`,
    tool,
    label: LABELS[tool],
    enabled: true,
    args: resolved,
  })
  stack.nextOp += 1
}

export function replayEditStack(object: SceneObject) {
  const stack = object.editStack
  if (!stack) return
  let mesh = structuredClone(stack.baseMesh)
  for (const op of stack.ops) {
    op.warning = false
    if (!op.enabled) continue
    try {
      mesh = finalizeEditedMesh(applyOp(mesh, op))
    } catch {
      op.warning = true
    }
  }
  object.mesh = mesh
}

export function bakeEditStack(object: SceneObject) {
  if (!object.editStack) return
  delete object.editStack
}

function applyOp(mesh: EditableMesh, op: EditOp): EditableMesh {
  const args = op.args
  if (op.tool === 'bevel') {
    return bevelMesh(mesh, kindOf(args.kind), indexList(args.indices), {
      width: numberOf(args.width, 0.1),
      segments: Math.round(numberOf(args.segments, 3)),
      profile: numberOf(args.profile, 0.65),
    })
  }
  if (op.tool === 'chamfer') {
    return bevelMesh(mesh, kindOf(args.kind), indexList(args.indices), { width: numberOf(args.width, 0.1), segments: 1, profile: 0 })
  }
  if (op.tool === 'loopCut') return loopCutMesh(mesh, numberOf(args.edge, 0), Math.round(numberOf(args.cuts, 1)), numberOf(args.slide, 0.5))
  if (op.tool === 'inset') {
    return insetFaces(mesh, indexList(args.faces), numberOf(args.thickness, 0.1), numberOf(args.depth, 0), args.individual !== false)
  }
  if (op.tool === 'subdivide') return subdivideMesh(mesh, kindOf(args.kind), indexList(args.indices), Math.round(numberOf(args.cuts, 1)))
  if (op.tool === 'merge') {
    const mode = args.mode === 'first' || args.mode === 'last' || args.mode === 'distance' ? args.mode : 'center'
    return mergeVertices(mesh, indexList(args.indices), mode, numberOf(args.threshold, 0.001))
  }
  if (op.tool === 'extrude') return extrudeFaceScaled(mesh, numberOf(args.faceIndex, 0), numberOf(args.distance, 0), numberOf(args.scale, 1))
  if (op.tool === 'fill') {
    return fillMesh(mesh, {
      vertices: Array.isArray(args.vertices) ? indexList(args.vertices) : undefined,
      edges: Array.isArray(args.edges) ? indexList(args.edges) : undefined,
    }).mesh
  }
  if (op.tool === 'dissolve') return dissolveSelection(mesh, kindOf(args.kind), indexList(args.indices))
  if (op.tool === 'bridge') return bridgeSelection(mesh, kindOf(args.kind), indexList(args.indices))
  if (op.tool === 'flipNormals') {
    const faces = Array.isArray(args.faces) ? indexList(args.faces) : null
    return flipNormals(mesh, faces && faces.length > 0 ? faces : null)
  }
  if (op.tool === 'knife') return knifeCut(mesh, pointList(args.points))
  throw new Error('Unknown edit.')
}

function resolveArgs(tool: EditOpTool, args: Record<string, unknown>, selection: SubSelection[], objectId: string): Record<string, unknown> {
  const mine = selection.filter((item) => item.objectId === objectId)
  const kind = args.kind === 'vertex' || args.kind === 'edge' || args.kind === 'face' ? args.kind : mine[0]?.kind
  const indices = Array.isArray(args.indices) ? indexList(args.indices) : mine.filter((item) => !kind || item.kind === kind).map((item) => item.index)
  if (tool === 'bevel' || tool === 'chamfer' || tool === 'subdivide' || tool === 'dissolve' || tool === 'bridge') {
    return { ...pick(args, ['width', 'segments', 'profile', 'cuts']), kind, indices }
  }
  if (tool === 'loopCut') return pick(args, ['edge', 'cuts', 'slide'])
  if (tool === 'inset') {
    const faces = Array.isArray(args.faces) ? indexList(args.faces) : mine.filter((item) => item.kind === 'face').map((item) => item.index)
    return { faces, thickness: numberOf(args.thickness, 0.1), depth: numberOf(args.depth, 0), individual: args.individual !== false }
  }
  if (tool === 'merge') {
    const vertexIndices = Array.isArray(args.indices) ? indexList(args.indices) : mine.filter((item) => item.kind === 'vertex').map((item) => item.index)
    return { indices: vertexIndices, mode: args.mode ?? 'center', threshold: numberOf(args.threshold, 0.001) }
  }
  if (tool === 'extrude') return { faceIndex: numberOf(args.faceIndex ?? args.index, 0), distance: numberOf(args.distance, 0), scale: numberOf(args.scale, 1) }
  if (tool === 'fill') {
    const vertices = Array.isArray(args.vertices) ? indexList(args.vertices) : mine.filter((item) => item.kind === 'vertex').map((item) => item.index)
    const edges = Array.isArray(args.edges) ? indexList(args.edges) : mine.filter((item) => item.kind === 'edge').map((item) => item.index)
    return edges.length > 0 && vertices.length === 0 ? { edges } : { vertices }
  }
  if (tool === 'flipNormals') {
    const faces = mine.filter((item) => item.kind === 'face').map((item) => item.index)
    return faces.length > 0 ? { faces } : {}
  }
  if (tool === 'knife') return { points: args.points }
  return { ...args }
}

function pick(args: Record<string, unknown>, keys: string[]) {
  const next: Record<string, unknown> = {}
  for (const key of keys) if (args[key] != null) next[key] = args[key]
  return next
}

function kindOf(value: unknown): SubElementKind {
  if (value === 'vertex' || value === 'edge' || value === 'face') return value
  throw new Error('Missing component kind.')
}

function indexList(value: unknown): number[] {
  if (!Array.isArray(value)) throw new Error('Missing indices.')
  return value.map((item) => {
    if (typeof item !== 'number' || !Number.isInteger(item)) throw new Error('Bad index.')
    return item
  })
}

function pointList(value: unknown): Vec3[] {
  if (!Array.isArray(value)) throw new Error('Missing points.')
  return value.map((point) => {
    if (!point || typeof point !== 'object') throw new Error('Bad point.')
    const record = point as Vec3
    return { x: record.x, y: record.y, z: record.z }
  })
}

function numberOf(value: unknown, fallback: number) {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

export function parseEditStack(value: unknown, parseMesh: (mesh: unknown) => EditableMesh | null): EditStack | undefined {
  if (value == null) return undefined
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const record = value as { baseMesh?: unknown; ops?: unknown; nextOp?: unknown }
  const baseMesh = parseMesh(record.baseMesh)
  if (!baseMesh || !Array.isArray(record.ops)) return undefined
  const ops: EditOp[] = []
  for (const entry of record.ops) {
    if (!entry || typeof entry !== 'object') continue
    const op = entry as EditOp
    if (typeof op.id !== 'string' || typeof op.tool !== 'string' || !op.args || typeof op.args !== 'object') continue
    ops.push({
      id: op.id,
      tool: op.tool,
      label: typeof op.label === 'string' ? op.label : op.tool,
      enabled: op.enabled !== false,
      args: op.args,
      warning: op.warning === true,
    })
  }
  return { baseMesh, ops, nextOp: typeof record.nextOp === 'number' ? record.nextOp : ops.length + 1 }
}
