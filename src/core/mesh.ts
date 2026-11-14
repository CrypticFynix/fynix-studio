import earcut from 'earcut'
import { frameFromFace, projectUv } from './drawPlane.ts'
import { cloneFaceMaterials, extendFaceMaterials } from './faceMaterials.ts'
import type { EditableMesh, GeometryParams, SubElementKind, Vec3 } from './types.ts'

export type MeshEdge = {
  index: number
  a: number
  b: number
  faceIndices: number[]
}

export type SubElementHit = {
  kind: SubElementKind
  index: number
  point: Vec3
}

const EPS = 1e-6

export function meshEdges(mesh: EditableMesh): MeshEdge[] {
  const map = new Map<string, { a: number; b: number; faceIndices: number[] }>()
  const add = (a: number, b: number, faceIndex: number | null) => {
    const lo = Math.min(a, b)
    const hi = Math.max(a, b)
    const key = `${lo}:${hi}`
    const existing = map.get(key)
    if (existing) {
      if (faceIndex != null && !existing.faceIndices.includes(faceIndex)) existing.faceIndices.push(faceIndex)
    } else map.set(key, { a: lo, b: hi, faceIndices: faceIndex == null ? [] : [faceIndex] })
  }
  mesh.faces.forEach((face, faceIndex) => {
    for (let i = 0; i < face.length; i += 1) add(face[i], face[(i + 1) % face.length], faceIndex)
    for (const hole of mesh.holes?.[faceIndex] ?? []) {
      for (let i = 0; i < hole.length; i += 1) add(hole[i], hole[(i + 1) % hole.length], faceIndex)
    }
  })
  for (const wire of mesh.wires ?? []) {
    for (let i = 0; i < wire.length - 1; i += 1) add(wire[i], wire[i + 1], null)
  }
  return [...map.values()].map((edge, index) => ({ index, ...edge }))
}

export function meshTriangleCount(mesh: EditableMesh) {
  return meshToTriangles(mesh).length
}

export function meshBounds(mesh: EditableMesh) {
  let min = { x: Infinity, y: Infinity, z: Infinity }
  let max = { x: -Infinity, y: -Infinity, z: -Infinity }
  for (const position of mesh.positions) {
    min = { x: Math.min(min.x, position.x), y: Math.min(min.y, position.y), z: Math.min(min.z, position.z) }
    max = { x: Math.max(max.x, position.x), y: Math.max(max.y, position.y), z: Math.max(max.z, position.z) }
  }
  if (!Number.isFinite(min.x)) return { min: { x: 0, y: 0, z: 0 }, max: { x: 0, y: 0, z: 0 } }
  return { min, max }
}

export function faceNormal(mesh: EditableMesh, faceIndex: number): Vec3 {
  const face = mesh.faces[faceIndex] ?? []
  let x = 0
  let y = 0
  let z = 0
  for (let i = 0; i < face.length; i += 1) {
    const current = mesh.positions[face[i]]
    const next = mesh.positions[face[(i + 1) % face.length]]
    if (!current || !next) continue
    x += (current.y - next.y) * (current.z + next.z)
    y += (current.z - next.z) * (current.x + next.x)
    z += (current.x - next.x) * (current.y + next.y)
  }
  const length = Math.hypot(x, y, z) || 1
  return { x: x / length, y: y / length, z: z / length }
}

export function faceCenter(mesh: EditableMesh, faceIndex: number): Vec3 {
  return average(faceVertexIndices(mesh, faceIndex).map((index) => mesh.positions[index]))
}

export function elementCenter(mesh: EditableMesh, kind: SubElementKind, index: number): Vec3 {
  return average(elementVertexIndices(mesh, kind, index).map((vertex) => mesh.positions[vertex]))
}

export function elementVertexIndices(mesh: EditableMesh, kind: SubElementKind, index: number): number[] {
  if (kind === 'vertex') return mesh.positions[index] ? [index] : []
  if (kind === 'edge') {
    const edge = meshEdges(mesh)[index]
    return edge ? [edge.a, edge.b] : []
  }
  return faceVertexIndices(mesh, index)
}

export function buildEditableMesh(geometry: GeometryParams): EditableMesh {
  switch (geometry.type) {
    case 'box':
      return buildBox(geometry.width, geometry.height, geometry.depth, geometry.widthSegments, geometry.heightSegments, geometry.depthSegments)
    case 'plane':
      return buildPlane(geometry.width, geometry.height, geometry.widthSegments, geometry.heightSegments)
    case 'sphere':
      return buildSphere(geometry.radius, geometry.widthSegments, geometry.heightSegments)
    case 'cylinder':
      return buildCylinder(geometry.radiusTop, geometry.radiusBottom, geometry.height, geometry.radialSegments)
    case 'cone':
      return buildCylinder(0, geometry.radius, geometry.height, geometry.radialSegments)
    case 'torus':
      return buildTorus(geometry.radius, geometry.tube, geometry.radialSegments, geometry.tubularSegments)
    case 'pyramid':
      return buildPyramid(geometry.width, geometry.depth, geometry.height)
  }
}

/** Open sheets and non-manifold surfaces need both sides. A closed solid keeps front faces only. */
export function meshRendersDoubleSided(mesh: EditableMesh) {
  if (mesh.faces.length === 0) return false
  const edges = meshEdges(mesh)
  if (edges.length === 0) return true
  return edges.some((edge) => edge.faceIndices.length !== 2)
}

