import { frameFromFace, placeUv, projectUv, type Uv } from './drawPlane.ts'
import { replaceFaceMaterials } from './faceMaterials.ts'
import type { EditableMesh, Vec3 } from './types.ts'

const WELD = 1e-5
const AREA_EPS = 1e-8

type Pt = { x: number; y: number }

/**
 * Split `faceIndex` by the given polylines, in the mesh's local space.
 * A chord across the face becomes two faces sharing an edge.
 * A closed loop on the face becomes its own face, and the host keeps that loop as a hole.
 * An open stroke that does not reach both sides stays a selectable wire and does not split the face.
 * Nested, disjoint, and crossing loops are resolved on the face plane. Existing holes stay holes.
 * Strokes that leave the face are clipped to it. A stroke that misses the face entirely throws.
 */
export function imprintFace(mesh: EditableMesh, faceIndex: number, polylines: Vec3[][]): EditableMesh {
  const frame = frameFromFace(mesh, faceIndex)
  const face = mesh.faces[faceIndex]
  if (!frame || !face || face.length < 3) throw new Error(`Face #${faceIndex} does not exist.`)
  const polygon = face.map((index) => toPt(projectUv(mesh.positions[index], frame)))
  const existingHoles = (mesh.holes?.[faceIndex] ?? []).filter((loop) => loop.length >= 3)
  const holePolygons = existingHoles.map((loop) => loop.map((index) => toPt(projectUv(mesh.positions[index], frame))))
  const clipped = polylines.flatMap((polyline) => clipStroke(polyline.map((point) => toPt(projectUv(point, frame))), polygon))
  const useful = clipped.filter((stroke) => stroke.length >= 2)
  if (useful.length === 0) throw new Error('That stroke is outside the face.')

  const built = buildArrangement(polygon, useful, face, existingHoles.map((loop, index) => ({ indices: loop, points: holePolygons[index] })))
  const peeled = peelDangling(built.edges)
  const regions = extractRegions(built.points, peeled.edges)
  if (regions.length === 0) throw new Error('That stroke did not change the face.')

  const samples = regions.map((region) => interiorPoint(region.loop.map((id) => built.points[id])))
  const isVoid = samples.map((sample) => holePolygons.some((hole) => strictlyInside(sample, hole)))
  const material = new Set<number>()
  isVoid.forEach((voidRegion, index) => {
    if (!voidRegion) material.add(index)
  })
  if (material.size === 0) throw new Error('That stroke is outside the face.')

  const containedBy = (index: number, otherIndex: number) => {
    if (otherIndex === index || regions[otherIndex].area <= regions[index].area + AREA_EPS) return false
    if (sharesEdge(regions[index].loop, regions[otherIndex].loop)) return false
    return pointInPolygon(samples[index], regions[otherIndex].loop.map((id) => built.points[id]))
  }
  const holesOf = new Map<number, number[][]>()
  const isHole = new Set<number>()
  regions.forEach((region, index) => {
    if (isVoid[index] && regions.some((_, other) => isVoid[other] && containedBy(index, other))) return
    let parent = -1
    let parentArea = Infinity
    regions.forEach((_, otherIndex) => {
      if (!material.has(otherIndex) || !containedBy(index, otherIndex)) return
      if (regions[otherIndex].area < parentArea) {
        parent = otherIndex
        parentArea = regions[otherIndex].area
      }
    })
    if (parent < 0) return
    isHole.add(index)
    const existing = holesOf.get(parent) ?? []
    existing.push(asHole(region.loop, built.points))
    holesOf.set(parent, existing)
  })

  const positions = mesh.positions.map((position) => ({ ...position }))
  for (const point of built.points) {
    if (point.meshIndex != null) continue
    point.meshIndex = positions.length
    positions.push(placeUv({ u: point.x, v: point.y }, frame))
  }

  const replacement: number[][] = []
  const replacementHoles: Array<number[][] | undefined> = []
  const emit = (index: number) => {
    replacement.push(cleanLoop(regions[index].loop).map((id) => built.points[id].meshIndex!))
    const merged = mergeTouchingLoops(holesOf.get(index) ?? []).map((loop) => cleanLoop(loop).map((id) => built.points[id].meshIndex!))
    replacementHoles.push(merged.length > 0 ? merged : undefined)
  }
  regions.forEach((_, index) => {
    if (material.has(index) && !isHole.has(index)) emit(index)
  })
  regions.forEach((_, index) => {
    if (material.has(index) && isHole.has(index)) emit(index)
  })
  if (replacement.length === 0) throw new Error('That stroke did not change the face.')

  const wireChains = chainWires(peeled.wires.filter((edge) => wireInsideFace(built.points, edge, polygon, holePolygons)))
    .map((chain) => chain.map((id) => built.points[id].meshIndex!))
    .filter((chain) => chain.length >= 2 && new Set(chain).size >= 2)
  const unchanged = replacement.length === 1 && wireChains.length === 0 && sameLoops(existingHoles, replacementHoles[0] ?? []) && sameLoops([face], [replacement[0]])
  if (unchanged) throw new Error('That stroke did not change the face.')

  const originalArea = Math.abs(signedArea(polygon)) - holePolygons.reduce((sum, hole) => sum + Math.abs(signedArea(hole)), 0)
  let nextArea = 0
  regions.forEach((region, index) => {
    if (!material.has(index)) return
    const holeArea = (holesOf.get(index) ?? []).reduce((sum, loop) => sum + Math.abs(signedArea(loop.map((id) => built.points[id]))), 0)
    nextArea += region.area - holeArea
  })
  if (Math.abs(nextArea - originalArea) > Math.max(1e-3, Math.abs(originalArea) * 0.02)) {
    throw new Error('That stroke could not be imprinted without corrupting the face.')
  }

  const faces = mesh.faces.filter((_, index) => index !== faceIndex)
  const holes = (mesh.holes ?? mesh.faces.map(() => undefined)).filter((_, index) => index !== faceIndex)
  faces.splice(faceIndex, 0, ...replacement)
  holes.splice(faceIndex, 0, ...replacementHoles)
  const wires = [...(mesh.wires?.map((wire) => [...wire]) ?? []), ...wireChains]
  const faceMaterials = replaceFaceMaterials(mesh, faceIndex, replacement.length)
  const next: EditableMesh = {
    positions,
    faces,
    holes,
    wires: wires.length > 0 ? wires : undefined,
    ...(faceMaterials ? { faceMaterials } : {}),
    edited: true,
  }
  const resolved = built.splits.map((split) => ({ ...split, meshIndex: built.points[split.pointId].meshIndex! }))
  spliceBoundarySplits(next, faceIndex, replacement.length, resolved)
  return next
}

