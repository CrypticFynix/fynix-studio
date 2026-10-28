import { describe, expect, it } from 'vitest'
import { CommandEngine } from '../src/core/engine.ts'

describe('mesh export', () => {
  it('writes obj, stl, and gltf for a simple scene', () => {
    const engine = new CommandEngine()
    engine.execute('create_primitive', { type: 'box', id: 'cube_1', name: 'Crate' })
    const obj = engine.execute('export_obj', {})
    const stl = engine.execute('export_stl', {})
    const gltf = engine.execute('export_gltf', {})
    expect(obj.ok && stl.ok && gltf.ok).toBe(true)
    const objText = (obj.data as { text: string }).text
    const stlText = (stl.data as { text: string }).text
    const gltfText = (gltf.data as { text: string }).text
    expect(objText).toContain('o Crate')
    expect(objText).toContain('\nv ')
    expect(stlText.startsWith('solid FynixStudio')).toBe(true)
    expect(stlText).toContain('facet normal')
    const document = JSON.parse(gltfText) as { asset: { version: string }; meshes: unknown[]; buffers: Array<{ uri: string }> }
    expect(document.asset.version).toBe('2.0')
    expect(document.meshes.length).toBe(1)
    expect(document.buffers[0].uri.startsWith('data:application/octet-stream;base64,')).toBe(true)
    expect(engine.getScene().objects.cube_1).toBeTruthy()
  })
})