export function extrudeFace(mesh: EditableMesh, faceIndex: number, distance: number): EditableMesh {
  const face = mesh.faces[faceIndex]
  if (!face || face.length < 3) throw new Error(`Face #${faceIndex} does not exist.`)
  const exit = findExtrusionExit(mesh, faceIndex, distance)
  if (exit) return extrudeThrough(mesh, faceIndex, exit)
  const normal = faceNormal(mesh, faceIndex)
  const positions = mesh.positions.map((position) => ({ ...position }))
  const cap = face.map((index) => {
    const position = mesh.positions[index]
    const next = positions.length
    positions.push({
      x: position.x + normal.x * distance,
      y: position.y + normal.y * distance,
      z: position.z + normal.z * distance,
    })
    return next
  })
  const closeBase = boundaryPatch(mesh, faceIndex)
  const faces = mesh.faces.map((loop) => [...loop])
  faces[faceIndex] = cap
  const holes = mesh.holes?.map((entry) => entry?.map((loop) => [...loop]))
  const capHoles: number[][] = []
  for (const hole of mesh.holes?.[faceIndex] ?? []) {
    const lifted = hole.map((index) => {
      const position = mesh.positions[index]
      const next = positions.length
      positions.push({
        x: position.x + normal.x * distance,
        y: position.y + normal.y * distance,
        z: position.z + normal.z * distance,
      })
      return next
    })
    capHoles.push(lifted)
    for (let i = 0; i < hole.length; i += 1) {
      const a = hole[i]
      const b = hole[(i + 1) % hole.length]
      const a2 = lifted[i]
      const b2 = lifted[(i + 1) % hole.length]
      pushFace(faces, holes, [a, b, b2, a2])
    }
  }
  if (holes) holes[faceIndex] = capHoles.length > 0 ? capHoles : undefined
  for (let i = 0; i < face.length; i += 1) {
    const a = face[i]
    const b = face[(i + 1) % face.length]
    const a2 = cap[i]
    const b2 = cap[(i + 1) % face.length]
    pushFace(faces, holes, [a, b, b2, a2])
  }
  if (closeBase) pushFace(faces, holes, [...face].reverse())
  if (closeBase) orientClosedExtrusion(positions, faces, holes, faceIndex, mesh.faces.length)
  const faceMaterials = extendFaceMaterials(mesh, faceIndex, faces.length, false)
  return { positions, faces, holes, wires: mesh.wires?.map((wire) => [...wire]), ...(faceMaterials ? { faceMaterials } : {}), edited: true }
}

/** A free sheet becomes a solid. Cap, base, and walls must point out of that solid for either pull direction. */
function orientClosedExtrusion(
  positions: Vec3[],
  faces: number[][],
  holes: Array<number[][] | undefined> | undefined,
  capIndex: number,
  appendedFrom: number,
) {
  const cap = faces[capIndex]
  const base = faces[faces.length - 1]
  if (!cap || !base || cap.length < 3 || base.length < 3) return
  const capCenter = average(cap.map((index) => positions[index]))
  const baseCenter = average(base.map((index) => positions[index]))
  const delta = { x: capCenter.x - baseCenter.x, y: capCenter.y - baseCenter.y, z: capCenter.z - baseCenter.z }
  if (Math.hypot(delta.x, delta.y, delta.z) < 1e-8) return
  const normal = polygonNormal(cap.map((index) => positions[index]))
  if (normal.x * delta.x + normal.y * delta.y + normal.z * delta.z >= 0) return
  faces[capIndex] = [...cap].reverse()
  if (holes?.[capIndex]) holes[capIndex] = holes[capIndex]!.map((loop) => [...loop].reverse())
  for (let index = appendedFrom; index < faces.length; index += 1) faces[index] = [...faces[index]].reverse()
}

type ExtrusionExit = { faceIndex: number; points: Vec3[] }

/** The first face the extrusion passes through, when the whole loop lands strictly inside it. */
function findExtrusionExit(mesh: EditableMesh, faceIndex: number, distance: number): ExtrusionExit | null {
  if (Math.abs(distance) < 1e-5) return null
  const face = mesh.faces[faceIndex]
  const normal = faceNormal(mesh, faceIndex)
  const origin = faceCenter(mesh, faceIndex)
  let best: { faceIndex: number; travel: number } | null = null
  for (let index = 0; index < mesh.faces.length; index += 1) {
    if (index === faceIndex || mesh.faces[index].length < 3) continue
    const frame = frameFromFace(mesh, index)
    if (!frame) continue
    const denom = normal.x * frame.normal.x + normal.y * frame.normal.y + normal.z * frame.normal.z
    if (Math.abs(denom) < 1e-6) continue
    const toward = {
      x: frame.origin.x - origin.x,
      y: frame.origin.y - origin.y,
      z: frame.origin.z - origin.z,
    }
    const travel = (toward.x * frame.normal.x + toward.y * frame.normal.y + toward.z * frame.normal.z) / denom
    const within = distance > 0 ? travel > 1e-3 && travel <= distance + 1e-4 : travel < -1e-3 && travel >= distance - 1e-4
    if (!within) continue
    const hit = { x: origin.x + normal.x * travel, y: origin.y + normal.y * travel, z: origin.z + normal.z * travel }
    if (!pointStrictlyInsideFace(mesh, index, hit)) continue
    if (!best || Math.abs(travel) < Math.abs(best.travel)) best = { faceIndex: index, travel }
  }
  if (!best) return null
  const frame = frameFromFace(mesh, best.faceIndex)
  if (!frame) return null
  const points: Vec3[] = []
  for (const index of face) {
    const point = mesh.positions[index]
    const denom = normal.x * frame.normal.x + normal.y * frame.normal.y + normal.z * frame.normal.z
    if (Math.abs(denom) < 1e-6) return null
    const toward = { x: frame.origin.x - point.x, y: frame.origin.y - point.y, z: frame.origin.z - point.z }
    const travel = (toward.x * frame.normal.x + toward.y * frame.normal.y + toward.z * frame.normal.z) / denom
    const projected = { x: point.x + normal.x * travel, y: point.y + normal.y * travel, z: point.z + normal.z * travel }
    if (!pointStrictlyInsideFace(mesh, best.faceIndex, projected)) return null
    points.push(projected)
  }
  return { faceIndex: best.faceIndex, points }
}

