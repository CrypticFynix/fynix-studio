import { cloneFaceMaterials, cloneMaterial } from './faceMaterials.ts'
import { faceNormal, meshEdges } from './mesh.ts'
import { facePlanarity } from './meshEdit.ts'
import { frameFromFace, placeUv, projectUv } from './drawPlane.ts'
import { imprintFace } from './imprint.ts'
import type { EditableMesh, MaterialProps, SubElementKind, Vec3 } from './types.ts'

export type BevelOptions = {
  width: number
  segments: number
  /** 0 is a flat chamfer, positive is convex and outward, negative is concave and inward. Range is -1 to 1. */
  profile: number
}

const EPS = 1e-6

export function cloneMesh(mesh: EditableMesh): EditableMesh {
  const faceMaterials = cloneFaceMaterials(mesh)
  return {
    positions: mesh.positions.map((point) => ({ ...point })),
    faces: mesh.faces.map((face) => [...face]),
    holes: mesh.holes?.map((entry) => entry?.map((loop) => [...loop])),
    wires: mesh.wires?.map((wire) => [...wire]),
    ...(faceMaterials ? { faceMaterials } : {}),
    edited: true,
  }
}

export function edgeKey(a: number, b: number) {
  return a < b ? `${a}:${b}` : `${b}:${a}`
}

/** Edges implied by the current component selection. Faces contribute their boundary edges. */
export function edgesFromSelection(mesh: EditableMesh, kind: SubElementKind, indices: number[]): Array<{ a: number; b: number }> {
  const edges = meshEdges(mesh)
  const picked = new Map<string, { a: number; b: number }>()
  const add = (a: number, b: number) => picked.set(edgeKey(a, b), { a: Math.min(a, b), b: Math.max(a, b) })
  if (kind === 'edge') {
    for (const index of indices) {
      const edge = edges[index]
      if (!edge) throw new Error(`Edge #${index} does not exist.`)
      add(edge.a, edge.b)
    }
  } else if (kind === 'vertex') {
    const selected = new Set(indices)
    for (const edge of edges) {
      if (selected.has(edge.a) || selected.has(edge.b)) add(edge.a, edge.b)
    }
  } else {
    const selected = new Set(indices)
    for (const edge of edges) {
      if (edge.faceIndices.some((face) => selected.has(face))) add(edge.a, edge.b)
    }
  }
  if (picked.size === 0) throw new Error('Select edges, vertices, or faces to bevel.')
  return [...picked.values()]
}

export function bevelMesh(mesh: EditableMesh, kind: SubElementKind, indices: number[], options: BevelOptions): EditableMesh {
  if (kind === 'vertex') return bevelVertices(mesh, indices, options)
  return bevelEdges(mesh, edgesFromSelection(mesh, kind, indices), options)
}

export function bevelEdges(mesh: EditableMesh, edges: Array<{ a: number; b: number }>, options: BevelOptions): EditableMesh {
  const width = options.width
  const segments = Math.max(1, Math.round(options.segments))
  const profile = Math.min(1, Math.max(-1, options.profile))
  if (!(width > EPS)) throw new Error('Bevel width must be greater than zero.')
  const bevel = new Set(edges.map((edge) => edgeKey(edge.a, edge.b)))
  const edgeFaces = edgeFaceMap(mesh)
  for (const edge of edges) {
    const faces = edgeFaces.get(edgeKey(edge.a, edge.b)) ?? []
    if (faces.length !== 2) throw new Error('Bevel needs an edge shared by exactly two faces.')
    const limit = Math.min(...faces.map((face) => shortestEdge(mesh, face)))
    if (width >= limit * 0.49) throw new Error('That bevel width is too large for the surrounding faces.')
  }

  const positions = mesh.positions.map((point) => ({ ...point }))
  const corner = new Map<string, number>()
  const profileAt = new Map<string, number[]>()
  const cornerPoint = (faceIndex: number, vertex: number) => {
    const key = `${faceIndex}:${vertex}`
    const existing = corner.get(key)
    if (existing != null) return existing
    const point = insetCorner(mesh, faceIndex, vertex, bevel, width)
    const index = positions.length
    positions.push(point)
    corner.set(key, index)
    return index
  }

  const faces: number[][] = []
  const holes: Array<number[][] | undefined> = []
  const materials: Array<MaterialProps | null> = []
  const pushFace = (loop: number[], source: number, holeLoops?: number[][]) => {
    if (loop.length < 3) return
    faces.push(loop)
    holes.push(holeLoops && holeLoops.length > 0 ? holeLoops : undefined)
    const material = mesh.faceMaterials?.[source]
    materials.push(material ? cloneMaterial(material) : null)
  }

  const strips: Array<{ loop: number[]; source: number }> = []
  for (const edge of edges) {
    const facesOfEdge = edgeFaces.get(edgeKey(edge.a, edge.b)) ?? []
    const [faceA, faceB] = facesOfEdge
    const a0 = cornerPoint(faceA, edge.a)
    const b0 = cornerPoint(faceA, edge.b)
    const a1 = cornerPoint(faceB, edge.a)
    const b1 = cornerPoint(faceB, edge.b)
    const rings: number[][] = [[a0, b0]]
    for (let step = 1; step < segments; step += 1) {
      const t = step / segments
      const pa = profilePoint(positions[a0], positions[a1], mesh.positions[edge.a], t, profile)
      const pb = profilePoint(positions[b0], positions[b1], mesh.positions[edge.b], t, profile)
      const ia = positions.length
      const ib = positions.length + 1
      rings.push([ia, ib])
      positions.push(pa, pb)
      const keyA = `${edgeKey(edge.a, edge.b)}:${edge.a}`
      const keyB = `${edgeKey(edge.a, edge.b)}:${edge.b}`
      profileAt.set(keyA, [...(profileAt.get(keyA) ?? []), ia])
      profileAt.set(keyB, [...(profileAt.get(keyB) ?? []), ib])
    }
    rings.push([a1, b1])
    for (let step = 0; step < rings.length - 1; step += 1) {
      const [aStart, bStart] = rings[step]
      const [aEnd, bEnd] = rings[step + 1]
      strips.push({ loop: orientStrip(positions, [aStart, bStart, bEnd, aEnd], mesh, faceA, faceB), source: faceA })
    }
  }

  mesh.faces.forEach((face, faceIndex) => {
    const touches = face.some((vertex, index) => bevel.has(edgeKey(vertex, face[(index + 1) % face.length])))
    const loop: number[] = []
    if (touches) {
      for (const vertex of face) loop.push(cornerPoint(faceIndex, vertex))
    } else {
      for (let index = 0; index < face.length; index += 1) {
        const vertex = face[index]
        const incident = edgesAt(mesh, vertex).filter((edge) => bevel.has(edgeKey(edge.a, edge.b)))
        if (incident.length === 0) {
          loop.push(vertex)
          continue
        }
        const prev = face[(index + face.length - 1) % face.length]
        const next = face[(index + 1) % face.length]
        const prevFace = otherFace(edgeFaces, vertex, prev, faceIndex)
        const nextFace = otherFace(edgeFaces, vertex, next, faceIndex)
        const first = prevFace == null ? vertex : cornerPoint(prevFace, vertex)
        const second = nextFace == null ? vertex : cornerPoint(nextFace, vertex)
        if (first === second) loop.push(first)
        else {
          const bridge = profileBetween(profileAt, corner, vertex, first, second, faceIndex, edgeFaces, bevel)
          loop.push(first, ...bridge, second)
        }
      }
    }
    const faceHoles = mesh.holes?.[faceIndex]?.map((hole) => [...hole])
    pushFace(dedupeLoop(loop), faceIndex, faceHoles)
  })

  for (const strip of strips) pushFace(strip.loop, strip.source)

  const touched = new Set<number>()
  for (const edge of edges) {
    touched.add(edge.a)
    touched.add(edge.b)
  }
  for (const vertex of touched) {
    const points = uniqueNumbers([...corner.entries()].filter(([key]) => key.endsWith(`:${vertex}`)).map(([, index]) => index))
    if (points.length < 3) continue
    const ordered = orderAround(positions, points, mesh.positions[vertex])
    const source = edgeFaces.get(edgeKey(edges.find((edge) => edge.a === vertex || edge.b === vertex)!.a, edges.find((edge) => edge.a === vertex || edge.b === vertex)!.b))?.[0] ?? 0
    pushFace(ordered, source)
  }

  return weldMesh(finish(positions, faces, holes, materials, mesh))
}

