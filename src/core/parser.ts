import { CommandError, fail } from './errors.ts'
import { resolveObject, takeAutoId } from './ids.ts'
import { MATERIAL_PRESETS, PRESET_NAMES } from './materials.ts'
import type { CommandCall, PrimitiveType, SceneState, Vec3 } from './types.ts'

export type Interpretation =
  | { ok: true; commands: CommandCall[]; label: string }
  | { ok: false; error: string }

const HELP = 'Try “create a table”, “make a circle of 8 pillars”, “stack a red sphere on top of cube_1”, “color selected gold”, or paste {"command":"create_primitive","args":{"type":"box"}}.'

const COLOR = 'red|blue|green|gold|white|black|orange|purple|teal|copper|chrome|wood|glass|clay|rubber|plastic'
const KIND = 'box|cube|sphere|ball|cylinder|cone|pyramid|torus|donut|plane'

const KIND_MAP: Record<string, PrimitiveType> = {
  box: 'box',
  cube: 'box',
  sphere: 'sphere',
  ball: 'sphere',
  cylinder: 'cylinder',
  cone: 'cone',
  pyramid: 'pyramid',
  torus: 'torus',
  donut: 'torus',
  plane: 'plane',
}

export function interpretInput(input: string, scene: SceneState): Interpretation {
  const text = input.trim()
  if (!text) return { ok: false, error: `Write a phrase or a command. ${HELP}` }
  try {
    return tryJson(text) ?? tryScript(text) ?? parseNatural(text, scene)
  } catch (error) {
    if (error instanceof CommandError) return { ok: false, error: error.message }
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}

function tryJson(text: string): Interpretation | null {
  const trimmed = text.trim()
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return null
  let value: unknown
  try {
    value = JSON.parse(trimmed)
  } catch {
    return { ok: false, error: 'That JSON could not be parsed.' }
  }
  const commands = Array.isArray(value) ? value.map((entry) => commandFrom(entry)) : [commandFrom(value)]
  return { ok: true, commands, label: commands.length === 1 ? commands[0].name : `${commands.length} commands` }
}

function tryScript(text: string): Interpretation | null {
  if (!text.includes('\n') && !/^[a-z][a-z0-9_]*\s+\{/.test(text.trim())) return null
  const lines = text.split('\n').map((line) => line.trim()).filter((line) => line && !line.startsWith('#'))
  if (lines.length === 0) return null
  const commands: CommandCall[] = []
  for (const line of lines) {
    const match = /^([a-z][a-z0-9_]*)\s+(\{[\s\S]*\})$/.exec(line)
    if (!match) {
      if (text.includes('\n')) fail(`Could not read the script line “${line}”. Use command_name {"arg":1}.`)
      return null
    }
    let args: unknown
    try {
      args = JSON.parse(match[2])
    } catch {
      fail(`The JSON arguments on “${match[1]}” could not be parsed.`)
    }
    if (!args || typeof args !== 'object' || Array.isArray(args)) fail('Script arguments must be a JSON object.')
    commands.push({ name: match[1], args: args as Record<string, unknown> })
  }
  return { ok: true, commands, label: 'Script' }
}

function parseNatural(text: string, scene: SceneState): Interpretation {
  const phrase = text.replace(/[.!?]+$/g, '').replace(/\s+/g, ' ').trim()
  const lower = phrase.toLowerCase()
  const reserved = new Set(Object.keys(scene.objects))

  if (/^(?:please\s+)?(?:make|create|add|build)\s+(?:a\s+)?table$/.test(lower)) {
    return ok(createTable(reserved), 'Create a table')
  }

  const pillars = /^(?:please\s+)?(?:make|create|add|build)\s+(?:a\s+)?circle\s+of\s+(\d+)\s+pillars?(?:\s+(?:with\s+)?radius\s+([\d.]+))?$/.exec(lower)
  if (pillars) {
    const count = Number(pillars[1])
    const radius = pillars[2] ? Number(pillars[2]) : 2.6
    if (!Number.isFinite(radius) || radius <= 0) fail('Radius must be a positive number.')
    return ok(circleOfPillars(reserved, count, radius), `Circle of ${count} pillars`)
  }

  const stack = new RegExp(`^(?:please\\s+)?stack\\s+(?:a|an)\\s+(?:(${COLOR})\\s+)?(${KIND})\\s+on(?:\\s+top\\s+of)?\\s+(?:the\\s+)?([a-z0-9_]+)$`).exec(lower)
  if (stack) {
    const color = stack[1]
    const kind = KIND_MAP[stack[2]]
    const target = resolveObject(scene, stack[3])
    const id = takeAutoId(reserved, kind === 'box' ? 'cube' : kind)
    return ok([
      {
        name: 'create_primitive',
        args: {
          type: kind,
          id,
          name: color ? `${capitalize(color)} ${capitalize(kind)}` : capitalize(kind),
          ...(color ? { material: { preset: color } } : {}),
        },
      },
      { name: 'stack_on', args: { id, targetId: target.id, alignCenters: true } },
    ], `Stack ${id} on ${target.id}`)
  }

  const paintSelected = new RegExp(`^(?:please\\s+)?(?:color|colour|paint)\\s+(?:the\\s+)?selected(?:\\s+objects?)?\\s+(?:to\\s+)?(${COLOR})$`).exec(lower)
  if (paintSelected) return ok(paint(scene, 'selected', paintSelected[1]), `Color selected ${paintSelected[1]}`)

  const makeIt = new RegExp(`^make\\s+(?:it|them|selected)\\s+(${COLOR})$`).exec(lower)
  if (makeIt) return ok(paint(scene, 'selected', makeIt[1]), `Color selected ${makeIt[1]}`)

  const paintOne = new RegExp(`^(?:please\\s+)?(?:color|colour|paint)\\s+(?:the\\s+)?([a-z0-9_]+)\\s+(?:to\\s+)?(${COLOR})$`).exec(lower)
  if (paintOne) return ok(paint(scene, paintOne[1], paintOne[2]), `Color ${paintOne[1]}`)

  const created = new RegExp(`^(?:please\\s+)?(?:make|create|add|spawn)\\s+(?:a|an)\\s+(?:(${COLOR})\\s+)?(${KIND})(?:\\s+(?:named|called)\\s+([a-z0-9_]+))?$`).exec(lower)
  if (created) {
    const color = created[1]
    const kind = KIND_MAP[created[2]]
    const named = created[3]
    const args: Record<string, unknown> = { type: kind }
    if (named) {
      args.id = named
      args.name = capitalize(named.replace(/_/g, ' '))
    }
    if (color) args.material = { preset: color }
    return ok([{ name: 'create_primitive', args }], `Create ${named ?? kind}`)
  }

  if (/^(?:please\s+)?delete(?:\s+the)?\s+selected$/.test(lower)) {
    if (scene.selection.length === 0) fail('Nothing is selected.')
    return ok([{ name: 'delete_object', args: {} }], 'Delete selected')
  }
  const deleteOne = /^(?:please\s+)?delete(?:\s+the)?\s+([a-z0-9_]+)$/.exec(lower)
  if (deleteOne && deleteOne[1] !== 'selected') {
    const obj = resolveObject(scene, deleteOne[1])
    return ok([{ name: 'delete_object', args: { id: obj.id } }], `Delete ${obj.name}`)
  }

  if (/^(?:please\s+)?duplicate(?:\s+the)?\s+selected$/.test(lower)) {
    if (scene.selection.length === 0) fail('Nothing is selected.')
    return ok([{ name: 'duplicate_object', args: {} }], 'Duplicate selected')
  }

  const ground = /^(?:please\s+)?place(?:\s+the)?\s+([a-z0-9_]+)\s+on(?:\s+the)?\s+ground$/.exec(lower)
  if (ground) {
    if (ground[1] === 'selected') {
      if (scene.selection.length === 0) fail('Nothing is selected.')
      return ok([{ name: 'place_on_ground', args: {} }], 'Place on ground')
    }
    const obj = resolveObject(scene, ground[1])
    return ok([{ name: 'place_on_ground', args: { id: obj.id } }], `Place ${obj.name} on the ground`)
  }

  if (/^(?:please\s+)?group(?:\s+the)?\s+selected$/.test(lower)) {
    if (scene.selection.length === 0) fail('Nothing is selected.')
    return ok([{ name: 'group_objects', args: { ids: [...scene.selection] } }], 'Group selected')
  }

  if (/^(?:please\s+)?focus(?:\s+on)?(?:\s+the)?\s+selected$/.test(lower)) {
    return ok([{ name: 'focus_camera', args: { target: 'selection' } }], 'Focus selected')
  }

  if (/^(?:please\s+)?clear(?:\s+the)?\s+scene$/.test(lower)) {
    return ok([{ name: 'clear_scene', args: {} }], 'Clear scene')
  }

  const move = /^(?:please\s+)?move(?:\s+the)?\s+([a-z0-9_]+)\s+(up|down|left|right|forward|back|backward)\s+(?:by\s+)?(-?[\d.]+)$/.exec(lower)
  if (move) {
    const amount = Number(move[3])
    if (!Number.isFinite(amount)) fail('Move distance must be a number.')
    const direction = directionVector(move[2], amount)
    const ids = idsFor(scene, move[1])
    return ok([{ name: 'translate_object', args: { ids, ...direction, space: 'world' } }], 'Move')
  }

  const rotate = /^(?:please\s+)?rotate(?:\s+the)?\s+([a-z0-9_]+)\s+(?:by\s+)?(-?[\d.]+)\s*(?:deg|degrees)?(?:\s+on\s+([xyz]))?$/.exec(lower)
  if (rotate) {
    const amount = Number(rotate[2])
    const axis = rotate[3] ?? 'y'
    const ids = idsFor(scene, rotate[1])
    return ok([{ name: 'rotate_object', args: { ids, [axis]: amount, space: 'local' } }], 'Rotate')
  }

  const shown = /^(hide|show)(?:\s+the)?\s+([a-z0-9_]+)$/.exec(lower)
  if (shown) {
    const ids = idsFor(scene, shown[2])
    return ok([{ name: 'set_visibility', args: { ids, visible: shown[1] === 'show' } }], shown[1] === 'show' ? 'Show' : 'Hide')
  }

  return { ok: false, error: `I couldn't parse that locally. ${HELP}` }
}

function ok(commands: CommandCall[], label: string): Interpretation {
  return { ok: true, commands, label }
}

function commandFrom(value: unknown): CommandCall {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('Each command must be an object with command and args.')
  const record = value as Record<string, unknown>
  const name = record.command ?? record.name
  if (typeof name !== 'string' || !name.trim()) fail('JSON commands need a "command" or "name" field.')
  if (record.args == null) return { name, args: {} }
  if (typeof record.args !== 'object' || Array.isArray(record.args)) fail('Command args must be an object.')
  return { name, args: record.args as Record<string, unknown> }
}

function createTable(reserved: Set<string>): CommandCall[] {
  const top = claim(reserved, 'table_top')
  const legH = 0.72
  const topH = 0.08
  const width = 1.6
  const depth = 0.9
  const commands: CommandCall[] = [
    {
      name: 'create_primitive',
      args: {
        type: 'box',
        id: top,
        name: 'Table Top',
        geometry: { width, height: topH, depth },
        transform: { position: { x: 0, y: legH + topH / 2, z: 0 } },
        material: { preset: 'wood' },
      },
    },
  ]
  const corners: Array<[number, number]> = [
    [-width / 2 + 0.12, -depth / 2 + 0.12],
    [width / 2 - 0.12, -depth / 2 + 0.12],
    [-width / 2 + 0.12, depth / 2 - 0.12],
    [width / 2 - 0.12, depth / 2 - 0.12],
  ]
  corners.forEach(([x, z], index) => {
    const id = claim(reserved, `table_leg_${index + 1}`)
    commands.push({
      name: 'create_primitive',
      args: {
        type: 'cylinder',
        id,
        name: `Table Leg ${index + 1}`,
        geometry: { radiusTop: 0.045, radiusBottom: 0.045, height: legH, radialSegments: 12 },
        transform: { position: { x, y: legH / 2, z } },
        material: { color: '#6b4a32', roughness: 0.55, metalness: 0.08 },
      },
    })
  })
  return commands
}

function circleOfPillars(reserved: Set<string>, count: number, radius: number): CommandCall[] {
  if (!Number.isInteger(count) || count < 1 || count > 64) fail('Pillar count must be a whole number from 1 to 64.')
  const height = 2.2
  const commands: CommandCall[] = []
  for (let index = 0; index < count; index += 1) {
    const angle = (index / count) * Math.PI * 2
    const id = claim(reserved, `pillar_${index + 1}`)
    commands.push({
      name: 'create_primitive',
      args: {
        type: 'cylinder',
        id,
        name: `Pillar ${index + 1}`,
        geometry: { radiusTop: 0.16, radiusBottom: 0.2, height, radialSegments: 16 },
        transform: { position: { x: Math.cos(angle) * radius, y: height / 2, z: Math.sin(angle) * radius } },
        material: { color: '#d9d3c5', roughness: 0.82, metalness: 0.02 },
      },
    })
  }
  return commands
}

function paint(scene: SceneState, token: string, color: string): CommandCall[] {
  if (!MATERIAL_PRESETS[color]) fail(`Unknown color “${color}”. Colors: ${PRESET_NAMES.join(', ')}.`)
  const ids = idsFor(scene, token)
  return [{ name: 'set_material', args: { ids, preset: color } }]
}

function idsFor(scene: SceneState, token: string): string[] {
  if (token === 'selected') {
    if (scene.selection.length === 0) fail('Nothing is selected.')
    return [...scene.selection]
  }
  return [resolveObject(scene, token).id]
}

function directionVector(name: string, amount: number): Vec3 {
  const sign = amount
  switch (name) {
    case 'up': return { x: 0, y: sign, z: 0 }
    case 'down': return { x: 0, y: -Math.abs(sign), z: 0 }
    case 'left': return { x: -Math.abs(sign), y: 0, z: 0 }
    case 'right': return { x: Math.abs(sign), y: 0, z: 0 }
    case 'forward': return { x: 0, y: 0, z: -Math.abs(sign) }
    default: return { x: 0, y: 0, z: Math.abs(sign) }
  }
}

function claim(reserved: Set<string>, base: string): string {
  if (!reserved.has(base)) {
    reserved.add(base)
    return base
  }
  let n = 2
  while (reserved.has(`${base}_${n}`)) n += 1
  const id = `${base}_${n}`
  reserved.add(id)
  return id
}

function capitalize(value: string) {
  return value.charAt(0).toUpperCase() + value.slice(1)
}
