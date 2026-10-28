import type { CommandCall, PrimitiveType, Vec3 } from './types.ts'

type MaterialInput = Record<string, unknown>

function part(
  type: PrimitiveType,
  id: string,
  name: string,
  position: Vec3,
  geometry: Record<string, number>,
  material: MaterialInput,
  rotation?: Vec3,
): CommandCall {
  return {
    name: 'create_primitive',
    args: {
      type,
      id,
      name,
      geometry,
      material,
      transform: rotation ? { position, rotation } : { position },
    },
  }
}

function group(ids: string[], id: string, name: string): CommandCall {
  return { name: 'group_objects', args: { ids, id, name } }
}

function ground(id: string): CommandCall {
  return { name: 'place_on_ground', args: { id } }
}

function select(id: string): CommandCall {
  return { name: 'select_object', args: { ids: [id], mode: 'replace' } }
}

const body = { color: '#7ea2ff', roughness: 0.36, metalness: 0.18 }
const dark = { color: '#2a3140', roughness: 0.5, metalness: 0.42 }
const cream = { color: '#f4efe6', roughness: 0.58, metalness: 0.02 }
const amber = { color: '#f0a05a', roughness: 0.32, metalness: 0.35, emissive: '#e39a4a', emissiveIntensity: 0.35 }
const glow = { color: '#9af6de', roughness: 0.28, metalness: 0.08, emissive: '#7dffe1', emissiveIntensity: 0.65 }
const visorMat = { color: '#1a2030', roughness: 0.22, metalness: 0.55 }
const pupil = { color: '#e7fff8', roughness: 0.15, metalness: 0.05, emissive: '#b8fff0', emissiveIntensity: 1.1 }

export function robotPreset(): CommandCall[] {
  const parts: CommandCall[] = [
    part('box', 'foot_l', 'Foot L', { x: -0.28, y: 0.06, z: 0.05 }, { width: 0.36, height: 0.12, depth: 0.52 }, dark),
    part('box', 'foot_r', 'Foot R', { x: 0.28, y: 0.06, z: 0.05 }, { width: 0.36, height: 0.12, depth: 0.52 }, dark),
    part('box', 'leg_l', 'Leg L', { x: -0.28, y: 0.36, z: 0 }, { width: 0.24, height: 0.5, depth: 0.24 }, { ...dark, color: '#343c4d' }),
    part('box', 'leg_r', 'Leg R', { x: 0.28, y: 0.36, z: 0 }, { width: 0.24, height: 0.5, depth: 0.24 }, { ...dark, color: '#343c4d' }),
    part('box', 'hip', 'Hip', { x: 0, y: 0.75, z: 0 }, { width: 0.86, height: 0.28, depth: 0.5 }, dark),
    part('box', 'torso', 'Torso', { x: 0, y: 1.36, z: 0 }, { width: 1.05, height: 0.9, depth: 0.62 }, body),
    part('box', 'chest', 'Chest Core', { x: 0, y: 1.42, z: 0.34 }, { width: 0.42, height: 0.28, depth: 0.05 }, glow),
    part('box', 'head', 'Head', { x: 0, y: 2.14, z: 0 }, { width: 0.72, height: 0.58, depth: 0.64 }, cream),
    part('box', 'visor', 'Visor', { x: 0, y: 2.16, z: 0.34 }, { width: 0.56, height: 0.2, depth: 0.08 }, visorMat),
    part('sphere', 'eye_l', 'Eye L', { x: -0.16, y: 2.17, z: 0.42 }, { radius: 0.055, widthSegments: 18, heightSegments: 12 }, { color: '#10141c', roughness: 0.25, metalness: 0.2 }),
    part('sphere', 'eye_r', 'Eye R', { x: 0.16, y: 2.17, z: 0.42 }, { radius: 0.055, widthSegments: 18, heightSegments: 12 }, { color: '#10141c', roughness: 0.25, metalness: 0.2 }),
    part('sphere', 'pupil_l', 'Pupil L', { x: -0.16, y: 2.17, z: 0.47 }, { radius: 0.022, widthSegments: 12, heightSegments: 8 }, pupil),
    part('sphere', 'pupil_r', 'Pupil R', { x: 0.16, y: 2.17, z: 0.47 }, { radius: 0.022, widthSegments: 12, heightSegments: 8 }, pupil),
    part('cylinder', 'antenna', 'Antenna', { x: 0, y: 2.61, z: 0 }, { radiusTop: 0.02, radiusBottom: 0.02, height: 0.36, radialSegments: 10 }, amber),
    part('sphere', 'bulb', 'Bulb', { x: 0, y: 2.84, z: 0 }, { radius: 0.055, widthSegments: 16, heightSegments: 12 }, amber),
    part('sphere', 'shoulder_l', 'Shoulder L', { x: -0.62, y: 1.58, z: 0 }, { radius: 0.13, widthSegments: 18, heightSegments: 12 }, dark),
    part('sphere', 'shoulder_r', 'Shoulder R', { x: 0.62, y: 1.58, z: 0 }, { radius: 0.13, widthSegments: 18, heightSegments: 12 }, dark),
    part('cylinder', 'arm_l', 'Arm L', { x: -1.02, y: 1.5, z: 0 }, { radiusTop: 0.075, radiusBottom: 0.075, height: 0.56, radialSegments: 14 }, body, { x: 0, y: 0, z: 90 }),
    part('cylinder', 'arm_r', 'Arm R', { x: 1.02, y: 1.5, z: 0 }, { radiusTop: 0.075, radiusBottom: 0.075, height: 0.56, radialSegments: 14 }, body, { x: 0, y: 0, z: 90 }),
    part('sphere', 'hand_l', 'Hand L', { x: -1.38, y: 1.5, z: 0 }, { radius: 0.1, widthSegments: 16, heightSegments: 12 }, cream),
    part('sphere', 'hand_r', 'Hand R', { x: 1.38, y: 1.5, z: 0 }, { radius: 0.1, widthSegments: 16, heightSegments: 12 }, cream),
    part('torus', 'ring', 'Ring', { x: 0, y: 0.2, z: 0 }, { radius: 1.05, tube: 0.045, radialSegments: 10, tubularSegments: 36 }, { ...dark, metalness: 0.7, roughness: 0.28 }, { x: 90, y: 0, z: 0 }),
  ]
  const ids = parts.map((command) => String(command.args?.id))
  return [
    ...parts,
    ground('ring'),
    group(ids, 'robot', 'Robot'),
    ground('robot'),
    select('torso'),
  ]
}