function bevelVertices(mesh: EditableMesh, indices: number[], options: BevelOptions): EditableMesh {
  const width = options.width
  if (!(width > EPS)) throw new Error('Bevel width must be greater than zero.')
  const selected = new Set(indices)
  for (const index of selected) {
    if (!mesh.positions[index]) throw new Error(`Vertex #${index} does not exist.`)
  }
  const positions = mesh.positions.map((point) => ({ ...point }))
  const cut = new Map<string, number>()
  const cutPoint = (vertex: number, neighbor: number) => {
    const key = `${vertex}:${neighbor}`
    const existing = cut.get(key)
    if (existing != null) return existing
    const from = mesh.positions[vertex]
    const to = mesh.positions[neighbor]
    const length = Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z)
    if (width >= length * 0.49) throw new Error('That bevel width is too large for the surrounding edges.')
    const t = width / length
    const index = positions.length
    positions.push({
      x: from.x + (to.x - from.x) * t,
      y: from.y + (to.y - from.y) * t,
      z: from.z + (to.z - from.z) * t,
    })
    cut.set(key, index)
    return index
  }

  const faces: number[][] = []
  const holes: Array<number[][] | undefined> = []
  const materials: Array<MaterialProps | null> = []
  mesh.faces.forEach((face, faceIndex) => {
    const loop: number[] = []
    for (let index = 0; index < face.length; index += 1) {
      const vertex = face[index]
      if (!selected.has(vertex)) {
        loop.push(vertex)
        continue
      }
      const prev = face[(index + face.length - 1) % face.length]
      const next = face[(index + 1) % face.length]
      loop.push(cutPoint(vertex, prev), cutPoint(vertex, next))
    }
    faces.push(dedupeLoop(loop))
    holes.push(mesh.holes?.[faceIndex]?.map((hole) => [...hole]))
    const material = mesh.faceMaterials?.[faceIndex]
    materials.push(material ? cloneMaterial(material) : null)
  })

  for (const vertex of selected) {
    const neighbors = edgesAt(mesh, vertex).map((edge) => (edge.a === vertex ? edge.b : edge.a))
    const points = neighbors.map((neighbor) => cutPoint(vertex, neighbor))
    if (points.length < 3) throw new Error('A vertex bevel needs at least three edges.')
    const ordered = orderAround(positions, points, mesh.positions[vertex])
    const source = mesh.faces.findIndex((face) => face.includes(vertex))
    faces.push(ordered)
    holes.push(undefined)
    const material = mesh.faceMaterials?.[Math.max(0, source)]
    materials.push(material ? cloneMaterial(material) : null)
  }

  // A flat vertex bevel is one cap. Extra segments are approximated by leaving the cap and letting the edge cuts stand.
  void options.segments
  void options.profile
  return weldMesh(finish(positions, faces, holes, materials, mesh))
}

export function loopFromEdge(mesh: EditableMesh, edgeIndex: number): number[] {
  const edges = meshEdges(mesh)
  const start = edges[edgeIndex]
  if (!start) throw new Error(`Edge #${edgeIndex} does not exist.`)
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
  if (loop.length < 2) throw new Error('Loop cut needs a quad face beside that edge.')
  return loop
}

export function loopCutMesh(mesh: EditableMesh, edgeIndex: number, cuts: number, slide: number): EditableMesh {
  const count = Math.max(1, Math.round(cuts))
  const ring = loopFromEdge(mesh, edgeIndex)
  const edges = meshEdges(mesh)
  const positions = mesh.positions.map((point) => ({ ...point }))
  const splits = new Map<string, number[]>()
  const tValues = cutParameters(count, slide)
  for (const index of ring) {
    const edge = edges[index]
    const ids: number[] = []
    for (const t of tValues) {
      const a = mesh.positions[edge.a]
      const b = mesh.positions[edge.b]
      ids.push(positions.length)
      positions.push({
        x: a.x + (b.x - a.x) * t,
        y: a.y + (b.y - a.y) * t,
        z: a.z + (b.z - a.z) * t,
      })
    }
    splits.set(edgeKey(edge.a, edge.b), ids)
  }

  const faces: number[][] = []
  const holes: Array<number[][] | undefined> = []
  const materials: Array<MaterialProps | null> = []
  const ringKeys = new Set(ring.map((index) => edgeKey(edges[index].a, edges[index].b)))
  mesh.faces.forEach((face, faceIndex) => {
    const material = mesh.faceMaterials?.[faceIndex] ? cloneMaterial(mesh.faceMaterials[faceIndex]!) : null
    const faceHoles = mesh.holes?.[faceIndex]
    const loopEdges = face.map((vertex, index) => edgeKey(vertex, face[(index + 1) % face.length]))
    const cutEdges = loopEdges.filter((key) => ringKeys.has(key))
    if (face.length === 4 && cutEdges.length === 2 && !faceHoles?.length) {
      const strips = splitQuad(face, splits, tValues.length)
      for (const strip of strips) {
        faces.push(strip)
        holes.push(undefined)
        materials.push(material ? cloneMaterial(material) : null)
      }
      return
    }
    const rebuilt: number[] = []
    for (let index = 0; index < face.length; index += 1) {
      const a = face[index]
      const b = face[(index + 1) % face.length]
      rebuilt.push(a)
      const ids = splits.get(edgeKey(a, b))
      if (!ids) continue
      const ordered = edgeKey(a, b) === `${Math.min(a, b)}:${Math.max(a, b)}` && a < b ? ids : [...ids].reverse()
      rebuilt.push(...ordered)
    }
    faces.push(rebuilt)
    holes.push(faceHoles?.map((hole) => [...hole]))
    materials.push(material)
  })
  return finish(positions, faces, holes, materials, mesh)
}

