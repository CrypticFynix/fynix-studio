import { formatChord, type ActionId, type Keymap } from './keymap.ts'
import type { ViewMode } from './types.ts'

export type MenuItem = {
  id: string
  label: string
  command: string
  args?: Record<string, unknown>
  shortcut: string | null
  disabled: boolean
  checked?: boolean
}

export type MenuSection = {
  id: string
  label: string
  items: MenuItem[]
}

export type MenuContext = {
  canUndo: boolean
  canRedo: boolean
  hasSelection: boolean
  canExtrude: boolean
  viewMode: ViewMode
  showEditHighlights?: boolean
  keymap: Keymap
}

const shortcut = (keymap: Keymap, action: ActionId | null) => (action ? formatChord(keymap[action]) : null)

function item(
  id: string,
  label: string,
  command: string,
  shortcutText: string | null,
  disabled = false,
  args?: Record<string, unknown>,
  checked = false,
): MenuItem {
  return { id, label, command, args, shortcut: shortcutText, disabled, checked }
}

export function studioMenus(ctx: MenuContext): MenuSection[] {
  const keys = ctx.keymap
  return [
    {
      id: 'file',
      label: 'File',
      items: [
        item('new', 'New', 'clear_scene', null),
        item('import', 'Open…', 'import_scene_json', null),
        item('save', 'Save', 'export_scene_json', null),
        item('save-as', 'Save As…', 'export_scene_json', null),
        item('export-json', 'Save Scene JSON', 'export_scene_json', null),
        item('export-gltf', 'Export glTF', 'export_gltf', null),
        item('export-obj', 'Export OBJ', 'export_obj', null),
        item('export-stl', 'Export STL', 'export_stl', null),
        item('export-fbx', 'Export FBX', 'export_scene_fbx', null),
        item('example-robot', 'Example: Robot', 'load_preset', null, false, { name: 'robot' }),
        item('example-cottage', 'Example: Cottage', 'load_preset', null, false, { name: 'cottage' }),
        item('example-workshop', 'Example: Workshop', 'load_preset', null, false, { name: 'workshop' }),
      ],
    },
    {
      id: 'edit',
      label: 'Edit',
      items: [
        item('undo', 'Undo', 'undo', shortcut(keys, 'undo'), !ctx.canUndo),
        item('redo', 'Redo', 'redo', shortcut(keys, 'redo'), !ctx.canRedo),
        item('duplicate', 'Duplicate', 'duplicate_object', shortcut(keys, 'duplicate'), !ctx.hasSelection),
        item('delete', 'Delete', 'delete_object', shortcut(keys, 'delete'), !ctx.hasSelection),
        item('select-all', 'Select All', 'select_object', shortcut(keys, 'selectAll'), false, { target: 'all' }),
        item('preferences', 'Preferences', 'open_panel', shortcut(keys, 'preferences'), false, { panel: 'preferences' }),
      ],
    },
    {
      id: 'view',
      label: 'View',
      items: [
        item('view-wireframe', 'Wireframe', 'set_view_mode', shortcut(keys, 'viewMode'), false, { mode: 'wireframe' }, ctx.viewMode === 'wireframe'),
        item('view-solid', 'Solid', 'set_view_mode', null, false, { mode: 'solid' }, ctx.viewMode === 'solid'),
        item('view-rendered', 'Rendered', 'set_view_mode', null, false, { mode: 'rendered' }, ctx.viewMode === 'rendered'),
        item('view-edits', 'Edits', 'set_edit_highlights', null, false, undefined, Boolean(ctx.showEditHighlights)),
        item('frame', 'Frame Selection', 'focus_camera', shortcut(keys, 'frameSelection'), !ctx.hasSelection, { target: 'selection' }),
        item('reset-view', 'Reset View', 'focus_camera', null, false, { preset: 'perspective' }),
        item('go-origin', 'Go to Origin', 'focus_camera', null, false, { target: 'origin' }),
        item('view-top', 'Top', 'focus_camera', null, false, { preset: 'top' }),
        item('view-front', 'Front', 'focus_camera', null, false, { preset: 'front' }),
        item('view-right', 'Right', 'focus_camera', null, false, { preset: 'right' }),
      ],
    },
    {
      id: 'add',
      label: 'Add',
      items: [
        item('add-box', 'Box', 'create_primitive', null, false, { type: 'box' }),
        item('add-sphere', 'Sphere', 'create_primitive', null, false, { type: 'sphere' }),
        item('add-cylinder', 'Cylinder', 'create_primitive', null, false, { type: 'cylinder' }),
        item('add-cone', 'Cone', 'create_primitive', null, false, { type: 'cone' }),
        item('add-pyramid', 'Pyramid', 'create_primitive', null, false, { type: 'pyramid' }),
        item('add-torus', 'Torus', 'create_primitive', null, false, { type: 'torus' }),
        item('add-plane', 'Plane', 'create_primitive', null, false, { type: 'plane' }),
      ],
    },
    {
      id: 'tools',
      label: 'Tools',
      items: [
        item('tool-move', 'Move', 'set_transform_mode', shortcut(keys, 'translate'), false, { mode: 'translate' }),
        item('tool-rotate', 'Rotate', 'set_transform_mode', shortcut(keys, 'rotate'), false, { mode: 'rotate' }),
        item('tool-scale', 'Scale', 'begin_scale', shortcut(keys, 'scale')),
        item('tool-constraint', 'Constraint', 'begin_constraint', shortcut(keys, 'constrain')),
        item('tool-draw', 'Draw', 'set_editor_mode', shortcut(keys, 'drawMode'), false, { mode: 'draw' }),
        item('tool-extrude', 'Extrude', 'arm_extrude', shortcut(keys, 'extrude'), !ctx.canExtrude),
        item('tool-fill', 'Fill', 'fill', shortcut(keys, 'fill')),
        item('tool-bevel', 'Bevel', 'begin_model_tool', shortcut(keys, 'bevel'), false, { tool: 'bevel' }),
        item('tool-chamfer', 'Chamfer', 'begin_model_tool', shortcut(keys, 'chamfer'), false, { tool: 'chamfer' }),
        item('tool-loop', 'Loop Cut', 'begin_model_tool', shortcut(keys, 'loopCut'), false, { tool: 'loopCut' }),
        item('tool-inset', 'Inset', 'begin_model_tool', shortcut(keys, 'inset'), false, { tool: 'inset' }),
        item('tool-knife', 'Knife', 'begin_model_tool', shortcut(keys, 'knife'), false, { tool: 'knife' }),
        item('tool-subdivide', 'Subdivide', 'subdivide', shortcut(keys, 'subdivide')),
        item('tool-merge', 'Merge', 'merge_vertices', shortcut(keys, 'merge'), false, { mode: 'center' }),
        item('tool-dissolve', 'Dissolve', 'dissolve', shortcut(keys, 'dissolve')),
        item('tool-bridge', 'Bridge', 'bridge', shortcut(keys, 'bridge')),
        item('tool-flip', 'Flip Normals', 'flip_normals', shortcut(keys, 'flipNormals')),
        item('tool-box-select', 'Box Select', 'set_select_tool', null, false, { tool: 'box' }),
        item('tool-loop-select', 'Loop Select', 'set_select_tool', null, false, { tool: 'loop' }),
        item('tool-revolve', 'Revolve', 'begin_revolve', shortcut(keys, 'revolve')),
      ],
    },
    {
      id: 'help',
      label: 'Help',
      items: [
        item('shortcuts', 'Keyboard Shortcuts', 'open_panel', shortcut(keys, 'showShortcuts'), false, { panel: 'shortcuts' }),
        item('check-updates', 'Check for Updates…', 'check_for_updates', null),
        item('about', 'About', 'open_panel', null, false, { panel: 'about' }),
      ],
    },
  ]
}
