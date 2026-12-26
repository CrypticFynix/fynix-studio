import { getCameraFocus } from '../lib/cameraFocus.ts'
import { axisPlaneFrame, cameraUpForNormal, frameFromFace, placeUv, projectPointToPlane, projectUv, type PlaneFrame, type Uv } from './drawPlane.ts'
import { enterDrawMode } from './drawSession.ts'
import { fillMesh } from './fill.ts'
import { worldMatrix } from './spatial.ts'
import * as THREE from 'three'
import { arcPoints, circlePoints, ensurePositive, rectanglePoints, regularPolygonPoints } from './drawShapes.ts'
import { fail } from './errors.ts'
import { imprintFace } from './imprint.ts'
import { finalizeEditedMesh } from './meshCommit.ts'
import { claimId, isValidId, prettyName, resolveObject, slug, takeAutoId } from './ids.ts'
import { listedSubSelections, replaceSubSelection } from './selection.ts'
import { DEFAULT_MATERIAL } from './materials.ts'
import { readNumber, readOptionalNumber } from './read.ts'
import type { AppState, AxisPlaneName, DrawPlane, DrawTool, EditableMesh, SceneObject, Vec3 } from './types.ts'
import type { CommandDef, HandlerResult } from './commands.ts'

const DRAW_TOOLS: DrawTool[] = ['line', 'freehand', 'rectangle', 'circle', 'arc', 'polygon']
const AXIS_PLANES: AxisPlaneName[] = ['XY', 'YZ', 'XZ']

type ResolvedPlane =
  | { kind: 'axis'; frame: PlaneFrame; plane: AxisPlaneName }
  | { kind: 'face'; frame: PlaneFrame; objectId: string; faceIndex: number }

export function worldDrawFrame(scene: import('./types.ts').SceneState, plane: import('./types.ts').DrawPlane | null) {
  if (!plane) return null
  if (plane.kind === 'axis') {
    const frame = axisPlaneFrame(plane.plane, plane.origin)
    return { world: frame, local: frame, extent: 6, up: cameraUpForNormal(frame.normal) }
  }
  const obj = scene.objects[plane.objectId]
  if (!obj?.mesh) return null
  const local = frameFromFace(obj.mesh, plane.faceIndex)
  if (!local) return null
  const matrix = worldMatrix(scene, obj.id)
  const world = transformFrame(local, matrix)
  let extent = 1.4
  for (const index of obj.mesh.faces[plane.faceIndex] ?? []) {
    const uv = projectUv(obj.mesh.positions[index], local)
    extent = Math.max(extent, Math.hypot(uv.u, uv.v) * 2.2, 1.4)
  }
  return { world, local, extent, up: cameraUpForNormal(world.normal), objectId: obj.id, faceIndex: plane.faceIndex }
}

function transformFrame(frame: PlaneFrame, matrix: THREE.Matrix4): PlaneFrame {
  const origin = new THREE.Vector3(frame.origin.x, frame.origin.y, frame.origin.z).applyMatrix4(matrix)
  const normalMatrix = new THREE.Matrix3().getNormalMatrix(matrix)
  const map = (vector: { x: number; y: number; z: number }) => {
    const next = new THREE.Vector3(vector.x, vector.y, vector.z).applyMatrix3(normalMatrix).normalize()
    return { x: next.x, y: next.y, z: next.z }
  }
  const normal = map(frame.normal)
  const u = map(frame.u)
  const v = map(frame.v)
  return { origin: { x: origin.x, y: origin.y, z: origin.z }, normal, u, v }
}

export function resolveDrawPlane(state: AppState, plane = state.view.drawPlane): ResolvedPlane {
  if (!plane) fail('Choose a drawing plane first. Use set_draw_plane with XY, YZ, XZ, or a face.')
  if (plane.kind === 'axis') return { kind: 'axis', plane: plane.plane, frame: axisPlaneFrame(plane.plane, plane.origin) }
  const obj = resolveObject(state.scene, plane.objectId)
  if (!obj.mesh) fail(`${obj.name} has no editable mesh.`)
  const frame = frameFromFace(obj.mesh, plane.faceIndex)
  if (!frame) fail(`Face #${plane.faceIndex} does not exist on ${obj.name}.`)
  return { kind: 'face', frame, objectId: obj.id, faceIndex: plane.faceIndex }
}