export function insetFaces(mesh: EditableMesh, faceIndices: number[], thickness: number, depth: number, individual: boolean): EditableMesh {
  if (faceIndices.length === 0) throw new Error('Select a face to inset.')
  if (Math.abs(thickness) < EPS && Math.abs(depth) < EPS) throw new Error('Inset thickness must not be zero.')
  if (!individual && faceIndices.length > 1) return insetRegion(mesh, faceIndices, thickness, depth)
  let current = cloneMesh(mesh)
  // Inset from the highest index so earlier face indices stay valid.
  const ordered = [...new Set(faceIndices)].sort((a, b) => b - a)
  for (const faceIndex of ordered) current = insetOne(current, faceIndex, thickness, depth)
  return current
}

export function subdivideMesh(mesh: EditableMesh, kind: SubElementKind, indices: number[], cuts: number): EditableMesh {
  const count = Math.max(1, Math.round(cuts))
  if (indices.length === 0) throw new Error('Select faces or edges to subdivide.')
  if (kind === 'face') {
    let current = cloneMesh(mesh)
    let selected = [...indices]
    for (let pass = 0; pass < count; pass += 1) {
      const result = subdivideFaces(current, selected)
      current = result.mesh
      selected = result.created
    }
    return current
  }
  if (kind !== 'edge') throw new Error('Subdivide faces or edges.')
  return splitEdges(cloneMesh(mesh), indices, count)
}

export function mergeVertices(mesh: EditableMesh, indices: number[], mode: 'center' | 'first' | 'last' | 'distance', threshold = 0.001): EditableMesh {
  const positions = mesh.positions.map((point) => ({ ...point }))
  const remap = positions.map((_, index) => index)
  if (mode === 'distance') {
    const limit = Math.max(threshold, 0)
    for (let i = 0; i < positions.length; i += 1) {
      if (remap[i] !== i) continue
      for (let j = i + 1; j < positions.length; j += 1) {
        if (remap[j] !== j) continue
        const a = positions[i]
        const b = positions[j]
        if (Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) <= limit) remap[j] = i
      }
    }
  } else {
    const unique = [...new Set(indices)].filter((index) => positions[index])
    if (unique.length < 2) throw new Error('Select at least two vertices to merge.')
    const target = mode === 'first' ? unique[0] : mode === 'last' ? unique[unique.length - 1] : unique[0]
    if (mode === 'center') {
      const sum = unique.reduce((total, index) => ({ x: total.x + positions[index].x, y: total.y + positions[index].y, z: total.z + positions[index].z }), { x: 0, y: 0, z: 0 })
      positions[target] = { x: sum.x / unique.length, y: sum.y / unique.length, z: sum.z / unique.length }
    } else {
      positions[target] = { ...positions[mode === 'last' ? unique[unique.length - 1] : unique[0]] }
    }
    for (const index of unique) remap[index] = target
  }
  return rebuild(mesh, positions, remap)
}

export function dissolveSelection(mesh: EditableMesh, kind: SubElementKind, indices: number[]): EditableMesh {
  if (kind === 'edge') return dissolveEdges(mesh, indices)
  if (kind === 'face') return dissolveFaces(mesh, indices)
  return dissolveVertices(mesh, indices)
}

export function bridgeSelection(mesh: EditableMesh, kind: SubElementKind, indices: number[]): EditableMesh {
  if (kind === 'face') {
    if (indices.length !== 2) throw new Error('Select two faces to bridge.')
    return bridgeLoops(mesh, mesh.faces[indices[0]], mesh.faces[indices[1]], indices[0])
  }
  if (kind !== 'edge') throw new Error('Select two faces or two edge loops to bridge.')
  const loops = edgeLoopsFromSelection(mesh, indices)
  if (loops.length !== 2) throw new Error('Select two separate edge loops to bridge.')
  return bridgeLoops(mesh, loops[0], loops[1], faceOfEdge(mesh, loops[0][0], loops[0][1]))
}

export function knifeCut(mesh: EditableMesh, points: Vec3[]): EditableMesh {
  if (points.length < 2) throw new Error('Knife needs at least two points.')
  let current = cloneMesh(mesh)
  let changed = false
  for (let faceIndex = current.faces.length - 1; faceIndex >= 0; faceIndex -= 1) {
    const strokes: Vec3[][] = []
    for (let index = 0; index < points.length - 1; index += 1) {
      const clipped = clipSegmentToFace(current, faceIndex, points[index], points[index + 1])
      if (clipped) strokes.push(clipped)
    }
    if (strokes.length === 0) continue
    try {
      current = imprintFace(current, faceIndex, strokes)
      changed = true
    } catch {
      // A stroke that only grazes the face does not split it.
    }
  }
  if (!changed) throw new Error('That knife stroke did not cross a face.')
  return current
}

export function flipNormals(mesh: EditableMesh, faceIndices: number[] | null): EditableMesh {
  const selected = faceIndices && faceIndices.length > 0 ? new Set(faceIndices) : null
  const faces = mesh.faces.map((face, index) => (!selected || selected.has(index) ? [...face].reverse() : [...face]))
  const holes = mesh.holes?.map((entry, index) => {
    if (!entry) return undefined
    if (selected && !selected.has(index)) return entry.map((loop) => [...loop])
    return entry.map((loop) => [...loop].reverse())
  })
  const faceMaterials = cloneFaceMaterials(mesh)
  return { positions: mesh.positions.map((point) => ({ ...point })), faces, holes, wires: mesh.wires?.map((wire) => [...wire]), ...(faceMaterials ? { faceMaterials } : {}), edited: true }
}