type GraphPoint = Pt & { meshIndex: number | null }
type Split = { a: number; b: number; t: number; pointId: number }

function buildArrangement(polygon: Pt[], strokes: Pt[][], face: number[], holes: Array<{ indices: number[]; points: Pt[] }>) {
  const points: GraphPoint[] = []
  const keyOf = (point: Pt) => `${Math.round(point.x / WELD)}:${Math.round(point.y / WELD)}`
  const indexByKey = new Map<string, number>()
  const addPoint = (point: Pt, meshIndex: number | null) => {
    const key = keyOf(point)
    const existing = indexByKey.get(key)
    if (existing != null) {
      if (points[existing].meshIndex == null && meshIndex != null) points[existing].meshIndex = meshIndex
      return existing
    }
    const index = points.length
    points.push({ x: point.x, y: point.y, meshIndex })
    indexByKey.set(key, index)
    return index
  }

  const boundary = polygon.map((point, index) => addPoint(point, face[index]))
  const rawEdges: Array<[number, number]> = []
  for (let index = 0; index < boundary.length; index += 1) rawEdges.push([boundary[index], boundary[(index + 1) % boundary.length]])
  for (const hole of holes) {
    const ids = hole.points.map((point, index) => addPoint(point, hole.indices[index]))
    for (let index = 0; index < ids.length; index += 1) rawEdges.push([ids[index], ids[(index + 1) % ids.length]])
  }
  const originalCount = rawEdges.length
  for (const stroke of strokes) {
    const ids = stroke.map((point) => addPoint(point, null))
    for (let index = 0; index < ids.length - 1; index += 1) rawEdges.push([ids[index], ids[index + 1]])
  }

  const originalPairs = new Set(rawEdges.slice(0, originalCount).map(([a, b]) => edgeKey(a, b)))
  const splits: Split[] = []
  const edges = splitEdges(points, uniqueEdges(rawEdges), (edge, t, pointId) => {
    if (!originalPairs.has(edgeKey(edge[0], edge[1]))) return
    const a = points[edge[0]].meshIndex
    const b = points[edge[1]].meshIndex
    if (a == null || b == null) return
    if (splits.some((split) => split.pointId === pointId && edgeKey(split.a, split.b) === edgeKey(a, b))) return
    splits.push({ a, b, t, pointId })
  })
  return { points, edges, splits }
}