function readUv(value: unknown, label: string): Uv {
  if (!value || typeof value !== 'object') fail(`${label} must be a point.`)
  const record = value as Record<string, unknown>
  if (typeof record.u === 'number' || typeof record.v === 'number') {
    return { u: readNumber(record.u ?? 0, `${label}.u`), v: readNumber(record.v ?? 0, `${label}.v`) }
  }
  return { u: readNumber(record.x ?? 0, `${label}.x`), v: readNumber(record.y ?? record.z ?? 0, `${label}.y`) }
}

function readUvList(value: unknown, frame: PlaneFrame): Uv[] {
  if (!Array.isArray(value) || value.length === 0) fail('Provide points.')
  return value.map((point, index) => {
    if (!point || typeof point !== 'object') fail(`points[${index}] must be a point.`)
    const record = point as Record<string, unknown>
    if (typeof record.u === 'number' || typeof record.v === 'number') return readUv(point, `points[${index}]`)
    const world = {
      x: readNumber(record.x ?? 0, `points[${index}].x`),
      y: readNumber(record.y ?? 0, `points[${index}].y`),
      z: readNumber(record.z ?? 0, `points[${index}].z`),
    }
    return projectUv(projectPointToPlane(world, frame), frame)
  })
}

function commitShape(state: AppState, resolved: ResolvedPlane, points: Uv[], closed: boolean, name: string): HandlerResult {
  const loop = points.map((point) => ({ ...point }))
  if (closed && loop.length >= 3 && sameUv(loop[0], loop[loop.length - 1])) loop.pop()
  if (closed && loop.length < 3) fail('A closed shape needs at least 3 points.')
  if (!closed && loop.length < 2) fail('A line needs at least 2 points.')
  const ordered = closed ? ensurePositive(loop) : loop
  const worldPoints = ordered.map((point) => placeUv(point, resolved.frame))
  if (resolved.kind === 'face') {
    const obj = state.scene.objects[resolved.objectId]
    if (!obj?.mesh) fail('The drawing face is gone.')
    if (obj.locked) fail(`${obj.name} is locked.`)
    const beforeFaces = obj.mesh.faces.length
    try {
      obj.mesh = finalizeEditedMesh(imprintFace(obj.mesh, resolved.faceIndex, [closed ? [...worldPoints, worldPoints[0]] : worldPoints]))
    } catch (error) {
      fail(error instanceof Error ? error.message : 'Could not draw on that face.')
    }
    obj.mesh.edited = true
    state.scene.selection = [obj.id]
    const faceIndex = obj.mesh.faces.length > beforeFaces ? newestFaceIndex(obj.mesh, worldPoints) : null
    if (closed && faceIndex != null) replaceSubSelection(state.scene, { objectId: obj.id, kind: 'face', index: faceIndex })
    return { label: `Draw on ${obj.name}`, data: { id: obj.id, faceIndex } }
  }
  const mesh: EditableMesh = closed
    ? { positions: worldPoints, faces: [worldPoints.map((_, index) => index)], edited: true }
    : { positions: worldPoints, faces: [], wires: [worldPoints.map((_, index) => index)], edited: true }
  const id = addSketch(state, name, mesh)
  return { label: `Draw ${name}`, data: { id, name, closed } }
}

function newestFaceIndex(mesh: EditableMesh, points: Vec3[]) {
  const center = points.reduce((sum, point) => ({ x: sum.x + point.x, y: sum.y + point.y, z: sum.z + point.z }), { x: 0, y: 0, z: 0 })
  center.x /= points.length
  center.y /= points.length
  center.z /= points.length
  let best = -1
  let bestDistance = Infinity
  let bestArea = Infinity
  mesh.faces.forEach((face, index) => {
    if (face.length < 3) return
    const faceCenter = face.reduce(
      (sum, vertex) => {
        const position = mesh.positions[vertex]
        return { x: sum.x + position.x, y: sum.y + position.y, z: sum.z + position.z }
      },
      { x: 0, y: 0, z: 0 },
    )
    const distance = Math.hypot(faceCenter.x / face.length - center.x, faceCenter.y / face.length - center.y, faceCenter.z / face.length - center.z)
    const area = faceArea(face.map((vertex) => mesh.positions[vertex]))
    const closer = distance < bestDistance - 1e-4
    const tighter = Math.abs(distance - bestDistance) <= 1e-4 && area < bestArea
    if (closer || tighter) {
      bestDistance = distance
      bestArea = area
      best = index
    }
  })
  return best >= 0 ? best : null
}

