import { imprintFace } from './imprint.ts'
import { meshEdges } from './mesh.ts'
import type { EditableMesh, Vec3 } from './types.ts'

const AREA_EPS = 1e-8

export type FillOutcome = {
  mesh: EditableMesh
  action: 'edge' | 'face'
  faceIndex?: number
}

/** Two vertices become an edge. Three or more, or a closed edge loop, become a face. Vertices stay welded. */
export function fillMesh(mesh: EditableMesh, input: { vertices?: number[]; edges?: number[] }): FillOutcome {
  if (input.edges && input.edges.length > 0) {
    const loop = loopFromEdges(mesh, input.edges)
    return { mesh: addFace(mesh, orientLoop(mesh, loop)), action: 'face', faceIndex: mesh.faces.length }
  }
  const vertices = input.vertices ?? []
  if (vertices.length === 2) return connectVertices(mesh, vertices[0], vertices[1])
  if (vertices.length >= 3) {
    const unique = [...new Set(vertices)]
    if (unique.length < 3) throw new Error('A face needs at least three different vertices.')
    for (const index of unique) assertVertex(mesh, index)
    const ordered = orderVertices(mesh, unique)
    return { mesh: addFace(mesh, orientLoop(mesh, ordered)), action: 'face', faceIndex: mesh.faces.length }
  }
  throw new Error('Select two vertices, three or more vertices, or a closed loop of edges.')
}

function connectVertices(mesh: EditableMesh, a: number, b: number): FillOutcome {
  assertVertex(mesh, a)
  assertVertex(mesh, b)
  if (a === b) throw new Error('Pick two different vertices.')
  const existing = meshEdges(mesh).find((edge) => (edge.a === a && edge.b === b) || (edge.a === b && edge.b === a))
  if (existing) throw new Error('Those vertices are already connected by an edge.')
  const shared = mesh.faces.findIndex((face) => face.includes(a) && face.includes(b))
  if (shared >= 0) {
    const next = imprintFace(mesh, shared, [[mesh.positions[a], mesh.positions[b]]])
    return { mesh: next, action: 'edge' }
  }
  const wires = (mesh.wires ?? []).map((wire) => [...wire])
  wires.push([a, b])
  return {
    mesh: { positions: mesh.positions.map((position) => ({ ...position })), faces: mesh.faces.map((face) => [...face]), holes: cloneHoles(mesh), wires, edited: true },
    action: 'edge',
  }
}

function addFace(mesh: EditableMesh, loop: number[]): EditableMesh {
  if (loop.length < 3) throw new Error('A face needs at least three vertices.')
  if (new Set(loop).size !== loop.length) throw new Error('That loop repeats a vertex.')
  if (mesh.faces.some((face) => sameSet(face, loop))) throw new Error('That loop is already a face.')
  const positions = loop.map((index) => mesh.positions[index])
  if (polygonArea(positions) < AREA_EPS) throw new Error('Those points are colinear, so they do not form a face.')
  const faces = mesh.faces.map((face) => [...face])
  faces.push(loop)
  const holes = cloneHoles(mesh)
  if (holes) holes.push(undefined)
  const faceMaterials = mesh.faceMaterials?.length === mesh.faces.length
    ? [...mesh.faceMaterials.map((item) => (item ? structuredClone(item) : null)), null]
    : undefined
  return {
    positions: mesh.positions.map((position) => ({ ...position })),
    faces,
    holes,
    wires: dropWireEdges(mesh.wires, loop),
    ...(faceMaterials?.some((item) => item != null) ? { faceMaterials } : {}),
    edited: true,
  }
}

function loopFromEdges(mesh: EditableMesh, indices: number[]): number[] {
  const edges = meshEdges(mesh)
  const selected = indices.map((index) => {
    const edge = edges[index]
    if (!edge) throw new Error(`Edge #${index} is outside 0..${Math.max(edges.length - 1, 0)}.`)
    return edge
  })
  const adj = new Map<number, number[]>()
  for (const edge of selected) {
    pushAdj(adj, edge.a, edge.b)
    pushAdj(adj, edge.b, edge.a)
  }
  for (const [vertex, neighbors] of adj) {
    if (neighbors.length !== 2) throw new Error('Select a closed loop of edges.')
    if (new Set(neighbors).size !== neighbors.length) throw new Error('Select a closed loop of edges.')
    adj.set(vertex, neighbors)
  }
  const loop = walk(adj, selected[0].a, true)
  if (!loop || loop.length !== adj.size) throw new Error('Select one closed loop of edges.')
  return loop
}

