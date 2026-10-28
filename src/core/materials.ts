import { fail } from './errors.ts'
import type { MaterialProps } from './types.ts'

export const MATERIAL_PRESETS: Record<string, MaterialProps> = {
  clay: { color: '#d7d0c4', roughness: 0.74, metalness: 0.04, opacity: 1, wireframe: false, emissive: '#000000', emissiveIntensity: 0 },
  white: { color: '#f4f6f8', roughness: 0.42, metalness: 0.02, opacity: 1, wireframe: false, emissive: '#000000', emissiveIntensity: 0 },
  black: { color: '#1a1e27', roughness: 0.55, metalness: 0.2, opacity: 1, wireframe: false, emissive: '#000000', emissiveIntensity: 0 },
  red: { color: '#e24b4b', roughness: 0.42, metalness: 0.06, opacity: 1, wireframe: false, emissive: '#2a0808', emissiveIntensity: 0.08 },
  blue: { color: '#6f9bff', roughness: 0.38, metalness: 0.12, opacity: 1, wireframe: false, emissive: '#0c1830', emissiveIntensity: 0.06 },
  green: { color: '#3faf78', roughness: 0.46, metalness: 0.04, opacity: 1, wireframe: false, emissive: '#062014', emissiveIntensity: 0.05 },
  orange: { color: '#f09a4a', roughness: 0.4, metalness: 0.08, opacity: 1, wireframe: false, emissive: '#2a1404', emissiveIntensity: 0.06 },
  purple: { color: '#8b78e6', roughness: 0.4, metalness: 0.1, opacity: 1, wireframe: false, emissive: '#140c28', emissiveIntensity: 0.08 },
  teal: { color: '#63d2c8', roughness: 0.36, metalness: 0.12, opacity: 1, wireframe: false, emissive: '#042220', emissiveIntensity: 0.08 },
  gold: { color: '#e0b44c', roughness: 0.25, metalness: 0.92, opacity: 1, wireframe: false, emissive: '#3a2a08', emissiveIntensity: 0.12 },
  copper: { color: '#c47a4a', roughness: 0.32, metalness: 0.9, opacity: 1, wireframe: false, emissive: '#2a1208', emissiveIntensity: 0.08 },
  chrome: { color: '#d5dbe3', roughness: 0.08, metalness: 1, opacity: 1, wireframe: false, emissive: '#000000', emissiveIntensity: 0 },
  rubber: { color: '#2c313c', roughness: 0.94, metalness: 0, opacity: 1, wireframe: false, emissive: '#000000', emissiveIntensity: 0 },
  glass: { color: '#c9e7ff', roughness: 0.05, metalness: 0.04, opacity: 0.35, wireframe: false, emissive: '#123044', emissiveIntensity: 0.12 },
  wood: { color: '#a56b3c', roughness: 0.62, metalness: 0.04, opacity: 1, wireframe: false, emissive: '#000000', emissiveIntensity: 0 },
  plastic: { color: '#f2f2f4', roughness: 0.32, metalness: 0, opacity: 1, wireframe: false, emissive: '#000000', emissiveIntensity: 0 },
}

export const PRESET_NAMES = Object.keys(MATERIAL_PRESETS)

export const DEFAULT_MATERIAL: MaterialProps = { ...MATERIAL_PRESETS.clay }

export function normalizeColor(input: string): string | null {
  const named = MATERIAL_PRESETS[input.trim().toLowerCase()]
  if (named) return named.color
  let hex = input.trim()
  if (/^#[0-9a-fA-F]{3}$/.test(hex)) {
    hex = `#${[...hex.slice(1)].map((char) => char + char).join('')}`
  }
  if (/^#[0-9a-fA-F]{6}$/.test(hex)) return hex.toLowerCase()
  return null
}

export function resolveMaterial(input?: Record<string, unknown> | null): MaterialProps {
  const presetName = typeof input?.preset === 'string' ? input.preset.trim().toLowerCase() : ''
  if (presetName && !MATERIAL_PRESETS[presetName]) {
    fail(`Unknown material preset "${presetName}". Presets: ${PRESET_NAMES.join(', ')}.`)
  }
  const base: MaterialProps = presetName ? { ...MATERIAL_PRESETS[presetName] } : { ...DEFAULT_MATERIAL }
  if (!input) return base
  if (input.color != null) {
    if (typeof input.color !== 'string') fail('Material color must be a hex string or preset name.')
    const color = normalizeColor(input.color)
    if (!color) fail(`Cannot read color "${input.color}". Use #rrggbb or a preset name.`)
    base.color = color
  }
  if (input.roughness != null) base.roughness = clampUnit(input.roughness, 'Roughness')
  if (input.metalness != null) base.metalness = clampUnit(input.metalness, 'Metalness')
  if (input.opacity != null) base.opacity = clampUnit(input.opacity, 'Opacity')
  if (input.wireframe != null) {
    if (typeof input.wireframe !== 'boolean') fail('Wireframe must be true or false.')
    base.wireframe = input.wireframe
  }
  if (input.emissive != null) {
    if (typeof input.emissive !== 'string') fail('Emissive color must be a hex string.')
    const emissive = normalizeColor(input.emissive)
    if (!emissive) fail(`Cannot read emissive color "${input.emissive}".`)
    base.emissive = emissive
  }
  if (input.emissiveIntensity != null) {
    if (typeof input.emissiveIntensity !== 'number' || !Number.isFinite(input.emissiveIntensity)) {
      fail('Emissive intensity must be a finite number.')
    }
    if (input.emissiveIntensity < 0 || input.emissiveIntensity > 10) fail('Emissive intensity must be between 0 and 10.')
    base.emissiveIntensity = input.emissiveIntensity
  }
  return base
}

export function patchMaterial(current: MaterialProps, input: Record<string, unknown>): MaterialProps {
  if (typeof input.preset === 'string') {
    const preset = resolveMaterial({ preset: input.preset })
    const rest: Record<string, unknown> = { ...input }
    delete rest.preset
    return resolveMaterial({ ...preset, ...rest })
  }
  return resolveMaterial({ ...current, ...input })
}

function clampUnit(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) fail(`${label} must be a finite number.`)
  if (value < 0 || value > 1) fail(`${label} must be between 0 and 1.`)
  return value
}
