import { describe, expect, it } from 'vitest'
import { previewPoints } from '../src/core/drawPreview.ts'
import { showSolidObjectEdges } from '../src/core/drawVisibility.ts'
import { CommandEngine } from '../src/core/engine.ts'
import { defaultKeymap } from '../src/core/keymap.ts'
import { studioMenus } from '../src/core/menuModel.ts'
import { gridPose, gridPoseAfterDrawExit, shouldRestoreGrid } from '../src/core/studioGrid.ts'
import { resetStroke, strokeClick, strokePointerDown, strokePointerMove, strokeState } from '../src/lib/drawStroke.ts'

describe('live draw preview', () => {
  it('updates the in-progress shape for every tool as the cursor moves', () => {
    resetStroke('line')
    strokeClick({ u: 0, v: 0 }, 'line', false)
    strokePointerMove({ u: 2, v: 0.1 }, 'line')
    const line = previewPoints('line', strokeState().points, strokeState().hover)
    expect(line).toHaveLength(2)
    expect(line[1].u).toBeCloseTo(2)

    resetStroke('freehand')
    strokePointerDown({ u: 0, v: 0 }, 'freehand')
    strokePointerMove({ u: 0.2, v: 0.1 }, 'freehand')
    strokePointerMove({ u: 0.5, v: 0.2 }, 'freehand')
    const freehand = previewPoints('freehand', strokeState().points, strokeState().hover)
    expect(freehand.length).toBeGreaterThanOrEqual(3)
    expect(freehand[freehand.length - 1].u).toBeCloseTo(0.5)

    resetStroke('rectangle')
    strokePointerDown({ u: 0, v: 0 }, 'rectangle')
    strokePointerMove({ u: 1.2, v: 0.4 }, 'rectangle')
    const rectangle = previewPoints('rectangle', strokeState().points, strokeState().hover)
    expect(rectangle).toHaveLength(5)
    expect(rectangle[0]).toEqual(rectangle[4])
    expect(rectangle[2]).toEqual({ u: 1.2, v: 0.4 })

    resetStroke('circle')
    strokeClick({ u: 0, v: 0 }, 'circle', false)
    strokePointerMove({ u: 0.5, v: 0 }, 'circle')
    const circle = previewPoints('circle', strokeState().points, strokeState().hover)
    expect(circle.length).toBeGreaterThan(8)
    expect(circle[0]).toEqual(circle[circle.length - 1])
    const radius = Math.hypot(circle[0].u, circle[0].v)
    expect(radius).toBeCloseTo(0.5, 1)

    resetStroke('polygon')
    strokePointerDown({ u: 0, v: 0 }, 'polygon')
    strokePointerMove({ u: 0, v: 1 }, 'polygon')
    const polygon = previewPoints('polygon', strokeState().points, strokeState().hover)
    expect(polygon).toHaveLength(7)
    expect(polygon[0]).toEqual(polygon[6])

    resetStroke('arc')
    strokeClick({ u: 0, v: 0 }, 'arc', false)
    strokeClick({ u: 1, v: 1 }, 'arc', false)
    strokePointerMove({ u: 2, v: 0 }, 'arc')
    const arc = previewPoints('arc', strokeState().points, strokeState().hover)
    expect(arc.length).toBeGreaterThan(2)
    expect(arc[0].u).toBeCloseTo(0)
    expect(arc[0].v).toBeCloseTo(0)
    expect(arc[arc.length - 1].u).toBeCloseTo(2)
  })
})

describe('ground grid restores after Draw mode', () => {
  it('returns the grid to world Y-up when Draw mode ends', () => {
    const tilted = gridPose('draw', { kind: 'axis', plane: 'XZ', origin: { x: 1, y: 0, z: 2 } })
    expect(tilted.up).toEqual({ x: 0, y: 0, z: 1 })
    expect(tilted.position).toEqual({ x: 1, y: 0, z: 2 })
    expect(shouldRestoreGrid('draw', 'object')).toBe(true)
    expect(shouldRestoreGrid('draw', 'edit')).toBe(true)
    expect(shouldRestoreGrid('object', 'edit')).toBe(false)
    expect(gridPose('object', { kind: 'axis', plane: 'XZ', origin: { x: 1, y: 0, z: 2 } })).toEqual(gridPoseAfterDrawExit())
    expect(gridPoseAfterDrawExit().up).toEqual({ x: 0, y: 1, z: 0 })
    expect(gridPoseAfterDrawExit().position).toEqual({ x: 0, y: 0, z: 0 })
  })
})

describe('menu and solid edges', () => {
  it('wires menu items to commands and disables what cannot run', () => {
    const menus = studioMenus({
      canUndo: false,
      canRedo: true,
      hasSelection: false,
      canExtrude: false,
      viewMode: 'rendered',
      keymap: defaultKeymap(),
    })
    const byId = (menuId: string, itemId: string) => menus.find((menu) => menu.id === menuId)!.items.find((entry) => entry.id === itemId)!
    expect(byId('file', 'new').command).toBe('clear_scene')
    expect(byId('file', 'import').command).toBe('import_scene_json')
    expect(byId('file', 'export-gltf').command).toBe('export_gltf')
    expect(byId('file', 'example-robot').command).toBe('load_preset')
    expect(byId('edit', 'undo').disabled).toBe(true)
    expect(byId('edit', 'redo').disabled).toBe(false)
    expect(byId('edit', 'delete').disabled).toBe(true)
    expect(byId('edit', 'preferences').command).toBe('open_panel')
    expect(byId('view', 'view-rendered').checked).toBe(true)
    expect(byId('view', 'view-solid').args).toEqual({ mode: 'solid' })
    expect(byId('view', 'reset-view').command).toBe('focus_camera')
    expect(menus.find((menu) => menu.id === 'add')!.items.filter((entry) => entry.command === 'create_primitive').length).toBeGreaterThan(0)
    expect(menus.find((menu) => menu.id === 'add')!.items.some((entry) => entry.id === 'add-reference-image')).toBe(true)
    expect(byId('tools', 'tool-extrude').disabled).toBe(true)
    expect(byId('tools', 'tool-extrude').command).toBe('arm_extrude')
    expect(byId('tools', 'tool-fill').command).toBe('fill')
    expect(byId('help', 'shortcuts').args).toEqual({ panel: 'shortcuts' })

    const engine = new CommandEngine()
    engine.execute('set_view_mode', byId('view', 'view-solid').args)
    expect(engine.getView().viewMode).toBe('solid')
    expect(showSolidObjectEdges('object', 'solid')).toBe(true)
    expect(showSolidObjectEdges('object', 'rendered')).toBe(false)
    expect(showSolidObjectEdges('draw', 'solid')).toBe(false)
    expect(engine.execute('arm_extrude').ok).toBe(false)
  })
})