function orderVertices(mesh: EditableMesh, vertices: number[]): number[] {
  const connected = orderByEdges(mesh, vertices)
  if (connected) return connected
  return orderByAngle(mesh, vertices)
}

function orderByEdges(mesh: EditableMesh, vertices: number[]): number[] | null {
  const set = new Set(vertices)
  const adj = new Map<number, number[]>()
  for (const vertex of vertices) adj.set(vertex, [])
  for (const edge of meshEdges(mesh)) {
    if (!set.has(edge.a) || !set.has(edge.b)) continue
    pushAdj(adj, edge.a, edge.b)
    pushAdj(adj, edge.b, edge.a)
  }
  const degrees = vertices.map((vertex) => new Set(adj.get(vertex)).size)
  if (degrees.some((degree) => degree === 0)) return null
  const ends = vertices.filter((vertex) => new Set(adj.get(vertex)).size === 1)
  const cycle = degrees.every((degree) => degree === 2)
  const path = ends.length === 2 && degrees.every((degree) => degree === 1 || degree === 2)
  if (!cycle && !path) return null
  for (const [vertex, neighbors] of adj) adj.set(vertex, [...new Set(neighbors)])
  const start = path ? ends[0] : vertices[0]
  const loop = walk(adj, start, cycle)
  if (!loop || loop.length !== vertices.length) return null
  return loop
}

function orderByAngle(mesh: EditableMesh, vertices: number[]): number[] {
  const points = vertices.map((index) => mesh.positions[index])
  const center = average(points)
  const normal = preferredNormal(bestFitNormal(points, center))
  const tangent = Math.abs(normal.y) < 0.9 ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 }
  const u = normalize(cross(cross(normal, tangent), normal))
  const v = normalize(cross(normal, u))
  return [...vertices].sort((a, b) => angleAround(mesh.positions[a], center, u, v) - angleAround(mesh.positions[b], center, u, v))
}

function orientLoop(mesh: EditableMesh, loop: number[]): number[] {
  const preferred = preferredNormal(bestFitNormal(loop.map((index) => mesh.positions[index]), average(loop.map((index) => mesh.positions[index]))))
  let ordered = dot(newell(loop.map((index) => mesh.positions[index])), preferred) < 0 ? [...loop].reverse() : [...loop]
  const vote = neighborVote(mesh, ordered)
  if (vote < 0) ordered = [...ordered].reverse()
  return ordered
}

/** Positive when the loop already opposes neighboring faces. */
function neighborVote(mesh: EditableMesh, loop: number[]) {
  const edges = meshEdges(mesh)
  let score = 0
  for (let index = 0; index < loop.length; index += 1) {
    const a = loop[index]
    const b = loop[(index + 1) % loop.length]
    const edge = edges.find((item) => (item.a === a && item.b === b) || (item.a === b && item.b === a))
    if (!edge) continue
    for (const faceIndex of edge.faceIndices) {
      const face = mesh.faces[faceIndex] ?? []
      if (hasDirected(face, a, b)) score -= 1
      else if (hasDirected(face, b, a)) score += 1
    }
  }
  return score
}

function walk(adj: Map<number, number[]>, start: number, cycle: boolean): number[] | null {
  const loop = [start]
  let previous = -1
  let current = start
  for (let step = 0; step < adj.size + 2; step += 1) {
    const nexts = (adj.get(current) ?? []).filter((next) => next !== previous)
    if (nexts.length === 0) return !cycle && loop.length === adj.size ? loop : null
    const next = nexts[0]
    if (next === start) return cycle && loop.length === adj.size ? loop : null
    if (loop.includes(next)) return null
    loop.push(next)
    previous = current
    current = next
  }
  return null
}

