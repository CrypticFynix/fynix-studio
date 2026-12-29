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
import { drawModeAfterOrbit } from './core/drawSession.ts'
import { nextViewMode } from './core/drawVisibility.ts'
import { matchAction } from './core/keymap.ts'
import { useKeymap } from './lib/keybindings.ts'
import { persistViewMode, readViewMode } from './lib/viewModePrefs.ts'
import { AboutDialog, PreferencesDialog } from './components/PreferencesDialog.tsx'
import { UpdateBanner } from './components/UpdateBanner.tsx'
import { UnsavedChangesDialog } from './components/UnsavedChangesDialog.tsx'
import { confirmDiscardUnsaved, currentWindowTitle, openDocumentJson, subscribeDocument, syncDocumentFromEngine, wireDocumentBridge } from './lib/documentSession.ts'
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
import { beginRevolve } from './lib/revolveSession.ts'
import { armTransformGesture } from './lib/transformSession.ts'
import { onTransformGestureKey } from './components/TransformTools.tsx'
import { isExtruding, getExtrudeMode, setExtrudeMode } from './lib/extrudeSession.ts'
import { engine } from './studio.ts'
import { confirmActiveScale, onScaleKey } from './components/GestureTools.tsx'
import { cancelConstraint } from './lib/constraintSession.ts'
import { cancelModelTool } from './lib/modelToolSession.ts'
import { applyActiveModelTool, nudgeModelTool } from './components/EditTools.tsx'
import { cancelScale, isScaling } from './lib/scaleSession.ts'
import { readGridSize } from './lib/gridPrefs.ts'
import { isModelToolActive } from './lib/modelToolSession.ts'
import { isRevolveActive } from './lib/revolveSession.ts'
import { isConstraining } from './lib/constraintSession.ts'
import { isTransformGestureActive } from './lib/transformSession.ts'
import { returnToSelect } from './lib/returnToSelect.ts'
import { addReferenceImageFromFile, isReferenceImageFile } from './lib/referenceImageFile.ts'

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
  const [preferencesOpen, setPreferencesOpen] = useState(false)
  const [aboutOpen, setAboutOpen] = useState(false)
  const keymap = useKeymap()
  const seenPanel = useRef(0)
  const [dismissedError, setDismissedError] = useState<string | null>(null)
  const latestError = activeCommandError(snap.log)
  const showError = latestError && latestError.id !== dismissedError ? latestError : null
  useEffect(() => {
    wireDocumentBridge()
    return subscribeDocument(() => {
      document.title = currentWindowTitle()
    })
  }, [])

  useEffect(() => {
    syncDocumentFromEngine()
    document.title = currentWindowTitle()
  }, [snap.revision, snap.historyToken])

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
    const request = snap.view.panelRequest
    if (!request || request.nonce === seenPanel.current) return
    seenPanel.current = request.nonce
    if (request.panel === 'preferences') setPreferencesOpen(true)
    if (request.panel === 'shortcuts') setShortcutsOpen(true)
    if (request.panel === 'about') setAboutOpen(true)
  }, [snap.view.panelRequest])

  useEffect(() => {
    const saved = readViewMode(browserStorage())
    if (saved && saved !== engine.getView().viewMode) engine.execute('set_view_mode', { mode: saved }, { source: 'system' })
  }, [])

  useEffect(() => {
    persistViewMode(snap.view.viewMode)
  }, [snap.view.viewMode])

  useEffect(() => {
    const stored = readGridSize(browserStorage())
    if (stored !== engine.getView().snapTranslation) {
      engine.execute('set_grid_snap', { enabled: engine.getView().gridSnap, translation: stored }, { source: 'human' })
    }
  }, [])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (isTypingTarget(event.target)) return
      if ((event.key === '+' || event.key === '=' || event.key === '-' || event.key === '_') && nudgeModelTool(event.key === '-' || event.key === '_' ? -1 : 1)) {
        event.preventDefault()
        return
      }
      if (!event.ctrlKey && !event.metaKey && !event.altKey && onScaleKey(event.key)) {
        event.preventDefault()
        return
      }
      if (onTransformGestureKey(event.key)) {
        event.preventDefault()
        return
      }
      if (isExtruding() && (event.key === 's' || event.key === 'S')) {
        event.preventDefault()
        setExtrudeMode(getExtrudeMode() === 'scale' ? 'depth' : 'scale')
        return
      }
      const action = matchAction(event, keymap)
      if (!action) return
      if (action === 'undo') {
        event.preventDefault()
        engine.undo('human')
        return
      }
      if (action === 'redo') {
        event.preventDefault()
        engine.redo('human')
        return
      }
      if (action === 'duplicate') {
        event.preventDefault()
        engine.execute('duplicate_object', {}, { source: 'human' })
        return
      }
      if (action === 'group') {
        event.preventDefault()
        const ids = engine.getScene().selection
        if (ids.length) engine.execute('group_objects', { ids }, { source: 'human' })
        return
      }
      if (action === 'selectAll') {
        event.preventDefault()
        if (isModelToolActive() || isExtruding() || isScaling() || isTransformGestureActive() || isRevolveActive() || isConstraining() || engine.getView().editorMode === 'draw') return
        engine.execute('select_object', { target: 'all' }, { source: 'human' })
        return
      }
      if (action === 'delete') {
        event.preventDefault()
        engine.execute('delete_object', {}, { source: 'human' })
        return
      }
      if (action === 'toggleObjectEdit') {
        event.preventDefault()
        const editing = engine.getView().editorMode === 'edit'
        engine.execute('set_editor_mode', { mode: editing ? 'object' : 'edit' }, { source: 'human' })
        return
      }
      if (action === 'drawMode') {
        event.preventDefault()
        engine.execute('set_editor_mode', { mode: 'draw' }, { source: 'human' })
        return
      }
      if (action === 'translate' || action === 'rotate' || action === 'scale') {
        if (action === 'scale') {
          event.preventDefault()
          engine.execute('begin_scale', {}, { source: 'human' })
          return
        }
        if (isScaling()) cancelScale()
        const mode = action === 'translate' ? 'translate' : 'rotate'
        engine.execute('set_transform_mode', { mode }, { source: 'human' })
        if (engine.getScene().selection.length > 0) armTransformGesture(mode)
        return
      }
      if (action === 'constrain') {
        event.preventDefault()
        engine.execute('begin_constraint', {}, { source: 'human' })
        return
      }
      if (action === 'revolve') {
        event.preventDefault()
        const scene = engine.getScene()
        const id = scene.selection[scene.selection.length - 1]
        const object = id ? scene.objects[id] : undefined
        const profile = object?.mesh?.wires?.[0]?.map((index) => object.mesh!.positions[index]) ?? []
        if (profile.length < 2) engine.execute('set_editor_mode', { mode: 'draw' }, { source: 'human' })
        beginRevolve(profile)
        return
      }
      if (action === 'bevel' || action === 'chamfer' || action === 'loopCut' || action === 'inset' || action === 'knife' || action === 'subdivide' || action === 'merge') {
        event.preventDefault()
        const tool = action === 'loopCut' ? 'loopCut' : action
        engine.execute('begin_model_tool', { tool }, { source: 'human' })
        return
      }
      if (action === 'dissolve') {
        event.preventDefault()
        engine.execute('dissolve', {}, { source: 'human' })
        return
      }
      if (action === 'bridge') {
        event.preventDefault()
        engine.execute('bridge', {}, { source: 'human' })
        return
      }
      if (action === 'flipNormals') {
        event.preventDefault()
        engine.execute('flip_normals', {}, { source: 'human' })
        return
      }
      if (action === 'selectAuto' || action === 'selectVertex' || action === 'selectEdge' || action === 'selectFace') {
        const mode = { selectAuto: 'auto', selectVertex: 'vertex', selectEdge: 'edge', selectFace: 'face' }[action]
        engine.execute('set_selection_mode', { mode }, { source: 'human' })
        return
      }
      if (action === 'extrude') {
        const sub = engine.getScene().subSelection
        if (sub?.kind === 'face') requestModalExtrude(sub.objectId, sub.index)
        return
      }
      if (action === 'fill') {
        event.preventDefault()
        engine.execute('fill', {}, { source: 'human' })
        return
      }
      if (action === 'frameSelection') {
        engine.execute('focus_camera', { target: 'selection' }, { source: 'human' })
        return
      }
      if (action === 'viewMode') {
        event.preventDefault()
        engine.execute('set_view_mode', { mode: nextViewMode(engine.getView().viewMode) }, { source: 'human' })
        return
      }
      if (action === 'finishStroke') {
        if (applyActiveModelTool()) {
          event.preventDefault()
          return
        }
        if (confirmActiveScale()) {
          event.preventDefault()
          return
        }
        if (engine.getView().editorMode === 'draw' && commitActiveDrawStroke()) {
          event.preventDefault()
          return
        }
        if (confirmExtrude()) event.preventDefault()
        return
      }
      if (action === 'cancel') {
        if (cancelModelTool()) {
          returnToSelect()
          return
        }
        if (cancelScale()) {
          returnToSelect()
          return
        }
        if (cancelConstraint()) {
          returnToSelect()
          return
        }
        if (abortExtrude()) {
          returnToSelect()
          return
        }
        if (engine.getView().editorMode === 'draw') {
          clearAcquired()
          if (cancelActiveDrawStroke()) return
          const back = drawModeAfterOrbit({ scene: engine.getScene(), view: engine.getView() })
          if (back === 'edit' && engine.getView().editTargetId) {
            engine.execute('set_editor_mode', { mode: 'edit', id: engine.getView().editTargetId }, { source: 'human' })
          } else {
            engine.execute('set_editor_mode', { mode: 'object' }, { source: 'human' })
          }
          returnToSelect()
          return
        }
        engine.execute('select_object', { mode: 'clear' }, { source: 'human' })
        returnToSelect()
        return
      }
      if (action === 'showShortcuts') setShortcutsOpen(true)
      if (action === 'preferences') {
        event.preventDefault()
        setPreferencesOpen(true)
      }
      if (action === 'focusPrompt') {
        event.preventDefault()
        document.getElementById('prompt')?.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [keymap])

  useEffect(() => {
    const onDrop = (event: DragEvent) => {
      const file = event.dataTransfer?.files?.[0]
      if (file && isReferenceImageFile(file)) {
        event.preventDefault()
        void addReferenceImageFromFile(file)
        return
      }
      if (!file || !file.name.endsWith('.json')) return
      event.preventDefault()
      void file.text().then(async (text) => {
        if (!(await confirmDiscardUnsaved())) return
        openDocumentJson(text, file.name)
      })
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
        />
        <div className="relative flex min-h-0 flex-1 overflow-hidden">
          <UpdateBanner />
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
      <PreferencesDialog open={preferencesOpen} onOpenChange={setPreferencesOpen} />
      <AboutDialog open={aboutOpen} onOpenChange={setAboutOpen} />
      <UnsavedChangesDialog />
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
