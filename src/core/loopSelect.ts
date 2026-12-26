import { faceCenter, meshEdges } from './mesh.ts'
import type { EditableMesh, SubElementKind, Vec3 } from './types.ts'

export type ScreenPoint = { x: number; y: number }
export type ProjectFn = (point: Vec3) => ScreenPoint | null

function edgeKey(a: number, b: number) {
  return a < b ? `${a}:${b}` : `${b}:${a}`
}

function oppositeEdge(mesh: EditableMesh, faceIndex: number, a: number, b: number) {
  const face = mesh.faces[faceIndex]
  if (!face || face.length !== 4) return null
  const index = face.findIndex((vertex, i) => {
    const next = face[(i + 1) % face.length]
    return (vertex === a && next === b) || (vertex === b && next === a)
  })
  if (index < 0) return null
  const start = face[(index + 2) % 4]
  const end = face[(index + 3) % 4]
  return { a: start, b: end }
}

function screenDelta(project: ProjectFn, from: Vec3, to: Vec3): ScreenPoint | null {
  const a = project(from)
  const b = project(to)
  if (!a || !b) return null
  return { x: b.x - a.x, y: b.y - a.y }
}

function score(drag: ScreenPoint, direction: ScreenPoint) {
  const dragLen = Math.hypot(drag.x, drag.y) || 1
  const dirLen = Math.hypot(direction.x, direction.y) || 1
  return (drag.x * direction.x + drag.y * direction.y) / (dragLen * dirLen)
}

function loopScreenDirection(mesh: EditableMesh, faces: number[], project: ProjectFn): ScreenPoint | null {
  if (faces.length < 2) return null
  const a = project(faceCenter(mesh, faces[0]))
  if (!a) return null
  for (let i = 1; i < faces.length; i += 1) {
    const b = project(faceCenter(mesh, faces[i]))
    if (!b) continue
    const delta = { x: b.x - a.x, y: b.y - a.y }
    if (Math.hypot(delta.x, delta.y) > 0.5) return delta
  }
  return null
}

export function faceLoopFromDrag(
  mesh: EditableMesh,
  faceIndex: number,
  drag: ScreenPoint,
  project: ProjectFn,
): number[] {
  const face = mesh.faces[faceIndex]
  if (!face || face.length !== 4) return [faceIndex]
  const candidates = [
    walkFaceLoopBothWays(mesh, faceIndex, face[2], face[3]),
    walkFaceLoopBothWays(mesh, faceIndex, face[0], face[1]),
    walkFaceLoopBothWays(mesh, faceIndex, face[3], face[0]),
    walkFaceLoopBothWays(mesh, faceIndex, face[1], face[2]),
  ]
  let best = candidates[0]
  let bestScore = -Infinity
  for (const loop of candidates) {
    const direction = loopScreenDirection(mesh, loop, project)
    const value = direction ? score(drag, direction) + loop.length * 0.001 : loop.length * 0.0001
    if (value > bestScore) {
      bestScore = value
      best = loop
    }
  }
  return best
}

export function walkFaceLoopBothWays(mesh: EditableMesh, startFace: number, exitA: number, exitB: number): number[] {
  const face = mesh.faces[startFace]
  const forward = walkFaceLoop(mesh, startFace, exitA, exitB)
  if (!face || face.length !== 4) return forward
  const index = face.findIndex((vertex, i) => {
    const next = face[(i + 1) % face.length]
    return (vertex === exitA && next === exitB) || (vertex === exitB && next === exitA)
  })
  if (index < 0) return forward
  const backward = walkFaceLoop(mesh, startFace, face[(index + 2) % 4], face[(index + 3) % 4])
  const seen = new Set(forward)
  for (const item of backward) {
    if (!seen.has(item)) {
      seen.add(item)
      forward.push(item)
    }
  }
  return forward
}

export function walkFaceLoop(mesh: EditableMesh, startFace: number, exitA: number, exitB: number): number[] {
  const edges = meshEdges(mesh)
  const byKey = new Map(edges.map((edge) => [edgeKey(edge.a, edge.b), edge]))
  const loop = [startFace]
  const seen = new Set([startFace])
  let current = startFace
  let a = exitA
  let b = exitB
  for (let guard = 0; guard < mesh.faces.length + 2; guard += 1) {
    const edge = byKey.get(edgeKey(a, b))
    if (!edge) break
    const next = edge.faceIndices.find((face) => face !== current)
    if (next == null) break
    if (next === startFace) return loop
    if (seen.has(next)) break
    if (mesh.faces[next]?.length !== 4) break
    seen.add(next)
    loop.push(next)
    const opposite = oppositeEdge(mesh, next, a, b)
    if (!opposite) break
    current = next
    a = opposite.a
    b = opposite.b
  }
  return loop
}

