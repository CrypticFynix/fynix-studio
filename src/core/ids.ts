import { fail } from './errors.ts'
import type { SceneObject, SceneState } from './types.ts'

export function slug(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
}

export function isValidId(id: string): boolean {
  return /^[a-z][a-z0-9_]*$/.test(id)
}

export function prettyName(id: string): string {
  return id
    .split('_')
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ')
}

export function takeAutoId(reserved: Set<string>, prefix: string): string {
  let n = 1
  while (reserved.has(`${prefix}_${n}`)) n += 1
  const id = `${prefix}_${n}`
  reserved.add(id)
  return id
}

export function claimId(reserved: Set<string>, desired: string): string {
  const id = slug(desired)
  if (!isValidId(id)) {
    fail(`"${desired}" is not a valid id. Use a letter, then letters, numbers, or underscores.`)
  }
  if (reserved.has(id)) fail(`Id "${id}" already exists.`)
  reserved.add(id)
  return id
}

export function resolveObject(scene: SceneState, token: string): SceneObject {
  if (!token || typeof token !== 'string') fail('Missing object id.')
  if (token === 'selection' || token === '$selection') {
    const id = scene.selection[scene.selection.length - 1]
    if (!id || !scene.objects[id]) fail('Nothing is selected.')
    return scene.objects[id]
  }
  const direct = scene.objects[token]
  if (direct) return direct
  const lower = token.toLowerCase()
  const byId = Object.values(scene.objects).filter((obj) => obj.id.toLowerCase() === lower)
  if (byId.length === 1) return byId[0]
  const byName = Object.values(scene.objects).filter((obj) => {
    return obj.name.toLowerCase() === lower || slug(obj.name) === lower
  })
  if (byName.length === 1) return byName[0]
  if (byName.length > 1) fail(`"${token}" matches more than one object. Use an id.`)
  const sample = Object.values(scene.objects)
    .sort((a, b) => a.createdIndex - b.createdIndex)
    .slice(0, 8)
    .map((obj) => obj.id)
  fail(`No object "${token}".${sample.length ? ` Nearby ids: ${sample.join(', ')}.` : ' The scene is empty.'}`)
}

export function requireObject(scene: SceneState, id: string): SceneObject {
  const obj = scene.objects[id]
  if (!obj) fail(`No object "${id}".`)
  return obj
}
