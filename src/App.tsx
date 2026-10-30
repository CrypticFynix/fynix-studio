import { useEffect, useRef, useState } from 'react'
import { AIStudio } from './components/AIStudio.tsx'
import { cancelActiveDrawStroke, commitActiveDrawStroke } from './components/DrawMode.tsx'
import { clearAcquired } from './lib/drawAcquire.ts'
import { Inspector } from './components/Inspector.tsx'
import { Outliner } from './components/Outliner.tsx'
import { ShortcutsDialog } from './components/ShortcutsDialog.tsx'
import { Toolbar } from './components/Toolbar.tsx'
import { Viewport } from './components/Viewport.tsx'
import { TooltipProvider } from './components/ui/tooltip.tsx'
import { useEngine } from './hooks/useEngine.ts'
import { selectionModeForKey, transformModeForKey } from './core/shortcuts.ts'
import { browserStorage, readAiStudioOpen, writeAiStudioOpen } from './lib/aiStudioPrefs.ts'
import { abortExtrude, confirmExtrude } from './lib/extrudeActions.ts'
import { requestModalExtrude } from './lib/extrudeSession.ts'
import {
  AI_STUDIO_HEIGHT,
  DOCK_WIDTH,
  OUTLINER_HEIGHT,
  clampPanelSize,
  readPanelSize,
  writePanelSize,
  AI_STUDIO_HEIGHT_KEY,
  DOCK_WIDTH_KEY,
  OUTLINER_HEIGHT_KEY,
} from './lib/panelLayout.ts'
import { ERROR_TOAST_MS, activeCommandError } from './lib/errorToast.ts'
import { cn, isTypingTarget } from './lib/utils.ts'
import { engine } from './studio.ts'