function peelDangling(edges: Array<[number, number]>) {
  const remaining = edges.map((edge) => [edge[0], edge[1]] as [number, number])
  const wires: Array<[number, number]> = []
  let guard = remaining.length + 1
  while (guard > 0) {
    guard -= 1
    const degree = new Map<number, number>()
    for (const [a, b] of remaining) {
      degree.set(a, (degree.get(a) ?? 0) + 1)
      degree.set(b, (degree.get(b) ?? 0) + 1)
    }
    const index = remaining.findIndex(([a, b]) => (degree.get(a) ?? 0) <= 1 || (degree.get(b) ?? 0) <= 1)
    if (index < 0) break
    wires.push(remaining[index])
    remaining.splice(index, 1)
  }
  return { edges: remaining, wires }
}

function chainWires(edges: Array<[number, number]>) {
  const unused = edges.map((edge) => [edge[0], edge[1]] as [number, number])
  const chains: number[][] = []
  while (unused.length > 0) {
    const first = unused.pop()
    if (!first) break
    const chain = [first[0], first[1]]
    let extended = true
    while (extended) {
      extended = false
      for (let index = 0; index < unused.length; index += 1) {
        const [a, b] = unused[index]
        if (a === chain[chain.length - 1]) chain.push(b)
        else if (b === chain[chain.length - 1]) chain.push(a)
        else if (a === chain[0]) chain.unshift(b)
        else if (b === chain[0]) chain.unshift(a)
        else continue
        unused.splice(index, 1)
        extended = true
        break
      }
    }
    chains.push(chain)
  }
  return chains
}

function wireInsideFace(points: GraphPoint[], edge: [number, number], polygon: Pt[], holes: Pt[][]) {
  const mid = { x: (points[edge[0]].x + points[edge[1]].x) / 2, y: (points[edge[0]].y + points[edge[1]].y) / 2 }
  if (!pointInPolygon(mid, polygon) || onBoundary(mid, polygon)) return false
  return !holes.some((hole) => strictlyInside(mid, hole))
}

function interiorPoint(loop: Pt[]): Pt {
  for (let index = 0; index < loop.length; index += 1) {
    const a = loop[index]
    const b = loop[(index + 1) % loop.length]
    const dx = b.x - a.x
    const dy = b.y - a.y
    const length = Math.hypot(dx, dy)
    if (length < 1e-8) continue
    const candidate = { x: (a.x + b.x) / 2 - (dy / length) * 5e-5, y: (a.y + b.y) / 2 + (dx / length) * 5e-5 }
    if (pointInPolygon(candidate, loop) && !onBoundary(candidate, loop)) return candidate
  }
  return centroid(loop)
}

function strictlyInside(point: Pt, polygon: Pt[]) {
  return pointInPolygon(point, polygon) && !onBoundary(point, polygon)
}

function asHole(loop: number[], points: GraphPoint[]) {
  return signedArea(loop.map((id) => points[id])) > 0 ? [...loop].reverse() : [...loop]
}

function cleanLoop(loop: number[]) {
  const next = loop.filter((id, index) => id !== loop[(index + 1) % loop.length])
  return next.length >= 3 ? next : loop
}

function sameLoops(a: number[][], b: number[][]) {
  const key = (loop: number[]) => [...loop].sort((left, right) => left - right).join(',')
  const left = a.map(key).sort()
  const right = b.map(key).sort()
  return left.length === right.length && left.every((value, index) => value === right[index])
}