function dropWireEdges(wires: number[][] | undefined, loop: number[]) {
  if (!wires) return undefined
  const killed = new Set<string>()
  for (let index = 0; index < loop.length; index += 1) killed.add(edgeKey(loop[index], loop[(index + 1) % loop.length]))
  const next: number[][] = []
  for (const wire of wires) {
    let chain: number[] = wire.length > 0 ? [wire[0]] : []
    for (let index = 1; index < wire.length; index += 1) {
      if (killed.has(edgeKey(wire[index - 1], wire[index]))) {
        if (chain.length >= 2) next.push(chain)
        chain = [wire[index]]
      } else chain.push(wire[index])
    }
    if (chain.length >= 2) next.push(chain)
  }
  return next
}

function bestFitNormal(points: Vec3[], center: Vec3): Vec3 {
  let far = points[0]
  let farDistance = -1
  for (const point of points) {
    const distance = lengthSquared(sub(point, center))
    if (distance > farDistance) {
      farDistance = distance
      far = point
    }
  }
  const axis = sub(far, center)
  let best = points[0]
  let bestArea = -1
  for (const point of points) {
    const area = lengthSquared(cross(axis, sub(point, center)))
    if (area > bestArea) {
      bestArea = area
      best = point
    }
  }
  return normalize(cross(axis, sub(best, center)))
}

function preferredNormal(normal: Vec3): Vec3 {
  const ax = Math.abs(normal.x)
  const ay = Math.abs(normal.y)
  const az = Math.abs(normal.z)
  if (ax >= ay && ax >= az) return normal.x >= 0 ? normal : scale(normal, -1)
  if (ay >= az) return normal.y >= 0 ? normal : scale(normal, -1)
  return normal.z >= 0 ? normal : scale(normal, -1)
}

function newell(loop: Vec3[]): Vec3 {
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
  return { x, y, z }
}

function polygonArea(loop: Vec3[]) {
  const normal = newell(loop)
  return Math.hypot(normal.x, normal.y, normal.z)
}

function hasDirected(face: number[], a: number, b: number) {
  for (let index = 0; index < face.length; index += 1) {
    if (face[index] === a && face[(index + 1) % face.length] === b) return true
  }
  return false
}

function sameSet(a: number[], b: number[]) {
  if (a.length !== b.length) return false
  const left = [...a].sort((x, y) => x - y)
  const right = [...b].sort((x, y) => x - y)
  return left.every((value, index) => value === right[index])
}

function assertVertex(mesh: EditableMesh, index: number) {
  if (!Number.isInteger(index) || index < 0 || index >= mesh.positions.length) {
    throw new Error(`Vertex #${index} is outside 0..${Math.max(mesh.positions.length - 1, 0)}.`)
  }
}

function pushAdj(adj: Map<number, number[]>, a: number, b: number) {
  const list = adj.get(a) ?? []
  list.push(b)
  adj.set(a, list)
}

function cloneHoles(mesh: EditableMesh) {
  return mesh.holes?.map((entry) => entry?.map((loop) => [...loop]))
}

function edgeKey(a: number, b: number) {
  return a < b ? `${a}:${b}` : `${b}:${a}`
}

function angleAround(point: Vec3, center: Vec3, u: Vec3, v: Vec3) {
  const delta = sub(point, center)
  return Math.atan2(dot(delta, v), dot(delta, u))
}

function average(points: Vec3[]): Vec3 {
  const sum = points.reduce((acc, point) => add(acc, point), { x: 0, y: 0, z: 0 })
  return scale(sum, 1 / points.length)
}

function add(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z }
}

function sub(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z }
}

function scale(a: Vec3, scalar: number): Vec3 {
  return { x: a.x * scalar, y: a.y * scalar, z: a.z * scalar }
}

function dot(a: Vec3, b: Vec3) {
  return a.x * b.x + a.y * b.y + a.z * b.z
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return { x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x }
}

function lengthSquared(a: Vec3) {
  return dot(a, a)
}

function normalize(a: Vec3): Vec3 {
  const length = Math.hypot(a.x, a.y, a.z) || 1
  return scale(a, 1 / length)
}