const plaster = { color: '#f3e2c8', roughness: 0.78, metalness: 0.02 }
const timber = { color: '#8d6244', roughness: 0.66, metalness: 0.03 }
const roofColor = { color: '#d4654f', roughness: 0.58, metalness: 0.04 }
const glassGlow = { color: '#c7ecff', roughness: 0.08, metalness: 0.05, opacity: 0.85, emissive: '#9fd8ff', emissiveIntensity: 0.4 }

export function cottagePreset(): CommandCall[] {
  const parts: CommandCall[] = [
    part('box', 'foundation', 'Foundation', { x: 0, y: 0.08, z: 0 }, { width: 2.5, height: 0.16, depth: 2.05 }, { color: '#b7b1a6', roughness: 0.86, metalness: 0.02 }),
    part('box', 'walls', 'Walls', { x: 0, y: 0.82, z: 0 }, { width: 2.15, height: 1.28, depth: 1.72 }, plaster),
    part('cone', 'roof', 'Roof', { x: 0, y: 1.9, z: 0 }, { radius: 1.58, height: 0.95, radialSegments: 4 }, roofColor, { x: 0, y: 45, z: 0 }),
    part('box', 'door', 'Door', { x: 0, y: 0.58, z: 0.9 }, { width: 0.42, height: 0.84, depth: 0.08 }, timber),
    part('sphere', 'knob', 'Knob', { x: 0.12, y: 0.56, z: 0.98 }, { radius: 0.035, widthSegments: 12, heightSegments: 8 }, { preset: 'gold' }),
    part('box', 'window_l', 'Window L', { x: -0.58, y: 0.98, z: 0.9 }, { width: 0.36, height: 0.36, depth: 0.06 }, glassGlow),
    part('box', 'window_r', 'Window R', { x: 0.58, y: 0.98, z: 0.9 }, { width: 0.36, height: 0.36, depth: 0.06 }, glassGlow),
    part('box', 'chimney', 'Chimney', { x: 0.62, y: 2.15, z: -0.2 }, { width: 0.28, height: 0.7, depth: 0.28 }, { color: '#8d7568', roughness: 0.8, metalness: 0.02 }),
    part('sphere', 'bush_l', 'Bush', { x: -1.55, y: 0.28, z: 0.45 }, { radius: 0.28, widthSegments: 18, heightSegments: 12 }, { color: '#3f8f62', roughness: 0.8, metalness: 0 }),
    part('sphere', 'bush_r', 'Shrub', { x: 1.5, y: 0.2, z: 0.55 }, { radius: 0.2, widthSegments: 16, heightSegments: 10 }, { color: '#2f7a52', roughness: 0.82, metalness: 0 }),
  ]
  const ids = parts.map((command) => String(command.args?.id))
  return [...parts, group(ids, 'cottage', 'Cottage'), ground('cottage'), select('walls')]
}