function extrudeThrough(mesh: EditableMesh, faceIndex: number, exit: ExtrusionExit): EditableMesh {
  const face = mesh.faces[faceIndex]
  const positions = mesh.positions.map((position) => ({ ...position }))
  const exitIds = exit.points.map((point) => weldPosition(positions, point))
  const faces = mesh.faces.map((loop) => [...loop])
  const holes = (mesh.holes ?? mesh.faces.map(() => undefined)).map((entry) => entry?.map((loop) => [...loop]))
  const hole = holeMatchesOuter(mesh, positions, exit.faceIndex, exitIds) ? [...exitIds].reverse() : [...exitIds]
  holes[exit.faceIndex] = [...(holes[exit.faceIndex] ?? []), hole]
  for (let index = 0; index < face.length; index += 1) {
    const a = face[index]
    const b = face[(index + 1) % face.length]
    const a2 = exitIds[index]
    const b2 = exitIds[(index + 1) % face.length]
    pushFace(faces, holes, [a, b, b2, a2])
  }
  faces.splice(faceIndex, 1)
  holes.splice(faceIndex, 1)
  const faceMaterials = extendFaceMaterials(mesh, faceIndex, faces.length, true)
  return { positions, faces, holes, wires: mesh.wires?.map((wire) => [...wire]), ...(faceMaterials ? { faceMaterials } : {}), edited: true }
}

function weldPosition(positions: Vec3[], point: Vec3) {
  const found = positions.findIndex((position) => Math.hypot(position.x - point.x, position.y - point.y, position.z - point.z) < 1e-5)
  if (found >= 0) return found
  positions.push(point)
  return positions.length - 1
}

function holeMatchesOuter(mesh: EditableMesh, positions: Vec3[], faceIndex: number, loop: number[]) {
  const frame = frameFromFace(mesh, faceIndex)
  if (!frame) return false
  const outer = signedArea(mesh.faces[faceIndex].map((index) => projectUv(mesh.positions[index], frame)))
  const inner = signedArea(loop.map((index) => projectUv(positions[index], frame)))
  return outer * inner > 0
}

function pointStrictlyInsideFace(mesh: EditableMesh, faceIndex: number, point: Vec3) {
  const frame = frameFromFace(mesh, faceIndex)
  if (!frame) return false
  const delta = { x: point.x - frame.origin.x, y: point.y - frame.origin.y, z: point.z - frame.origin.z }
  const plane = Math.abs(delta.x * frame.normal.x + delta.y * frame.normal.y + delta.z * frame.normal.z)
  if (plane > 1e-3) return false
  const uv = projectUv(point, frame)
  const polygon = mesh.faces[faceIndex].map((index) => projectUv(mesh.positions[index], frame))
  if (!pointInPolygonUv(uv, polygon)) return false
  for (let index = 0; index < polygon.length; index += 1) {
    if (segmentDistance(uv, polygon[index], polygon[(index + 1) % polygon.length]) < 1e-3) return false
  }
  for (const hole of mesh.holes?.[faceIndex] ?? []) {
    const holeUv = hole.map((index) => projectUv(mesh.positions[index], frame))
    if (pointInPolygonUv(uv, holeUv)) return false
  }
  return true
}

function pointInPolygonUv(point: { u: number; v: number }, polygon: Array<{ u: number; v: number }>) {
  let inside = false
  for (let index = 0, previous = polygon.length - 1; index < polygon.length; previous = index, index += 1) {
    const a = polygon[previous]
    const b = polygon[index]
    const crosses = a.v > point.v !== b.v > point.v
    if (crosses && point.u < ((b.u - a.u) * (point.v - a.v)) / (b.v - a.v) + a.u) inside = !inside
  }
  return inside
}

function segmentDistance(point: { u: number; v: number }, a: { u: number; v: number }, b: { u: number; v: number }) {
  const abu = b.u - a.u
  const abv = b.v - a.v
  const length = abu * abu + abv * abv
  const t = length < 1e-12 ? 0 : Math.max(0, Math.min(1, ((point.u - a.u) * abu + (point.v - a.v) * abv) / length))
  return Math.hypot(point.u - (a.u + abu * t), point.v - (a.v + abv * t))
}

function signedArea(loop: Array<{ u: number; v: number }>) {
  let area = 0
  for (let index = 0; index < loop.length; index += 1) {
    const next = loop[(index + 1) % loop.length]
    area += loop[index].u * next.v - next.u * loop[index].v
  }
  return area / 2
}

export type SelectionItem = { kind: SubElementKind; index: number }

export function collectSelectionVertices(mesh: EditableMesh, items: readonly SelectionItem[]): number[] {
  const ids = new Set<number>()
  for (const item of items) {
    for (const index of elementVertexIndices(mesh, item.kind, item.index)) ids.add(index)
  }
  return [...ids]
}

/** Shared pivot for a multi-selection: the centroid of its vertices, each vertex once. */
export function selectionCentroid(mesh: EditableMesh, items: readonly SelectionItem[]): Vec3 {
  return average(collectSelectionVertices(mesh, items).map((index) => mesh.positions[index]))
}

export function transformSubElement(
  mesh: EditableMesh,
  kind: SubElementKind,
  index: number,
  change: { translate?: Vec3; rotate?: Vec3; scale?: Vec3 },
): EditableMesh {
  return transformSelection(mesh, [{ kind, index }], change)
}

export function transformSelection(
  mesh: EditableMesh,
  items: readonly SelectionItem[],
  change: { translate?: Vec3; rotate?: Vec3; scale?: Vec3 },
): EditableMesh {
  const target: EditableMesh = { positions: [], faces: [], edited: true }
  transformSelectionInto(mesh, target, items, change)
  target.faces = mesh.faces.map((face) => [...face])
  target.holes = mesh.holes?.map((entry) => entry?.map((loop) => [...loop]))
  target.wires = mesh.wires?.map((wire) => [...wire])
  const faceMaterials = cloneFaceMaterials(mesh)
  if (faceMaterials) target.faceMaterials = faceMaterials
  return target
}

/** Writes a sub-element transform into `target`, reusing its position objects when the topology matches. */
export function transformSubElementInto(
  source: EditableMesh,
  target: EditableMesh,
  kind: SubElementKind,
  index: number,
  change: { translate?: Vec3; rotate?: Vec3; scale?: Vec3 },
): EditableMesh {
  const indices = elementVertexIndices(source, kind, index)
  if (indices.length === 0) throw new Error(`No ${kind} #${index} on this mesh.`)
  return transformSelectionInto(source, target, [{ kind, index }], change)
}

