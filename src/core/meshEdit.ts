import { cloneFaceMaterials, takeFaceMaterials } from './faceMaterials.ts'
import { meshEdges } from './mesh.ts'
import type { EditableMesh, SubElementKind, Vec3 } from './types.ts'

/** True when nothing drawable remains, so the owner can drop the object. */
export function meshIsEmpty(mesh: EditableMesh) {
  return mesh.faces.length === 0 && (mesh.wires ?? []).every((wire) => wire.length < 2)
}

/**
 * Remove faces, dissolve or collapse edges, or drop vertices.
 * The rest of the mesh stays. Indices of surviving elements are compacted.
 */
export function deleteSubElements(mesh: EditableMesh, kind: SubElementKind, indices: number[]): EditableMesh {
  const unique = [...new Set(indices)]
  const edited = kind === 'face' ? withoutFaces(mesh, unique) : kind === 'vertex' ? withoutVertices(mesh, unique) : withoutEdges(mesh, unique)
  return compact(planarizeMesh(edited))
}

/** Split any face that folds, inserting a real edge along each crease. Flat faces stay whole. */
export function planarizeMesh(mesh: EditableMesh): EditableMesh {
  const faces: number[][] = []
  const holes: Array<number[][] | undefined> = []
  const sources: number[] = []
  mesh.faces.forEach((face, index) => {
    const pieces = splitNonPlanar(mesh.positions, face)
    const faceHoles = (mesh.holes?.[index] ?? []).map((loop) => [...loop])
    for (const piece of pieces) {
      faces.push(piece)
      sources.push(index)
      const owned = faceHoles.filter((hole) => loopContains(mesh.positions, piece, hole))
      holes.push(owned.length ? owned : undefined)
    }
  })
  const faceMaterials = takeFaceMaterials(mesh, sources)
  return { positions: mesh.positions, faces, holes, wires: mesh.wires, ...(faceMaterials ? { faceMaterials } : {}), edited: true }
}

const CREASE_RADIANS = (0.5 * Math.PI) / 180

export function facePlanarity(positions: Vec3[], loop: number[]) {
  if (loop.length < 4) return 0
  const normal = loopNormal(positions, loop)
  const length = Math.hypot(normal.x, normal.y, normal.z)
  if (length < 1e-12) return 0
  const unit = { x: normal.x / length, y: normal.y / length, z: normal.z / length }
  const origin = positions[loop[0]]
  const offset = unit.x * origin.x + unit.y * origin.y + unit.z * origin.z
  let max = 0
  for (const index of loop) {
    const point = positions[index]
    if (!point) continue
    max = Math.max(max, Math.abs(unit.x * point.x + unit.y * point.y + unit.z * point.z - offset))
  }
  return max
}

function planarityLimit(positions: Vec3[], loop: number[]) {
  let min = { x: Infinity, y: Infinity, z: Infinity }
  let max = { x: -Infinity, y: -Infinity, z: -Infinity }
  for (const index of loop) {
    const point = positions[index]
    if (!point) continue
    min = { x: Math.min(min.x, point.x), y: Math.min(min.y, point.y), z: Math.min(min.z, point.z) }
    max = { x: Math.max(max.x, point.x), y: Math.max(max.y, point.y), z: Math.max(max.z, point.z) }
  }
  const diagonal = Math.hypot(max.x - min.x, max.y - min.y, max.z - min.z)
  return Math.max(1e-5, diagonal * 1e-4)
}

function isPlanarLoop(positions: Vec3[], loop: number[]) {
  return facePlanarity(positions, loop) <= planarityLimit(positions, loop)
}

function splitNonPlanar(positions: Vec3[], loop: number[]): number[][] {
  const cleaned = cleanLoop(loop)
  if (cleaned.length < 4 || isPlanarLoop(positions, cleaned)) return [cleaned]
  const crease = findCrease(positions, cleaned)
  if (!crease) return [cleaned]
  const chainA = cleaned.slice(crease.i, crease.j + 1)
  const chainB = [...cleaned.slice(crease.j), ...cleaned.slice(0, crease.i + 1)]
  return [...splitNonPlanar(positions, chainA), ...splitNonPlanar(positions, chainB)]
}

