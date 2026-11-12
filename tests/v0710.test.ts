import { describe, expect, it } from 'vitest'
import { resolveDrawSnap } from '../src/core/drawSnap.ts'
import { defaultGeometry } from '../src/core/geometry.ts'
import { buildEditableMesh, meshEdges, pickSubElement } from '../src/core/mesh.ts'
import { deleteSubElements, facePlanarity } from '../src/core/meshEdit.ts'
import type { EditableMesh, Vec3 } from '../src/core/types.ts'

function identity<T>(value: T) {
  return value
}

function screenOf(point: Vec3) {
  return { x: point.x * 100, y: point.y * 100 }
}

describe('v0.7.10 edges, creases, and grid snap', () => {
  it('picks an edge from behind its face and still ignores an edge hidden by closer geometry', () => {
    const mesh = buildEditableMesh(defaultGeometry('box'))
    const back = meshEdges(mesh).find((edge) => {
      const a = mesh.positions[edge.a]
      const b = mesh.positions[edge.b]
      return a.z < 0 && b.z < 0 && a.x > 0 && b.x > 0 && Math.abs(a.y + b.y) < 1e-6
    })
    expect(back).toBeTruthy()
    const onEdge = screenOf({
      x: mesh.positions[back!.a].x,
      y: (mesh.positions[back!.a].y + mesh.positions[back!.b].y) / 2,
      z: mesh.positions[back!.a].z,
    })
    const fromBehind = pickSubElement({
      mesh,
      localToWorld: identity,
      worldToScreen: screenOf,
      rayOrigin: { x: 0.5, y: 0, z: -4 },
      rayDirection: { x: 0, y: 0, z: 1 },
      pointer: { x: onEdge.x, y: onEdge.y + 8 },
      mode: 'edge',
    })
    expect(fromBehind?.kind).toBe('edge')
    expect(fromBehind?.index).toBe(back!.index)

    const front = meshEdges(mesh).find((edge) => {
      const a = mesh.positions[edge.a]
      const b = mesh.positions[edge.b]
      return a.z > 0 && b.z > 0 && a.x > 0 && b.x > 0 && Math.abs(a.y + b.y) < 1e-6
    })
    const hidden = pickSubElement({
      mesh,
      localToWorld: identity,
      worldToScreen: screenOf,
      rayOrigin: { x: 0.5, y: 0, z: -4 },
      rayDirection: { x: 0, y: 0, z: 1 },
      pointer: screenOf(mesh.positions[front!.a]),
      mode: 'edge',
    })
    expect(hidden?.index).not.toBe(front!.index)
  })

  it('splits a bent face after an edge dissolve and after a vertex delete', () => {
    const box = buildEditableMesh(defaultGeometry('box'))
    const dissolved = deleteSubElements(box, 'edge', [0])
    expect(dissolved.faces.length).toBe(box.faces.length)
    for (const face of dissolved.faces) expect(facePlanarity(dissolved.positions, face)).toBeLessThan(1e-4)
    const shared = meshEdges(dissolved).filter((edge) => edge.faceIndices.length === 2)
    expect(shared.length).toBeGreaterThan(0)

    const bent = bentSheet()
    const removed = deleteSubElements(bent, 'vertex', [0])
    expect(removed.faces.length).toBeGreaterThan(1)
    for (const face of removed.faces) expect(facePlanarity(removed.positions, face)).toBeLessThan(1e-4)
    expect(removed.positions).toHaveLength(bent.positions.length - 1)

    const flat = buildEditableMesh(defaultGeometry('box'))
    const nudged = flat.positions.map((position) => ({ ...position }))
    nudged[0] = { ...nudged[0], x: nudged[0].x + 1e-8 }
    const still = deleteSubElements({ ...flat, positions: nudged }, 'face', [])
    expect(still.faces).toHaveLength(flat.faces.length)
  })

  it('grid-snaps the first point and keeps an axis lock on the grid', () => {
    const first = resolveDrawSnap({
      cursor: { u: 0.2, v: 0.7 },
      radius: 0.08,
      tool: 'line',
      alt: false,
      anchor: null,
      refs: [],
      acquired: [],
      gridStep: 0.5,
      closeTo: null,
    })
    expect(first.kind).toBe('grid')
    expect(first.uv).toEqual({ u: 0, v: 0.5 })
    expect(first.guides).toEqual([])

    const horizontal = resolveDrawSnap({
      cursor: { u: 0.8, v: 0.04 },
      radius: 0.2,
      tool: 'line',
      alt: false,
      anchor: { u: 0, v: 0 },
      refs: [],
      acquired: [],
      gridStep: 0.5,
      closeTo: null,
    })
    expect(horizontal.uv).toEqual({ u: 1, v: 0 })
    expect(horizontal.axis).toBe('horizontal')
    expect(horizontal.guides).toHaveLength(1)

    const vertical = resolveDrawSnap({
      cursor: { u: 0.04, v: 0.8 },
      radius: 0.2,
      tool: 'circle',
      alt: false,
      anchor: { u: 0, v: 0 },
      refs: [],
      acquired: [],
      gridStep: 0.5,
      closeTo: null,
    })
    expect(vertical.uv).toEqual({ u: 0, v: 1 })
    expect(vertical.axis).toBe('vertical')
  })
})

function bentSheet(): EditableMesh {
  return {
    positions: [
      { x: 0, y: 1, z: 0 },
      { x: 0, y: 0, z: 0 },
      { x: 0, y: 0, z: 1 },
      { x: 1, y: 0, z: 1 },
      { x: 1, y: 0, z: 0 },
      { x: 1, y: 1, z: 0 },
    ],
    faces: [[0, 1, 2, 3, 4, 5]],
    edited: true,
  }
}
