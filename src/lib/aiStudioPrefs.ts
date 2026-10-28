export const AI_STUDIO_OPEN_KEY = 'fynix.aiStudioOpen'
export const AI_STUDIO_TAB_KEY = 'fynix.aiStudioTab'

const TABS = ['log', 'scene', 'tools', 'bridge'] as const
export type AiStudioTab = (typeof TABS)[number]

type KeyValueStore = {
  getItem: (key: string) => string | null
  setItem?: (key: string, value: string) => void
}

export function readAiStudioOpen(storage: KeyValueStore | null | undefined) {
  if (!storage) return false
  const value = storage.getItem(AI_STUDIO_OPEN_KEY)
  if (value == null || value === '') return false
  return value === 'true' || value === '1'
}

export function writeAiStudioOpen(storage: KeyValueStore | null | undefined, open: boolean) {
  storage?.setItem?.(AI_STUDIO_OPEN_KEY, open ? 'true' : 'false')
}

export function readAiStudioTab(storage: KeyValueStore | null | undefined): AiStudioTab {
  if (!storage) return 'log'
  const value = storage.getItem(AI_STUDIO_TAB_KEY)
  return TABS.includes(value as AiStudioTab) ? value as AiStudioTab : 'log'
}

export function writeAiStudioTab(storage: KeyValueStore | null | undefined, tab: string) {
  if (!TABS.includes(tab as AiStudioTab)) return
  storage?.setItem?.(AI_STUDIO_TAB_KEY, tab)
}

export function browserStorage(): KeyValueStore | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}