/** Cancel edges shared by neighboring hole loops so crossing shapes leave one simple hole. */
function mergeTouchingLoops(loops: number[][]) {
  if (loops.length <= 1) return loops
  const directed = new Map<string, { from: number; to: number }>()
  for (const loop of loops) {
    for (let index = 0; index < loop.length; index += 1) {
      const from = loop[index]
      const to = loop[(index + 1) % loop.length]
      if (from === to) continue
      const reverse = `${to}:${from}`
      if (directed.has(reverse)) directed.delete(reverse)
      else directed.set(`${from}:${to}`, { from, to })
    }
  }
  const edges = [...directed.values()]
  if (edges.length === loops.reduce((sum, loop) => sum + loop.length, 0)) return loops
  const outgoing = new Map<number, Array<{ from: number; to: number }>>()
  for (const edge of edges) {
    const list = outgoing.get(edge.from) ?? []
    list.push(edge)
    outgoing.set(edge.from, list)
  }
  const used = new Set<string>()
  const merged: number[][] = []
  for (const edge of edges) {
    if (used.has(`${edge.from}:${edge.to}`)) continue
    const loop = [edge.from]
    let current = edge
    for (let guard = 0; guard <= edges.length; guard += 1) {
      used.add(`${current.from}:${current.to}`)
      if (current.to === edge.from) break
      loop.push(current.to)
      const next = (outgoing.get(current.to) ?? []).find((candidate) => !used.has(`${candidate.from}:${candidate.to}`))
      if (!next) break
      current = next
    }
    if (loop.length >= 3 && current.to === edge.from) merged.push(loop)
  }
  return merged.length > 0 ? merged : loops
}

function uniqueEdges(edges: Array<[number, number]>) {
  const seen = new Set<string>()
  const unique: Array<[number, number]> = []
  for (const [a, b] of edges) {
    if (a === b) continue
    const key = edgeKey(a, b)
    if (seen.has(key)) continue
    seen.add(key)
    unique.push([a, b])
  }
  return unique
}

function splitEdges(points: GraphPoint[], edges: Array<[number, number]>, onBoundarySplit: (edge: [number, number], t: number, pointId: number) => void) {
  const cuts = edges.map(() => new Set<number>())
  const dropOn = (edgeIndex: number, point: Pt) => {
    const start = points[edges[edgeIndex][0]]
    const end = points[edges[edgeIndex][1]]
    const dx = end.x - start.x
    const dy = end.y - start.y
    const length = dx * dx + dy * dy
    if (length < 1e-12) return
    const t = ((point.x - start.x) * dx + (point.y - start.y) * dy) / length
    if (t <= WELD || t >= 1 - WELD) return
    const nearest = { x: start.x + t * dx, y: start.y + t * dy }
    if (Math.hypot(point.x - nearest.x, point.y - nearest.y) > WELD * 8) return
    cuts[edgeIndex].add(addSplitPoint(points, nearest))
  }
  for (let i = 0; i < edges.length; i += 1) {
    for (let j = i + 1; j < edges.length; j += 1) {
      const hit = segmentHit(points[edges[i][0]], points[edges[i][1]], points[edges[j][0]], points[edges[j][1]])
      if (hit) {
        const id = addSplitPoint(points, hit)
        if (hit.t > WELD && hit.t < 1 - WELD) cuts[i].add(id)
        if (hit.u > WELD && hit.u < 1 - WELD) cuts[j].add(id)
        continue
      }
      dropOn(i, points[edges[j][0]])
      dropOn(i, points[edges[j][1]])
      dropOn(j, points[edges[i][0]])
      dropOn(j, points[edges[i][1]])
    }
  }
  const result: Array<[number, number]> = []
  edges.forEach((edge, index) => {
    const ids = [edge[0], ...cuts[index], edge[1]]
    ids.sort((left, right) => parameterOn(points, edge, left) - parameterOn(points, edge, right))
    for (let step = 0; step < ids.length - 1; step += 1) {
      if (ids[step] === ids[step + 1]) continue
      result.push([ids[step], ids[step + 1]])
      if (ids[step] !== edge[0] && ids[step] !== edge[1]) {
        onBoundarySplit(edge, parameterOn(points, edge, ids[step]), ids[step])
      }
    }
  })
  return uniqueEdges(result)
}