/** Moves every selected component around one centroid. A vertex shared by two faces moves once. */
export function transformSelectionInto(
  source: EditableMesh,
  target: EditableMesh,
  items: readonly SelectionItem[],
  change: { translate?: Vec3; rotate?: Vec3; scale?: Vec3 },
): EditableMesh {
  if (target.positions.length !== source.positions.length) {
    target.positions = source.positions.map((position) => ({ ...position }))
  } else {
    for (let i = 0; i < source.positions.length; i += 1) {
      const from = source.positions[i]
      const to = target.positions[i]
      to.x = from.x
      to.y = from.y
      to.z = from.z
    }
  }
  target.faces = source.faces
  target.holes = source.holes
  target.wires = source.wires
  target.edited = true
  const indices = collectSelectionVertices(source, items)
  if (indices.length === 0) throw new Error('Nothing selected to transform.')
  const center = average(indices.map((vertex) => source.positions[vertex]))
  for (const vertex of indices) {
    const current = source.positions[vertex]
    let offset = { x: current.x - center.x, y: current.y - center.y, z: current.z - center.z }
    if (change.scale) offset = { x: offset.x * change.scale.x, y: offset.y * change.scale.y, z: offset.z * change.scale.z }
    if (change.rotate) offset = rotateEuler(offset, change.rotate)
    const translate = change.translate ?? { x: 0, y: 0, z: 0 }
    const slot = target.positions[vertex]
    slot.x = center.x + offset.x + translate.x
    slot.y = center.y + offset.y + translate.y
    slot.z = center.z + offset.z + translate.z
  }
  return target
}

export function moveVertices(mesh: EditableMesh, updates: Array<{ index: number; position: Vec3 }>): EditableMesh {
  const positions = mesh.positions.map((position) => ({ ...position }))
  for (const update of updates) {
    if (!positions[update.index]) throw new Error(`Vertex #${update.index} does not exist.`)
    positions[update.index] = { ...update.position }
  }
  const faceMaterials = cloneFaceMaterials(mesh)
  return {
    positions,
    faces: mesh.faces.map((face) => [...face]),
    holes: mesh.holes?.map((entry) => entry?.map((loop) => [...loop])),
    wires: mesh.wires?.map((wire) => [...wire]),
    ...(faceMaterials ? { faceMaterials } : {}),
    edited: true,
  }
}

export const SCREEN_PICK = {
  vertex: 26,
  edge: 20,
  autoVertex: 18,
  autoEdge: 14,
  hysteresis: 6,
} as const

export function pickSubElement(options: {
  mesh: EditableMesh
  localToWorld: (point: Vec3) => Vec3
  worldToScreen: (point: Vec3) => { x: number; y: number }
  rayOrigin: Vec3
  rayDirection: Vec3
  pointer: { x: number; y: number }
  mode: 'auto' | 'vertex' | 'edge' | 'face'
  vertexSlop?: number
  edgeSlop?: number
  sticky?: { kind: 'vertex' | 'edge'; index: number } | null
}): SubElementHit | null {
  const vertexSlop = options.vertexSlop ?? (options.mode === 'vertex' ? SCREEN_PICK.vertex : SCREEN_PICK.autoVertex)
  const edgeSlop = options.edgeSlop ?? (options.mode === 'edge' ? SCREEN_PICK.edge : SCREEN_PICK.autoEdge)
  const faceHit = raycastMesh(options.mesh, options.localToWorld, options.rayOrigin, options.rayDirection)
  if (options.mode === 'face') return faceHit ? { kind: 'face', index: faceHit.faceIndex, point: faceHit.point } : null

  const vertices = options.mesh.positions.map((position, index) => ({
    index,
    screen: options.worldToScreen(options.localToWorld(position)),
  }))
  const facing = frontFacing(options.mesh, options.localToWorld, options.rayOrigin)
  const edges = meshEdges(options.mesh)
  const visibleWires = facing.faces.length > 0
    ? edges.filter((edge) => edge.faceIndices.length === 0 && wireOnFrontFace(options.mesh, edge, facing.faces))
    : []
  const vertexPool = facing.vertices.length > 0 ? [...facing.vertices] : vertices.map((vertex) => vertex.index)
  if (facing.vertices.length > 0) {
    const seen = new Set(vertexPool)
    for (const edge of visibleWires) {
      for (const index of [edge.a, edge.b]) {
        if (seen.has(index)) continue
        seen.add(index)
        vertexPool.push(index)
      }
    }
  }
  const nearestVertex = (slop: number) => closestScreen(vertexPool.map((index) => vertices[index]).filter(Boolean), options.pointer, slop)
  const edgeDistance = (index: number) => {
    const edge = edges[index]
    const a = edge ? vertices[edge.a]?.screen : undefined
    const b = edge ? vertices[edge.b]?.screen : undefined
    if (!a || !b) return Number.POSITIVE_INFINITY
    return distanceToSegment(options.pointer, a, b)
  }
  const nearestEdge = (slop: number) => {
    let best: { index: number; distance: number; point: Vec3 } | null = null
    for (const edge of edges) {
      const distance = edgeDistance(edge.index)
      if (distance > slop || edgeOccluded(options, edge, faceHit)) continue
      if (!best || distance < best.distance) {
        best = { index: edge.index, distance, point: average([options.mesh.positions[edge.a], options.mesh.positions[edge.b]]) }
      }
    }
    return best
  }
  const vertexDistance = (index: number) => {
    const screen = vertices[index]?.screen
    if (!screen) return Number.POSITIVE_INFINITY
    return Math.hypot(screen.x - options.pointer.x, screen.y - options.pointer.y)
  }

  if (options.mode === 'vertex' || options.mode === 'auto') {
    const slop = options.mode === 'vertex' ? vertexSlop : SCREEN_PICK.autoVertex
    const nearest = nearestVertex(slop)
    const held = holdIndex(options.sticky, 'vertex', nearest, slop, vertexDistance)
    if (held != null && vertexDistance(held) <= slop) {
      return { kind: 'vertex', index: held, point: options.mesh.positions[held] }
    }
    if (options.mode === 'vertex') return null
  }
  if (options.mode === 'edge' || options.mode === 'auto') {
    const slop = options.mode === 'edge' ? edgeSlop : SCREEN_PICK.autoEdge
    const nearest = nearestEdge(slop)
    const held = holdIndex(options.sticky, 'edge', nearest, slop, edgeDistance)
    if (held != null && edgeDistance(held) <= slop) {
      const edge = edges[held]
      return edge ? { kind: 'edge', index: held, point: average([options.mesh.positions[edge.a], options.mesh.positions[edge.b]]) } : null
    }
    if (options.mode === 'edge') return null
  }
  return faceHit ? { kind: 'face', index: faceHit.faceIndex, point: faceHit.point } : null
}