export default function App() {
  const snap = useEngine()
  const compact = useMediaQuery('(max-width: 1100px)')
  const [dockOpen, setDockOpen] = useState(false)
  const [aiOpen, setAiOpen] = useState(() => readAiStudioOpen(browserStorage()))
  const [dockWidth, setDockWidth] = useState(() => readPanelSize(browserStorage(), DOCK_WIDTH_KEY, DOCK_WIDTH.fallback, DOCK_WIDTH.min, DOCK_WIDTH.max))
  const [outlinerHeight, setOutlinerHeight] = useState(() => readPanelSize(browserStorage(), OUTLINER_HEIGHT_KEY, OUTLINER_HEIGHT.fallback, OUTLINER_HEIGHT.min, OUTLINER_HEIGHT.max))
  const [aiHeight, setAiHeight] = useState(() => readPanelSize(browserStorage(), AI_STUDIO_HEIGHT_KEY, AI_STUDIO_HEIGHT.fallback, AI_STUDIO_HEIGHT.min, AI_STUDIO_HEIGHT.max))
  const dockRef = useRef<HTMLDivElement>(null)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const [dismissedError, setDismissedError] = useState<string | null>(null)
  const latestError = activeCommandError(snap.log)
  const showError = latestError && latestError.id !== dismissedError ? latestError : null
  const primary = snap.scene.selection[snap.scene.selection.length - 1]
  const primaryName = primary ? snap.scene.objects[primary]?.name : null

  useEffect(() => {
    document.title = primaryName ? `Fynix Studio — ${primaryName}` : 'Fynix Studio'
  }, [primaryName])

  useEffect(() => {
    if (!showError) return
    const timer = window.setTimeout(() => setDismissedError(showError.id), ERROR_TOAST_MS)
    return () => window.clearTimeout(timer)
  }, [showError])

  useEffect(() => {
    const node = dockRef.current
    if (!node) return
    const observer = new ResizeObserver(() => {
      const max = Math.max(OUTLINER_HEIGHT.min, node.clientHeight - 180)
      setOutlinerHeight((height) => Math.min(height, max))
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [compact, dockOpen])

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
      if (event.key === 'Tab') {
        event.preventDefault()
        const editing = engine.getView().editorMode === 'edit'
        engine.execute('set_editor_mode', { mode: editing ? 'object' : 'edit' }, { source: 'human' })
        return
      }
      if (key === 'd' && !meta && !event.altKey) {
        event.preventDefault()
        engine.execute('set_editor_mode', { mode: 'draw' }, { source: 'human' })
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
      if (event.key === 'Enter') {
        if (engine.getView().editorMode === 'draw' && commitActiveDrawStroke()) {
          event.preventDefault()
          return
        }
        if (confirmExtrude()) {
          event.preventDefault()
          return
        }
      }
      if (key === 'f') engine.execute('focus_camera', { target: 'selection' }, { source: 'human' })
      if (event.key === 'Escape') {
        if (abortExtrude()) return
        if (engine.getView().editorMode === 'draw') {
          clearAcquired()
          if (cancelActiveDrawStroke()) return
        }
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
          dockOpen={dockOpen}
          onToggleDock={() => setDockOpen((open) => !open)}
          onShowShortcuts={() => setShortcutsOpen(true)}
        />
        <div className="relative flex min-h-0 flex-1 overflow-hidden">
          <Viewport />
          {(!compact || dockOpen) && (
            <>
              {!compact && (
                <DragHandle
                  axis="x"
                  label="Resize scene dock"
                  onDelta={(delta) => setDockWidth((width) => remember(DOCK_WIDTH_KEY, width - delta, DOCK_WIDTH.min, DOCK_WIDTH.max))}
                />
              )}
              <div
                ref={dockRef}
                className={cn('flex h-full min-h-0 shrink-0 flex-col overflow-hidden border-l border-border bg-[#141820]', compact && 'absolute top-0 right-0 bottom-0 z-30 shadow-2xl')}
                style={{ width: compact ? Math.min(dockWidth, 420) : dockWidth }}
              >
                <div className="min-h-0 shrink-0 overflow-hidden" style={{ height: outlinerHeight }}>
                  <Outliner className="h-full" />
                </div>
                <DragHandle
                  axis="y"
                  label="Resize outliner and inspector"
                  onDelta={(delta) => setOutlinerHeight((height) => remember(OUTLINER_HEIGHT_KEY, height + delta, OUTLINER_HEIGHT.min, OUTLINER_HEIGHT.max))}
                />
                <div className="min-h-[140px] flex-1 overflow-hidden">
                  <Inspector />
                </div>
              </div>
            </>
          )}
          {showError && (
            <button
              key={showError.id}
              type="button"
              className="fynix-toast absolute top-3 left-1/2 z-40 max-w-[min(520px,80%)] -translate-x-1/2 rounded-full border border-destructive/40 bg-[#2a1418] px-3 py-1.5 text-xs text-[#ffd0d4]"
              onClick={() => setDismissedError(showError.id)}
            >
              {showError.error ?? showError.label}
            </button>
          )}
        </div>
        {aiOpen && (
          <DragHandle
            axis="y"
            label="Resize AI studio"
            onDelta={(delta) => setAiHeight((height) => remember(AI_STUDIO_HEIGHT_KEY, height - delta, AI_STUDIO_HEIGHT.min, AI_STUDIO_HEIGHT.max))}
          />
        )}
        <AIStudio
          open={aiOpen}
          height={aiHeight}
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

function remember(key: string, value: number, min: number, max: number) {
  const next = clampPanelSize(value, min, max)
  writePanelSize(browserStorage(), key, next)
  return next
}

function DragHandle({ axis, label, onDelta }: { axis: 'x' | 'y'; label: string; onDelta: (delta: number) => void }) {
  return (
    <div
      role="separator"
      aria-orientation={axis === 'x' ? 'vertical' : 'horizontal'}
      aria-label={label}
      className={cn(
        'relative z-20 flex shrink-0 items-center justify-center bg-transparent hover:bg-[#8ee0c6]/25',
        axis === 'x' ? 'w-1.5 cursor-col-resize' : 'h-1.5 cursor-row-resize',
      )}
      onPointerDown={(event) => {
        event.preventDefault()
        event.currentTarget.setPointerCapture(event.pointerId)
        let last = axis === 'x' ? event.clientX : event.clientY
        const move = (pointer: PointerEvent) => {
          const next = axis === 'x' ? pointer.clientX : pointer.clientY
          onDelta(next - last)
          last = next
        }
        const up = (pointer: PointerEvent) => {
          event.currentTarget.releasePointerCapture(pointer.pointerId)
          event.currentTarget.removeEventListener('pointermove', move)
          event.currentTarget.removeEventListener('pointerup', up)
        }
        event.currentTarget.addEventListener('pointermove', move)
        event.currentTarget.addEventListener('pointerup', up)
      }}
    >
      <div className={cn('bg-border', axis === 'x' ? 'h-full w-px' : 'h-px w-full')} />
    </div>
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
