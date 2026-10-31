import { describe, expect, it } from 'vitest'
import { frameFromFace, projectUv } from '../src/core/drawPlane.ts'
import { CommandEngine } from '../src/core/engine.ts'
import { defaultGeometry } from '../src/core/geometry.ts'
import { buildEditableMesh, faceCenter, faceNormal, meshRendersDoubleSided, meshToTriangles } from '../src/core/mesh.ts'
import type { EditableMesh, Vec3 } from '../src/core/types.ts'

describe('draw on a selected face', () => {
  it('uses the edit-mode face as the drawing plane', () => {
    const engine = new CommandEngine()
    engine.execute('create_primitive', { type: 'box', id: 'cube_1' })
    const front = frontFace(engine.getScene().objects.cube_1.mesh!)
    engine.execute('set_editor_mode', { mode: 'edit', id: 'cube_1' })
    engine.execute('select_sub_element', { id: 'cube_1', kind: 'face', index: front })
    const entered = engine.execute('set_editor_mode', { mode: 'draw' })
    expect(entered.ok).toBe(true)
    expect(engine.getView().editorMode).toBe('draw')
    expect(engine.getView().drawPlane).toEqual({ kind: 'face', objectId: 'cube_1', faceIndex: front })
  })
})

describe('interior imprint and inward extrude', () => {
  it('cuts a hole for a circle drawn inside a face and keeps one welded inner face', () => {
    const { engine, front, center } = circleOnFront()
    const mesh = engine.getScene().objects.cube_1.mesh!
    const inner = engine.getScene().subSelection
    expect(inner).toMatchObject({ objectId: 'cube_1', kind: 'face' })
    const loop = mesh.faces[inner!.index]
    expect(loop).toHaveLength(12)
    expect(mesh.positions).toHaveLength(8 + 12)
    const hole = mesh.holes?.flat().find((entry) => entry && entry.length === 12)
    expect(hole?.slice().sort((a, b) => a - b)).toEqual(loop.slice().sort((a, b) => a - b))
    const sample = { x: center.x + 0.02, y: center.y + 0.015, z: center.z }
    expect(coversPoint(mesh, sample)).toBe(1)
    expect(faceNormal(mesh, inner!.index).z).toBeGreaterThan(0.9)
    const outer = mesh.faces.findIndex((_, index) => (mesh.holes?.[index]?.length ?? 0) > 0)
    expect(outer).toBe(front)
    expect(faceNormal(mesh, outer).z).toBeGreaterThan(0.9)
    const missed = engine.execute('draw_circle', { center: { u: 4, v: 4 }, radius: 0.1, segments: 8 })
    expect(missed.ok).toBe(false)
    expect(missed.error).toMatch(/outside|crosses|miss/i)
  })

  it('extrudes that circle inward into a pocket, and through the cube into a hole', () => {
    const pocket = circleOnFront()
    const inner = pocket.engine.getScene().subSelection!.index
    const sunk = pocket.engine.execute('extrude_face', { id: 'cube_1', faceIndex: inner, distance: -0.2 })
    expect(sunk.ok).toBe(true)
    const mesh = pocket.engine.getScene().objects.cube_1.mesh!
    const sample = { x: pocket.center.x + 0.02, y: pocket.center.y + 0.015, z: pocket.center.z }
    expect(coversPoint(mesh, sample)).toBe(0)
    expect(coversPoint(mesh, { ...sample, z: sample.z - 0.2 })).toBe(1)
    const pocketWall = mesh.faces.findIndex((face) => {
      const depth = face.map((index) => mesh.positions[index].z)
      const radial = face.map((index) => Math.hypot(mesh.positions[index].x - pocket.center.x, mesh.positions[index].y - pocket.center.y))
      return Math.min(...depth) < pocket.center.z - 0.15 && Math.max(...depth) > pocket.center.z - 0.02 && Math.max(...radial) < 0.25
    })
    expect(pocketWall).toBeGreaterThanOrEqual(0)
    const pocketNormal = faceNormal(mesh, pocketWall)
    const pocketMid = mesh.faces[pocketWall].reduce(
      (sum, index) => {
        const position = mesh.positions[index]
        return { x: sum.x + position.x, y: sum.y + position.y, z: sum.z + position.z }
      },
      { x: 0, y: 0, z: 0 },
    )
    const pocketCount = mesh.faces[pocketWall].length
    expect(pocketNormal.x * (pocketMid.x / pocketCount - pocket.center.x) + pocketNormal.y * (pocketMid.y / pocketCount - pocket.center.y)).toBeLessThan(0)
    expect(meshRendersDoubleSided(mesh)).toBe(false)

    const through = circleOnFront()
    const disk = through.engine.getScene().subSelection!.index
    const bored = through.engine.execute('extrude_face', { id: 'cube_1', faceIndex: disk, distance: -1.2 })
    expect(bored.ok).toBe(true)
    const opened = through.engine.getScene().objects.cube_1.mesh!
    const bore = { x: through.center.x + 0.02, y: through.center.y + 0.015, z: through.center.z }
    expect(coversPoint(opened, bore)).toBe(0)
    expect(coversPoint(opened, { ...bore, z: -bore.z })).toBe(0)
    expect(coversPoint(opened, { x: bore.x, y: bore.y, z: 0 })).toBe(0)
    const wallIndex = opened.faces.findIndex((face) => {
      const depth = face.map((index) => opened.positions[index].z)
      const radial = face.map((index) => Math.hypot(opened.positions[index].x - through.center.x, opened.positions[index].y - through.center.y))
      return Math.min(...depth) < -0.4 && Math.max(...depth) > 0.4 && Math.max(...radial) < 0.25
    })
    expect(wallIndex).toBeGreaterThanOrEqual(0)
    const wallNormal = faceNormal(opened, wallIndex)
    const wallCenter = opened.faces[wallIndex].reduce(
      (sum, index) => {
        const position = opened.positions[index]
        return { x: sum.x + position.x, y: sum.y + position.y, z: sum.z + position.z }
      },
      { x: 0, y: 0, z: 0 },
    )
    const count = opened.faces[wallIndex].length
    const radialX = wallCenter.x / count - through.center.x
    const radialY = wallCenter.y / count - through.center.y
    expect(wallNormal.x * radialX + wallNormal.y * radialY).toBeLessThan(0)
    expect(meshRendersDoubleSided(opened)).toBe(false)
  })
})