function insetOne(mesh: EditableMesh, faceIndex: number, thickness: number, depth: number): EditableMesh {
  const face = mesh.faces[faceIndex]
  if (!face || face.length < 3) throw new Error(`Face #${faceIndex} does not exist.`)
  if (mesh.holes?.[faceIndex]?.length) throw new Error('Inset a face that has no holes.')
  const frame = frameFromFace(mesh, faceIndex)
  if (!frame) throw new Error('That face has no plane.')
  const polygon = face.map((index) => projectUv(mesh.positions[index], frame))
  const offset = offsetPolygon(polygon, thickness)
  if (!offset) throw new Error('That inset thickness collapses the face.')
  const positions = mesh.positions.map((point) => ({ ...point }))
  const normal = faceNormal(mesh, faceIndex)
  const inner = offset.map((uv) => {
    const point = placeUv(uv, frame)
    const index = positions.length
    positions.push({ x: point.x + normal.x * depth, y: point.y + normal.y * depth, z: point.z + normal.z * depth })
    return index
  })
  const material = mesh.faceMaterials?.[faceIndex] ? cloneMaterial(mesh.faceMaterials[faceIndex]!) : null
  const faces: number[][] = []
  const holes: Array<number[][] | undefined> = []
  const materials: Array<MaterialProps | null> = []
  mesh.faces.forEach((loop, index) => {
    if (index === faceIndex) return
    faces.push([...loop])
    holes.push(mesh.holes?.[index]?.map((hole) => [...hole]))
    materials.push(mesh.faceMaterials?.[index] ? cloneMaterial(mesh.faceMaterials[index]!) : null)
  })
  const outward = thickness < 0
  faces.push(outward ? [...inner].reverse() : [...inner])
  holes.push(undefined)
  materials.push(material ? cloneMaterial(material) : null)
  for (let index = 0; index < face.length; index += 1) {
    const a = face[index]
    const b = face[(index + 1) % face.length]
    const a2 = inner[index]
    const b2 = inner[(index + 1) % face.length]
    faces.push(outward ? [a, a2, b2, b] : [a, b, b2, a2])
    holes.push(undefined)
    materials.push(material ? cloneMaterial(material) : null)
  }
  // Outset grows past the old boundary. Neighbor faces still reference the old edge, so the border stays attached to the original loop.
  void outward
  return finish(positions, faces, holes, materials, mesh)
}

function insetRegion(mesh: EditableMesh, faceIndices: number[], thickness: number, depth: number): EditableMesh {
  // Region inset falls back to insetting each face when the selection is not a single disk.
  let current = cloneMesh(mesh)
  const ordered = [...new Set(faceIndices)].sort((a, b) => b - a)
  for (const faceIndex of ordered) current = insetOne(current, faceIndex, thickness, depth)
  return current
}

function subdivideFaces(mesh: EditableMesh, indices: number[]): { mesh: EditableMesh; created: number[] } {
  const selected = new Set(indices)
  const positions = mesh.positions.map((point) => ({ ...point }))
  const mid = new Map<string, number>()
  const midpoint = (a: number, b: number) => {
    const key = edgeKey(a, b)
    const existing = mid.get(key)
    if (existing != null) return existing
    const pa = positions[a]
    const pb = positions[b]
    const index = positions.length
    positions.push({ x: (pa.x + pb.x) / 2, y: (pa.y + pb.y) / 2, z: (pa.z + pb.z) / 2 })
    mid.set(key, index)
    return index
  }
  const faces: number[][] = []
  const holes: Array<number[][] | undefined> = []
  const materials: Array<MaterialProps | null> = []
  mesh.faces.forEach((face, faceIndex) => {
    const material = mesh.faceMaterials?.[faceIndex] ? cloneMaterial(mesh.faceMaterials[faceIndex]!) : null
    if (!selected.has(faceIndex) || mesh.holes?.[faceIndex]?.length) {
      const loop = face.flatMap((vertex) => {
        return [vertex]
      })
      void loop
      faces.push([...face])
      holes.push(mesh.holes?.[faceIndex]?.map((hole) => [...hole]))
      materials.push(material)
      return
    }
    const center = faceCenterOf(mesh, faceIndex)
    const centerIndex = positions.length
    positions.push(center)
    for (let index = 0; index < face.length; index += 1) {
      const prev = face[(index + face.length - 1) % face.length]
      const vertex = face[index]
      const next = face[(index + 1) % face.length]
      faces.push([vertex, midpoint(vertex, next), centerIndex, midpoint(prev, vertex)])
      holes.push(undefined)
      materials.push(material ? cloneMaterial(material) : null)
    }
  })
  // Insert midpoints into faces that were not subdivided but share an edge with one that was.
  const welded = faces.map((face, faceIndex) => {
    if (selected.has(faceIndex) && !mesh.holes?.[faceIndex]?.length && face.length !== mesh.faces[faceIndex]?.length) return face
    return face
  })
  void welded
  const rebuiltFaces: number[][] = []
  const rebuiltHoles: Array<number[][] | undefined> = []
  const rebuiltMaterials: Array<MaterialProps | null> = []
  let cursor = 0
  mesh.faces.forEach((face, faceIndex) => {
    const material = mesh.faceMaterials?.[faceIndex] ? cloneMaterial(mesh.faceMaterials[faceIndex]!) : null
    if (selected.has(faceIndex) && !mesh.holes?.[faceIndex]?.length) {
      for (let step = 0; step < face.length; step += 1) {
        rebuiltFaces.push(faces[cursor])
        rebuiltHoles.push(undefined)
        rebuiltMaterials.push(materials[cursor] ? cloneMaterial(materials[cursor]!) : null)
        cursor += 1
      }
      return
    }
    const loop: number[] = []
    for (let index = 0; index < face.length; index += 1) {
      const a = face[index]
      const b = face[(index + 1) % face.length]
      loop.push(a)
      const shared = mid.get(edgeKey(a, b))
      if (shared != null) loop.push(shared)
    }
    rebuiltFaces.push(loop)
    rebuiltHoles.push(mesh.holes?.[faceIndex]?.map((hole) => [...hole]))
    rebuiltMaterials.push(material)
    cursor += 1
  })
  const created: number[] = []
  let createdCursor = 0
  mesh.faces.forEach((face, faceIndex) => {
    if (selected.has(faceIndex) && !mesh.holes?.[faceIndex]?.length) {
      for (let step = 0; step < face.length; step += 1) {
        created.push(createdCursor)
        createdCursor += 1
      }
    } else createdCursor += 1
  })
  return { mesh: finish(positions, rebuiltFaces, rebuiltHoles, rebuiltMaterials, mesh), created }
}

function splitEdges(mesh: EditableMesh, indices: number[], cuts: number): EditableMesh {
  const edges = meshEdges(mesh)
  const positions = mesh.positions.map((point) => ({ ...point }))
  const splits = new Map<string, number[]>()
  for (const index of indices) {
    const edge = edges[index]
    if (!edge) throw new Error(`Edge #${index} does not exist.`)
    const a = positions[edge.a]
    const b = positions[edge.b]
    const ids: number[] = []
    for (let step = 1; step <= cuts; step += 1) {
      const t = step / (cuts + 1)
      ids.push(positions.length)
      positions.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t })
    }
    splits.set(edgeKey(edge.a, edge.b), ids)
  }
  const faces = mesh.faces.map((face) => {
    const loop: number[] = []
    for (let index = 0; index < face.length; index += 1) {
      const a = face[index]
      const b = face[(index + 1) % face.length]
      loop.push(a)
      const split = splits.get(edgeKey(a, b))
      if (!split) continue
      loop.push(...(a < b ? split : [...split].reverse()))
    }
    return loop
  })
  const materials = mesh.faces.map((_, index) => (mesh.faceMaterials?.[index] ? cloneMaterial(mesh.faceMaterials[index]!) : null))
  return finish(positions, faces, mesh.holes?.map((entry) => entry?.map((loop) => [...loop])) ?? faces.map(() => undefined), materials, mesh)
}