const wood = { preset: 'wood' }
const screen = { color: '#9fd7ff', roughness: 0.18, metalness: 0.05, emissive: '#7ec8ff', emissiveIntensity: 0.45 }
const shade = { color: '#f2b15a', roughness: 0.4, metalness: 0.08, emissive: '#e7a24a', emissiveIntensity: 0.25 }

export function workshopPreset(): CommandCall[] {
  const leg = (id: string, name: string, x: number, z: number): CommandCall =>
    part('cylinder', id, name, { x, y: 0.37, z }, { radiusTop: 0.045, radiusBottom: 0.05, height: 0.74, radialSegments: 12 }, { color: '#3a2e28', roughness: 0.55, metalness: 0.25 })
  const parts: CommandCall[] = [
    part('box', 'desk_top', 'Desktop', { x: 0, y: 0.78, z: 0 }, { width: 1.8, height: 0.08, depth: 0.8 }, wood),
    leg('leg_fl', 'Leg FL', -0.78, 0.32),
    leg('leg_fr', 'Leg FR', 0.78, 0.32),
    leg('leg_bl', 'Leg BL', -0.78, -0.32),
    leg('leg_br', 'Leg BR', 0.78, -0.32),
    part('box', 'monitor', 'Monitor', { x: 0, y: 1.12, z: -0.22 }, { width: 0.74, height: 0.46, depth: 0.045 }, { color: '#1c212b', roughness: 0.4, metalness: 0.35 }),
    part('box', 'screen', 'Screen', { x: 0, y: 1.12, z: -0.19 }, { width: 0.64, height: 0.36, depth: 0.012 }, screen),
    part('cylinder', 'stand', 'Stand', { x: 0, y: 0.91, z: -0.22 }, { radiusTop: 0.035, radiusBottom: 0.045, height: 0.16, radialSegments: 12 }, { color: '#2a3038', roughness: 0.35, metalness: 0.6 }),
    part('cylinder', 'mug', 'Mug', { x: 0.58, y: 0.88, z: 0.16 }, { radiusTop: 0.055, radiusBottom: 0.05, height: 0.1, radialSegments: 16 }, { color: '#f7f4ef', roughness: 0.28, metalness: 0.05 }),
    part('torus', 'handle', 'Handle', { x: 0.66, y: 0.89, z: 0.16 }, { radius: 0.04, tube: 0.012, radialSegments: 8, tubularSegments: 16 }, { color: '#f7f4ef', roughness: 0.28, metalness: 0.05 }, { x: 0, y: 90, z: 0 }),
    part('cylinder', 'lamp_base', 'Lamp Base', { x: -0.58, y: 0.84, z: 0.12 }, { radiusTop: 0.12, radiusBottom: 0.12, height: 0.04, radialSegments: 20 }, { color: '#2c3138', roughness: 0.4, metalness: 0.55 }),
    part('cylinder', 'lamp_stem', 'Lamp Stem', { x: -0.58, y: 1.06, z: 0.12 }, { radiusTop: 0.018, radiusBottom: 0.018, height: 0.4, radialSegments: 10 }, { color: '#d9dde3', roughness: 0.25, metalness: 0.85 }),
    part('cone', 'lamp_shade', 'Lamp Shade', { x: -0.58, y: 1.32, z: 0.12 }, { radius: 0.16, height: 0.16, radialSegments: 24 }, shade),
  ]
  const ids = parts.map((command) => String(command.args?.id))
  return [...parts, group(ids, 'workshop', 'Workshop'), ground('workshop'), select('desk_top')]
}

const PRESETS = {
  robot: { label: 'Robot', build: robotPreset },
  cottage: { label: 'Cottage', build: cottagePreset },
  house: { label: 'Cottage', build: cottagePreset },
  workshop: { label: 'Workshop', build: workshopPreset },
  desk: { label: 'Workshop', build: workshopPreset },
} as const

export type PresetName = keyof typeof PRESETS

export const PRESET_NAMES = ['robot', 'cottage', 'workshop'] as const

export function presetCommands(name: string): { label: string; commands: CommandCall[] } {
  const preset = PRESETS[name as PresetName]
  if (!preset) {
    throw new Error(`Unknown preset "${name}". Choose robot, cottage, or workshop.`)
  }
  return { label: preset.label, commands: preset.build() }
}
