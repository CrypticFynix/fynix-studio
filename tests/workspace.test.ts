import { describe, expect, it } from 'vitest'
import { CommandEngine } from '../src/core/engine.ts'
import { formatExtrudeHud, projectExtrudeDistance } from '../src/core/extrude.ts'
import { buildEditableMesh, faceNormal } from '../src/core/mesh.ts'
import { defaultGeometry } from '../src/core/geometry.ts'
import {
  AI_STUDIO_OPEN_KEY,
  AI_STUDIO_TAB_KEY,
  readAiStudioOpen,
  readAiStudioTab,
  writeAiStudioOpen,
  writeAiStudioTab,
} from '../src/lib/aiStudioPrefs.ts'
import {
  beginExtrudeSession,
  cancelExtrudeSession,
  commitExtrudeSession,
  getExtrudeSession,
  isExtruding,
  updateExtrudeSession,
} from '../src/lib/extrudeSession.ts'
import { registerLiveMesh, writeMeshGeometry } from '../src/lib/liveMesh.ts'
import { bootStudio, engine as studioEngine } from '../src/studio.ts'
import type { EditableMesh } from '../src/core/types.ts'
import * as THREE from 'three'

describe('blank workspace', () => {
  it('creates an engine with zero objects and does not auto-load a starter', () => {
    const engine = new CommandEngine()
    expect(Object.keys(engine.getScene().objects)).toHaveLength(0)
    expect(engine.canUndo()).toBe(false)
    bootStudio()
    bootStudio()
    expect(Object.keys(studioEngine.getScene().objects)).toHaveLength(0)
    const loaded = engine.execute('load_preset', { name: 'workshop' })
    expect(loaded.ok).toBe(true)
    expect(Object.keys(engine.getScene().objects).length).toBeGreaterThan(0)
  })
})

describe('AI Studio preference', () => {
  it('defaults to collapsed and remembers the open state and tab', () => {
    const memory = new Map<string, string>()
    const storage = {
      getItem: (key: string) => memory.get(key) ?? null,
      setItem: (key: string, value: string) => {
        memory.set(key, value)
      },
    }
    expect(readAiStudioOpen(null)).toBe(false)
    expect(readAiStudioOpen(storage)).toBe(false)
    expect(readAiStudioTab(storage)).toBe('log')
    writeAiStudioOpen(storage, true)
    writeAiStudioTab(storage, 'scene')
    expect(memory.get(AI_STUDIO_OPEN_KEY)).toBe('true')
    expect(memory.get(AI_STUDIO_TAB_KEY)).toBe('scene')
    expect(readAiStudioOpen(storage)).toBe(true)
    expect(readAiStudioTab(storage)).toBe('scene')
    writeAiStudioOpen(storage, false)
    expect(readAiStudioOpen(storage)).toBe(false)
    writeAiStudioTab(storage, 'not-a-tab')
    expect(readAiStudioTab(storage)).toBe('scene')
  })
})