function addSplitPoint(points: GraphPoint[], hit: { x: number; y: number }) {
  const keyX = Math.round(hit.x / WELD)
  const keyY = Math.round(hit.y / WELD)
  for (let index = 0; index < points.length; index += 1) {
    if (Math.round(points[index].x / WELD) === keyX && Math.round(points[index].y / WELD) === keyY) return index
  }
  points.push({ x: hit.x, y: hit.y, meshIndex: null })
  return points.length - 1
}

function extractRegions(points: GraphPoint[], edges: Array<[number, number]>) {
  type Dir = { from: number; to: number; angle: number; used: boolean }
  const outgoing = new Map<number, Dir[]>()
  for (const [a, b] of edges) {
    pushDir(outgoing, points, a, b)
    pushDir(outgoing, points, b, a)
  }
  for (const list of outgoing.values()) list.sort((left, right) => left.angle - right.angle)
  const regions: Array<{ loop: number[]; area: number }> = []
  for (const list of outgoing.values()) {
    for (const start of list) {
      if (start.used) continue
      const loop = walk(start, outgoing, points)
      if (!loop || loop.length < 3) continue
      const area = signedArea(loop.map((id) => points[id]))
      if (area > AREA_EPS) regions.push({ loop, area })
    }
  }
  return regions
}

function walk(start: DirEdge, outgoing: Map<number, DirEdge[]>, points: GraphPoint[]) {
  const loop = [start.from]
  let current = start
  for (let guard = 0; guard < points.length * 8; guard += 1) {
    if (current.used) return null
    current.used = true
    loop.push(current.to)
    if (current.to === start.from) return loop.slice(0, -1)
    const options = outgoing.get(current.to) ?? []
    const reverseIndex = options.findIndex((edge) => edge.to === current.from)
    if (reverseIndex < 0) return null
    current = options[(reverseIndex - 1 + options.length) % options.length]
  }
  void points
  return null
}

type DirEdge = { from: number; to: number; angle: number; used: boolean }

function pushDir(outgoing: Map<number, DirEdge[]>, points: GraphPoint[], from: number, to: number) {
  const list = outgoing.get(from) ?? []
  list.push({
    from,
    to,
    angle: Math.atan2(points[to].y - points[from].y, points[to].x - points[from].x),
    used: false,
  })
  outgoing.set(from, list)
}

function spliceBoundarySplits(mesh: EditableMesh, faceIndex: number, replacementCount: number, splits: Array<Split & { meshIndex: number }>) {
  const grouped = new Map<string, Array<Split & { meshIndex: number }>>()
  for (const split of splits) {
    if (split.a == null || split.b == null) continue
    const key = edgeKey(split.a, split.b)
    const list = grouped.get(key) ?? []
    list.push(split)
    grouped.set(key, list)
  }
  for (const [key, list] of grouped) {
    const [a, b] = key.split(':').map(Number)
    list.sort((left, right) => left.t - right.t)
    const ordered = a < b ? list : [...list].reverse()
    for (let index = 0; index < mesh.faces.length; index += 1) {
      if (index >= faceIndex && index < faceIndex + replacementCount) continue
      mesh.faces[index] = insertAlongEdge(mesh.faces[index], a, b, ordered.map((split) => split.meshIndex))
      const holes = mesh.holes?.[index]
      if (!holes) continue
      mesh.holes![index] = holes.map((loop) => insertAlongEdge(loop, a, b, ordered.map((split) => split.meshIndex)))
    }
  }
}

function insertAlongEdge(loop: number[], a: number, b: number, mids: number[]) {
  const next = [...loop]
  for (let index = 0; index < next.length; index += 1) {
    const start = next[index]
    const end = next[(index + 1) % next.length]
    if (start === a && end === b) {
      next.splice(index + 1, 0, ...mids)
      return next
    }
    if (start === b && end === a) {
      next.splice(index + 1, 0, ...[...mids].reverse())
      return next
    }
  }
  return loop
}

