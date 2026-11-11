import { describe, expect, it } from 'vitest'
import { frameFromFace, placeUv, projectUv } from '../src/core/drawPlane.ts'
import { CommandEngine } from '../src/core/engine.ts'
import { faceCenter, faceNormal, faceTriangleCorners, meshEdges, pickSubElement } from '../src/core/mesh.ts'
import type { EditableMesh, Vec3 } from '../src/core/types.ts'

describe('face split topology', () => {
  it('selects only the inner circle or only the outer ring, and returns that face id', () => {
    const { engine, top, center, normal, frame, uv } = shapeOnTop('circle')
    const mesh = engine.getScene().objects.cube_1.mesh!
    const inner = engine.getScene().subSelection
    expect(inner).toMatchObject({ objectId: 'cube_1', kind: 'face' })
    const faceIndex = inner!.index
    expect(faceIndex).not.toBe(top)
    const disk = placeUv(uv, frame)
    const ring = placeUv({ u: uv.u + 0.36, v: uv.v + 0.36 }, frame)
    expect(covers(mesh, disk, faceIndex)).toBe(true)
    expect(covers(mesh, disk, top)).toBe(false)
    expect(covers(mesh, ring, top)).toBe(true)
    expect(covers(mesh, ring, faceIndex)).toBe(false)
    expect(rayFace(mesh, disk, normal)?.index).toBe(faceIndex)
    expect(rayFace(mesh, ring, normal)?.index).toBe(top)
    const loop = mesh.faces[faceIndex]
    const shared = meshEdges(mesh).filter((edge) => edge.faceIndices.includes(faceIndex) && edge.faceIndices.includes(top))
    expect(shared.length).toBe(loop.length)
    expect(new Set(shared.flatMap((edge) => [edge.a, edge.b]))).toEqual(new Set(loop))
    expect(mesh.holes?.[top]?.some((hole) => hole.length === loop.length)).toBe(true)
    const missed = engine.execute('draw_circle', { center: { u: 4, v: 4 }, radius: 0.05, segments: 8 })
    expect(missed.ok).toBe(false)
    expect(missed.error).toMatch(/outside|crosses|miss/i)
    const before = mesh.faces.length
    engine.undo()
    expect(engine.getScene().objects.cube_1.mesh!.faces.length).toBeLessThan(before)
    engine.redo()
    expect(engine.getScene().objects.cube_1.mesh!.faces.length).toBe(before)
    expect(engine.getScene().subSelection?.index).toBe(faceIndex)
    expect(center).toBeTruthy()
  })

  it('exposes the new face from the command result and keeps object mode as one object', () => {
    const engine = new CommandEngine()
    engine.execute('create_primitive', { type: 'box', id: 'cube_1', transform: { position: { x: 0, y: 0, z: 0 } } })
    const mesh = engine.getScene().objects.cube_1.mesh!
    const top = topFace(mesh)
    const frame = frameFromFace(mesh, top)!
    engine.execute('set_draw_plane', { objectId: 'cube_1', faceIndex: top })
    const drawn = engine.execute('draw_circle', { center: projectUv(faceCenter(mesh, top), frame), radius: 0.18, segments: 16 })
    expect(drawn.ok).toBe(true)
    const faceIndex = (drawn.data as { faceIndex: number }).faceIndex
    expect(faceIndex).toBe(engine.getScene().subSelection?.index)
    expect(faceIndex).not.toBe(top)
    const schema = engine.getToolsSchema().find((tool) => tool.name === 'draw_circle')
    expect(schema?.outputSchema?.properties?.faceIndex?.description).toMatch(/inner face/i)
    expect(engine.getToolsSchema().find((tool) => tool.name === 'draw_rectangle')?.outputSchema?.properties?.faceIndex).toBeTruthy()
    expect(engine.getToolsSchema().find((tool) => tool.name === 'split_face')?.outputSchema?.properties?.faceIndex).toBeTruthy()
    expect(Object.keys(engine.getScene().objects)).toEqual(['cube_1'])
    engine.execute('set_editor_mode', { mode: 'object' })
    expect(engine.getScene().selection).toEqual(['cube_1'])
    expect(engine.getView().editorMode).toBe('object')
  })

  it('splits a rectangle the same way and leaves an interior line as edges', () => {
    const { engine, top, normal, frame, uv } = shapeOnTop('rectangle')
    const mesh = engine.getScene().objects.cube_1.mesh!
    const inner = engine.getScene().subSelection!.index
    const disk = placeUv(uv, frame)
    const ring = placeUv({ u: uv.u + 0.38, v: uv.v - 0.34 }, frame)
    expect(rayFace(mesh, disk, normal)?.index).toBe(inner)
    expect(rayFace(mesh, ring, normal)?.index).toBe(top)
    expect(mesh.faces[inner]).toHaveLength(4)

    const open = engine.execute('draw_line', {
      a: placeUv({ u: uv.u + 0.28, v: uv.v + 0.28 }, frame),
      b: placeUv({ u: uv.u + 0.4, v: uv.v - 0.02 }, frame),
    })
    expect(open.ok).toBe(true)
    expect((open.data as { faceIndex: number | null }).faceIndex).toBeNull()
    const withWire = engine.getScene().objects.cube_1.mesh!
    expect(withWire.wires?.some((wire) => wire.length >= 2)).toBe(true)
    const wireEdge = meshEdges(withWire).find((edge) => edge.faceIndices.length === 0)
    expect(wireEdge).toBeTruthy()
    const mid = {
      x: (withWire.positions[wireEdge!.a].x + withWire.positions[wireEdge!.b].x) / 2,
      y: (withWire.positions[wireEdge!.a].y + withWire.positions[wireEdge!.b].y) / 2,
      z: (withWire.positions[wireEdge!.a].z + withWire.positions[wireEdge!.b].z) / 2,
    }
    const hit = pickSubElement({
      mesh: withWire,
      localToWorld: (point) => point,
      worldToScreen: (point) => ({ x: point.x * 200, y: point.z * 200 }),
      rayOrigin: { x: mid.x, y: mid.y + 2, z: mid.z },
      rayDirection: { x: 0, y: -1, z: 0 },
      pointer: { x: mid.x * 200, y: mid.z * 200 },
      mode: 'edge',
    })
    expect(hit?.kind).toBe('edge')
    expect(hit?.index).toBe(wireEdge!.index)
    expect(rayFace(withWire, disk, normal)?.index).toBe(inner)
  })

  it('splits a face with an edge-to-edge line and keeps each half selectable', () => {
    const engine = new CommandEngine()
    engine.execute('create_primitive', { type: 'box', id: 'cube_1', transform: { position: { x: 0, y: 0, z: 0 } } })
    const mesh = engine.getScene().objects.cube_1.mesh!
    const top = topFace(mesh)
    const face = mesh.faces[top]
    const mid = (i: number, j: number) => {
      const a = mesh.positions[face[i]]
      const b = mesh.positions[face[j]]
      return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 }
    }
    engine.execute('set_draw_plane', { objectId: 'cube_1', faceIndex: top })
    const drawn = engine.execute('draw_line', { a: mid(0, 1), b: mid(2, 3) })
    expect(drawn.ok, drawn.error).toBe(true)
    expect((drawn.data as { faceIndex: number | null }).faceIndex).toBeTypeOf('number')
    const next = engine.getScene().objects.cube_1.mesh!
    expect(next.faces.length).toBe(mesh.faces.length + 1)
    const normal = faceNormal(next, top)
    const halves = next.faces
      .map((loop, index) => ({ index, loop }))
      .filter((entry) => entry.loop.every((vertex) => Math.abs(next.positions[vertex].y - 0.5) < 1e-4))
      .map((entry) => entry.index)
    expect(halves).toHaveLength(2)
    const hits = halves.map((index) => rayFace(next, faceCenter(next, index), normal)?.index)
    expect(new Set(hits)).toEqual(new Set(halves))
    const shared = meshEdges(next).filter((edge) => edge.faceIndices.includes(halves[0]) && edge.faceIndices.includes(halves[1]))
    expect(shared.length).toBeGreaterThan(0)
  })

  it('splits nested and disjoint circles without overlapping triangles', () => {
    const engine = new CommandEngine()
    engine.execute('create_primitive', { type: 'box', id: 'cube_1', transform: { position: { x: 0, y: 0, z: 0 } } })
    let mesh = engine.getScene().objects.cube_1.mesh!
    const top = topFace(mesh)
    const frame = frameFromFace(mesh, top)!
    const center = projectUv(faceCenter(mesh, top), frame)
    engine.execute('set_draw_plane', { objectId: 'cube_1', faceIndex: top })
    const outer = engine.execute('draw_circle', { center, radius: 0.28, segments: 16 })
    expect(outer.ok, outer.error).toBe(true)
    const innerIndex = (outer.data as { faceIndex: number }).faceIndex
    mesh = engine.getScene().objects.cube_1.mesh!
    const innerFrame = frameFromFace(mesh, innerIndex)!
    engine.execute('set_draw_plane', { objectId: 'cube_1', faceIndex: innerIndex })
    const mid = engine.execute('draw_circle', { center: projectUv(faceCenter(mesh, innerIndex), innerFrame), radius: 0.1, segments: 12 })
    expect(mid.ok, mid.error).toBe(true)
    mesh = engine.getScene().objects.cube_1.mesh!
    const normal = faceNormal(mesh, top)
    const disk = placeUv(center, frame)
    const annulus = placeUv({ u: center.u + 0.18, v: center.v }, frame)
    const margin = placeUv({ u: center.u + 0.4, v: center.v }, frame)
    expect(coverCount(mesh, disk)).toBe(1)
    expect(coverCount(mesh, annulus)).toBe(1)
    expect(coverCount(mesh, margin)).toBe(1)
    expect(rayFace(mesh, disk, normal)?.index).toBe((mid.data as { faceIndex: number }).faceIndex)
    expect(rayFace(mesh, annulus, normal)?.index).not.toBe(rayFace(mesh, disk, normal)?.index)
    expect(rayFace(mesh, margin, normal)?.index).toBe(top)

    const second = new CommandEngine()
    second.execute('create_primitive', { type: 'box', id: 'cube_1', transform: { position: { x: 0, y: 0, z: 0 } } })
    const host = topFace(second.getScene().objects.cube_1.mesh!)
    const hostFrame = frameFromFace(second.getScene().objects.cube_1.mesh!, host)!
    const hostCenter = projectUv(faceCenter(second.getScene().objects.cube_1.mesh!, host), hostFrame)
    second.execute('set_draw_plane', { objectId: 'cube_1', faceIndex: host })
    const leftDraw = second.execute('draw_circle', { center: { u: hostCenter.u - 0.18, v: hostCenter.v }, radius: 0.1, segments: 12 })
    const rightDraw = second.execute('draw_circle', { center: { u: hostCenter.u + 0.18, v: hostCenter.v }, radius: 0.1, segments: 12 })
    expect(leftDraw.ok && rightDraw.ok, leftDraw.error ?? rightDraw.error).toBe(true)
    const apart = second.getScene().objects.cube_1.mesh!
    const apartNormal = faceNormal(apart, host)
    const left = placeUv({ u: hostCenter.u - 0.18, v: hostCenter.v }, hostFrame)
    const right = placeUv({ u: hostCenter.u + 0.18, v: hostCenter.v }, hostFrame)
    const between = placeUv(hostCenter, hostFrame)
    expect(coverCount(apart, left)).toBe(1)
    expect(coverCount(apart, right)).toBe(1)
    expect(coverCount(apart, between)).toBe(1)
    expect(new Set([
      rayFace(apart, left, apartNormal)?.index,
      rayFace(apart, right, apartNormal)?.index,
      rayFace(apart, between, apartNormal)?.index,
    ]).size).toBe(3)
    expect((apart.holes?.[host] ?? []).length).toBe(2)
  })

  it('splits intersecting rectangles into non-overlapping regions', () => {
    const engine = new CommandEngine()
    engine.execute('create_primitive', { type: 'box', id: 'cube_1', transform: { position: { x: 0, y: 0, z: 0 } } })
    const mesh = engine.getScene().objects.cube_1.mesh!
    const top = topFace(mesh)
    const frame = frameFromFace(mesh, top)!
    const center = projectUv(faceCenter(mesh, top), frame)
    const rect = (umin: number, vmin: number, umax: number, vmax: number) => {
      const uvs = [
        { u: center.u + umin, v: center.v + vmin },
        { u: center.u + umax, v: center.v + vmin },
        { u: center.u + umax, v: center.v + vmax },
        { u: center.u + umin, v: center.v + vmax },
      ]
      return [...uvs.map((point) => placeUv(point, frame)), placeUv(uvs[0], frame)]
    }
    const split = engine.execute('split_face', {
      id: 'cube_1',
      faceIndex: top,
      polylines: [rect(-0.22, -0.18, 0.08, 0.12), rect(-0.04, -0.04, 0.24, 0.22)],
    })
    expect(split.ok, split.error).toBe(true)
    const next = engine.getScene().objects.cube_1.mesh!
    const normal = faceNormal(next, top)
    const samples = [
      placeUv({ u: center.u - 0.14, v: center.v - 0.1 }, frame),
      placeUv({ u: center.u + 0.16, v: center.v + 0.12 }, frame),
      placeUv(center, frame),
      placeUv({ u: center.u + 0.4, v: center.v }, frame),
    ]
    for (const sample of samples) expect(coverCount(next, sample)).toBe(1)
    const hits = new Set(samples.map((sample) => rayFace(next, sample, normal)?.index))
    expect(hits.size).toBe(4)
    engine.undo()
    expect(engine.getScene().objects.cube_1.mesh!.faces.length).toBe(mesh.faces.length)
  })

  it('extrudes the inner face into a boss and leaves it behind when the ring is extruded', () => {
    const boss = shapeOnTop('circle')
    const inner = boss.engine.getScene().subSelection!.index
    const raised = boss.engine.execute('extrude_face', { id: 'cube_1', faceIndex: inner, distance: 0.3 })
    expect(raised.ok, raised.error).toBe(true)
    const mesh = boss.engine.getScene().objects.cube_1.mesh!
    const cap = shift(boss.center, boss.normal, 0.3)
    expect(coverCount(mesh, cap)).toBe(1)
    expect(coverCount(mesh, boss.center)).toBe(0)
    expect(coverCount(mesh, placeUv({ u: boss.uv.u + 0.36, v: boss.uv.v }, boss.frame))).toBe(1)
    const base = dot(boss.center, boss.normal)
    const wall = mesh.faces.findIndex((face) => {
      const height = face.map((index) => dot(mesh.positions[index], boss.normal))
      const radial = face.map((index) => Math.hypot(mesh.positions[index].x - boss.center.x, mesh.positions[index].z - boss.center.z))
      return Math.max(...height) > base + 0.2 && Math.min(...height) < base + 0.05 && Math.max(...radial) < 0.28
    })
    expect(wall).toBeGreaterThanOrEqual(0)
    const wallNormal = faceNormal(mesh, wall)
    const wallMid = faceCenter(mesh, wall)
    expect(wallNormal.x * (wallMid.x - boss.center.x) + wallNormal.z * (wallMid.z - boss.center.z)).toBeGreaterThan(0)

    const ring = shapeOnTop('circle')
    const disk = ring.engine.getScene().subSelection!.index
    const diskPoint = faceCenter(ring.engine.getScene().objects.cube_1.mesh!, disk)
    const lifted = ring.engine.execute('extrude_face', { id: 'cube_1', faceIndex: ring.top, distance: 0.22 })
    expect(lifted.ok, lifted.error).toBe(true)
    const after = ring.engine.getScene().objects.cube_1.mesh!
    expect(dot(faceCenter(after, disk), ring.normal)).toBeCloseTo(dot(diskPoint, ring.normal), 4)
    expect(coverCount(after, ring.center)).toBe(1)
    expect(rayFace(after, ring.center, ring.normal)?.index).toBe(disk)
    const corner = after.positions[after.faces[ring.top][0]]
    const onCap = {
      x: ring.center.x * 0.25 + corner.x * 0.75,
      y: corner.y,
      z: ring.center.z * 0.25 + corner.z * 0.75,
    }
    expect(coverCount(after, onCap)).toBe(1)
    expect(rayFace(after, onCap, ring.normal)?.index).toBe(ring.top)
  })
})

