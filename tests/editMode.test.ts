import { describe, expect, it } from 'vitest'
import { CommandEngine } from '../src/core/engine.ts'
import { markerVisibility, subObjectToolsVisible } from '../src/core/editMode.ts'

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
    expect(subObjectToolsVisible('edit')).toBe(true)
    expect(engine.getToolsSchema().some((tool) => tool.name === 'set_editor_mode')).toBe(true)
  })

  it('returns to Object mode when the mesh is deselected or deleted', () => {
    const engine = new CommandEngine()
    engine.execute('create_primitive', { type: 'pyramid', id: 'pyramid_1' })
    engine.execute('set_editor_mode', { mode: 'edit', id: 'pyramid_1' })
    engine.execute('set_selection_mode', { mode: 'vertex' })
    expect(engine.getView().selectionMode).toBe('vertex')
    expect(engine.getScene().subSelection).toBeNull()

    engine.execute('select_object', { mode: 'clear' })
    expect(engine.getView().editorMode).toBe('object')
    expect(engine.getView().selectionMode).toBe('object')
    expect(subObjectToolsVisible(engine.getView().editorMode)).toBe(false)

    engine.execute('set_editor_mode', { mode: 'edit', id: 'pyramid_1' })
    engine.execute('delete_object', { id: 'pyramid_1' })
    expect(engine.getScene().objects.pyramid_1).toBeUndefined()
    expect(engine.getView().editorMode).toBe('object')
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
})
