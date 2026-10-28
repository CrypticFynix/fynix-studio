import { CommandEngine } from './core/engine.ts'

export const engine = new CommandEngine()

let booted = false

export function bootStudio() {
  if (booted) return
  booted = true
  if (Object.keys(engine.getScene().objects).length === 0) {
    engine.execute('load_preset', { name: 'robot' }, { source: 'system', recordHistory: false })
  }
}