function findCrease(positions: Vec3[], loop: number[]) {
  const count = loop.length
  const whole = facePlanarity(positions, loop)
  let best: { i: number; j: number; angle: number; error: number } | null = null
  for (let i = 0; i < count; i += 1) {
    for (let j = i + 2; j < count; j += 1) {
      if (i === 0 && j === count - 1) continue
      const chainA = loop.slice(i, j + 1)
      const chainB = [...loop.slice(j), ...loop.slice(0, i + 1)]
      if (chainA.length < 3 || chainB.length < 3) continue
      const error = Math.max(facePlanarity(positions, chainA), facePlanarity(positions, chainB))
      if (error >= whole - 1e-8) continue
      const planar = isPlanarLoop(positions, chainA) && isPlanarLoop(positions, chainB)
      const angle = planar ? normalAngle(positions, chainA, chainB) : 0
      if (planar && angle < CREASE_RADIANS) continue
      const score = planar ? angle + 10 : -error
      if (!best || score > best.angle) best = { i, j, angle: score, error }
    }
  }
  return best
}

function normalAngle(positions: Vec3[], chainA: number[], chainB: number[]) {
  const a = unitNormal(positions, chainA)
  const b = unitNormal(positions, chainB)
  if (!a || !b) return 0
  const dot = Math.max(-1, Math.min(1, a.x * b.x + a.y * b.y + a.z * b.z))
  return Math.acos(dot)
}

function unitNormal(positions: Vec3[], loop: number[]) {
  const normal = loopNormal(positions, loop)
  const length = Math.hypot(normal.x, normal.y, normal.z)
  if (length < 1e-12) return null
  return { x: normal.x / length, y: normal.y / length, z: normal.z / length }
}

function loopNormal(positions: Vec3[], loop: number[]) {
  let x = 0
  let y = 0
  let z = 0
  for (let index = 0; index < loop.length; index += 1) {
    const current = positions[loop[index]]
    const next = positions[loop[(index + 1) % loop.length]]
    if (!current || !next) continue
    x += (current.y - next.y) * (current.z + next.z)
    y += (current.z - next.z) * (current.x + next.x)
    z += (current.x - next.x) * (current.y + next.y)
  }
  return { x, y, z }
}

function loopContains(positions: Vec3[], outer: number[], hole: number[]) {
  if (hole.length === 0 || !isPlanarLoop(positions, outer)) return false
  const normal = unitNormal(positions, outer)
  const origin = positions[outer[0]]
  if (!normal || !origin) return false
  const tangent = Math.abs(normal.x) < 0.9 ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 }
  const u = cross(normal, tangent)
  const uLength = Math.hypot(u.x, u.y, u.z) || 1
  const uu = { x: u.x / uLength, y: u.y / uLength, z: u.z / uLength }
  const v = cross(normal, uu)
  const project = (index: number) => {
    const point = positions[index]
    const dx = point.x - origin.x
    const dy = point.y - origin.y
    const dz = point.z - origin.z
    return { u: dx * uu.x + dy * uu.y + dz * uu.z, v: dx * v.x + dy * v.y + dz * v.z }
  }
  const polygon = outer.map(project)
  const sample = hole.map(project).reduce((sum, point) => ({ u: sum.u + point.u, v: sum.v + point.v }), { u: 0, v: 0 })
  sample.u /= hole.length
  sample.v /= hole.length
  return pointInLoop(sample, polygon)
}

function pointInLoop(point: { u: number; v: number }, polygon: Array<{ u: number; v: number }>) {
  let inside = false
  for (let index = 0, previous = polygon.length - 1; index < polygon.length; previous = index, index += 1) {
    const a = polygon[previous]
    const b = polygon[index]
    const crosses = a.v > point.v !== b.v > point.v
    if (crosses && point.u < ((b.u - a.u) * (point.v - a.v)) / (b.v - a.v + 0) + a.u) inside = !inside
  }
  return inside
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return { x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x }
}

function withoutFaces(mesh: EditableMesh, faceIndices: number[]): EditableMesh {
  const drop = new Set(faceIndices)
  const faces: number[][] = []
  const holes: Array<number[][] | undefined> = []
  const sources: number[] = []
  mesh.faces.forEach((face, index) => {
    if (drop.has(index)) return
    faces.push([...face])
    sources.push(index)
    holes.push(mesh.holes?.[index]?.map((loop) => [...loop]))
  })
  const faceMaterials = takeFaceMaterials(mesh, sources)
  return { positions: copyPositions(mesh), faces, holes, wires: copyWires(mesh), ...(faceMaterials ? { faceMaterials } : {}), edited: true }
}