/** An edge is hidden only by closer geometry that does not own it, so the back of its own face still hits. */
function edgeOccluded(
  options: { mesh: EditableMesh; localToWorld: (point: Vec3) => Vec3; rayOrigin: Vec3; rayDirection: Vec3 },
  edge: MeshEdge,
  faceHit: { faceIndex: number; t: number } | null,
) {
  const a0 = options.mesh.positions[edge.a]
  const b0 = options.mesh.positions[edge.b]
  if (!a0 || !b0) return true
  const closest = closestOnSegmentToRay(options.localToWorld(a0), options.localToWorld(b0), options.rayOrigin, options.rayDirection)
  if (closest.rayT < 1e-3) return true
  if (!faceHit || edge.faceIndices.includes(faceHit.faceIndex)) return false
  return faceHit.t < closest.rayT - 1e-3
}

function closestOnSegmentToRay(a: Vec3, b: Vec3, origin: Vec3, direction: Vec3) {
  const ab = sub(b, a)
  const dir2 = dot(direction, direction) || 1
  const ab2 = dot(ab, ab)
  const abDir = dot(ab, direction)
  const fromOrigin = sub(a, origin)
  const oaAb = dot(fromOrigin, ab)
  const oaDir = dot(fromOrigin, direction)
  const det = abDir * abDir - ab2 * dir2
  let along = 0
  if (ab2 > 1e-12 && Math.abs(det) > 1e-10) along = (abDir * oaDir - dir2 * oaAb) / det
  along = Math.max(0, Math.min(1, along))
  const point = { x: a.x + ab.x * along, y: a.y + ab.y * along, z: a.z + ab.z * along }
  return { point, rayT: dot(sub(point, origin), direction) / dir2 }
}

function holdIndex(
  sticky: { kind: 'vertex' | 'edge'; index: number } | null | undefined,
  kind: 'vertex' | 'edge',
  nearest: { index: number; distance: number } | null,
  slop: number,
  distanceOf: (index: number) => number,
) {
  if (sticky?.kind === kind) {
    const previous = distanceOf(sticky.index)
    if (previous <= slop && (!nearest || nearest.distance + SCREEN_PICK.hysteresis >= previous)) return sticky.index
  }
  return nearest?.index ?? null
}

function frontFacing(mesh: EditableMesh, localToWorld: (point: Vec3) => Vec3, rayOrigin: Vec3) {
  const vertices: number[] = []
  const seen = new Set<number>()
  const faces = new Set<number>()
  mesh.faces.forEach((face, faceIndex) => {
    const normal = faceNormal(mesh, faceIndex)
    const center = faceCenter(mesh, faceIndex)
    const origin = localToWorld(center)
    const nudged = localToWorld({ x: center.x + normal.x, y: center.y + normal.y, z: center.z + normal.z })
    const worldNormal = { x: nudged.x - origin.x, y: nudged.y - origin.y, z: nudged.z - origin.z }
    const toward = { x: rayOrigin.x - origin.x, y: rayOrigin.y - origin.y, z: rayOrigin.z - origin.z }
    if (worldNormal.x * toward.x + worldNormal.y * toward.y + worldNormal.z * toward.z <= 0) return
    faces.add(faceIndex)
    for (const index of face) {
      if (seen.has(index)) continue
      seen.add(index)
      vertices.push(index)
    }
  })
  const edges = meshEdges(mesh).filter((edge) => edge.faceIndices.some((face) => faces.has(face)))
  return { vertices, edges, faces: [...faces] }
}

/** Triangles for one face. Holes are left open, so a ring does not cover its inner face. */
export function faceTriangleCorners(mesh: EditableMesh, faceIndex: number): Array<[Vec3, Vec3, Vec3]> {
  const face = mesh.faces[faceIndex]
  if (!face || face.length < 3) return []
  const holes = (mesh.holes?.[faceIndex] ?? []).filter((loop) => loop.length >= 3)
  const frame = frameFromFace(mesh, faceIndex)
  const corners: Array<[Vec3, Vec3, Vec3]> = []
  const push = (a?: Vec3, b?: Vec3, c?: Vec3) => {
    if (!a || !b || !c) return
    if (frame && centroidInHoles(mesh, faceIndex, a, b, c, frame)) return
    corners.push([a, b, c])
  }
  const convex = holes.length === 0 && frame != null && isConvexLoop(face.map((index) => projectUv(mesh.positions[index], frame)))
  if (convex || !frame) {
    for (let i = 1; i < face.length - 1; i += 1) push(mesh.positions[face[0]], mesh.positions[face[i]], mesh.positions[face[i + 1]])
    return corners
  }
  const flat = [...face]
  const coords: number[] = []
  const holeIndices: number[] = []
  for (const index of face) {
    const uv = projectUv(mesh.positions[index], frame)
    coords.push(uv.u, uv.v)
  }
  for (const hole of holes) {
    holeIndices.push(flat.length)
    for (const index of hole) {
      flat.push(index)
      const uv = projectUv(mesh.positions[index], frame)
      coords.push(uv.u, uv.v)
    }
  }
  const indices = earcut(coords, holeIndices.length > 0 ? holeIndices : null, 2)
  if (indices.length === 0) {
    for (let i = 1; i < face.length - 1; i += 1) push(mesh.positions[face[0]], mesh.positions[face[i]], mesh.positions[face[i + 1]])
    return corners
  }
  for (let i = 0; i < indices.length; i += 3) {
    push(mesh.positions[flat[indices[i]]], mesh.positions[flat[indices[i + 1]]], mesh.positions[flat[indices[i + 2]]])
  }
  return corners
}