function faceArea(loop: Vec3[]) {
  let x = 0
  let y = 0
  let z = 0
  for (let index = 0; index < loop.length; index += 1) {
    const current = loop[index]
    const next = loop[(index + 1) % loop.length]
    x += (current.y - next.y) * (current.z + next.z)
    y += (current.z - next.z) * (current.x + next.x)
    z += (current.x - next.x) * (current.y + next.y)
  }
  return Math.hypot(x, y, z)
}

function addSketch(state: AppState, name: string, mesh: EditableMesh) {
  const reserved = new Set(Object.keys(state.scene.objects))
  const fromName = slug(name)
  const id = isValidId(fromName) && !reserved.has(fromName) ? claimId(reserved, fromName) : takeAutoId(reserved, 'sketch')
  const object: SceneObject = {
    id,
    name: prettyName(id),
    kind: 'mesh',
    parentId: null,
    visible: true,
    locked: false,
    transform: { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 } },
    material: { ...DEFAULT_MATERIAL, color: '#d7efe4', roughness: 0.48, emissive: '#123028', emissiveIntensity: 0.08 },
    mesh,
    createdIndex: state.scene.nextIndex,
  }
  state.scene.nextIndex += 1
  if (name.trim()) object.name = name.trim()
  state.scene.objects[id] = object
  state.scene.selection = [id]
  replaceSubSelection(state.scene, null)
  return id
}

function sameUv(a: Uv, b: Uv) {
  return Math.hypot(a.u - b.u, a.v - b.v) < 1e-5
}

function setDrawPlane(state: AppState, args: Record<string, unknown>): HandlerResult {
  let drawPlane: DrawPlane
  if (typeof args.objectId === 'string' || typeof args.id === 'string') {
    const obj = resolveObject(state.scene, String(args.objectId ?? args.id))
    if (!obj.mesh) fail(`${obj.name} has no editable mesh.`)
    const faceIndex = readNumber(args.faceIndex ?? args.index, 'faceIndex')
    if (!obj.mesh.faces[faceIndex]) fail(`Face #${faceIndex} does not exist on ${obj.name}.`)
    drawPlane = { kind: 'face', objectId: obj.id, faceIndex }
    state.scene.selection = [obj.id]
  } else {
    const axis = args.axis === 'x' || args.axis === 'y' || args.axis === 'z' ? args.axis : null
    const plane = axis === 'x' ? 'YZ' : axis === 'y' ? 'XZ' : axis === 'z' ? 'XY' : args.plane
    if (axis) state.view.drawAxis = axis
    if (plane !== 'XY' && plane !== 'YZ' && plane !== 'XZ') fail('plane must be XY, YZ, or XZ, or pass objectId and faceIndex.')
    const origin = args.origin && typeof args.origin === 'object'
      ? {
          x: readNumber((args.origin as Record<string, unknown>).x ?? 0, 'origin.x'),
          y: readNumber((args.origin as Record<string, unknown>).y ?? 0, 'origin.y'),
          z: readNumber((args.origin as Record<string, unknown>).z ?? 0, 'origin.z'),
        }
      : getCameraFocus()
    drawPlane = { kind: 'axis', plane, origin }
  }
  enterDrawMode(state)
  state.view.drawPlane = drawPlane
  return { label: drawPlane.kind === 'axis' ? `Draw on ${drawPlane.plane}` : 'Draw on face', data: { drawPlane } }
}

function setDrawTool(state: AppState, args: Record<string, unknown>): HandlerResult {
  const tool = args.tool
  if (typeof tool !== 'string' || !DRAW_TOOLS.includes(tool as DrawTool)) fail(`tool must be ${DRAW_TOOLS.join(', ')}.`)
  state.view.drawTool = tool as DrawTool
  enterDrawMode(state)
  return { label: `Draw ${tool}`, data: { tool } }
}

const pointSchema = {
  type: 'object',
  properties: { u: { type: 'number' }, v: { type: 'number' }, x: { type: 'number' }, y: { type: 'number' }, z: { type: 'number' } },
} as const