function withoutVertices(mesh: EditableMesh, vertexIndices: number[]): EditableMesh {
  const drop = new Set(vertexIndices)
  const faces: number[][] = []
  const holes: Array<number[][] | undefined> = []
  const sources: number[] = []
  mesh.faces.forEach((face, index) => {
    const loop = cleanLoop(face.filter((vertex) => !drop.has(vertex)))
    if (loop.length < 3) return
    faces.push(loop)
    sources.push(index)
    const kept = (mesh.holes?.[index] ?? [])
      .map((hole) => cleanLoop(hole.filter((vertex) => !drop.has(vertex))))
      .filter((hole) => hole.length >= 3)
    holes.push(kept.length ? kept : undefined)
  })
  const wires = (mesh.wires ?? [])
    .map((wire) => wire.filter((vertex) => !drop.has(vertex)))
    .filter((wire) => wire.length >= 2)
  const faceMaterials = takeFaceMaterials(mesh, sources)
  return { positions: copyPositions(mesh), faces, holes, wires, ...(faceMaterials ? { faceMaterials } : {}), edited: true }
}

function withoutEdges(mesh: EditableMesh, edgeIndices: number[]): EditableMesh {
  const edges = meshEdges(mesh)
  const pairs = edgeIndices
    .map((index) => edges[index])
    .filter((edge) => edge)
    .map((edge) => ({ a: edge.a, b: edge.b }))
  const faceMaterials = cloneFaceMaterials(mesh)
  let current: EditableMesh = {
    positions: copyPositions(mesh),
    faces: mesh.faces.map((face) => [...face]),
    holes: copyHoles(mesh),
    wires: copyWires(mesh),
    ...(faceMaterials ? { faceMaterials } : {}),
    edited: true,
  }
  for (const pair of pairs) current = removeEdgePair(current, pair.a, pair.b)
  return current
}

function removeEdgePair(mesh: EditableMesh, a: number, b: number): EditableMesh {
  const edge = meshEdges(mesh).find((item) => (item.a === a && item.b === b) || (item.a === b && item.b === a))
  let next = mesh
  if (edge && edge.faceIndices.length >= 2) {
    const [first, second] = edge.faceIndices
    next = mergeFaces(mesh, first, second, a, b) ?? collapseEdge(mesh, a, b)
  } else if (edge && edge.faceIndices.length === 1) {
    next = collapseEdge(mesh, a, b)
  }
  return stripWireSegment(next, a, b)
}

/** Two faces that share a boundary edge become one polygon with that edge removed. */
function mergeFaces(mesh: EditableMesh, faceA: number, faceB: number, a: number, b: number): EditableMesh | null {
  const loopA = mesh.faces[faceA]
  const loopB = mesh.faces[faceB]
  if (!loopA || !loopB || !loopHasEdge(loopA, a, b) || !loopHasEdge(loopB, a, b)) return null
  const merged = spliceLoops(loopA, loopB, a, b)
  if (!merged || merged.length < 3) return null
  const faces: number[][] = []
  const holes: Array<number[][] | undefined> = []
  const sources: number[] = []
  mesh.faces.forEach((face, index) => {
    if (index === faceA || index === faceB) return
    faces.push([...face])
    sources.push(index)
    holes.push(mesh.holes?.[index]?.map((loop) => [...loop]))
  })
  const keptHoles = [faceA, faceB].flatMap((index) =>
    (mesh.holes?.[index] ?? []).filter((hole) => !loopHasEdge(hole, a, b)).map((hole) => [...hole]),
  )
  faces.push(merged)
  holes.push(keptHoles.length ? keptHoles : undefined)
  const inherited = mesh.faceMaterials?.[faceA] ?? mesh.faceMaterials?.[faceB] ?? null
  const kept = mesh.faceMaterials && mesh.faceMaterials.length === mesh.faces.length
    ? sources.map((index) => (mesh.faceMaterials?.[index] ? structuredClone(mesh.faceMaterials[index]) : null))
    : null
  const faceMaterials = kept || inherited ? [...(kept ?? sources.map(() => null)), inherited ? structuredClone(inherited) : null] : undefined
  const stored = faceMaterials?.some((item) => item != null) ? faceMaterials : undefined
  return { positions: copyPositions(mesh), faces, holes, wires: copyWires(mesh), ...(stored ? { faceMaterials: stored } : {}), edited: true }
}

function spliceLoops(loopA: number[], loopB: number[], a: number, b: number): number[] | null {
  const forward = rotateEdgeFirst(loopA, a, b)
  const backward = rotateEdgeFirst(loopB, b, a)
  if (forward && backward) return cleanLoop([...forward.slice(2), a, ...backward.slice(2), b])
  const swappedA = rotateEdgeFirst(loopA, b, a)
  const swappedB = rotateEdgeFirst(loopB, a, b)
  if (swappedA && swappedB) return cleanLoop([...swappedA.slice(2), b, ...swappedB.slice(2), a])
  return null
}