function shapeOnTop(kind: 'circle' | 'rectangle') {
  const engine = new CommandEngine()
  engine.execute('create_primitive', { type: 'box', id: 'cube_1', transform: { position: { x: 0, y: 0, z: 0 } } })
  const mesh = engine.getScene().objects.cube_1.mesh!
  const top = topFace(mesh)
  const center = faceCenter(mesh, top)
  const normal = faceNormal(mesh, top)
  const frame = frameFromFace(mesh, top)
  if (!frame) throw new Error('top face has no frame')
  const uv = projectUv(center, frame)
  engine.execute('set_draw_plane', { objectId: 'cube_1', faceIndex: top })
  const drawn = kind === 'circle'
    ? engine.execute('draw_circle', { center: uv, radius: 0.16, segments: 12 })
    : engine.execute('draw_rectangle', { a: { u: uv.u - 0.18, v: uv.v - 0.12 }, b: { u: uv.u + 0.14, v: uv.v + 0.1 } })
  expect(drawn.ok, drawn.error).toBe(true)
  return { engine, top, center, normal, frame, uv }
}

function topFace(mesh: EditableMesh) {
  const index = mesh.faces.findIndex((face) => face.every((vertex) => mesh.positions[vertex].y > 0.2))
  if (index < 0) throw new Error('no top face')
  return index
}