describe('double-sided open surfaces', () => {
  it('renders a lone drawn face from both sides and a closed box from the front', () => {
    expect(meshRendersDoubleSided(buildEditableMesh(defaultGeometry('box')))).toBe(false)
    const sheet: EditableMesh = {
      positions: [
        { x: -0.4, y: 0, z: -0.3 },
        { x: 0.4, y: 0, z: -0.3 },
        { x: 0, y: 0.5, z: 0.2 },
      ],
      faces: [[0, 1, 2]],
      edited: true,
    }
    expect(meshRendersDoubleSided(sheet)).toBe(true)
    const engine = new CommandEngine()
    engine.execute('set_draw_plane', { plane: 'XY', origin: { x: 0, y: 0, z: 0 } })
    engine.execute('draw_rectangle', { a: { u: -0.4, v: -0.2 }, b: { u: 0.4, v: 0.3 } })
    const sketch = Object.values(engine.getScene().objects)[0].mesh!
    expect(meshRendersDoubleSided(sketch)).toBe(true)
  })
})

function circleOnFront() {
  const engine = new CommandEngine()
  engine.execute('create_primitive', { type: 'box', id: 'cube_1' })
  const mesh = engine.getScene().objects.cube_1.mesh!
  const front = frontFace(mesh)
  const center = faceCenter(mesh, front)
  const frame = frameFromFace(mesh, front)
  if (!frame) throw new Error('front face has no frame')
  engine.execute('set_draw_plane', { objectId: 'cube_1', faceIndex: front })
  const drawn = engine.execute('draw_circle', { center: projectUv(center, frame), radius: 0.15, segments: 12 })
  expect(drawn.ok).toBe(true)
  return { engine, front, center }
}

function frontFace(mesh: EditableMesh) {
  const index = mesh.faces.findIndex((face) => face.every((vertex) => mesh.positions[vertex].z > 0.2))
  if (index < 0) throw new Error('no front face')
  return index
}

function coversPoint(mesh: EditableMesh, point: Vec3) {
  let count = 0
  for (const [a, b, c] of meshToTriangles(mesh)) {
    if (pointOnTriangle(a, b, c, point)) count += 1
  }
  return count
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

function dot(a: Vec3, b: Vec3) {
  return a.x * b.x + a.y * b.y + a.z * b.z
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return { x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x }
}