export function edgeLoopFromDrag(
  mesh: EditableMesh,
  edgeIndex: number,
  drag: ScreenPoint,
  project: ProjectFn,
): { kind: 'loop' | 'ring'; indices: number[] } {
  const edges = meshEdges(mesh)
  const edge = edges[edgeIndex]
  if (!edge) return { kind: 'loop', indices: [] }
  const along = screenDelta(project, mesh.positions[edge.a], mesh.positions[edge.b])
  if (!along) return { kind: 'loop', indices: [edgeIndex] }
  const alongScore = Math.abs(score(drag, along))
  if (alongScore >= 0.55) return { kind: 'loop', indices: walkEdgeLoop(mesh, edgeIndex) }
  return { kind: 'ring', indices: walkEdgeRing(mesh, edgeIndex) }
}

export function walkEdgeRing(mesh: EditableMesh, edgeIndex: number): number[] {
  const edges = meshEdges(mesh)
  const start = edges[edgeIndex]
  if (!start) return []
  const byKey = new Map(edges.map((edge) => [edgeKey(edge.a, edge.b), edge.index]))
  const loop = [start.index]
  const seen = new Set([start.index])
  let current = start
  let previousFace: number | null = null
  for (let guard = 0; guard < edges.length + 2; guard += 1) {
    const faceIndex = current.faceIndices.find((face) => face !== previousFace && mesh.faces[face]?.length === 4)
    if (faceIndex == null) break
    const opposite = oppositeEdge(mesh, faceIndex, current.a, current.b)
    if (!opposite) break
    const nextIndex = byKey.get(edgeKey(opposite.a, opposite.b))
    if (nextIndex == null) break
    if (nextIndex === start.index) return loop
    if (seen.has(nextIndex)) break
    seen.add(nextIndex)
    loop.push(nextIndex)
    previousFace = faceIndex
    current = edges[nextIndex]
  }
  return loop
}

export function walkEdgeLoop(mesh: EditableMesh, edgeIndex: number): number[] {
  const edges = meshEdges(mesh)
  const start = edges[edgeIndex]
  if (!start) return []
  const byKey = new Map(edges.map((edge) => [edgeKey(edge.a, edge.b), edge.index]))
  const loop = [start.index]
  const seen = new Set([start.index])
  const extend = (fromVertex: number, incoming: number) => {
    let vertex = fromVertex
    let previous = incoming
    for (let guard = 0; guard < edges.length + 2; guard += 1) {
      const candidates = edges.filter((edge) => (edge.a === vertex || edge.b === vertex) && edge.index !== previous)
      if (candidates.length === 0) break
      const next = candidates.length === 1
        ? candidates[0]
        : pickStraightest(mesh, edges[previous], candidates, vertex)
      if (!next || seen.has(next.index)) break
      seen.add(next.index)
      if (fromVertex === start.a) loop.unshift(next.index)
      else loop.push(next.index)
      previous = next.index
      vertex = next.a === vertex ? next.b : next.a
      if (vertex === start.a || vertex === start.b) break
    }
  }
  extend(start.a, start.index)
  extend(start.b, start.index)
  void byKey
  return loop
}

function pickStraightest(mesh: EditableMesh, incoming: { a: number; b: number }, candidates: Array<{ index: number; a: number; b: number }>, vertex: number) {
  const prev = incoming.a === vertex ? incoming.b : incoming.a
  const origin = mesh.positions[vertex]
  const back = mesh.positions[prev]
  const dir = { x: origin.x - back.x, y: origin.y - back.y, z: origin.z - back.z }
  let best = candidates[0]
  let bestScore = -Infinity
  for (const candidate of candidates) {
    const next = candidate.a === vertex ? candidate.b : candidate.a
    const point = mesh.positions[next]
    const out = { x: point.x - origin.x, y: point.y - origin.y, z: point.z - origin.z }
    const denom = (Math.hypot(dir.x, dir.y, dir.z) * Math.hypot(out.x, out.y, out.z)) || 1
    const value = (dir.x * out.x + dir.y * out.y + dir.z * out.z) / denom
    if (value > bestScore) {
      bestScore = value
      best = candidate
    }
  }
  return best
}

export function loopSelectFromDrag(
  mesh: EditableMesh,
  kind: SubElementKind,
  index: number,
  drag: ScreenPoint,
  project: ProjectFn,
): { kind: SubElementKind; indices: number[] } {
  if (kind === 'face') return { kind: 'face', indices: faceLoopFromDrag(mesh, index, drag, project) }
  if (kind === 'edge') {
    const result = edgeLoopFromDrag(mesh, index, drag, project)
    return { kind: 'edge', indices: result.indices }
  }
  return { kind: 'vertex', indices: [index] }
}