export function meshToTriangles(mesh: EditableMesh): Array<[Vec3, Vec3, Vec3, Vec3]> {
  const triangles: Array<[Vec3, Vec3, Vec3, Vec3]> = []
  mesh.faces.forEach((_, faceIndex) => {
    const normal = faceNormal(mesh, faceIndex)
    for (const [a, b, c] of faceTriangleCorners(mesh, faceIndex)) triangles.push([a, b, c, normal])
  })
  return triangles
}

function isConvexLoop(points: Array<{ u: number; v: number }>) {
  if (points.length < 3) return false
  let sign = 0
  for (let index = 0; index < points.length; index += 1) {
    const current = points[index]
    const next = points[(index + 1) % points.length]
    const after = points[(index + 2) % points.length]
    const cross = (next.u - current.u) * (after.v - current.v) - (next.v - current.v) * (after.u - current.u)
    if (Math.abs(cross) < 1e-8) continue
    const nextSign = Math.sign(cross)
    if (sign === 0) sign = nextSign
    else if (nextSign !== sign) return false
  }
  return true
}

function raycastMesh(mesh: EditableMesh, localToWorld: (point: Vec3) => Vec3, origin: Vec3, direction: Vec3) {
  let best: { faceIndex: number; t: number; area: number; point: Vec3 } | null = null
  for (let faceIndex = 0; faceIndex < mesh.faces.length; faceIndex += 1) {
    for (const [a0, b0, c0] of faceTriangleCorners(mesh, faceIndex)) {
      const a = localToWorld(a0)
      const b = localToWorld(b0)
      const c = localToWorld(c0)
      const t = rayTriangle(origin, direction, a, b, c)
      if (t == null || t < EPS) continue
      const area = triangleArea(a0, b0, c0)
      const closer = !best || t < best.t - 1e-4
      const coplanarTie = best != null && Math.abs(t - best.t) <= 1e-4 && area < best.area
      if (closer || coplanarTie) {
        best = {
          faceIndex,
          t,
          area,
          point: {
            x: origin.x + direction.x * t,
            y: origin.y + direction.y * t,
            z: origin.z + direction.z * t,
          },
        }
      }
    }
  }
  return best
}

function triangleArea(a: Vec3, b: Vec3, c: Vec3) {
  const ab = sub(b, a)
  const ac = sub(c, a)
  const normal = cross(ab, ac)
  return Math.hypot(normal.x, normal.y, normal.z) * 0.5
}

function centroidInHoles(mesh: EditableMesh, faceIndex: number, a: Vec3, b: Vec3, c: Vec3, frame: NonNullable<ReturnType<typeof frameFromFace>>) {
  const uv = projectUv({ x: (a.x + b.x + c.x) / 3, y: (a.y + b.y + c.y) / 3, z: (a.z + b.z + c.z) / 3 }, frame)
  for (const hole of mesh.holes?.[faceIndex] ?? []) {
    const polygon = hole.map((index) => projectUv(mesh.positions[index], frame))
    if (polygon.length < 3 || !pointInPolygonUv(uv, polygon)) continue
    let onEdge = false
    for (let index = 0; index < polygon.length; index += 1) {
      if (segmentDistance(uv, polygon[index], polygon[(index + 1) % polygon.length]) < 1e-4) onEdge = true
    }
    if (!onEdge) return true
  }
  return false
}

function wireOnFrontFace(mesh: EditableMesh, edge: MeshEdge, faces: number[]) {
  const a = mesh.positions[edge.a]
  const b = mesh.positions[edge.b]
  if (!a || !b) return false
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 }
  return faces.some((faceIndex) => pointStrictlyInsideFace(mesh, faceIndex, mid) || pointOnFaceBoundary(mesh, faceIndex, mid))
}

function pointOnFaceBoundary(mesh: EditableMesh, faceIndex: number, point: Vec3) {
  const frame = frameFromFace(mesh, faceIndex)
  if (!frame) return false
  const delta = { x: point.x - frame.origin.x, y: point.y - frame.origin.y, z: point.z - frame.origin.z }
  if (Math.abs(delta.x * frame.normal.x + delta.y * frame.normal.y + delta.z * frame.normal.z) > 1e-3) return false
  const uv = projectUv(point, frame)
  const loops = [mesh.faces[faceIndex] ?? [], ...(mesh.holes?.[faceIndex] ?? [])]
  for (const loop of loops) {
    const polygon = loop.map((index) => projectUv(mesh.positions[index], frame))
    for (let index = 0; index < polygon.length; index += 1) {
      if (segmentDistance(uv, polygon[index], polygon[(index + 1) % polygon.length]) < 1e-3) return true
    }
  }
  return false
}

function rayTriangle(origin: Vec3, direction: Vec3, a: Vec3, b: Vec3, c: Vec3) {
  const ab = sub(b, a)
  const ac = sub(c, a)
  const pvec = cross(direction, ac)
  const det = dot(ab, pvec)
  if (Math.abs(det) < EPS) return null
  const inv = 1 / det
  const tvec = sub(origin, a)
  const u = dot(tvec, pvec) * inv
  if (u < 0 || u > 1) return null
  const qvec = cross(tvec, ab)
  const v = dot(direction, qvec) * inv
  if (v < 0 || u + v > 1) return null
  const t = dot(ac, qvec) * inv
  return t > EPS ? t : null
}