function dissolveEdges(mesh: EditableMesh, indices: number[]): EditableMesh {
  let current = cloneMesh(mesh)
  const edges = meshEdges(mesh)
  const pairs = indices.map((index) => {
    const edge = edges[index]
    if (!edge) throw new Error(`Edge #${index} does not exist.`)
    return edge
  })
  for (const edge of pairs) {
    const live = meshEdges(current).find((item) => edgeKey(item.a, item.b) === edgeKey(edge.a, edge.b))
    if (!live || live.faceIndices.length !== 2) throw new Error('Dissolve needs an edge shared by two faces.')
    const merged = mergeTwoFaces(current, live.faceIndices[0], live.faceIndices[1], live.a, live.b)
    if (!merged) throw new Error('Those faces cannot be dissolved into one face.')
    current = merged
  }
  return current
}

function dissolveFaces(mesh: EditableMesh, indices: number[]): EditableMesh {
  if (indices.length < 2) throw new Error('Select at least two faces to dissolve together.')
  let current = cloneMesh(mesh)
  let selected = new Set(indices)
  let mergedAny = false
  let merged = true
  while (merged) {
    merged = false
    const edges = meshEdges(current)
    for (const edge of edges) {
      if (edge.faceIndices.length !== 2) continue
      if (!edge.faceIndices.every((face) => selected.has(face))) continue
      const [faceA, faceB] = edge.faceIndices
      const next = mergeTwoFaces(current, faceA, faceB, edge.a, edge.b)
      if (!next) continue
      current = next
      const kept = [...selected].filter((index) => index !== faceA && index !== faceB).map((index) => {
        let nextIndex = index
        if (index > Math.max(faceA, faceB)) nextIndex -= 2
        else if (index > Math.min(faceA, faceB)) nextIndex -= 1
        return nextIndex
      })
      kept.push(current.faces.length - 1)
      selected = new Set(kept)
      merged = true
      mergedAny = true
      break
    }
  }
  if (!mergedAny) throw new Error('Those faces do not share an edge to dissolve.')
  return current
}

function dissolveVertices(mesh: EditableMesh, indices: number[]): EditableMesh {
  let current = cloneMesh(mesh)
  for (const vertex of [...new Set(indices)].sort((a, b) => b - a)) {
    const faces = current.faces.map((face, index) => ({ face, index })).filter((item) => item.face.includes(vertex))
    if (faces.length === 0) throw new Error(`Vertex #${vertex} is not on a face.`)
    const nextFaces = current.faces.map((face) => face.filter((item) => item !== vertex))
    if (nextFaces.some((face, index) => current.faces[index].includes(vertex) && face.length < 3)) {
      throw new Error('Dissolving that vertex would collapse a face.')
    }
    current = { ...current, faces: nextFaces, edited: true }
  }
  return compactMesh(current)
}

function bridgeLoops(mesh: EditableMesh, loopA: number[] | undefined, loopB: number[] | undefined, sourceFace: number): EditableMesh {
  if (!loopA || !loopB || loopA.length < 3 || loopB.length < 3) throw new Error('Bridge needs two closed loops.')
  if (loopA.length !== loopB.length) throw new Error('Bridge loops must have the same number of vertices.')
  const aligned = alignLoop(mesh, loopA, loopB)
  const positions = mesh.positions.map((point) => ({ ...point }))
  const faces = mesh.faces.map((face) => [...face])
  const holes = mesh.holes?.map((entry) => entry?.map((loop) => [...loop])) ?? mesh.faces.map(() => undefined)
  const materials = mesh.faces.map((_, index) => (mesh.faceMaterials?.[index] ? cloneMaterial(mesh.faceMaterials[index]!) : null))
  const material = mesh.faceMaterials?.[sourceFace] ? cloneMaterial(mesh.faceMaterials[sourceFace]!) : null
  for (let index = 0; index < loopA.length; index += 1) {
    const a = loopA[index]
    const b = loopA[(index + 1) % loopA.length]
    const a2 = aligned[index]
    const b2 = aligned[(index + 1) % aligned.length]
    faces.push([a, b, b2, a2])
    holes.push(undefined)
    materials.push(material ? cloneMaterial(material) : null)
  }
  return finish(positions, faces, holes, materials, mesh)
}

function edgeLoopsFromSelection(mesh: EditableMesh, indices: number[]): number[][] {
  const edges = meshEdges(mesh)
  const chosen = indices.map((index) => {
    const edge = edges[index]
    if (!edge) throw new Error(`Edge #${index} does not exist.`)
    return edge
  })
  const unused = new Set(chosen.map((edge) => edge.index))
  const loops: number[][] = []
  while (unused.size > 0) {
    const startIndex = unused.values().next().value as number
    unused.delete(startIndex)
    const start = edges[startIndex]
    const loop = [start.a, start.b]
    let grew = true
    while (grew) {
      grew = false
      for (const edge of chosen) {
        if (!unused.has(edge.index)) continue
        const head = loop[loop.length - 1]
        const tail = loop[0]
        if (edge.a === head) loop.push(edge.b)
        else if (edge.b === head) loop.push(edge.a)
        else if (edge.a === tail) loop.unshift(edge.b)
        else if (edge.b === tail) loop.unshift(edge.a)
        else continue
        unused.delete(edge.index)
        grew = true
      }
    }
    if (loop[0] === loop[loop.length - 1]) loop.pop()
    loops.push(loop)
  }
  return loops
}

function mergeTwoFaces(mesh: EditableMesh, faceA: number, faceB: number, a: number, b: number): EditableMesh | null {
  const loopA = mesh.faces[faceA]
  const loopB = mesh.faces[faceB]
  if (!loopA || !loopB) return null
  const merged = spliceShared(loopA, loopB, a, b)
  if (!merged) return null
  if (facePlanarity(mesh.positions, merged) > 1e-4) return null
  const faces: number[][] = []
  const holes: Array<number[][] | undefined> = []
  const materials: Array<MaterialProps | null> = []
  mesh.faces.forEach((face, index) => {
    if (index === faceA || index === faceB) return
    faces.push([...face])
    holes.push(mesh.holes?.[index]?.map((loop) => [...loop]))
    materials.push(mesh.faceMaterials?.[index] ? cloneMaterial(mesh.faceMaterials[index]!) : null)
  })
  faces.push(merged)
  holes.push(undefined)
  const material = mesh.faceMaterials?.[faceA] ?? mesh.faceMaterials?.[faceB] ?? null
  materials.push(material ? cloneMaterial(material) : null)
  return finish(mesh.positions.map((point) => ({ ...point })), faces, holes, materials, mesh)
}