function clipStroke(stroke: Pt[], polygon: Pt[]): Pt[][] {
  if (stroke.length < 2) return []
  const closed = stroke.length > 2 && samePoint(stroke[0], stroke[stroke.length - 1])
  const open = closed ? stroke.slice(0, -1) : stroke
  if (closed && open.every((point) => insidePolygon(point, polygon))) return [[...open, open[0]]]
  if (closed && isConvex(polygon)) {
    const clipped = sutherlandHodgman(open, polygon)
    return clipped.length >= 3 ? [[...clipped, clipped[0]]] : []
  }
  if (closed) throw new Error('That shape crosses this face. Draw it inside the boundary, or clip it by drawing on a convex face.')
  const pieces: Pt[][] = []
  let current: Pt[] = []
  const push = (point: Pt) => {
    const last = current[current.length - 1]
    if (!last || !samePoint(last, point)) current.push(point)
  }
  for (let index = 0; index < open.length - 1; index += 1) {
    const segment = clipSegment(open[index], open[index + 1], polygon)
    for (const part of segment) {
      if (current.length === 0) current.push(part[0])
      else if (!samePoint(current[current.length - 1], part[0])) {
        if (current.length >= 2) pieces.push(current)
        current = [part[0]]
      }
      push(part[1])
    }
    if (segment.length === 0 && current.length >= 2) {
      pieces.push(current)
      current = []
    }
  }
  if (current.length >= 2) pieces.push(current)
  return pieces
}

function clipSegment(a: Pt, b: Pt, polygon: Pt[]): Array<[Pt, Pt]> {
  const hits: Array<{ t: number; point: Pt }> = []
  for (let index = 0; index < polygon.length; index += 1) {
    const hit = segmentHit(a, b, polygon[index], polygon[(index + 1) % polygon.length])
    if (hit) hits.push({ t: hit.t, point: { x: hit.x, y: hit.y } })
  }
  hits.sort((left, right) => left.t - right.t)
  const marks = [{ t: 0, point: a }, ...hits, { t: 1, point: b }]
  const parts: Array<[Pt, Pt]> = []
  for (let index = 0; index < marks.length - 1; index += 1) {
    const start = marks[index]
    const end = marks[index + 1]
    if (end.t - start.t < 1e-6) continue
    const mid = { x: (start.point.x + end.point.x) / 2, y: (start.point.y + end.point.y) / 2 }
    if (insidePolygon(mid, polygon)) parts.push([start.point, end.point])
  }
  return parts
}

function sutherlandHodgman(subject: Pt[], clip: Pt[]) {
  let output = subject.map((point) => ({ ...point }))
  for (let index = 0; index < clip.length; index += 1) {
    const edgeA = clip[index]
    const edgeB = clip[(index + 1) % clip.length]
    const input = output
    output = []
    for (let pointIndex = 0; pointIndex < input.length; pointIndex += 1) {
      const current = input[pointIndex]
      const previous = input[(pointIndex + input.length - 1) % input.length]
      const currentInside = isLeft(edgeA, edgeB, current) >= -1e-8
      const previousInside = isLeft(edgeA, edgeB, previous) >= -1e-8
      if (currentInside) {
        if (!previousInside) {
          const hit = lineIntersection(previous, current, edgeA, edgeB)
          if (hit) output.push(hit)
        }
        output.push(current)
      } else if (previousInside) {
        const hit = lineIntersection(previous, current, edgeA, edgeB)
        if (hit) output.push(hit)
      }
    }
  }
  return output
}

function segmentHit(a: Pt, b: Pt, c: Pt, d: Pt) {
  const rx = b.x - a.x
  const ry = b.y - a.y
  const sx = d.x - c.x
  const sy = d.y - c.y
  const denom = rx * sy - ry * sx
  if (Math.abs(denom) < 1e-12) return null
  const qpx = c.x - a.x
  const qpy = c.y - a.y
  const t = (qpx * sy - qpy * sx) / denom
  const u = (qpx * ry - qpy * rx) / denom
  if (t < -1e-6 || t > 1 + 1e-6 || u < -1e-6 || u > 1 + 1e-6) return null
  return { t: clamp01(t), u: clamp01(u), x: a.x + clamp01(t) * rx, y: a.y + clamp01(t) * ry }
}