function rotateEdgeFirst(loop: number[], start: number, next: number): number[] | null {
  const count = loop.length
  for (let index = 0; index < count; index += 1) {
    if (loop[index] === start && loop[(index + 1) % count] === next) {
      return [...loop.slice(index), ...loop.slice(0, index)]
    }
  }
  return null
}

/** A boundary edge collapses to one vertex so the face stays a closed polygon. */
function collapseEdge(mesh: EditableMesh, keep: number, drop: number): EditableMesh {
  if (keep === drop) return mesh
  const remap = (vertex: number) => (vertex === drop ? keep : vertex)
  const faces: number[][] = []
  const holes: Array<number[][] | undefined> = []
  const sources: number[] = []
  mesh.faces.forEach((face, index) => {
    const loop = cleanLoop(face.map(remap))
    if (loop.length < 3) return
    faces.push(loop)
    sources.push(index)
    const kept = (mesh.holes?.[index] ?? []).map((hole) => cleanLoop(hole.map(remap))).filter((hole) => hole.length >= 3)
    holes.push(kept.length ? kept : undefined)
  })
  const wires = (mesh.wires ?? []).map((wire) => wire.map(remap)).filter((wire) => wire.length >= 2)
  const faceMaterials = takeFaceMaterials(mesh, sources)
  return { positions: copyPositions(mesh), faces, holes, wires, ...(faceMaterials ? { faceMaterials } : {}), edited: true }
}

function stripWireSegment(mesh: EditableMesh, a: number, b: number): EditableMesh {
  if (!mesh.wires?.some((wire) => wire.some((vertex, index) => index > 0 && sameEdge(wire[index - 1], vertex, a, b)))) return mesh
  const wires: number[][] = []
  for (const wire of mesh.wires) {
    let current: number[] = []
    for (let index = 0; index < wire.length; index += 1) {
      const vertex = wire[index]
      if (index > 0 && sameEdge(wire[index - 1], vertex, a, b)) {
        if (current.length >= 2) wires.push(current)
        current = [vertex]
      } else current.push(vertex)
    }
    if (current.length >= 2) wires.push(current)
  }
  return { ...mesh, wires, edited: true }
}

function compact(mesh: EditableMesh): EditableMesh {
  const used = new Set<number>()
  for (const face of mesh.faces) for (const vertex of face) used.add(vertex)
  for (const entry of mesh.holes ?? []) for (const hole of entry ?? []) for (const vertex of hole) used.add(vertex)
  for (const wire of mesh.wires ?? []) for (const vertex of wire) used.add(vertex)
  const map = new Map<number, number>()
  const positions: Vec3[] = []
  mesh.positions.forEach((position, index) => {
    if (!used.has(index)) return
    map.set(index, positions.length)
    positions.push({ ...position })
  })
  const remap = (loop: number[]) => loop.map((index) => map.get(index)).filter((index): index is number => index != null)
  const faces: number[][] = []
  const sources: number[] = []
  mesh.faces.forEach((face, index) => {
    const loop = remap(face)
    if (loop.length < 3) return
    faces.push(loop)
    sources.push(index)
  })
  const holes = mesh.holes?.map((entry) => {
    const kept = (entry ?? []).map(remap).filter((hole) => hole.length >= 3)
    return kept.length ? kept : undefined
  })
  const wires = (mesh.wires ?? []).map(remap).filter((wire) => wire.length >= 2)
  const faceMaterials = takeFaceMaterials(mesh, sources)
  return { positions, faces, holes, wires, ...(faceMaterials ? { faceMaterials } : {}), edited: true }
}

function copyPositions(mesh: EditableMesh) {
  return mesh.positions.map((position) => ({ ...position }))
}

function copyHoles(mesh: EditableMesh) {
  return mesh.holes?.map((entry) => entry?.map((loop) => [...loop]))
}

function copyWires(mesh: EditableMesh) {
  return mesh.wires?.map((wire) => [...wire])
}

function cleanLoop(loop: number[]) {
  const next: number[] = []
  for (const vertex of loop) {
    if (next[next.length - 1] !== vertex) next.push(vertex)
  }
  if (next.length > 1 && next[0] === next[next.length - 1]) next.pop()
  return next
}

function loopHasEdge(loop: number[], a: number, b: number) {
  for (let index = 0; index < loop.length; index += 1) {
    if (sameEdge(loop[index], loop[(index + 1) % loop.length], a, b)) return true
  }
  return false
}

function sameEdge(u: number, v: number, a: number, b: number) {
  return (u === a && v === b) || (u === b && v === a)
}
