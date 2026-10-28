import { describe, expect, it } from 'vitest'
import { createAiApi } from '../src/core/api.ts'
import { CommandEngine } from '../src/core/engine.ts'
import { MATERIAL_PRESETS } from '../src/core/materials.ts'
import { interpretInput } from '../src/core/parser.ts'

function objectById(engine: CommandEngine, id: string) {
  const found = engine.getSceneSummary().objects.find((obj) => obj.id === id)
  if (!found) throw new Error(`Missing ${id}`)
  return found
}

describe('command bus', () => {
  it('creates, undoes, and redoes a primitive', () => {
    const engine = new CommandEngine()
    const created = engine.execute('create_primitive', { type: 'box', id: 'cube_1' })
    expect(created.ok).toBe(true)
    expect(engine.getScene().objects.cube_1.kind).toBe('mesh')
    expect(engine.undo()).toBe(true)
    expect(engine.getScene().objects.cube_1).toBeUndefined()
    expect(engine.redo()).toBe(true)
    expect(engine.getScene().objects.cube_1.name).toBe('Cube 1')
    expect(engine.getHistory().some((entry) => entry.command === 'create_primitive' && entry.ok)).toBe(true)
  })

  it('rolls a failed batch back as a single step', () => {
    const engine = new CommandEngine()
    engine.execute('create_primitive', {
      type: 'box',
      id: 'cube_1',
      transform: { position: { x: 0, y: 1, z: 0 } },
    })
    const batch = engine.executeBatch([
      { name: 'translate_object', args: { id: 'cube_1', y: 2 } },
      { name: 'delete_object', args: { ids: ['missing'] } },
    ])
    expect(batch.ok).toBe(false)
    expect(batch.rolledBack).toBe(true)
    expect(engine.getScene().objects.cube_1.transform.position.y).toBe(1)
    expect(engine.canUndo()).toBe(true)
    engine.undo()
    expect(engine.getScene().objects.cube_1).toBeUndefined()
  })

  it('resolves $last inside a batch and undoes it once', () => {
    const engine = new CommandEngine()
    const batch = engine.executeBatch([
      { name: 'create_primitive', args: { type: 'sphere', id: 'sphere_1', transform: { position: { x: 0, y: 2, z: 0 } } } },
      { name: 'translate_object', args: { id: '$last', y: 3 } },
    ])
    expect(batch.ok).toBe(true)
    expect(engine.getScene().objects.sphere_1.transform.position.y).toBeCloseTo(5, 4)
    engine.undo()
    expect(engine.getScene().objects.sphere_1).toBeUndefined()
    engine.redo()
    expect(engine.getScene().objects.sphere_1).toBeTruthy()
  })

  it('coalesces rapid edits into one undo', () => {
    const engine = new CommandEngine()
    engine.execute('create_primitive', { type: 'box', id: 'cube_1' })
    engine.execute('set_material', { id: 'cube_1', color: '#ff0000' }, { coalesceKey: 'mat:cube_1' })
    engine.execute('set_material', { id: 'cube_1', color: '#00ff00' }, { coalesceKey: 'mat:cube_1' })
    expect(engine.getScene().objects.cube_1.material?.color).toBe('#00ff00')
    engine.undo()
    expect(engine.getScene().objects.cube_1.material?.color).toBe(MATERIAL_PRESETS.clay.color)
  })

  it('refuses to transform a locked object', () => {
    const engine = new CommandEngine()
    engine.execute('create_primitive', { type: 'box', id: 'cube_1', transform: { position: { x: 1, y: 1, z: 1 } } })
    engine.execute('set_locked', { id: 'cube_1', locked: true })
    const moved = engine.execute('translate_object', { id: 'cube_1', x: 4 })
    expect(moved.ok).toBe(false)
    expect(engine.getScene().objects.cube_1.transform.position.x).toBe(1)
  })

  it('duplicates, renames, and clears with undo', () => {
    const engine = new CommandEngine()
    engine.execute('create_primitive', { type: 'box', id: 'cube_1', transform: { position: { x: 0, y: 0.5, z: 0 } } })
    const copy = engine.execute('duplicate_object', { id: 'cube_1', offset: { x: 2, y: 0, z: 0 } })
    expect(copy.ok).toBe(true)
    expect(engine.getScene().objects.cube_1_copy.transform.position.x).toBeCloseTo(2, 4)
    engine.execute('rename_object', { id: 'cube_1', name: 'Crate' })
    expect(engine.getScene().objects.cube_1.name).toBe('Crate')
    engine.execute('clear_scene', {})
    expect(Object.keys(engine.getScene().objects)).toHaveLength(0)
    engine.undo()
    expect(engine.getScene().objects.cube_1.name).toBe('Crate')
  })

  it('keeps world position when grouping and reparenting', () => {
    const engine = new CommandEngine()
    engine.execute('create_primitive', {
      type: 'box',
      id: 'cube_1',
      transform: { position: { x: 2, y: 0.5, z: -1 }, rotation: { x: 0, y: 30, z: 0 } },
    })
    engine.execute('create_primitive', {
      type: 'box',
      id: 'cube_2',
      transform: { position: { x: 4, y: 0.5, z: 1 } },
    })
    const before = objectById(engine, 'cube_1').world
    engine.execute('group_objects', { ids: ['cube_1', 'cube_2'], id: 'pair', name: 'Pair' })
    const after = objectById(engine, 'cube_1').world
    expect(after.position.x).toBeCloseTo(before.position.x, 3)
    expect(after.position.y).toBeCloseTo(before.position.y, 3)
    expect(after.position.z).toBeCloseTo(before.position.z, 3)
    expect(after.rotation.y).toBeCloseTo(before.rotation.y, 2)
    expect(engine.getScene().objects.cube_1.parentId).toBe('pair')

    const worldBeforeParent = objectById(engine, 'cube_2').world.position
    engine.execute('group_objects', { ids: [], id: 'pivot', name: 'Pivot' })
    engine.execute('set_transform', { id: 'pivot', position: { x: 10, y: 0, z: 0 }, rotation: { x: 0, y: 45, z: 0 } })
    engine.execute('set_parent', { id: 'cube_2', parentId: 'pivot' })
    const worldAfter = objectById(engine, 'cube_2').world.position
    expect(worldAfter.x).toBeCloseTo(worldBeforeParent.x, 3)
    expect(worldAfter.y).toBeCloseTo(worldBeforeParent.y, 3)
    expect(worldAfter.z).toBeCloseTo(worldBeforeParent.z, 3)
    const cycle = engine.execute('set_parent', { id: 'pivot', parentId: 'cube_2' })
    expect(cycle.ok).toBe(false)
  })

  it('translates parented objects in world space', () => {
    const engine = new CommandEngine()
    engine.execute('group_objects', { ids: [], id: 'pivot', name: 'Pivot' })
    engine.execute('set_transform', { id: 'pivot', position: { x: 10, y: 0, z: 0 } })
    engine.execute('create_primitive', {
      type: 'box',
      id: 'cube_1',
      parentId: 'pivot',
      transform: { position: { x: 0, y: 0.5, z: 0 } },
    })
    engine.execute('translate_object', { id: 'cube_1', x: 1, space: 'world' })
    const world = objectById(engine, 'cube_1').world.position
    expect(world.x).toBeCloseTo(11, 4)
    expect(world.y).toBeCloseTo(0.5, 4)
  })

  it('moves along local axes', () => {
    const engine = new CommandEngine()
    engine.execute('create_primitive', {
      type: 'box',
      id: 'cube_1',
      transform: { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 90, z: 0 } },
    })
    engine.execute('translate_object', { id: 'cube_1', x: 2, space: 'local' })
    const world = objectById(engine, 'cube_1').world.position
    expect(world.x).toBeCloseTo(0, 3)
    expect(world.z).toBeCloseTo(-2, 3)
  })

  it('exposes a documented tool schema and an AI api', () => {
    const engine = new CommandEngine()
    const names = engine.getToolsSchema().map((tool) => tool.name)
    for (const required of [
      'create_primitive', 'duplicate_object', 'delete_object', 'select_object', 'set_transform',
      'translate_object', 'rotate_object', 'scale_object', 'set_geometry_params', 'set_material',
      'group_objects', 'rename_object', 'clear_scene', 'export_scene_json', 'import_scene_json',
      'focus_camera', 'place_on_ground', 'stack_on',
    ]) {
      expect(names).toContain(required)
    }
    for (const tool of engine.getToolsSchema()) {
      expect(tool.description.length).toBeGreaterThan(20)
      expect(tool.inputSchema.type).toBe('object')
    }
    const api = createAiApi(engine)
    const created = api.executeCommand('create_primitive', { type: 'cone' })
    expect(created.ok).toBe(true)
    expect(api.getSceneSummary().objectCount).toBe(1)
    expect(api.getProtocol().units.upAxis).toBe('Y')
    expect(api.getHistory()[0].source).toBe('ai')
  })
})

