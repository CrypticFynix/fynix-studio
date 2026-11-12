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
  if (kind === 'face') return compact(withoutFaces(mesh, unique))
  if (kind === 'vertex') return compact(withoutVertices(mesh, unique))
  return compact(withoutEdges(mesh, unique))
}

function withoutFaces(mesh: EditableMesh, faceIndices: number[]): EditableMesh {
  const drop = new Set(faceIndices)
  const faces: number[][] = []
  const holes: Array<number[][] | undefined> = []
  mesh.faces.forEach((face, index) => {
    if (drop.has(index)) return
    faces.push([...face])
    holes.push(mesh.holes?.[index]?.map((loop) => [...loop]))
  })
  return { positions: copyPositions(mesh), faces, holes, wires: copyWires(mesh), edited: true }
}

function withoutVertices(mesh: EditableMesh, vertexIndices: number[]): EditableMesh {
  const drop = new Set(vertexIndices)
  const faces: number[][] = []
  const holes: Array<number[][] | undefined> = []
  mesh.faces.forEach((face, index) => {
    const loop = cleanLoop(face.filter((vertex) => !drop.has(vertex)))
    if (loop.length < 3) return
    faces.push(loop)
    const kept = (mesh.holes?.[index] ?? [])
      .map((hole) => cleanLoop(hole.filter((vertex) => !drop.has(vertex))))
      .filter((hole) => hole.length >= 3)
    holes.push(kept.length ? kept : undefined)
  })
  const wires = (mesh.wires ?? [])
    .map((wire) => wire.filter((vertex) => !drop.has(vertex)))
    .filter((wire) => wire.length >= 2)
  return { positions: copyPositions(mesh), faces, holes, wires, edited: true }
}

function withoutEdges(mesh: EditableMesh, edgeIndices: number[]): EditableMesh {
  const edges = meshEdges(mesh)
  const pairs = edgeIndices
    .map((index) => edges[index])
    .filter((edge) => edge)
    .map((edge) => ({ a: edge.a, b: edge.b }))
  let current: EditableMesh = { positions: copyPositions(mesh), faces: mesh.faces.map((face) => [...face]), holes: copyHoles(mesh), wires: copyWires(mesh), edited: true }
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
  mesh.faces.forEach((face, index) => {
    if (index === faceA || index === faceB) return
    faces.push([...face])
    holes.push(mesh.holes?.[index]?.map((loop) => [...loop]))
  })
  const keptHoles = [faceA, faceB].flatMap((index) =>
    (mesh.holes?.[index] ?? []).filter((hole) => !loopHasEdge(hole, a, b)).map((hole) => [...hole]),
  )
  faces.push(merged)
  holes.push(keptHoles.length ? keptHoles : undefined)
  return { positions: copyPositions(mesh), faces, holes, wires: copyWires(mesh), edited: true }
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
  mesh.faces.forEach((face, index) => {
    const loop = cleanLoop(face.map(remap))
    if (loop.length < 3) return
    faces.push(loop)
    const kept = (mesh.holes?.[index] ?? []).map((hole) => cleanLoop(hole.map(remap))).filter((hole) => hole.length >= 3)
    holes.push(kept.length ? kept : undefined)
  })
  const wires = (mesh.wires ?? []).map((wire) => wire.map(remap)).filter((wire) => wire.length >= 2)
  return { positions: copyPositions(mesh), faces, holes, wires, edited: true }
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
  const faces = mesh.faces.map(remap).filter((face) => face.length >= 3)
  const holes = mesh.holes?.map((entry) => {
    const kept = (entry ?? []).map(remap).filter((hole) => hole.length >= 3)
    return kept.length ? kept : undefined
  })
  const wires = (mesh.wires ?? []).map(remap).filter((wire) => wire.length >= 2)
  return { positions, faces, holes, wires, edited: true }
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