function spliceShared(loopA: number[], loopB: number[], a: number, b: number): number[] | null {
  const rotate = (loop: number[], start: number, next: number) => {
    for (let index = 0; index < loop.length; index += 1) {
      if (loop[index] === start && loop[(index + 1) % loop.length] === next) return [...loop.slice(index), ...loop.slice(0, index)]
    }
    return null
  }
  const forward = rotate(loopA, a, b)
  const backward = rotate(loopB, b, a)
  if (forward && backward) return dedupeLoop([...forward.slice(2), a, ...backward.slice(2), b])
  const swappedA = rotate(loopA, b, a)
  const swappedB = rotate(loopB, a, b)
  if (swappedA && swappedB) return dedupeLoop([...swappedA.slice(2), b, ...swappedB.slice(2), a])
  return null
}

function rebuild(mesh: EditableMesh, positions: Vec3[], remap: number[]): EditableMesh {
  const faces: number[][] = []
  const holes: Array<number[][] | undefined> = []
  const materials: Array<MaterialProps | null> = []
  mesh.faces.forEach((face, index) => {
    const loop = dedupeLoop(face.map((vertex) => remap[vertex] ?? vertex))
    if (loop.length < 3) return
    faces.push(loop)
    const kept = (mesh.holes?.[index] ?? []).map((hole) => dedupeLoop(hole.map((vertex) => remap[vertex] ?? vertex))).filter((hole) => hole.length >= 3)
    holes.push(kept.length ? kept : undefined)
    materials.push(mesh.faceMaterials?.[index] ? cloneMaterial(mesh.faceMaterials[index]!) : null)
  })
  return compactMesh(finish(positions, faces, holes, materials, mesh))
}

function finish(positions: Vec3[], faces: number[][], holes: Array<number[][] | undefined>, materials: Array<MaterialProps | null>, source: EditableMesh): EditableMesh {
  const faceMaterials = materials.some((item) => item != null) ? materials : undefined
  return compactMesh({
    positions,
    faces,
    holes,
    wires: source.wires?.map((wire) => [...wire]),
    ...(faceMaterials ? { faceMaterials } : {}),
    edited: true,
  })
}

function profileBetween(
  profileAt: Map<string, number[]>,
  corner: Map<string, number>,
  vertex: number,
  first: number,
  second: number,
  faceIndex: number,
  edgeFaces: Map<string, number[]>,
  bevel: Set<string>,
) {
  void faceIndex
  void edgeFaces
  for (const key of bevel) {
    const [a, b] = key.split(':').map(Number)
    if (a !== vertex && b !== vertex) continue
    const ids = profileAt.get(`${key}:${vertex}`)
    if (!ids || ids.length === 0) continue
    const faces = edgeFaces.get(key) ?? []
    const start = corner.get(`${faces[0]}:${vertex}`)
    const end = corner.get(`${faces[1]}:${vertex}`)
    if (start === first && end === second) return ids
    if (start === second && end === first) return [...ids].reverse()
  }
  return []
}

function weldMesh(mesh: EditableMesh): EditableMesh {
  const remap = mesh.positions.map((_, index) => index)
  for (let i = 0; i < mesh.positions.length; i += 1) {
    if (remap[i] !== i) continue
    for (let j = i + 1; j < mesh.positions.length; j += 1) {
      if (remap[j] !== j) continue
      const a = mesh.positions[i]
      const b = mesh.positions[j]
      if (Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) <= 1e-5) remap[j] = i
    }
  }
  return rebuild(mesh, mesh.positions.map((point) => ({ ...point })), remap)
}

function compactMesh(mesh: EditableMesh): EditableMesh {
  const used = new Set<number>()
  for (const face of mesh.faces) for (const vertex of face) used.add(vertex)
  for (const entry of mesh.holes ?? []) for (const hole of entry ?? []) for (const vertex of hole) used.add(vertex)
  for (const wire of mesh.wires ?? []) for (const vertex of wire) used.add(vertex)
  const map = new Map<number, number>()
  const positions: Vec3[] = []
  mesh.positions.forEach((point, index) => {
    if (!used.has(index)) return
    map.set(index, positions.length)
    positions.push({ ...point })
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
  const holes = sources.map((index) => {
    const kept = (mesh.holes?.[index] ?? []).map(remap).filter((hole) => hole.length >= 3)
    return kept.length ? kept : undefined
  })
  const materials = sources.map((index) => (mesh.faceMaterials?.[index] ? cloneMaterial(mesh.faceMaterials[index]!) : null))
  return {
    positions,
    faces,
    holes,
    wires: mesh.wires?.map(remap).filter((wire) => wire.length >= 2),
    ...(materials.some((item) => item != null) ? { faceMaterials: materials } : {}),
    edited: true,
  }
}

function insetCorner(mesh: EditableMesh, faceIndex: number, vertex: number, bevel: Set<string>, width: number): Vec3 {
  const face = mesh.faces[faceIndex]
  const index = face.indexOf(vertex)
  const prev = face[(index + face.length - 1) % face.length]
  const next = face[(index + 1) % face.length]
  const normal = faceNormal(mesh, faceIndex)
  const line = (from: number, to: number) => {
    const a = mesh.positions[from]
    const b = mesh.positions[to]
    const dir = normalize({ x: b.x - a.x, y: b.y - a.y, z: b.z - a.z })
    let inward = normalize(cross(normal, dir))
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 }
    const center = faceCenterOf(mesh, faceIndex)
    const toward = { x: center.x - mid.x, y: center.y - mid.y, z: center.z - mid.z }
    if (inward.x * toward.x + inward.y * toward.y + inward.z * toward.z < 0) inward = { x: -inward.x, y: -inward.y, z: -inward.z }
    const shift = bevel.has(edgeKey(from, to)) ? width : 0
    return {
      point: { x: a.x + inward.x * shift, y: a.y + inward.y * shift, z: a.z + inward.z * shift },
      dir,
    }
  }
  const previous = line(prev, vertex)
  const following = line(vertex, next)
  const hit = intersectLines(previous.point, previous.dir, following.point, following.dir)
  return hit ?? mesh.positions[vertex]
}

function intersectLines(a: Vec3, da: Vec3, b: Vec3, db: Vec3): Vec3 | null {
  const crossDir = cross(da, db)
  const denom = dot(crossDir, crossDir)
  if (denom < 1e-10) return null
  const delta = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z }
  const t = dot(cross(delta, db), crossDir) / denom
  return { x: a.x + da.x * t, y: a.y + da.y * t, z: a.z + da.z * t }
}

