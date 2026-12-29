import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { CommandEngine } from '../src/core/engine.ts'
import { defaultKeymap, matchAction } from '../src/core/keymap.ts'
import { loadKeymap, migrateSelectAll } from '../src/lib/keybindings.ts'
import { marqueeAllowed, selectionBlocksMarquee } from '../src/core/marqueeGate.ts'
import { marqueeObjectIds, marqueeSubElements, normalizeRect } from '../src/core/marquee.ts'
import { faceFrontFacing, sampleVisible } from '../src/core/occlusion.ts'
import { sceneFromUnknown, sceneToJson } from '../src/core/sceneFile.ts'
import { faceCenter } from '../src/core/mesh.ts'
import { worldPoint } from '../src/core/marquee.ts'

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

const idleGate = {
  editorMode: 'object' as const,
  selectTool: 'click' as const,
  selectArmed: true,
  hasSelection: false,
  modelToolActive: false,
  extruding: false,
  scaling: false,
  transforming: false,
  revolving: false,
  constraining: false,
}

function memoryStore(initial?: string) {
  const values = new Map<string, string>()
  if (initial) values.set('fynix.keybindings', initial)
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value)
    },
  }
}

function viewCamera(position: [number, number, number], target: [number, number, number] = [0, 0, 0], width = 800, height = 600) {
  const camera = new THREE.PerspectiveCamera(36, width / height, 0.1, 160)
  camera.position.set(...position)
  camera.lookAt(...target)
  camera.updateMatrixWorld()
  camera.updateProjectionMatrix()
  const project = (point: { x: number; y: number; z: number }) => {
    const projected = new THREE.Vector3(point.x, point.y, point.z).project(camera)
    return { x: (projected.x * 0.5 + 0.5) * width, y: (-projected.y * 0.5 + 0.5) * height }
  }
  const projectClip = (point: { x: number; y: number; z: number }) => {
    const projected = new THREE.Vector4(point.x, point.y, point.z, 1).applyMatrix4(camera.matrixWorldInverse).applyMatrix4(camera.projectionMatrix)
    return { x: projected.x, y: projected.y, z: projected.z, w: projected.w }
  }
  return {
    camera,
    origin: { x: position[0], y: position[1], z: position[2] },
    project,
    projectClip,
    visible: (point: { x: number; y: number; z: number }, objectId: string, scene: ReturnType<CommandEngine['getScene']>) => sampleVisible(scene, { x: position[0], y: position[1], z: position[2] }, point, objectId),
  }
}

function surroundRect(points: Array<{ x: number; y: number }>) {
  return normalizeRect(
    { x: Math.min(...points.map((point) => point.x)) - 8, y: Math.min(...points.map((point) => point.y)) - 8 },
    { x: Math.max(...points.map((point) => point.x)) + 8, y: Math.max(...points.map((point) => point.y)) + 8 },
  )
}

