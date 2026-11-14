import { fail } from './errors.ts'
import type { ImageMap, MaterialMapSet, MaterialProps, MaterialUv } from './types.ts'

const MAP_SLOTS = ['albedo', 'normal', 'roughness', 'metalness', 'ao', 'height'] as const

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
  if (input.normalScale != null) base.normalScale = clampRange(input.normalScale, 0, 4, 'Normal strength')
  if (input.aoIntensity != null) base.aoIntensity = clampRange(input.aoIntensity, 0, 2, 'AO intensity')
  if (input.bumpScale != null) base.bumpScale = clampRange(input.bumpScale, 0, 2, 'Height strength')
  if (input.uv != null) base.uv = parseUv(input.uv)
  if (input.maps != null) {
    const maps = parseMaps(input.maps)
    if (maps) base.maps = maps
  }
  return base
}

export function patchMaterial(current: MaterialProps, input: Record<string, unknown>): MaterialProps {
  const maps = 'maps' in input ? mergeMaps(current.maps, input.maps) : current.maps
  if (typeof input.preset === 'string') {
    const preset = resolveMaterial({ preset: input.preset })
    const rest: Record<string, unknown> = { ...input }
    delete rest.preset
    delete rest.maps
    const next = resolveMaterial({
      ...preset,
      ...rest,
      uv: input.uv ?? current.uv,
      normalScale: input.normalScale ?? current.normalScale,
      aoIntensity: input.aoIntensity ?? current.aoIntensity,
      bumpScale: input.bumpScale ?? current.bumpScale,
    })
    if (maps) next.maps = maps
    else delete next.maps
    return next
  }
  const rest: Record<string, unknown> = { ...current, ...input }
  delete rest.maps
  const next = resolveMaterial(rest)
  if (maps) next.maps = maps
  else delete next.maps
  return next
}

function clampUnit(value: unknown, label: string): number {
  return clampRange(value, 0, 1, label)
}

function clampRange(value: unknown, min: number, max: number, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) fail(`${label} must be a finite number.`)
  if (value < min || value > max) fail(`${label} must be between ${min} and ${max}.`)
  return value
}

export function parseImageMap(value: unknown): ImageMap {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('A texture map needs a name and an image.')
  const record = value as Record<string, unknown>
  const name = typeof record.name === 'string' && record.name.trim() ? record.name.trim() : 'image'
  const mime = typeof record.mime === 'string' ? record.mime : ''
  const dataUrl = typeof record.dataUrl === 'string' ? record.dataUrl : ''
  if (!/^data:image\/(png|jpeg|webp);base64,[a-z0-9+/=\s]+$/i.test(dataUrl)) {
    fail('Texture images must be a PNG, JPEG, or WebP data URL.')
  }
  if (dataUrl.length > 8_000_000) fail('That texture is too large. Use an image under about 6 MB.')
  return { name, mime: mime || dataUrl.slice(5, dataUrl.indexOf(';')), dataUrl }
}

function parseUv(value: unknown): MaterialUv {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('UV settings must be an object.')
  const record = value as Record<string, unknown>
  return {
    repeat: record.repeat == null ? 1 : clampRange(record.repeat, 0.01, 64, 'Tiling'),
    offsetU: record.offsetU == null ? 0 : clampRange(record.offsetU, -8, 8, 'Offset U'),
    offsetV: record.offsetV == null ? 0 : clampRange(record.offsetV, -8, 8, 'Offset V'),
    rotation: record.rotation == null ? 0 : clampRange(record.rotation, -360, 360, 'UV rotation'),
  }
}

function parseMaps(value: unknown): MaterialMapSet | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('Texture maps must be an object.')
  const record = value as Record<string, unknown>
  const maps: MaterialMapSet = {}
  for (const slot of MAP_SLOTS) {
    if (record[slot] == null) continue
    maps[slot] = parseImageMap(record[slot])
  }
  return Object.keys(maps).length > 0 ? maps : undefined
}

/** Merge a map patch. A null slot removes that map. */
export function mergeMaps(current: MaterialMapSet | undefined, patch: unknown): MaterialMapSet | undefined {
  if (patch == null) return current
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) fail('Texture maps must be an object.')
  const next: MaterialMapSet = { ...(current ?? {}) }
  const record = patch as Record<string, unknown>
  for (const slot of MAP_SLOTS) {
    if (!(slot in record)) continue
    if (record[slot] == null) delete next[slot]
    else next[slot] = parseImageMap(record[slot])
  }
  return Object.keys(next).length > 0 ? next : undefined
}