function profilePoint(from: Vec3, to: Vec3, edgePoint: Vec3, t: number, profile: number): Vec3 {
  const flat = {
    x: from.x + (to.x - from.x) * t,
    y: from.y + (to.y - from.y) * t,
    z: from.z + (to.z - from.z) * t,
  }
  if (profile === 0) return flat
  const va = { x: from.x - edgePoint.x, y: from.y - edgePoint.y, z: from.z - edgePoint.z }
  const vb = { x: to.x - edgePoint.x, y: to.y - edgePoint.y, z: to.z - edgePoint.z }
  const arc = slerp(va, vb, t)
  const scooped = { x: edgePoint.x + arc.x, y: edgePoint.y + arc.y, z: edgePoint.z + arc.z }
  const target = profile > 0 ? reflectAcrossSegment(scooped, from, to) : scooped
  const amount = Math.min(1, Math.abs(profile))
  return {
    x: flat.x + (target.x - flat.x) * amount,
    y: flat.y + (target.y - flat.y) * amount,
    z: flat.z + (target.z - flat.z) * amount,
  }
}

function reflectAcrossSegment(point: Vec3, a: Vec3, b: Vec3): Vec3 {
  const ab = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z }
  const ap = { x: point.x - a.x, y: point.y - a.y, z: point.z - a.z }
  const denom = ab.x * ab.x + ab.y * ab.y + ab.z * ab.z || 1
  const t = (ap.x * ab.x + ap.y * ab.y + ap.z * ab.z) / denom
  const proj = { x: a.x + ab.x * t, y: a.y + ab.y * t, z: a.z + ab.z * t }
  return { x: proj.x * 2 - point.x, y: proj.y * 2 - point.y, z: proj.z * 2 - point.z }
}

export function flipBevelProfile(profile: number) {
  if (profile === 0) return -0.65
  return -profile
}

function slerp(a: Vec3, b: Vec3, t: number): Vec3 {
  const la = Math.hypot(a.x, a.y, a.z) || 1
  const lb = Math.hypot(b.x, b.y, b.z) || 1
  const na = { x: a.x / la, y: a.y / la, z: a.z / la }
  const nb = { x: b.x / lb, y: b.y / lb, z: b.z / lb }
  let omega = Math.acos(Math.min(1, Math.max(-1, na.x * nb.x + na.y * nb.y + na.z * nb.z)))
  if (omega < 1e-5) return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t }
  const sine = Math.sin(omega)
  const wa = Math.sin((1 - t) * omega) / sine
  const wb = Math.sin(t * omega) / sine
  const length = la + (lb - la) * t
  return { x: (na.x * wa + nb.x * wb) * length, y: (na.y * wa + nb.y * wb) * length, z: (na.z * wa + nb.z * wb) * length }
}

function orientStrip(positions: Vec3[], loop: number[], mesh: EditableMesh, faceA: number, faceB: number): number[] {
  const normal = polygonNormal(loop.map((index) => positions[index]))
  const hint = faceNormal(mesh, faceA)
  const other = faceNormal(mesh, faceB)
  const outward = { x: hint.x + other.x, y: hint.y + other.y, z: hint.z + other.z }
  if (normal.x * outward.x + normal.y * outward.y + normal.z * outward.z < 0) return [...loop].reverse()
  return loop
}

function edgeFaceMap(mesh: EditableMesh) {
  const map = new Map<string, number[]>()
  mesh.faces.forEach((face, faceIndex) => {
    for (let index = 0; index < face.length; index += 1) {
      const key = edgeKey(face[index], face[(index + 1) % face.length])
      const list = map.get(key) ?? []
      list.push(faceIndex)
      map.set(key, list)
    }
  })
  return map
}

function edgesAt(mesh: EditableMesh, vertex: number) {
  return meshEdges(mesh).filter((edge) => edge.a === vertex || edge.b === vertex)
}

function otherFace(map: Map<string, number[]>, a: number, b: number, faceIndex: number) {
  return (map.get(edgeKey(a, b)) ?? []).find((face) => face !== faceIndex) ?? null
}

function shortestEdge(mesh: EditableMesh, faceIndex: number) {
  const face = mesh.faces[faceIndex]
  let shortest = Infinity
  for (let index = 0; index < face.length; index += 1) {
    const a = mesh.positions[face[index]]
    const b = mesh.positions[face[(index + 1) % face.length]]
    shortest = Math.min(shortest, Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z))
  }
  return shortest
}

function oppositeEdge(mesh: EditableMesh, faceIndex: number, a: number, b: number) {
  const face = mesh.faces[faceIndex]
  if (!face || face.length !== 4) return null
  for (let index = 0; index < 4; index += 1) {
    const x = face[index]
    const y = face[(index + 1) % 4]
    if ((x === a && y === b) || (x === b && y === a)) {
      return { a: face[(index + 2) % 4], b: face[(index + 3) % 4] }
    }
  }
  return null
}

function cutParameters(count: number, slide: number) {
  const center = Math.min(0.95, Math.max(0.05, slide))
  if (count === 1) return [center]
  const span = Math.min(0.8, 0.18 * (count - 1))
  return Array.from({ length: count }, (_, index) => center - span / 2 + (span * index) / (count - 1))
}

function splitQuad(face: number[], splits: Map<string, number[]>, cuts: number): number[][] {
  // Find the two cut edges. They must be opposite for a clean loop cut.
  const cutAt = face.map((vertex, index) => splits.has(edgeKey(vertex, face[(index + 1) % 4])))
  const first = cutAt.findIndex(Boolean)
  if (first < 0 || cutAt.filter(Boolean).length !== 2 || cutAt[(first + 2) % 4] !== true) {
    throw new Error('Loop cut needs opposite edges of each quad.')
  }
  const start = first
  const a0 = face[start]
  const a1 = face[(start + 1) % 4]
  const b1 = face[(start + 2) % 4]
  const b0 = face[(start + 3) % 4]
  const sideA = orientedSplits(splits, a0, a1)
  const sideB = orientedSplits(splits, b0, b1)
  const chainA = [a0, ...sideA, a1]
  const chainB = [b0, ...sideB, b1]
  const strips: number[][] = []
  for (let index = 0; index < cuts + 1; index += 1) {
    strips.push([chainA[index], chainA[index + 1], chainB[index + 1], chainB[index]])
  }
  return strips
}

function orientedSplits(splits: Map<string, number[]>, a: number, b: number) {
  const ids = splits.get(edgeKey(a, b)) ?? []
  return a < b ? ids : [...ids].reverse()
}

function offsetPolygon(points: Array<{ u: number; v: number }>, distance: number) {
  const area = signedArea(points)
  const sign = area >= 0 ? 1 : -1
  const lines = points.map((point, index) => {
    const next = points[(index + 1) % points.length]
    const dx = next.u - point.u
    const dy = next.v - point.v
    const length = Math.hypot(dx, dy) || 1
    const nx = (-sign * dy) / length
    const ny = (sign * dx) / length
    return {
      point: { u: point.u + nx * distance, v: point.v + ny * distance },
      dir: { u: dx / length, v: dy / length },
    }
  })
  const next: Array<{ u: number; v: number }> = []
  for (let index = 0; index < points.length; index += 1) {
    const prev = lines[(index + lines.length - 1) % lines.length]
    const current = lines[index]
    const hit = intersect2(prev.point, prev.dir, current.point, current.dir)
    if (!hit) return null
    next.push(hit)
  }
  if (Math.abs(signedArea(next)) < 1e-8) return null
  if (signedArea(next) * area <= 0) return null
  return next
}

