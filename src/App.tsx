import { useEffect, useState } from 'react'
import { AIStudio } from './components/AIStudio.tsx'
import { Inspector } from './components/Inspector.tsx'
import { Outliner } from './components/Outliner.tsx'
import { ShortcutsDialog } from './components/ShortcutsDialog.tsx'
import { Toolbar } from './components/Toolbar.tsx'
import { Viewport } from './components/Viewport.tsx'
import { TooltipProvider } from './components/ui/tooltip.tsx'
import { useEngine } from './hooks/useEngine.ts'
import { selectionModeForKey, transformModeForKey } from './core/shortcuts.ts'
import { abortExtrude, confirmExtrude } from './lib/extrudeActions.ts'
import { browserStorage, readAiStudioOpen, writeAiStudioOpen } from './lib/aiStudioPrefs.ts'
import { requestModalExtrude } from './lib/extrudeSession.ts'
import { cn, isTypingTarget } from './lib/utils.ts'
import { engine } from './studio.ts'

export default function App() {
  const snap = useEngine()
  const compact = useMediaQuery('(max-width: 1100px)')
  const [leftOpen, setLeftOpen] = useState(false)
  const [rightOpen, setRightOpen] = useState(false)
  const [aiOpen, setAiOpen] = useState(() => readAiStudioOpen(browserStorage()))
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const [dismissedError, setDismissedError] = useState<string | null>(null)
  const latestError = [...snap.log].reverse().find((entry) => !entry.ok && entry.command !== 'undo' && entry.command !== 'redo')
  const showError = latestError && latestError.id !== dismissedError ? latestError : null
  const primary = snap.scene.selection[snap.scene.selection.length - 1]
  const primaryName = primary ? snap.scene.objects[primary]?.name : null

  useEffect(() => {
    document.title = primaryName ? `Fynix Studio — ${primaryName}` : 'Fynix Studio'
  }, [primaryName])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (isTypingTarget(event.target)) return
      const meta = event.metaKey || event.ctrlKey
      const key = event.key.toLowerCase()
      if (meta && key === 'z') {
        event.preventDefault()
        if (event.shiftKey) engine.redo('human')
        else engine.undo('human')
        return
      }
      if (meta && key === 'y') {
        event.preventDefault()
        engine.redo('human')
        return
      }
      if (meta && key === 'd') {
        event.preventDefault()
        engine.execute('duplicate_object', {}, { source: 'human' })
        return
      }
      if (meta && key === 'g') {
        event.preventDefault()
        if (snap.scene.selection.length) engine.execute('group_objects', { ids: snap.scene.selection }, { source: 'human' })
        return
      }
      if (meta && key === 'a') {
        event.preventDefault()
        engine.execute('select_object', { target: 'all' }, { source: 'human' })
        return
      }
      if (event.key === 'Delete' || event.key === 'Backspace') {
        event.preventDefault()
        engine.execute('delete_object', {}, { source: 'human' })
        return
      }
      const transform = transformModeForKey(key)
      if (transform) engine.execute('set_transform_mode', { mode: transform }, { source: 'human' })
      const selectionMode = selectionModeForKey(event.key)
      if (selectionMode) engine.execute('set_selection_mode', { mode: selectionMode }, { source: 'human' })
      if (key === 'e' && !meta && !event.altKey) {
        const sub = engine.getScene().subSelection
        if (sub?.kind === 'face') requestModalExtrude(sub.objectId, sub.index)
      }
      if (event.key === 'Enter' && confirmExtrude()) {
        event.preventDefault()
        return
      }
      if (key === 'f') engine.execute('focus_camera', { target: 'selection' }, { source: 'human' })
      if (event.key === 'Escape') {
        if (abortExtrude()) return
        engine.execute('select_object', { mode: 'clear' }, { source: 'human' })
      }
      if (event.key === '?') setShortcutsOpen(true)
      if (event.key === '/') {
        event.preventDefault()
        document.getElementById('prompt')?.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [snap.scene.selection])

  useEffect(() => {
    const onDrop = (event: DragEvent) => {
      const file = event.dataTransfer?.files?.[0]
      if (!file || !file.name.endsWith('.json')) return
      event.preventDefault()
      void file.text().then((text) => engine.execute('import_scene_json', { json: text }, { source: 'human' }))
    }
    const onDrag = (event: DragEvent) => {
      if (event.dataTransfer?.types.includes('Files')) event.preventDefault()
    }
    window.addEventListener('dragover', onDrag)
    window.addEventListener('drop', onDrop)
    return () => {
      window.removeEventListener('dragover', onDrag)
      window.removeEventListener('drop', onDrop)
    }
  }, [])

  return (
    <TooltipProvider>
      <div className="flex h-full min-h-0 flex-col bg-[#10141b] text-foreground">
        <Toolbar
          compact={compact}
          leftOpen={leftOpen}
          rightOpen={rightOpen}
          onToggleLeft={() => setLeftOpen((open) => !open)}
          onToggleRight={() => setRightOpen((open) => !open)}
          onShowShortcuts={() => setShortcutsOpen(true)}
        />
        <div className="relative flex min-h-0 flex-1 overflow-hidden">
          <Outliner className={cn('h-full overflow-hidden', compact && 'absolute top-0 bottom-0 left-0 z-30 shadow-2xl', compact && !leftOpen && 'hidden')} />
          <Viewport />
          <div className={cn('flex h-full min-h-0', compact && 'absolute top-0 right-0 bottom-0 z-30 shadow-2xl', compact && !rightOpen && 'hidden')}>
            <Inspector />
          </div>
          {showError && (
            <button
              type="button"
              className="absolute top-3 left-1/2 z-40 max-w-[min(520px,80%)] -translate-x-1/2 rounded-full border border-destructive/40 bg-[#2a1418] px-3 py-1.5 text-xs text-[#ffd0d4]"
              onClick={() => setDismissedError(showError.id)}
            >
              {showError.error ?? showError.label}
            </button>
          )}
        </div>
        <AIStudio
          open={aiOpen}
          onToggle={() => setAiOpen((open) => {
            const next = !open
            writeAiStudioOpen(browserStorage(), next)
            return next
          })}
        />
        <ShortcutsDialog open={shortcutsOpen} onOpenChange={setShortcutsOpen} />
      </div>
    </TooltipProvider>
  )
}

function useMediaQuery(query: string) {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches)
  useEffect(() => {
    const media = window.matchMedia(query)
    const onChange = () => setMatches(media.matches)
    media.addEventListener('change', onChange)
    return () => media.removeEventListener('change', onChange)
  }, [query])
  return matches
}