function rayFace(mesh: EditableMesh, point: Vec3, normal: Vec3) {
  return pickSubElement({
    mesh,
    localToWorld: (value) => value,
    worldToScreen: (value) => ({ x: value.x * 100, y: value.z * 100 }),
    rayOrigin: shift(point, normal, 2),
    rayDirection: { x: -normal.x, y: -normal.y, z: -normal.z },
    pointer: { x: 0, y: 0 },
    mode: 'face',
  })
}

function covers(mesh: EditableMesh, point: Vec3, faceIndex: number) {
  return faceTriangleCorners(mesh, faceIndex).some(([a, b, c]) => pointOnTriangle(a, b, c, point))
}

function coverCount(mesh: EditableMesh, point: Vec3) {
  let count = 0
  for (let index = 0; index < mesh.faces.length; index += 1) {
    if (covers(mesh, point, index)) count += 1
  }
  return count
}

function shift(point: Vec3, direction: Vec3, distance: number): Vec3 {
  return {
    x: point.x + direction.x * distance,
    y: point.y + direction.y * distance,
    z: point.z + direction.z * distance,
  }
}

function dot(a: Vec3, b: Vec3) {
  return a.x * b.x + a.y * b.y + a.z * b.z
}

function pointOnTriangle(a: Vec3, b: Vec3, c: Vec3, point: Vec3) {
  const ab = sub(b, a)
  const ac = sub(c, a)
  const ap = sub(point, a)
  const normal = cross(ab, ac)
  const area = Math.hypot(normal.x, normal.y, normal.z)
  if (area < 1e-8) return false
  if (Math.abs(dot(normal, ap)) / area > 1e-3) return false
  const d00 = dot(ab, ab)
  const d01 = dot(ab, ac)
  const d11 = dot(ac, ac)
  const d20 = dot(ap, ab)
  const d21 = dot(ap, ac)
  const denom = d00 * d11 - d01 * d01
  if (Math.abs(denom) < 1e-12) return false
  const v = (d11 * d20 - d01 * d21) / denom
  const w = (d00 * d21 - d01 * d20) / denom
  const u = 1 - v - w
  return u >= -1e-3 && v >= -1e-3 && w >= -1e-3
}

function sub(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z }
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return { x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x }
}
