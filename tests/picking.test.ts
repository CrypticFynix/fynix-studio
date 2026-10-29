import { describe, expect, it } from 'vitest'
import { buildEditableMesh, meshEdges, pickSubElement, SCREEN_PICK } from '../src/core/mesh.ts'
import { defaultGeometry } from '../src/core/geometry.ts'
import {
  ISO_CUBE_INNER,
  ISO_CUBE_SHELL,
  ISO_CUBE_VIEWBOX,
  modeIconGeometry,
} from '../src/components/ModeIcons.tsx'
import type { EditableMesh, Vec3 } from '../src/core/types.ts'

function screenOf(point: Vec3) {
  return { x: point.x * 100, y: point.y * 100 }
}

function identity<T>(value: T) {
  return value
}

function pick(mesh: EditableMesh, origin: Vec3, pointer: { x: number; y: number }, mode: 'auto' | 'vertex' | 'edge' | 'face') {
  return pickSubElement({
    mesh,
    localToWorld: identity,
    worldToScreen: screenOf,
    rayOrigin: origin,
    rayDirection: { x: 0, y: 0, z: -1 },
    pointer,
    mode,
  })
}

describe('screen-space sub-object picking', () => {
  const mesh = buildEditableMesh(defaultGeometry('box'))
  const corner = mesh.positions.findIndex((position) => position.x > 0 && position.y > 0 && position.z > 0)
  const cornerScreen = screenOf(mesh.positions[corner])

  it('uses a wider pixel radius and does not require the ray to hit a triangle', () => {
    expect(SCREEN_PICK.vertex).toBeGreaterThanOrEqual(22)
    expect(SCREEN_PICK.vertex).toBeLessThanOrEqual(28)
    expect(SCREEN_PICK.edge).toBeGreaterThanOrEqual(16)
    expect(SCREEN_PICK.edge).toBeLessThanOrEqual(22)
    expect(SCREEN_PICK.autoVertex).toBe(18)
    expect(SCREEN_PICK.autoEdge).toBe(14)

    const outside = { x: cornerScreen.x + 22, y: cornerScreen.y }
    const missedRay = { x: 3, y: 3, z: 5 }
    const vertex = pick(mesh, missedRay, outside, 'vertex')
    expect(vertex).toEqual({ kind: 'vertex', index: corner, point: mesh.positions[corner] })

    const tooFar = pick(mesh, missedRay, { x: cornerScreen.x + 40, y: cornerScreen.y }, 'vertex')
    expect(tooFar).toBeNull()
  })

  it('finds an edge just outside the silhouette', () => {
    const edge = meshEdges(mesh).find((item) => {
      const a = mesh.positions[item.a]
      const b = mesh.positions[item.b]
      return a.x > 0 && b.x > 0 && a.z > 0 && b.z > 0 && Math.abs(a.y + b.y) < 1e-6
    })
    expect(edge).toBeTruthy()
    const screenX = screenOf(mesh.positions[edge!.a]).x
    const hit = pick(mesh, { x: 3, y: 0, z: 5 }, { x: screenX + 18, y: 0 }, 'edge')
    expect(hit?.kind).toBe('edge')
    expect(hit?.index).toBe(edge!.index)
    expect(pick(mesh, { x: 3, y: 0, z: 5 }, { x: screenX + 36, y: 0 }, 'edge')).toBeNull()
  })

  it('prioritizes a near vertex, then an edge, then a face in auto mode', () => {
    const vertex = pick(mesh, { x: 3, y: 3, z: 5 }, { x: cornerScreen.x + 16, y: cornerScreen.y }, 'auto')
    expect(vertex?.kind).toBe('vertex')
    const edge = meshEdges(mesh).find((item) => mesh.positions[item.a].y > 0 && mesh.positions[item.b].y > 0 && mesh.positions[item.a].z > 0)
    const mid = screenOf({
      x: (mesh.positions[edge!.a].x + mesh.positions[edge!.b].x) / 2,
      y: mesh.positions[edge!.a].y,
      z: mesh.positions[edge!.a].z,
    })
    const edgeHit = pick(mesh, { x: 0, y: 0, z: 5 }, { x: mid.x, y: mid.y + 12 }, 'auto')
    expect(edgeHit?.kind).toBe('edge')
    expect(pick(mesh, { x: 0, y: 0, z: 5 }, { x: 0, y: 0 }, 'auto')?.kind).toBe('face')
  })

  it('keeps the previous vertex until a new one is clearly closer', () => {
    const tight = (point: Vec3) => ({ x: point.x * 20, y: point.y * 20 })
    const cornerAt = tight(mesh.positions[corner])
    const neighbor = mesh.positions.findIndex((position, index) => index !== corner && position.z > 0 && position.x > 0 && position.y < 0)
    const neighborAt = tight(mesh.positions[neighbor])
    const pointer = { x: cornerAt.x, y: neighborAt.y + (cornerAt.y - neighborAt.y) * 0.42 }
    const held = pickSubElement({
      mesh,
      localToWorld: identity,
      worldToScreen: tight,
      rayOrigin: { x: 0, y: 0, z: 5 },
      rayDirection: { x: 0, y: 0, z: -1 },
      pointer,
      mode: 'vertex',
      sticky: { kind: 'vertex', index: corner },
    })
    expect(held?.index).toBe(corner)
    const freed = pickSubElement({
      mesh,
      localToWorld: identity,
      worldToScreen: tight,
      rayOrigin: { x: 0, y: 0, z: 5 },
      rayDirection: { x: 0, y: 0, z: -1 },
      pointer: neighborAt,
      mode: 'vertex',
      sticky: { kind: 'vertex', index: corner },
    })
    expect(freed?.index).toBe(neighbor)
  })
})

describe('selection icon geometry', () => {
  it('uses one isometric cube for every mode', () => {
    for (const kind of ['object', 'auto', 'vertex', 'edge', 'face'] as const) {
      expect(modeIconGeometry(kind)).toEqual({
        kind,
        viewBox: ISO_CUBE_VIEWBOX,
        shell: ISO_CUBE_SHELL,
        inner: ISO_CUBE_INNER,
      })
    }
    expect(ISO_CUBE_VIEWBOX).toBe('0 0 24 24')
    expect(ISO_CUBE_SHELL).toContain('M12 3.2')
  })
})