describe('modal extrude', () => {
  it('projects pointer movement onto the face normal and snaps', () => {
    expect(projectExtrudeDistance({ x: 0, y: -45 }, { x: 0, y: -100 }, null)).toBeCloseTo(0.45)
    expect(projectExtrudeDistance({ x: 50, y: 0 }, { x: 100, y: 0 }, null)).toBeCloseTo(0.5)
    expect(projectExtrudeDistance({ x: 0, y: -45 }, { x: 0, y: -100 }, 0.25)).toBeCloseTo(0.5)
    expect(formatExtrudeHud(0.45)).toBe('Extrude: +0.45 m — Click to confirm · Esc / Right-click to cancel')
    expect(formatExtrudeHud(-0.2)).toBe('Extrude: -0.20 m — Click to confirm · Esc / Right-click to cancel')
  })

  it('previews, cancels without a command, and commits one extrude_face', () => {
    const engine = new CommandEngine()
    engine.execute('create_primitive', { type: 'box', id: 'cube_1', transform: { position: { x: 0, y: 0, z: 0 } } })
    const mesh = engine.getScene().objects.cube_1.mesh as EditableMesh
    const front = mesh.faces.findIndex((_, index) => faceNormal(mesh, index).z > 0.9)
    const seen: EditableMesh[] = []
    let restores = 0
    const stop = registerLiveMesh('cube_1', {
      apply: (live) => seen.push(live),
      restore: () => {
        restores += 1
      },
    })

    beginExtrudeSession({
      objectId: 'cube_1',
      faceIndex: front,
      baseMesh: mesh,
      normalPixels: { x: 0, y: -100 },
      startPointer: { x: 0, y: 0 },
    })
    expect(isExtruding()).toBe(true)
    expect(seen[0]?.faces).toHaveLength(mesh.faces.length + 4)
    expect(seen[0]?.positions).toHaveLength(mesh.positions.length + 4)
    updateExtrudeSession({ x: 0, y: -45 }, null)
    expect(getExtrudeSession()?.distance).toBeCloseTo(0.45)
    const preview = seen[seen.length - 1]
    const cap = preview.faces[front].map((index) => preview.positions[index])
    expect(cap.every((position) => position.z > 0.9)).toBe(true)
    expect(engine.getSnapshot().log.some((entry) => entry.command === 'extrude_face')).toBe(false)
    expect(cancelExtrudeSession()).toBe(true)
    expect(isExtruding()).toBe(false)
    expect(restores).toBe(1)
    expect(engine.getScene().objects.cube_1.mesh?.positions).toHaveLength(8)
    expect(engine.canUndo()).toBe(true)
    expect(engine.getSnapshot().log.filter((entry) => entry.command === 'extrude_face')).toHaveLength(0)

    beginExtrudeSession({
      objectId: 'cube_1',
      faceIndex: front,
      baseMesh: mesh,
      normalPixels: { x: 100, y: 0 },
      startPointer: { x: 10, y: 10 },
    })
    updateExtrudeSession({ x: 60, y: 10 }, null)
    const payload = commitExtrudeSession()
    expect(payload).toEqual({ objectId: 'cube_1', faceIndex: front, distance: expect.any(Number), scale: 1 })
    expect(payload?.distance).toBeCloseTo(0.5)
    const committed = engine.execute('extrude_face', {
      id: payload!.objectId,
      faceIndex: payload!.faceIndex,
      distance: payload!.distance,
    })
    expect(committed.ok).toBe(true)
    expect(engine.getScene().objects.cube_1.mesh?.positions).toHaveLength(12)
    expect(engine.getScene().subSelection).toEqual({ objectId: 'cube_1', kind: 'face', index: front })
    expect(engine.getSnapshot().log.filter((entry) => entry.command === 'extrude_face')).toHaveLength(1)
    stop()
  })
})

describe('live mesh buffers', () => {
  it('writes positions in place when the triangle count matches', () => {
    const mesh = buildEditableMesh(defaultGeometry('box'))
    const geometry = writeMeshGeometry(new THREE.BufferGeometry(), mesh)
    const first = geometry.getAttribute('position') as THREE.BufferAttribute
    const moved = structuredClone(mesh) as EditableMesh
    moved.positions[0] = { ...moved.positions[0], y: moved.positions[0].y + 0.4 }
    const version = first.version
    const next = writeMeshGeometry(geometry, moved)
    expect(next).toBe(geometry)
    expect(next.getAttribute('position')).toBe(first)
    const values = Array.from(first.array as Float32Array)
    expect(values.some((value) => Math.abs(value - moved.positions[0].y) < 1e-5)).toBe(true)
    expect(first.version).toBeGreaterThan(version)
    const extruded = buildEditableMesh(defaultGeometry('box'))
    const changed = writeMeshGeometry(geometry, {
      ...extruded,
      positions: [...extruded.positions, { x: 0, y: 2, z: 0 }],
      faces: [...extruded.faces, [0, 1, 2]],
    })
    expect(changed).not.toBe(geometry)
  })
})