const drawnFaceSchema = {
  type: 'object',
  description: 'Command result data. faceIndex is the face the shape produced.',
  properties: {
    id: { type: 'string', description: 'Object that received the stroke, or the new sketch.' },
    faceIndex: {
      type: 'number',
      description: 'Index of the new face. A closed shape drawn on a host face returns the inner face, so a later extrude_face can target it. Null when the stroke only imprints edges and does not split the face.',
    },
  },
} as const

export const DRAW_COMMANDS: CommandDef[] = [
  {
    name: 'set_draw_plane',
    undoable: false,
    description: 'Choose the drawing plane and enter Draw mode. Pass plane XY, YZ, or XZ to draw on that axis plane through the camera focus (or origin). Pass objectId and faceIndex to draw on a mesh face. View state, not undone.',
    inputSchema: {
      type: 'object',
      properties: {
        plane: { type: 'string', enum: AXIS_PLANES },
        axis: { type: 'string', enum: ['x', 'y', 'z'] },
        origin: { type: 'object', properties: { x: { type: 'number' }, y: { type: 'number' }, z: { type: 'number' } } },
        objectId: { type: 'string' },
        id: { type: 'string' },
        faceIndex: { type: 'number' },
      },
    },
    run: setDrawPlane,
  },
  {
    name: 'set_draw_tool',
    undoable: false,
    description: 'Choose the Draw mode tool: line, freehand, rectangle, circle, arc, or polygon. Enters Draw mode. View state, not undone.',
    inputSchema: { type: 'object', required: ['tool'], properties: { tool: { type: 'string', enum: DRAW_TOOLS } } },
    run: setDrawTool,
  },
  {
    name: 'draw_polyline',
    undoable: true,
    description: 'Draw a polyline on the active drawing plane. points are {u,v} plane coordinates or {x,y,z} positions, which are projected onto the plane. closed true makes an n-gon face. On an object face the stroke is imprinted: a closed loop splits out an inner face and leaves the host as a face with a hole, and an open edge-to-edge stroke splits the face in two. An open stroke that does not divide the face is a selectable edge. Returns data.faceIndex for the new face, or null when no face was created. Otherwise the stroke becomes a Sketch or Line object.',
    outputSchema: drawnFaceSchema,
    inputSchema: {
      type: 'object',
      required: ['points'],
      properties: { points: { type: 'array', items: pointSchema }, closed: { type: 'boolean' } },
    },
    run: (state, args) => {
      const resolved = resolveDrawPlane(state)
      const points = readUvList(args.points, resolved.frame)
      const closed = args.closed === true
      return commitShape(state, resolved, points, closed, closed ? 'Sketch' : 'Line')
    },
  },
  {
    name: 'draw_line',
    undoable: true,
    description: 'Draw a straight line between two points on the active drawing plane. Same point format as draw_polyline. On a face, a line that runs edge to edge splits that face and returns data.faceIndex for one of the new faces. A line that stops inside the face is imprinted as a selectable edge and returns faceIndex null.',
    outputSchema: drawnFaceSchema,
    inputSchema: { type: 'object', required: ['a', 'b'], properties: { a: pointSchema, b: pointSchema } },
    run: (state, args) => {
      const resolved = resolveDrawPlane(state)
      const points = [readUv(args.a, 'a'), readUv(args.b, 'b')]
      if (typeof (args.a as { u?: number } | undefined)?.u !== 'number' && args.a && typeof args.a === 'object' && 'x' in (args.a as object)) {
        points[0] = projectUv(projectPointToPlane(args.a as Vec3, resolved.frame), resolved.frame)
        points[1] = projectUv(projectPointToPlane(args.b as Vec3, resolved.frame), resolved.frame)
      }
      return commitShape(state, resolved, points, false, 'Line')
    },
  },
  {
    name: 'draw_rectangle',
    undoable: true,
    description: 'Draw an axis-aligned rectangle on the active drawing plane from corner a to corner b, in plane coordinates {u,v}. Closed, so it becomes a face. On a host face, data.faceIndex is the new inner rectangle.',
    outputSchema: drawnFaceSchema,
    inputSchema: { type: 'object', required: ['a', 'b'], properties: { a: pointSchema, b: pointSchema } },
    run: (state, args) => {
      const resolved = resolveDrawPlane(state)
      return commitShape(state, resolved, rectanglePoints(readUv(args.a, 'a'), readUv(args.b, 'b')), true, 'Rectangle')
    },
  },
  {
    name: 'draw_circle',
    undoable: true,
    description: 'Draw a circle on the active drawing plane. center is {u,v}, radius is meters. segments defaults to 32. On a host face the circle becomes its own face and data.faceIndex is that inner face, ready for extrude_face. On an empty plane the result is one n-gon face.',
    outputSchema: drawnFaceSchema,
    inputSchema: {
      type: 'object',
      required: ['center', 'radius'],
      properties: { center: pointSchema, radius: { type: 'number' }, segments: { type: 'number' } },
    },
    run: (state, args) => {
      const resolved = resolveDrawPlane(state)
      const radius = readNumber(args.radius, 'radius')
      if (radius <= 0) fail('Radius must be positive.')
      const segments = readOptionalNumber(args.segments, 'segments') ?? 32
      return commitShape(state, resolved, circlePoints(readUv(args.center, 'center'), radius, segments), true, 'Circle')
    },
  },
  {
    name: 'draw_arc',
    undoable: true,
    description: 'Draw the arc that passes through three points a, through, and b on the active drawing plane. The result is an open wire. On a host face it is a selectable edge unless it runs edge to edge and splits the face, in which case data.faceIndex is one of the new faces.',
    outputSchema: drawnFaceSchema,
    inputSchema: { type: 'object', required: ['a', 'through', 'b'], properties: { a: pointSchema, through: pointSchema, b: pointSchema, segments: { type: 'number' } } },
    run: (state, args) => {
      const resolved = resolveDrawPlane(state)
      const points = arcPoints(readUv(args.a, 'a'), readUv(args.through, 'through'), readUv(args.b, 'b'), readOptionalNumber(args.segments, 'segments') ?? 24)
      if (!points) fail('Those three points are colinear, so they do not define an arc.')
      return commitShape(state, resolved, points, false, 'Arc')
    },
  },
  {
    name: 'draw_polygon',
    undoable: true,
    description: 'Draw a regular polygon on the active drawing plane. center is {u,v}, radius is meters, sides defaults to 6. On a host face, data.faceIndex is the new inner face.',
    outputSchema: drawnFaceSchema,
    inputSchema: {
      type: 'object',
      required: ['center', 'radius'],
      properties: { center: pointSchema, radius: { type: 'number' }, sides: { type: 'number' } },
    },
    run: (state, args) => {
      const resolved = resolveDrawPlane(state)
      const radius = readNumber(args.radius, 'radius')
      if (radius <= 0) fail('Radius must be positive.')
      return commitShape(state, resolved, regularPolygonPoints(readUv(args.center, 'center'), radius, readOptionalNumber(args.sides, 'sides') ?? 6), true, 'Polygon')
    },
  },
  {
    name: 'fill',
    undoable: true,
    description: 'Fill the selection on a mesh or sketch. Two vertices create an edge between them; if both lie on one face, that face is split. Three or more vertices, or edges that form a loop, create one face. The loop follows edge connectivity when the selection is a path or a cycle, otherwise the vertices are sorted around a best-fit plane. Winding matches neighboring faces when the loop is a hole, and points along the positive dominant axis otherwise. Existing vertices are reused, so the mesh stays welded. Pass vertices or edges as index lists, or select them first (Shift-click to select several).',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        vertices: { type: 'array', items: { type: 'number' } },
        edges: { type: 'array', items: { type: 'number' } },
      },
    },
    run: fillCommand,
  },
  {
    name: 'split_face',
    undoable: true,
    description: 'Imprint polylines onto a mesh face. points are local {x,y,z} positions, or pass polylines as an array of point arrays. Equivalent to drawing on that face. A closed loop returns data.faceIndex for the new inner face. Example: a diagonal across a quad splits it into two triangles.',
    outputSchema: drawnFaceSchema,
    inputSchema: {
      type: 'object',
      required: ['id', 'faceIndex'],
      properties: {
        id: { type: 'string' },
        faceIndex: { type: 'number' },
        points: { type: 'array', items: pointSchema },
        closed: { type: 'boolean' },
        polylines: { type: 'array', items: { type: 'array', items: pointSchema } },
      },
    },
    run: (state, args) => {
      const obj = resolveObject(state.scene, String(args.id))
      if (!obj.mesh) fail(`${obj.name} has no editable mesh.`)
      if (obj.locked) fail(`${obj.name} is locked.`)
      const hostFace = readNumber(args.faceIndex, 'faceIndex')
      const polylines: Vec3[][] = []
      if (Array.isArray(args.polylines)) {
        for (const line of args.polylines) {
          if (!Array.isArray(line)) continue
          polylines.push(line.map((point) => readVec(point)))
        }
      } else if (Array.isArray(args.points)) {
        const points = args.points.map((point) => readVec(point))
        polylines.push(args.closed === true ? [...points, points[0]] : points)
      } else fail('Provide points or polylines.')
      const beforeFaces = obj.mesh.faces.length
      try {
        obj.mesh = finalizeEditedMesh(imprintFace(obj.mesh, hostFace, polylines))
      } catch (error) {
        fail(error instanceof Error ? error.message : 'Could not split that face.')
      }
      state.scene.selection = [obj.id]
      const created = obj.mesh.faces.length > beforeFaces ? newestFaceIndex(obj.mesh, polylines.flat()) : null
      if (created != null) replaceSubSelection(state.scene, { objectId: obj.id, kind: 'face', index: created })
      return { label: `Split face #${hostFace}`, data: { id: obj.id, faceIndex: created } }
    },
  },
]