describe('spatial placement', () => {
  it('drops a rotated box onto the ground and stacks another object on it', () => {
    const engine = new CommandEngine()
    engine.execute('create_primitive', {
      type: 'box',
      id: 'cube_1',
      geometry: { width: 1, height: 1, depth: 1 },
      transform: { position: { x: 0, y: 5, z: 0 }, rotation: { x: 0, y: 0, z: 45 } },
    })
    engine.execute('place_on_ground', { id: 'cube_1' })
    const cube = objectById(engine, 'cube_1')
    expect(cube.bounds.min.y).toBeCloseTo(0, 3)
    expect(cube.bounds.size.y).toBeGreaterThan(1.2)

    engine.execute('create_primitive', {
      type: 'sphere',
      id: 'sphere_1',
      geometry: { radius: 0.5 },
      transform: { position: { x: 3, y: 4, z: -2 } },
    })
    engine.execute('stack_on', { id: 'sphere_1', targetId: 'cube_1' })
    const sphere = objectById(engine, 'sphere_1')
    const rested = objectById(engine, 'cube_1')
    expect(sphere.bounds.min.y).toBeCloseTo(rested.bounds.max.y, 3)
    expect(sphere.bounds.center.x).toBeCloseTo(rested.bounds.center.x, 3)
    expect(sphere.bounds.center.z).toBeCloseTo(rested.bounds.center.z, 3)
    expect(engine.getSceneSummary().spatialRelationships.some((line) => line.includes('sphere_1 sits on cube_1'))).toBe(true)
  })

  it('updates bounds when geometry parameters change', () => {
    const engine = new CommandEngine()
    engine.execute('create_primitive', {
      type: 'box',
      id: 'cube_1',
      transform: { position: { x: 0, y: 0, z: 0 } },
    })
    engine.execute('set_geometry_params', { id: 'cube_1', width: 4, height: 2, depth: 1 })
    const bounds = objectById(engine, 'cube_1').bounds
    expect(bounds.size.x).toBeCloseTo(4, 4)
    expect(bounds.size.y).toBeCloseTo(2, 4)
    expect(bounds.size.z).toBeCloseTo(1, 4)
    expect(objectById(engine, 'cube_1').vertexCount).toBe(8)
    expect(objectById(engine, 'cube_1').faceCount).toBe(6)
    expect(objectById(engine, 'cube_1').triangleCount).toBe(12)
  })
})