describe('v0.7.21 select all, marquee, menu, and reference images', () => {
  it('selects all objects and edit geometry, and migrates the old Ctrl+A default', () => {
    const engine = new CommandEngine()
    engine.execute('create_primitive', { type: 'box', id: 'cube_1' })
    engine.execute('create_primitive', { type: 'sphere', id: 'sphere_1', transform: { position: { x: 2, y: 0.5, z: 0 } } })
    engine.execute('create_primitive', { type: 'box', id: 'hidden' })
    engine.execute('set_visibility', { id: 'hidden', visible: false })
    engine.execute('create_primitive', { type: 'box', id: 'locked' })
    engine.execute('set_locked', { id: 'locked', locked: true })
    expect(engine.execute('select_object', { target: 'all' }).ok).toBe(true)
    expect(engine.getScene().selection.sort()).toEqual(['cube_1', 'sphere_1'])

    engine.execute('set_editor_mode', { mode: 'edit', id: 'cube_1' })
    engine.execute('set_selection_mode', { mode: 'vertex' })
    engine.execute('select_object', { target: 'all' })
    expect(engine.getScene().subSelections).toHaveLength(engine.getScene().objects.cube_1.mesh!.positions.length)
    engine.execute('set_selection_mode', { mode: 'edge' })
    engine.execute('select_object', { target: 'all' })
    expect(engine.getScene().subSelections.every((item) => item.kind === 'edge')).toBe(true)
    engine.execute('set_selection_mode', { mode: 'face' })
    engine.execute('select_object', { target: 'all' })
    expect(engine.getScene().subSelections).toHaveLength(6)
    engine.execute('set_selection_mode', { mode: 'auto' })
    const auto = engine.execute('select_object', { target: 'all' })
    expect(auto.ok).toBe(true)
    expect(engine.getScene().subSelections.every((item) => item.kind === 'face')).toBe(true)

    expect(defaultKeymap().selectAll).toEqual({ key: 'a', mod: false, shift: false, alt: false })
    expect(matchAction({ key: 'a', ctrlKey: false, metaKey: false, shiftKey: false, altKey: false }, defaultKeymap())).toBe('selectAll')
    expect(matchAction({ key: 'a', ctrlKey: true, metaKey: false, shiftKey: false, altKey: false }, defaultKeymap())).toBe('selectAll')

    const old = { ...defaultKeymap(), selectAll: { key: 'a', mod: true, shift: false, alt: false } }
    expect(migrateSelectAll(old).selectAll).toEqual({ key: 'a', mod: false, shift: false, alt: false })
    const custom = { ...defaultKeymap(), selectAll: { key: 'q', mod: true, shift: false, alt: false } }
    expect(migrateSelectAll(custom).selectAll).toEqual(custom.selectAll)
    const taken = { ...defaultKeymap(), selectAll: { key: 'a', mod: true, shift: false, alt: false }, fill: { key: 'a', mod: false, shift: false, alt: false } }
    expect(migrateSelectAll(taken).selectAll).toEqual(taken.selectAll)
    const loaded = loadKeymap(memoryStore(JSON.stringify(old)))
    expect(loaded.selectAll).toEqual({ key: 'a', mod: false, shift: false, alt: false })
  })

  it('allows a marquee only with an empty selection and the neutral Select tool', () => {
    expect(marqueeAllowed(idleGate)).toBe(true)
    expect(marqueeAllowed({ ...idleGate, hasSelection: true })).toBe(false)
    expect(marqueeAllowed({ ...idleGate, selectArmed: false })).toBe(false)
    expect(marqueeAllowed({ ...idleGate, selectTool: 'loop' })).toBe(false)
    expect(marqueeAllowed({ ...idleGate, modelToolActive: true })).toBe(false)
    expect(marqueeAllowed({ ...idleGate, extruding: true })).toBe(false)
    expect(marqueeAllowed({ ...idleGate, scaling: true })).toBe(false)
    expect(marqueeAllowed({ ...idleGate, transforming: true })).toBe(false)
    expect(marqueeAllowed({ ...idleGate, revolving: true })).toBe(false)
    expect(marqueeAllowed({ ...idleGate, editorMode: 'draw' })).toBe(false)
    expect(selectionBlocksMarquee('object', 1, 0)).toBe(true)
    expect(selectionBlocksMarquee('edit', 1, 0)).toBe(false)
    expect(selectionBlocksMarquee('edit', 1, 2)).toBe(true)
    const engine = new CommandEngine()
    expect(engine.getView().selectArmed).toBe(true)
    expect(engine.execute('set_select_tool', { tool: 'box' }).ok).toBe(true)
    expect(engine.getView().selectTool).toBe('click')
    engine.execute('set_transform_mode', { mode: 'translate' })
    expect(engine.getView().selectArmed).toBe(false)
    engine.execute('set_select_tool', { tool: 'click' })
    expect(engine.getView().selectArmed).toBe(true)
  })

  it('removes the native menu on Windows and Linux', () => {
    const main = readFileSync(new URL('../electron/main.js', import.meta.url), 'utf8')
    expect(main).toContain('Menu.setApplicationMenu(null)')
    expect(main).toContain("process.platform === 'darwin'")
    expect(main).toContain("input.key === 'F11'")
    expect(main).toContain("=== 'r'")
  })

  it('creates, transforms, undoes, saves, locks, and excludes reference images', () => {
    const engine = new CommandEngine()
    const created = engine.execute('create_reference_image', { id: 'ref_1', name: 'Plan', dataUrl: PNG, width: 1, height: 1, facing: 'front' })
    expect(created.ok).toBe(true)
    expect(engine.getScene().objects.ref_1.kind).toBe('image')
    expect(engine.getScene().objects.ref_1.image?.opacity).toBeCloseTo(0.5)
    expect(engine.execute('translate_object', { id: 'ref_1', x: 1 }).ok).toBe(true)
    expect(engine.execute('rotate_object', { id: 'ref_1', y: 30 }).ok).toBe(true)
    expect(engine.execute('scale_object', { id: 'ref_1', x: 2, y: 3, z: 4 }).ok).toBe(true)
    expect(engine.getScene().objects.ref_1.transform.scale).toEqual({ x: 2, y: 2, z: 2 })
    expect(engine.undo()).toBe(true)
    expect(engine.getScene().objects.ref_1.transform.scale.x).toBeCloseTo(1)
    const before = engine.getScene().objects.ref_1.image!.dataUrl
    engine.execute('set_reference_image', { id: 'ref_1', opacity: 0.8, flipped: true, inFront: true })
    expect(engine.getScene().objects.ref_1.image?.dataUrl).toBe(before)
    const saved = sceneToJson(engine.getScene())
    const loaded = sceneFromUnknown(saved)
    expect(loaded.objects.ref_1.image?.dataUrl).toBe(engine.getScene().objects.ref_1.image?.dataUrl)
    expect(loaded.objects.ref_1.image?.flipped).toBe(true)
    engine.execute('set_locked', { id: 'ref_1', locked: true })
    expect(engine.execute('translate_object', { id: 'ref_1', x: 1 }).ok).toBe(false)
    engine.execute('set_locked', { id: 'ref_1', locked: false })
    engine.execute('create_primitive', { type: 'box', id: 'cube_1' })
    const obj = engine.execute('export_obj', {})
    expect((obj.data as { text: string }).text).toContain('o Cube 1')
    expect((obj.data as { text: string }).text).not.toContain('o Plan')
    expect(engine.execute('set_editor_mode', { mode: 'edit', id: 'ref_1' }).ok).toBe(false)
    const old = sceneFromUnknown({
      format: 'fynix.scene',
      version: 1,
      selection: ['cube_1'],
      objects: [{
        id: 'cube_1',
        name: 'Cube 1',
        kind: 'mesh',
        primitive: 'box',
        parentId: null,
        visible: true,
        locked: false,
        transform: { position: { x: 0, y: 0.5, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 } },
        geometry: { type: 'box', width: 1, height: 1, depth: 1, widthSegments: 1, heightSegments: 1, depthSegments: 1 },
        material: { color: '#cccccc', roughness: 0.5, metalness: 0, opacity: 1, wireframe: false, emissive: '#000000', emissiveIntensity: 0 },
        createdIndex: 1,
      }],
    })
    expect(old.objects.cube_1.kind).toBe('mesh')
  })

  it('selects visible back faces through a hole and skips covered faces', () => {
    const engine = new CommandEngine()
    engine.execute('create_primitive', { type: 'sphere', id: 'sphere_1', geometry: { widthSegments: 16, heightSegments: 12 } })
    engine.execute('set_editor_mode', { mode: 'edit', id: 'sphere_1' })
    const mesh = engine.getScene().objects.sphere_1.mesh!
    const camera = viewCamera([0, 0, 4])
    const front = mesh.faces.flatMap((_, index) => faceFrontFacing(engine.getScene(), 'sphere_1', index, camera.origin) && faceCenter(mesh, index).z > 0.05 ? [index] : [])
    expect(front.length).toBeGreaterThan(4)
    engine.execute('delete_object', { id: 'sphere_1', kind: 'face', indices: front })
    const opened = engine.getScene()
    const remaining = opened.objects.sphere_1.mesh!
    const rect = surroundRect(remaining.positions.map((point) => camera.project(worldPoint(opened, 'sphere_1', point))).filter(Boolean) as Array<{ x: number; y: number }>)
    const selected = marqueeSubElements(opened, 'sphere_1', 'face', rect, camera.project, () => true, false, camera)
    const farVisible = remaining.faces.flatMap((_, index) => {
      const center = worldPoint(opened, 'sphere_1', faceCenter(remaining, index))
      return center.z < -0.05 && sampleVisible(opened, camera.origin, center, 'sphere_1') ? [index] : []
    })
    expect(farVisible.length).toBeGreaterThan(0)
    for (const index of farVisible) expect(selected).toContain(index)
  })

  it('selects only the near side of a closed sphere unless Shift selects through', () => {
    const engine = new CommandEngine()
    engine.execute('create_primitive', { type: 'sphere', id: 'sphere_1', geometry: { widthSegments: 16, heightSegments: 12 } })
    const scene = engine.getScene()
    const mesh = scene.objects.sphere_1.mesh!
    const camera = viewCamera([0, 0, 4])
    const rect = surroundRect(mesh.positions.map((point) => camera.project(worldPoint(scene, 'sphere_1', point))))
    const visible = marqueeSubElements(scene, 'sphere_1', 'face', rect, camera.project, () => true, false, camera)
    const through = marqueeSubElements(scene, 'sphere_1', 'face', rect, camera.project, () => true, true, camera)
    const back = mesh.faces.flatMap((_, index) => faceCenter(mesh, index).z < -0.2 ? [index] : [])
    expect(back.length).toBeGreaterThan(0)
    expect(visible.some((index) => back.includes(index))).toBe(false)
    expect(through.length).toBeGreaterThan(visible.length)
    expect(back.every((index) => through.includes(index))).toBe(true)
  })

  it('selects a face and an edge that only partly enter the box', () => {
    const engine = new CommandEngine()
    engine.execute('create_primitive', { type: 'box', id: 'cube_1' })
    const scene = engine.getScene()
    const mesh = scene.objects.cube_1.mesh!
    const camera = viewCamera([0, 0.5, 4], [0, 0.5, 0])
    const faceIndex = mesh.faces.findIndex((face) => face.every((index) => mesh.positions[index].z > 0.4))
    const face = mesh.faces[faceIndex]
    const projected = face.map((index) => camera.project(worldPoint(scene, 'cube_1', mesh.positions[index])))
    const center = camera.project(worldPoint(scene, 'cube_1', faceCenter(mesh, faceIndex)))
    const rect = normalizeRect(
      { x: Math.min(...projected.map((point) => point.x)) - 2, y: Math.min(...projected.map((point) => point.y)) - 2 },
      { x: center.x - 4, y: Math.max(...projected.map((point) => point.y)) + 2 },
    )
    expect(center.x < rect.x0 || center.x > rect.x1 || center.y < rect.y0 || center.y > rect.y1).toBe(true)
    const faces = marqueeSubElements(scene, 'cube_1', 'face', rect, camera.project, () => true, false, camera)
    expect(faces).toContain(faceIndex)

    const edge = mesh.faces[faceIndex]
    const a = camera.project(worldPoint(scene, 'cube_1', mesh.positions[edge[0]]))
    const b = camera.project(worldPoint(scene, 'cube_1', mesh.positions[edge[1]]))
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
    const edgeRect = normalizeRect({ x: Math.min(a.x, b.x) - 2, y: mid.y - 3 }, { x: mid.x - 6, y: mid.y + 3 })
    const edges = marqueeSubElements(scene, 'cube_1', 'edge', edgeRect, camera.project, () => true, true, camera)
    expect(edges.length).toBeGreaterThan(0)
  })

  it('selects a cube from a box over the middle of a face with no vertices inside', () => {
    const engine = new CommandEngine()
    engine.execute('create_primitive', { type: 'box', id: 'cube_1', transform: { position: { x: 0, y: 0, z: 0 } } })
    const scene = engine.getScene()
    const mesh = scene.objects.cube_1.mesh!
    const camera = viewCamera([0, 0, 4])
    const front = mesh.faces.find((face) => face.every((index) => mesh.positions[index].z > 0.4))!
    const projected = front.map((index) => camera.project(worldPoint(scene, 'cube_1', mesh.positions[index])))
    const cx = projected.reduce((sum, point) => sum + point.x, 0) / projected.length
    const cy = projected.reduce((sum, point) => sum + point.y, 0) / projected.length
    const rect = normalizeRect({ x: cx - 8, y: cy - 8 }, { x: cx + 8, y: cy + 8 })
    expect(mesh.positions.every((point) => {
      const screen = camera.project(worldPoint(scene, 'cube_1', point))
      return screen.x < rect.x0 || screen.x > rect.x1 || screen.y < rect.y0 || screen.y > rect.y1
    })).toBe(true)
    const ids = marqueeObjectIds(scene, rect, camera.project, () => true, false, camera)
    expect(ids).toContain('cube_1')
  })

  it('selects every visible face of a dense sphere from several views', () => {
    const engine = new CommandEngine()
    engine.execute('create_primitive', { type: 'sphere', id: 'sphere_1', geometry: { widthSegments: 32, heightSegments: 24 } })
    const scene = engine.getScene()
    const mesh = scene.objects.sphere_1.mesh!
    const views: Array<[[number, number, number], [number, number, number]]> = [
      [[0, 0, 4], [0, 0, 0]],
      [[3, 2, 3], [0, 0, 0]],
      [[0, 0, 8], [0, 0, 0]],
      [[-2.5, 1.2, 3.4], [0, 0, 0]],
    ]
    for (const [position, target] of views) {
      const camera = viewCamera(position, target)
      const rect = surroundRect(mesh.positions.map((point) => camera.project(worldPoint(scene, 'sphere_1', point))))
      const selected = marqueeSubElements(scene, 'sphere_1', 'face', rect, camera.project, () => true, false, camera)
      const visibleFaces = mesh.faces.flatMap((_, index) => {
        const center = worldPoint(scene, 'sphere_1', faceCenter(mesh, index))
        return sampleVisible(scene, camera.origin, center, 'sphere_1') ? [index] : []
      })
      expect(visibleFaces.length).toBeGreaterThan(20)
      for (const index of visibleFaces) expect(selected).toContain(index)
    }
  })
})