function fillCommand(state: AppState, args: Record<string, unknown>): HandlerResult {
  const vertices = readIndexList(args.vertices, 'vertices')
  const edges = readIndexList(args.edges, 'edges')
  const hinted = state.scene.subSelection?.objectId
  const token = typeof args.id === 'string'
    ? args.id
    : hinted || state.view.editTargetId || state.scene.selection[state.scene.selection.length - 1]
  if (!token) fail('Select a mesh to fill.')
  const obj = resolveObject(state.scene, token)
  if (!obj.mesh) fail(`${obj.name} has no editable mesh.`)
  if (obj.locked) fail(`${obj.name} is locked.`)
  const selected = listedSubSelections(state.scene).filter((item) => item.objectId === obj.id)
  const selectedVertices = selected.filter((item) => item.kind === 'vertex').map((item) => item.index)
  const selectedEdges = selected.filter((item) => item.kind === 'edge').map((item) => item.index)
  const useEdges = edges ?? (vertices ? null : selectedEdges.length > 0 && selectedVertices.length === 0 ? selectedEdges : null)
  const useVertices = vertices ?? (useEdges ? null : selectedVertices.length >= 2 ? selectedVertices : null)
  if (!useEdges && !useVertices) {
    fail('Select two vertices, three or more vertices, or a closed loop of edges.')
  }
  let outcome
  try {
    outcome = fillMesh(obj.mesh, { vertices: useVertices ?? undefined, edges: useEdges ?? undefined })
  } catch (error) {
    fail(error instanceof Error ? error.message : 'Could not fill that selection.')
  }
  obj.mesh = finalizeEditedMesh(outcome.mesh)
  state.scene.selection = [obj.id]
  if (outcome.action === 'face' && outcome.faceIndex != null) {
    replaceSubSelection(state.scene, { objectId: obj.id, kind: 'face', index: outcome.faceIndex })
  }
  const label = outcome.action === 'face' ? `Fill face on ${obj.name}` : `Fill edge on ${obj.name}`
  return { label, data: { id: obj.id, action: outcome.action, faceIndex: outcome.faceIndex ?? null } }
}

function readIndexList(value: unknown, label: string): number[] | null {
  if (value == null) return null
  if (!Array.isArray(value) || value.length === 0) fail(`${label} must be a list of indices.`)
  return value.map((item, index) => {
    if (typeof item !== 'number' || !Number.isInteger(item)) fail(`${label}[${index}] must be an integer.`)
    return item
  })
}

function readVec(value: unknown): Vec3 {
  if (!value || typeof value !== 'object') fail('A point must be an object.')
  const record = value as Record<string, unknown>
  return {
    x: readNumber(record.x ?? 0, 'x'),
    y: readNumber(record.y ?? 0, 'y'),
    z: readNumber(record.z ?? 0, 'z'),
  }
}