describe('scene file', () => {
  it('round-trips json and merges without clobbering ids', () => {
    const engine = new CommandEngine()
    engine.execute('create_primitive', {
      type: 'box',
      id: 'cube_1',
      name: 'Crate',
      material: { preset: 'gold' },
      transform: { position: { x: 1, y: 2, z: 3 } },
    })
    engine.execute('select_object', { ids: ['cube_1'] })
    const exported = engine.execute('export_scene_json', {})
    expect(exported.ok).toBe(true)
    const text = (exported.data as { text: string }).text
    const next = new CommandEngine()
    const imported = next.execute('import_scene_json', { json: text })
    expect(imported.ok).toBe(true)
    expect(next.getScene().objects.cube_1.material?.color).toBe(MATERIAL_PRESETS.gold.color)
    expect(next.getScene().objects.cube_1.transform.position).toEqual({ x: 1, y: 2, z: 3 })
    expect(next.getScene().selection).toEqual(['cube_1'])

    const merged = next.execute('import_scene_json', { json: text, mode: 'merge' })
    expect(merged.ok).toBe(true)
    expect(next.getScene().objects.cube_1).toBeTruthy()
    expect(next.getScene().objects.cube_1_2).toBeTruthy()
    const bad = next.execute('import_scene_json', { json: '{ "format": "nope" }' })
    expect(bad.ok).toBe(false)
    expect(next.getScene().objects.cube_1.name).toBe('Crate')
  })
})

