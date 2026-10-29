import { describe, expect, it } from 'vitest'
import { CommandEngine } from '../src/core/engine.ts'
import { markerVisibility, subObjectToolsVisible } from '../src/core/editMode.ts'
import { selectionModeForKey } from '../src/core/shortcuts.ts'
import { ERROR_TOAST_MS, activeCommandError, errorToastVisible } from '../src/lib/errorToast.ts'
import { arrowPointsOutward, mirrorArrowEnd } from '../src/lib/gizmoArrows.ts'

describe('editor mode', () => {
  it('refuses Edit mode until a mesh is selected', () => {
    const engine = new CommandEngine()
    const refused = engine.execute('set_editor_mode', { mode: 'edit' })
    expect(refused.ok).toBe(false)
    expect(refused.error).toMatch(/Select an object before entering Edit mode/)
    expect(engine.getView().editorMode).toBe('object')
    expect(subObjectToolsVisible(engine.getView().editorMode)).toBe(false)

    engine.execute('create_primitive', { type: 'box', id: 'cube_1' })
    const entered = engine.execute('set_editor_mode', { mode: 'edit' })
    expect(entered.ok).toBe(true)
    expect(engine.getView().editorMode).toBe('edit')
    expect(engine.getView().selectionMode).toBe('auto')
    expect(engine.getSceneSummary().editorMode).toBe('edit')
    expect(engine.getSceneSummary().editTargetId).toBe('cube_1')
    expect(subObjectToolsVisible('edit')).toBe(true)
    expect(engine.getToolsSchema().some((tool) => tool.name === 'set_editor_mode')).toBe(true)
  })

  it('stays in Edit mode when the selection is cleared and leaves when the target is deleted', () => {
    const engine = new CommandEngine()
    engine.execute('create_primitive', { type: 'pyramid', id: 'pyramid_1' })
    engine.execute('create_primitive', { type: 'box', id: 'cube_1' })
    engine.execute('set_editor_mode', { mode: 'edit', id: 'pyramid_1' })
    engine.execute('set_selection_mode', { mode: 'vertex' })
    engine.execute('select_sub_element', { id: 'pyramid_1', kind: 'vertex', index: 0 })
    engine.execute('select_sub_element', { clear: true })
    expect(engine.getView().editorMode).toBe('edit')
    expect(engine.getView().editTargetId).toBe('pyramid_1')

    engine.execute('select_object', { mode: 'clear' })
    expect(engine.getScene().selection).toEqual([])
    expect(engine.getScene().subSelection).toBeNull()
    expect(engine.getView().editorMode).toBe('edit')
    expect(engine.getView().selectionMode).toBe('vertex')
    expect(engine.getView().editTargetId).toBe('pyramid_1')
    expect(markerVisibility(engine.getView().editorMode, engine.getView().selectionMode).vertices).toBe(true)

    const switched = engine.execute('select_object', { id: 'cube_1' })
    expect(switched.ok).toBe(false)
    expect(switched.error).toMatch(/Exit Edit mode before selecting a different object/)
    expect(engine.getView().editorMode).toBe('edit')
    expect(engine.getView().editTargetId).toBe('pyramid_1')

    engine.execute('delete_object', { id: 'pyramid_1' })
    expect(engine.getView().editorMode).toBe('object')
    expect(engine.getView().editTargetId).toBeNull()
    engine.undo()
    expect(engine.getScene().objects.pyramid_1).toBeTruthy()
    expect(engine.getView().editorMode).toBe('object')
  })

  it('shows vertex and edge markers without a sub-element selection', () => {
    expect(markerVisibility('edit', 'vertex')).toEqual({ vertices: true, edges: false })
    expect(markerVisibility('edit', 'edge')).toEqual({ vertices: false, edges: true })
    expect(markerVisibility('edit', 'auto')).toEqual({ vertices: true, edges: true })
    expect(markerVisibility('edit', 'face')).toEqual({ vertices: false, edges: true })
    expect(markerVisibility('object', 'vertex')).toEqual({ vertices: false, edges: false })
    const engine = new CommandEngine()
    engine.execute('create_primitive', { type: 'box', id: 'cube_1' })
    engine.execute('set_editor_mode', { mode: 'edit' })
    engine.execute('set_selection_mode', { mode: 'vertex' })
    expect(engine.getScene().subSelection).toBeNull()
    expect(markerVisibility(engine.getView().editorMode, engine.getView().selectionMode).vertices).toBe(true)
  })

  it('maps edit filters to keys 1 through 4 and clears a stale error after a successful command', () => {
    expect(selectionModeForKey('1')).toBe('auto')
    expect(selectionModeForKey('4')).toBe('face')
    expect(selectionModeForKey('5')).toBeNull()
    const engine = new CommandEngine()
    const refused = engine.execute('set_editor_mode', { mode: 'edit' })
    expect(refused.ok).toBe(false)
    expect(activeCommandError(engine.getSnapshot().log)?.error).toMatch(/Select an object/)
    engine.execute('create_primitive', { type: 'box', id: 'cube_1' })
    expect(activeCommandError(engine.getSnapshot().log)).toBeNull()
    expect(errorToastVisible(ERROR_TOAST_MS - 1, false)).toBe(true)
    expect(errorToastVisible(ERROR_TOAST_MS, false)).toBe(false)
    expect(errorToastVisible(100, true)).toBe(false)
  })

  it('keeps a flipped translate arrow pointing outward', () => {
    expect(arrowPointsOutward(1.1, 0.9)).toBe(true)
    expect(arrowPointsOutward(-0.9, -1.1)).toBe(false)
    const flipped = mirrorArrowEnd(-0.9, -1.1)
    expect(arrowPointsOutward(flipped.tip, flipped.base)).toBe(true)
    expect(Math.sign(flipped.tip)).toBe(-1)
    expect(Math.abs(flipped.tip)).toBeGreaterThan(Math.abs(flipped.base))
  })
})