function buildPyramid(width: number, depth: number, height: number) {
  const builder = createBuilder()
  const y0 = -height / 2
  const y1 = height / 2
  const hw = width / 2
  const hd = depth / 2
  const frontLeft = builder.add({ x: -hw, y: y0, z: hd })
  const frontRight = builder.add({ x: hw, y: y0, z: hd })
  const backRight = builder.add({ x: hw, y: y0, z: -hd })
  const backLeft = builder.add({ x: -hw, y: y0, z: -hd })
  const apex = builder.add({ x: 0, y: y1, z: 0 })
  builder.face([frontLeft, frontRight, backRight, backLeft])
  builder.face([frontLeft, frontRight, apex])
  builder.face([frontRight, backRight, apex])
  builder.face([backRight, backLeft, apex])
  builder.face([backLeft, frontLeft, apex])
  return orientOutward(builder.mesh(), () => ({ x: 0, y: 0, z: 0 }))
}

function buildBox(width: number, height: number, depth: number, widthSegments: number, heightSegments: number, depthSegments: number) {
  const builder = createBuilder()
  const ws = Math.max(1, widthSegments)
  const hs = Math.max(1, heightSegments)
  const ds = Math.max(1, depthSegments)
  addGrid(builder, ws, hs, (u, v) => ({ x: -width / 2 + u * width, y: -height / 2 + v * height, z: depth / 2 }))
  addGrid(builder, ws, hs, (u, v) => ({ x: width / 2 - u * width, y: -height / 2 + v * height, z: -depth / 2 }))
  addGrid(builder, ds, hs, (u, v) => ({ x: width / 2, y: -height / 2 + v * height, z: depth / 2 - u * depth }))
  addGrid(builder, ds, hs, (u, v) => ({ x: -width / 2, y: -height / 2 + v * height, z: -depth / 2 + u * depth }))
  addGrid(builder, ws, ds, (u, v) => ({ x: -width / 2 + u * width, y: height / 2, z: -depth / 2 + v * depth }))
  addGrid(builder, ws, ds, (u, v) => ({ x: -width / 2 + u * width, y: -height / 2, z: depth / 2 - v * depth }))
  return orientOutward(builder.mesh(), () => ({ x: 0, y: 0, z: 0 }))
}

function buildPlane(width: number, height: number, widthSegments: number, heightSegments: number) {
  const builder = createBuilder()
  addGrid(builder, Math.max(1, widthSegments), Math.max(1, heightSegments), (u, v) => ({
    x: -width / 2 + u * width,
    y: -height / 2 + v * height,
    z: 0,
  }))
  return builder.mesh()
}

function buildSphere(radius: number, widthSegments: number, heightSegments: number) {
  const ws = Math.max(3, widthSegments)
  const hs = Math.max(2, heightSegments)
  const positions: Vec3[] = [{ x: 0, y: -radius, z: 0 }]
  const rings: number[][] = []
  for (let y = 1; y < hs; y += 1) {
    const phi = (y / hs) * Math.PI
    const ring: number[] = []
    for (let x = 0; x < ws; x += 1) {
      const theta = (x / ws) * Math.PI * 2
      ring.push(positions.length)
      positions.push({
        x: Math.cos(theta) * Math.sin(phi) * radius,
        y: -Math.cos(phi) * radius,
        z: Math.sin(theta) * Math.sin(phi) * radius,
      })
    }
    rings.push(ring)
  }
  const north = positions.length
  positions.push({ x: 0, y: radius, z: 0 })
  const faces: number[][] = []
  for (let x = 0; x < ws; x += 1) faces.push([0, rings[0][(x + 1) % ws], rings[0][x]])
  for (let y = 0; y < rings.length - 1; y += 1) {
    for (let x = 0; x < ws; x += 1) {
      const x2 = (x + 1) % ws
      faces.push([rings[y][x], rings[y][x2], rings[y + 1][x2], rings[y + 1][x]])
    }
  }
  const last = rings[rings.length - 1]
  for (let x = 0; x < ws; x += 1) faces.push([north, last[x], last[(x + 1) % ws]])
  return orientOutward({ positions, faces, edited: false }, () => ({ x: 0, y: 0, z: 0 }))
}

function buildCylinder(radiusTop: number, radiusBottom: number, height: number, radialSegments: number) {
  const count = Math.max(3, radialSegments)
  const positions: Vec3[] = []
  const bottom: number[] = []
  for (let i = 0; i < count; i += 1) {
    const angle = (i / count) * Math.PI * 2
    bottom.push(positions.length)
    positions.push({ x: Math.cos(angle) * radiusBottom, y: -height / 2, z: Math.sin(angle) * radiusBottom })
  }
  let top: number[]
  if (radiusTop < 1e-5) {
    const apex = positions.length
    positions.push({ x: 0, y: height / 2, z: 0 })
    top = Array.from({ length: count }, () => apex)
  } else {
    top = []
    for (let i = 0; i < count; i += 1) {
      const angle = (i / count) * Math.PI * 2
      top.push(positions.length)
      positions.push({ x: Math.cos(angle) * radiusTop, y: height / 2, z: Math.sin(angle) * radiusTop })
    }
  }
  const faces: number[][] = []
  for (let i = 0; i < count; i += 1) {
    const j = (i + 1) % count
    faces.push(top[i] === top[j] ? [bottom[i], bottom[j], top[i]] : [bottom[i], bottom[j], top[j], top[i]])
  }
  if (radiusTop >= 1e-5) faces.push([...top])
  if (radiusBottom >= 1e-5) faces.push([...bottom])
  return orientOutward({ positions, faces, edited: false }, () => ({ x: 0, y: 0, z: 0 }))
}

function buildTorus(radius: number, tube: number, radialSegments: number, tubularSegments: number) {
  const radial = Math.max(3, radialSegments)
  const tubular = Math.max(3, tubularSegments)
  const positions: Vec3[] = []
  for (let iy = 0; iy < radial; iy += 1) {
    const v = (iy / radial) * Math.PI * 2
    for (let ix = 0; ix < tubular; ix += 1) {
      const u = (ix / tubular) * Math.PI * 2
      const cx = Math.cos(v) * tube
      positions.push({
        x: (radius + cx) * Math.cos(u),
        y: Math.sin(v) * tube,
        z: (radius + cx) * Math.sin(u),
      })
    }
  }
  const index = (ix: number, iy: number) => (iy % radial) * tubular + (ix % tubular)
  const faces: number[][] = []
  for (let iy = 0; iy < radial; iy += 1) {
    for (let ix = 0; ix < tubular; ix += 1) {
      faces.push([index(ix, iy), index(ix + 1, iy), index(ix + 1, iy + 1), index(ix, iy + 1)])
    }
  }
  return orientOutward({ positions, faces, edited: false }, (center) => {
    const length = Math.hypot(center.x, center.z) || 1
    return { x: (center.x / length) * radius, y: 0, z: (center.z / length) * radius }
  })
}