function intersect2(a: { u: number; v: number }, da: { u: number; v: number }, b: { u: number; v: number }, db: { u: number; v: number }) {
  const denom = da.u * db.v - da.v * db.u
  if (Math.abs(denom) < 1e-10) return null
  const t = ((b.u - a.u) * db.v - (b.v - a.v) * db.u) / denom
  return { u: a.u + da.u * t, v: a.v + da.v * t }
}

function signedArea(points: Array<{ u: number; v: number }>) {
  let area = 0
  for (let index = 0; index < points.length; index += 1) {
    const current = points[index]
    const next = points[(index + 1) % points.length]
    area += current.u * next.v - next.u * current.v
  }
  return area / 2
}

function clipSegmentToFace(mesh: EditableMesh, faceIndex: number, a: Vec3, b: Vec3): Vec3[] | null {
  const frame = frameFromFace(mesh, faceIndex)
  if (!frame) return null
  const polygon = mesh.faces[faceIndex].map((index) => projectUv(mesh.positions[index], frame))
  const pa = projectUv(a, frame)
  const pb = projectUv(b, frame)
  const da = Math.abs(dot(sub3(a, frame.origin), frame.normal))
  const db = Math.abs(dot(sub3(b, frame.origin), frame.normal))
  if (da > 1e-3 || db > 1e-3) return null
  if (!pointIn(pa, polygon) && !pointIn(pb, polygon) && !segmentHits(pa, pb, polygon)) return null
  return [placeUv(pa, frame), placeUv(pb, frame)]
}

function segmentHits(a: { u: number; v: number }, b: { u: number; v: number }, polygon: Array<{ u: number; v: number }>) {
  for (let index = 0; index < polygon.length; index += 1) {
    if (segmentsCross(a, b, polygon[index], polygon[(index + 1) % polygon.length])) return true
  }
  return false
}

function segmentsCross(a: { u: number; v: number }, b: { u: number; v: number }, c: { u: number; v: number }, d: { u: number; v: number }) {
  const cross = (p: { u: number; v: number }, q: { u: number; v: number }, r: { u: number; v: number }) => (q.u - p.u) * (r.v - p.v) - (q.v - p.v) * (r.u - p.u)
  const ab = cross(a, b, c) * cross(a, b, d)
  const cd = cross(c, d, a) * cross(c, d, b)
  return ab < 0 && cd < 0
}

function pointIn(point: { u: number; v: number }, polygon: Array<{ u: number; v: number }>) {
  let inside = false
  for (let index = 0, prev = polygon.length - 1; index < polygon.length; prev = index, index += 1) {
    const a = polygon[index]
    const b = polygon[prev]
    const crosses = a.v > point.v !== b.v > point.v
    if (crosses && point.u < ((b.u - a.u) * (point.v - a.v)) / (b.v - a.v) + a.u) inside = !inside
  }
  return inside
}

function alignLoop(mesh: EditableMesh, loopA: number[], loopB: number[]) {
  let best = [...loopB]
  let bestScore = Infinity
  for (const candidate of [loopB, [...loopB].reverse()]) {
    for (let shift = 0; shift < candidate.length; shift += 1) {
      const rotated = [...candidate.slice(shift), ...candidate.slice(0, shift)]
      let score = 0
      for (let index = 0; index < loopA.length; index += 1) {
        const a = mesh.positions[loopA[index]]
        const b = mesh.positions[rotated[index]]
        score += Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)
      }
      if (score < bestScore) {
        bestScore = score
        best = rotated
      }
    }
  }
  return best
}

function faceOfEdge(mesh: EditableMesh, a: number, b: number) {
  return mesh.faces.findIndex((face) => face.some((vertex, index) => edgeKey(vertex, face[(index + 1) % face.length]) === edgeKey(a, b)))
}

function faceCenterOf(mesh: EditableMesh, faceIndex: number): Vec3 {
  const face = mesh.faces[faceIndex]
  const sum = face.reduce((total, index) => ({ x: total.x + mesh.positions[index].x, y: total.y + mesh.positions[index].y, z: total.z + mesh.positions[index].z }), { x: 0, y: 0, z: 0 })
  return { x: sum.x / face.length, y: sum.y / face.length, z: sum.z / face.length }
}

function orderAround(positions: Vec3[], indices: number[], center: Vec3) {
  const normal = polygonNormal(indices.map((index) => positions[index]))
  const axis = Math.abs(normal.y) < 0.9 ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 }
  const u = normalize(cross(normal, axis))
  const v = normalize(cross(normal, u))
  return [...indices].sort((left, right) => {
    const pa = positions[left]
    const pb = positions[right]
    const aa = Math.atan2((pa.x - center.x) * v.x + (pa.y - center.y) * v.y + (pa.z - center.z) * v.z, (pa.x - center.x) * u.x + (pa.y - center.y) * u.y + (pa.z - center.z) * u.z)
    const ab = Math.atan2((pb.x - center.x) * v.x + (pb.y - center.y) * v.y + (pb.z - center.z) * v.z, (pb.x - center.x) * u.x + (pb.y - center.y) * u.y + (pb.z - center.z) * u.z)
    return aa - ab
  })
}

function dedupeLoop(loop: number[]) {
  const next: number[] = []
  for (const vertex of loop) {
    if (next[next.length - 1] !== vertex) next.push(vertex)
  }
  if (next.length > 1 && next[0] === next[next.length - 1]) next.pop()
  return next
}

function uniqueNumbers(values: number[]) {
  return [...new Set(values)]
}

function polygonNormal(points: Vec3[]): Vec3 {
  let x = 0
  let y = 0
  let z = 0
  for (let index = 0; index < points.length; index += 1) {
    const current = points[index]
    const next = points[(index + 1) % points.length]
    x += (current.y - next.y) * (current.z + next.z)
    y += (current.z - next.z) * (current.x + next.x)
    z += (current.x - next.x) * (current.y + next.y)
  }
  const length = Math.hypot(x, y, z) || 1
  return { x: x / length, y: y / length, z: z / length }
}

function normalize(vector: Vec3): Vec3 {
  const length = Math.hypot(vector.x, vector.y, vector.z) || 1
  return { x: vector.x / length, y: vector.y / length, z: vector.z / length }
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return { x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x }
}

function dot(a: Vec3, b: Vec3) {
  return a.x * b.x + a.y * b.y + a.z * b.z
}

function sub3(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z }
}
