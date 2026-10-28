import type { CommandEngine } from './engine.ts'
import { interpretInput } from './parser.ts'
import type { CommandCall } from './types.ts'

export function createAiApi(engine: CommandEngine) {
  return {
    version: '0.1.0' as const,
    getSceneSummary: () => engine.getSceneSummary(),
    getToolsSchema: () => engine.getToolsSchema(),
    getProtocol: () => engine.getProtocol(),
    executeCommand: (name: string, args?: Record<string, unknown>) =>
      engine.execute(name, args ?? {}, { source: 'ai' as const }),
    executeBatch: (commands: CommandCall[], options?: { undoAsOne?: boolean }) =>
      engine.executeBatch(commands, { source: 'ai' as const, undoAsOne: options?.undoAsOne !== false }),
    undo: () => engine.undo('ai'),
    redo: () => engine.redo('ai'),
    getHistory: () => engine.getHistory(),
    parsePrompt: (text: string) => interpretInput(text, engine.getScene()),
    exportScene: () => engine.exportScene(),
  }
}

export type AiModelerApi = ReturnType<typeof createAiApi>