function createBuilder() {
  const positions: Vec3[] = []
  const lookup = new Map<string, number>()
  const faces: number[][] = []
  return {
    add(point: Vec3) {
      const key = `${point.x.toFixed(5)},${point.y.toFixed(5)},${point.z.toFixed(5)}`
      const existing = lookup.get(key)
      if (existing != null) return existing
      const index = positions.length
      positions.push(point)
      lookup.set(key, index)
      return index
    },
    face(loop: number[]) {
      faces.push(loop)
    },
    mesh(): EditableMesh {
      return { positions, faces, edited: false }
    },
  }
}

function addGrid(
  builder: ReturnType<typeof createBuilder>,
  segU: number,
  segV: number,
  point: (u: number, v: number) => Vec3,
) {
  const ids: number[][] = []
  for (let v = 0; v <= segV; v += 1) {
    const row: number[] = []
    for (let u = 0; u <= segU; u += 1) row.push(builder.add(point(u / segU, v / segV)))
    ids.push(row)
  }
  for (let v = 0; v < segV; v += 1) {
    for (let u = 0; u < segU; u += 1) {
      builder.face([ids[v][u], ids[v][u + 1], ids[v + 1][u + 1], ids[v + 1][u]])
    }
  }
}

function orientOutward(mesh: EditableMesh, reference: (center: Vec3) => Vec3) {
  const faces = mesh.faces.map((face) => {
    const center = average(face.map((index) => mesh.positions[index]))
    const normal = polygonNormal(face.map((index) => mesh.positions[index]))
    const ref = reference(center)
    const outward = dot(normal, { x: center.x - ref.x, y: center.y - ref.y, z: center.z - ref.z })
    return outward < -EPS ? [...face].reverse() : [...face]
  })
  return { positions: mesh.positions, faces, edited: false }
}

function pushFace(faces: number[][], holes: Array<number[][] | undefined> | undefined, loop: number[]) {
  faces.push(loop)
  if (holes) holes.push(undefined)
}

/** A face whose edges are not shared can grow a base when extruded, closing a flat sketch into a solid. */
function boundaryPatch(mesh: EditableMesh, faceIndex: number) {
  const face = mesh.faces[faceIndex] ?? []
  const edges = meshEdges(mesh)
  for (let index = 0; index < face.length; index += 1) {
    const a = face[index]
    const b = face[(index + 1) % face.length]
    const edge = edges.find((item) => (item.a === a && item.b === b) || (item.a === b && item.b === a))
    if (edge && edge.faceIndices.length > 1) return false
  }
  return true
}

function faceVertexIndices(mesh: EditableMesh, faceIndex: number) {
  const ids = new Set(mesh.faces[faceIndex] ?? [])
  for (const hole of mesh.holes?.[faceIndex] ?? []) for (const index of hole) ids.add(index)
  return [...ids]
}

function polygonNormal(loop: Vec3[]): Vec3 {
  let x = 0
  let y = 0
  let z = 0
  for (let i = 0; i < loop.length; i += 1) {
    const current = loop[i]
    const next = loop[(i + 1) % loop.length]
    x += (current.y - next.y) * (current.z + next.z)
    y += (current.z - next.z) * (current.x + next.x)
    z += (current.x - next.x) * (current.y + next.y)
  }
  const length = Math.hypot(x, y, z) || 1
  return { x: x / length, y: y / length, z: z / length }
}

function closestScreen(points: Array<{ index: number; screen: { x: number; y: number } }>, pointer: { x: number; y: number }, slop: number) {
  let best: { index: number; distance: number } | null = null
  for (const point of points) {
    const distance = Math.hypot(point.screen.x - pointer.x, point.screen.y - pointer.y)
    if (distance > slop) continue
    if (!best || distance < best.distance) best = { index: point.index, distance }
  }
  return best
}

function distanceToSegment(point: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }) {
  const abx = b.x - a.x
  const aby = b.y - a.y
  const length = abx * abx + aby * aby
  const t = length < EPS ? 0 : Math.max(0, Math.min(1, ((point.x - a.x) * abx + (point.y - a.y) * aby) / length))
  return Math.hypot(point.x - (a.x + abx * t), point.y - (a.y + aby * t))
}

function rotateEuler(point: Vec3, degrees: Vec3): Vec3 {
  const x = (degrees.x * Math.PI) / 180
  const y = (degrees.y * Math.PI) / 180
  const z = (degrees.z * Math.PI) / 180
  let px = point.x
  let py = point.y
  let pz = point.z
  const cy = Math.cos(x)
  const sy = Math.sin(x)
  const y1 = py * cy - pz * sy
  const z1 = py * sy + pz * cy
  py = y1
  pz = z1
  const cz = Math.cos(y)
  const sz = Math.sin(y)
  const x2 = px * cz + pz * sz
  const z2 = -px * sz + pz * cz
  px = x2
  pz = z2
  const cx = Math.cos(z)
  const sx = Math.sin(z)
  const x3 = px * cx - py * sx
  const y3 = px * sx + py * cx
  return { x: x3, y: y3, z: pz }
}

function average(points: Array<Vec3 | undefined>): Vec3 {
  const live = points.filter((point): point is Vec3 => Boolean(point))
  if (live.length === 0) return { x: 0, y: 0, z: 0 }
  return {
    x: live.reduce((sum, point) => sum + point.x, 0) / live.length,
    y: live.reduce((sum, point) => sum + point.y, 0) / live.length,
    z: live.reduce((sum, point) => sum + point.z, 0) / live.length,
  }
}

function sub(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z }
}

function dot(a: Vec3, b: Vec3) {
  return a.x * b.x + a.y * b.y + a.z * b.z
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return { x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x }
}