function lineIntersection(a: Pt, b: Pt, c: Pt, d: Pt) {
  const hit = segmentHit(a, b, c, d)
  if (hit) return { x: hit.x, y: hit.y }
  const rx = b.x - a.x
  const ry = b.y - a.y
  const sx = d.x - c.x
  const sy = d.y - c.y
  const denom = rx * sy - ry * sx
  if (Math.abs(denom) < 1e-12) return null
  const t = ((c.x - a.x) * sy - (c.y - a.y) * sx) / denom
  return { x: a.x + t * rx, y: a.y + t * ry }
}

function parameterOn(points: GraphPoint[], edge: [number, number], id: number) {
  const a = points[edge[0]]
  const b = points[edge[1]]
  const point = points[id]
  const dx = b.x - a.x
  const dy = b.y - a.y
  const length = dx * dx + dy * dy
  if (length < 1e-12) return 0
  return ((point.x - a.x) * dx + (point.y - a.y) * dy) / length
}

function signedArea(loop: Pt[]) {
  let area = 0
  for (let index = 0; index < loop.length; index += 1) {
    const next = loop[(index + 1) % loop.length]
    area += loop[index].x * next.y - next.x * loop[index].y
  }
  return area / 2
}

function centroid(loop: Pt[]): Pt {
  let x = 0
  let y = 0
  for (const point of loop) {
    x += point.x
    y += point.y
  }
  return { x: x / loop.length, y: y / loop.length }
}

function pointInPolygon(point: Pt, polygon: Pt[]) {
  if (onBoundary(point, polygon)) return true
  let inside = false
  for (let index = 0, previous = polygon.length - 1; index < polygon.length; previous = index, index += 1) {
    const a = polygon[previous]
    const b = polygon[index]
    const crosses = a.y > point.y !== b.y > point.y
    if (crosses && point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y + 0) + a.x) inside = !inside
  }
  return inside
}

function insidePolygon(point: Pt, polygon: Pt[]) {
  return pointInPolygon(point, polygon)
}

function onBoundary(point: Pt, polygon: Pt[]) {
  for (let index = 0; index < polygon.length; index += 1) {
    const a = polygon[index]
    const b = polygon[(index + 1) % polygon.length]
    const dx = b.x - a.x
    const dy = b.y - a.y
    const length = dx * dx + dy * dy
    if (length < 1e-12) continue
    const t = ((point.x - a.x) * dx + (point.y - a.y) * dy) / length
    if (t < -1e-4 || t > 1 + 1e-4) continue
    const x = a.x + Math.max(0, Math.min(1, t)) * dx
    const y = a.y + Math.max(0, Math.min(1, t)) * dy
    if (Math.hypot(point.x - x, point.y - y) <= WELD * 4) return true
  }
  return false
}

function isConvex(polygon: Pt[]) {
  let sign = 0
  for (let index = 0; index < polygon.length; index += 1) {
    const cross = isLeft(polygon[index], polygon[(index + 1) % polygon.length], polygon[(index + 2) % polygon.length])
    if (Math.abs(cross) < 1e-8) continue
    const next = Math.sign(cross)
    if (sign === 0) sign = next
    else if (next !== sign) return false
  }
  return true
}

function isLeft(a: Pt, b: Pt, point: Pt) {
  return (b.x - a.x) * (point.y - a.y) - (b.y - a.y) * (point.x - a.x)
}

function sharesEdge(a: number[], b: number[]) {
  const edges = new Set<string>()
  for (let index = 0; index < a.length; index += 1) edges.add(edgeKey(a[index], a[(index + 1) % a.length]))
  for (let index = 0; index < b.length; index += 1) {
    if (edges.has(edgeKey(b[index], b[(index + 1) % b.length]))) return true
  }
  return false
}

function edgeKey(a: number, b: number) {
  return a < b ? `${a}:${b}` : `${b}:${a}`
}

function samePoint(a: Pt, b: Pt) {
  return Math.hypot(a.x - b.x, a.y - b.y) <= WELD * 4
}

function toPt(uv: Uv): Pt {
  return { x: uv.u, y: uv.v }
}

function clamp01(value: number) {
  return Math.max(0, Math.min(1, value))
}
