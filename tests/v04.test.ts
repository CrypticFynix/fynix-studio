import { describe, expect, it } from 'vitest'
import { CommandEngine } from '../src/core/engine.ts'
import { faceCenter, faceNormal } from '../src/core/mesh.ts'
import { interpretInput } from '../src/core/parser.ts'
import { PRIMITIVE_TYPES } from '../src/core/geometry.ts'
import {
  AI_STUDIO_HEIGHT_KEY,
  DOCK_WIDTH_KEY,
  clampPanelSize,
  readPanelSize,
  writePanelSize,
} from '../src/lib/panelLayout.ts'
import type { EditableMesh } from '../src/core/types.ts'

describe('pyramid primitive', () => {
  it('welds a square base and apex with outward normals', () => {
    const engine = new CommandEngine()
    const created = engine.execute('create_primitive', {
      type: 'pyramid',
      id: 'pyramid_1',
      geometry: { width: 2, depth: 1, height: 3 },
      transform: { position: { x: 0, y: 0, z: 0 } },
    })
    expect(created.ok).toBe(true)
    const mesh = engine.getScene().objects.pyramid_1.mesh as EditableMesh
    expect(mesh.positions).toHaveLength(5)
    expect(mesh.faces).toHaveLength(5)
    expect(mesh.faces.filter((face) => face.length === 4)).toHaveLength(1)
    expect(mesh.faces.filter((face) => face.length === 3)).toHaveLength(4)
    const ys = mesh.positions.map((position) => position.y)
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(3)
    const xs = mesh.positions.map((position) => position.x)
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(2)
    for (const [index] of mesh.faces.entries()) {
      const normal = faceNormal(mesh, index)
      const center = faceCenter(mesh, index)
      const outward = normal.x * center.x + normal.y * center.y + normal.z * center.z
      expect(outward).toBeGreaterThan(0)
    }
  })

  it('updates width and height parametrically until the mesh is edited', () => {
    const engine = new CommandEngine()
    engine.execute('create_primitive', { type: 'pyramid', id: 'pyramid_1', transform: { position: { x: 0, y: 0, z: 0 } } })
    const updated = engine.execute('set_geometry_params', { id: 'pyramid_1', width: 4, height: 2 })
    expect(updated.ok).toBe(true)
    const mesh = engine.getScene().objects.pyramid_1.mesh as EditableMesh
    const ys = mesh.positions.map((position) => position.y)
    const xs = mesh.positions.map((position) => position.x)
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(2)
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(4)
    expect(mesh.edited).toBe(false)
    expect(engine.getScene().objects.pyramid_1.geometry).toMatchObject({ type: 'pyramid', width: 4, height: 2 })
  })

  it('parses pyramid phrases and lists pyramid in the tool schema', () => {
    const engine = new CommandEngine()
    const plain = interpretInput('create a pyramid', engine.getScene())
    const gold = interpretInput('add a gold pyramid', engine.getScene())
    expect(plain.ok && plain.commands[0].args).toMatchObject({ type: 'pyramid' })
    expect(gold.ok && gold.commands[0].args).toMatchObject({ type: 'pyramid', material: { preset: 'gold' } })
    const create = engine.getToolsSchema().find((tool) => tool.name === 'create_primitive')
    const type = (create?.inputSchema as { properties: { type: { enum: string[] } } }).properties.type.enum
    expect(type).toContain('pyramid')
    expect(PRIMITIVE_TYPES).toContain('pyramid')
    expect(engine.getToolsSchema().some((tool) => tool.name === 'export_scene_fbx')).toBe(true)
  })
})

describe('ASCII FBX export', () => {
  it('writes FBX 7.4 with polygons, normals, materials, and hierarchy', () => {
    const engine = new CommandEngine()
    engine.execute('create_primitive', {
      type: 'box',
      id: 'cube_1',
      name: 'Crate',
      material: { preset: 'gold' },
      transform: { position: { x: 0, y: 0.5, z: 0 } },
    })
    engine.execute('create_primitive', {
      type: 'pyramid',
      id: 'pyramid_1',
      name: 'Spire',
      transform: { position: { x: 0, y: 1.2, z: 0 } },
    })
    engine.execute('set_parent', { id: 'pyramid_1', parentId: 'cube_1' })
    engine.execute('create_primitive', { type: 'sphere', id: 'sphere_1', name: 'Hidden Orb' })
    engine.execute('set_visibility', { id: 'sphere_1', visible: false })
    const result = engine.execute('export_scene_fbx', {})
    expect(result.ok).toBe(true)
    const file = result.data as { filename: string; text: string }
    expect(file.filename).toBe('fynix-studio.fbx')
    const text = file.text
    expect(text).toContain('FBXVersion: 7400')
    expect(text).toContain('ShadingModel: "Phong"')
    expect(text).toContain('Vertices:')
    expect(text).toContain('Normals:')
    expect(text).toContain('DiffuseColor')
    expect(text).toContain('Lcl Translation')
    expect(text).toContain('UnitScaleFactor')
    expect(text).not.toContain('Hidden Orb')
    const indices = /PolygonVertexIndex: ([^\n]+)/.exec(text)?.[1] ?? ''
    expect(indices.split(',').some((value) => Number(value) < 0)).toBe(true)
    const crate = /Model: (\d+), "Model::Crate", "Mesh"/.exec(text)
    const spire = /Model: (\d+), "Model::Spire", "Mesh"/.exec(text)
    expect(crate && spire).toBeTruthy()
    expect(text).toContain(`C: "OO",${spire?.[1]},${crate?.[1]}`)
    expect(text).toContain('0.878431')
  })
})

describe('panel sizes', () => {
  it('clamps and remembers dock width', () => {
    const memory = new Map<string, string>()
    const storage = {
      getItem: (key: string) => memory.get(key) ?? null,
      setItem: (key: string, value: string) => {
        memory.set(key, value)
      },
    }
    expect(clampPanelSize(10, 240, 640)).toBe(240)
    expect(clampPanelSize(900, 240, 640)).toBe(640)
    expect(readPanelSize(storage, DOCK_WIDTH_KEY, 320, 240, 640)).toBe(320)
    writePanelSize(storage, DOCK_WIDTH_KEY, 410)
    expect(memory.get(DOCK_WIDTH_KEY)).toBe('410')
    expect(readPanelSize(storage, DOCK_WIDTH_KEY, 320, 240, 640)).toBe(410)
    writePanelSize(storage, AI_STUDIO_HEIGHT_KEY, 180)
    expect(readPanelSize(null, AI_STUDIO_HEIGHT_KEY, 220, 140, 520)).toBe(220)
  })
})