describe('natural commands', () => {
  it('builds a table, a circle of pillars, a stack, and a gold material', () => {
    const engine = new CommandEngine()
    const table = interpretInput('create a table', engine.getScene())
    expect(table.ok).toBe(true)
    if (!table.ok) return
    expect(engine.executeBatch(table.commands, { source: 'ai' }).ok).toBe(true)
    expect(engine.getScene().objects.table_top).toBeTruthy()
    expect(Object.values(engine.getScene().objects).filter((obj) => obj.id.startsWith('table_leg'))).toHaveLength(4)
    const top = objectById(engine, 'table_top')
    const leg = objectById(engine, 'table_leg_1')
    expect(top.bounds.min.y).toBeGreaterThan(leg.bounds.max.y - 0.02)

    engine.execute('clear_scene', {})
    const pillars = interpretInput('make a circle of 8 pillars', engine.getScene())
    expect(pillars.ok).toBe(true)
    if (!pillars.ok) return
    expect(engine.executeBatch(pillars.commands, { source: 'ai' }).ok).toBe(true)
    const pillarObjects = engine.getSceneSummary().objects.filter((obj) => obj.id.startsWith('pillar_'))
    expect(pillarObjects).toHaveLength(8)
    for (const pillar of pillarObjects) {
      expect(Math.hypot(pillar.world.position.x, pillar.world.position.z)).toBeCloseTo(2.6, 2)
      expect(pillar.bounds.min.y).toBeCloseTo(0, 2)
    }
    engine.undo()
    expect(Object.keys(engine.getScene().objects)).toHaveLength(0)

    engine.execute('create_primitive', {
      type: 'box',
      id: 'cube_1',
      transform: { position: { x: 0, y: 0.5, z: 0 } },
    })
    const stack = interpretInput('stack a red sphere on top of cube_1', engine.getScene())
    expect(stack.ok).toBe(true)
    if (!stack.ok) return
    expect(engine.executeBatch(stack.commands, { source: 'ai' }).ok).toBe(true)
    const sphere = engine.getSceneSummary().objects.find((obj) => obj.primitive === 'sphere')
    const cube = objectById(engine, 'cube_1')
    expect(sphere).toBeTruthy()
    expect(sphere?.material?.color).toBe(MATERIAL_PRESETS.red.color)
    expect(sphere?.bounds.min.y).toBeCloseTo(cube.bounds.max.y, 2)
    expect(sphere?.bounds.center.x).toBeCloseTo(cube.bounds.center.x, 2)

    engine.execute('select_object', { ids: ['cube_1'] })
    const gold = interpretInput('color selected gold', engine.getScene())
    expect(gold.ok).toBe(true)
    if (!gold.ok) return
    expect(engine.executeBatch(gold.commands, { source: 'ai' }).ok).toBe(true)
    expect(engine.getScene().objects.cube_1.material?.color).toBe(MATERIAL_PRESETS.gold.color)
    expect(engine.getScene().objects.cube_1.material?.metalness).toBe(MATERIAL_PRESETS.gold.metalness)
  })

  it('accepts a json command and reports an unknown target', () => {
    const engine = new CommandEngine()
    const parsed = interpretInput('{"command":"create_primitive","args":{"type":"sphere","id":"orb"}}', engine.getScene())
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(engine.executeBatch(parsed.commands).ok).toBe(true)
    expect(engine.getScene().objects.orb.primitive).toBe('sphere')
    const missing = interpretInput('stack a red sphere on top of cube_1', engine.getScene())
    expect(missing.ok).toBe(false)
  })
})

describe('starter scenes', () => {
  it('loads the robot, cottage, and workshop on the ground', () => {
    for (const name of ['robot', 'cottage', 'workshop']) {
      const engine = new CommandEngine()
      const loaded = engine.execute('load_preset', { name })
      expect(loaded.ok).toBe(true)
      const summary = engine.getSceneSummary()
      expect(summary.objectCount).toBeGreaterThan(5)
      const root = summary.objects.find((obj) => obj.id === (name === 'workshop' ? 'workshop' : name === 'cottage' ? 'cottage' : 'robot'))
      expect(root?.bounds.min.y).toBeCloseTo(0, 2)
      expect(summary.primarySelection).toBeTruthy()
    }
  })
})
