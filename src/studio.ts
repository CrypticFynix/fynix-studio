import { CommandEngine } from './core/engine.ts'

export const engine = new CommandEngine()

let booted = false

/** Opens a blank workspace. Starter scenes stay available through `load_preset`. */
export function bootStudio() {
  if (booted) return
  booted = true
}
