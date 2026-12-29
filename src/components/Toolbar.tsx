import {
  ArrowDownToLine,
  Box,
  Ruler,
  Circle,
  Cone,
  Copy,
  Cylinder,
  Globe,
  ChevronDown,
  Magnet,
  PanelRight,
  Plus,
  Pyramid,
  Redo2,
  Square,
  Torus,
  Trash2,
  Undo2,
  Boxes,
  Image as ImageIcon,
} from 'lucide-react'
import { useRef, useSyncExternalStore, type ReactElement } from 'react'
import type { PrimitiveType } from '../core/types.ts'
import { useEngine } from '../hooks/useEngine.ts'
import { GRID_SIZE_PRESETS } from '../core/gridLayout.ts'
import { formatChord } from '../core/keymap.ts'
import { writeGridSize } from '../lib/gridPrefs.ts'
import { browserStorage } from '../lib/aiStudioPrefs.ts'
import { useKeymap } from '../lib/keybindings.ts'
import { isScaling, subscribeScale } from '../lib/scaleSession.ts'
import { constraintState, subscribeConstraint } from '../lib/constraintSession.ts'
import { confirmDiscardUnsaved, currentWindowTitle, documentName, isDocumentDirty, openDocumentFromDesktop, openDocumentJson, subscribeDocument } from '../lib/documentSession.ts'
import { armTransformGesture } from '../lib/transformSession.ts'
import { addReferenceImageFromFile, pickReferenceImageFile } from '../lib/referenceImageFile.ts'
import { engine } from '../studio.ts'
import { MenuBar } from './MenuBar.tsx'
import { RotateToolIcon, ScaleToolIcon, TranslateToolIcon } from './ModeIcons.tsx'
import { Button } from './ui/button.tsx'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from './ui/dropdown-menu.tsx'
import { Separator } from './ui/separator.tsx'
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip.tsx'

function chooseGridSize(size: number) {
  writeGridSize(browserStorage(), size)
  engine.execute('set_grid_snap', { enabled: true, translation: size }, { source: 'human' })
}

const PRIMITIVES: Array<{ type: PrimitiveType; label: string; icon: typeof Box }> = [
  { type: 'box', label: 'Box', icon: Box },
  { type: 'sphere', label: 'Sphere', icon: Circle },
  { type: 'cylinder', label: 'Cylinder', icon: Cylinder },
  { type: 'cone', label: 'Cone', icon: Cone },
  { type: 'pyramid', label: 'Pyramid', icon: Pyramid },
  { type: 'torus', label: 'Torus', icon: Torus },
  { type: 'plane', label: 'Plane', icon: Square },
]

export function Toolbar({
  compact,
  dockOpen,
  onToggleDock,
}: {
  compact: boolean
  dockOpen: boolean
  onToggleDock: () => void
}) {
  const snap = useEngine()
  const keymap = useKeymap()
  const scaling = useSyncExternalStore(subscribeScale, isScaling)
  const constraining = useSyncExternalStore(subscribeConstraint, () => constraintState().phase !== 'idle')
  const fileRef = useRef<HTMLInputElement>(null)
  const mode = snap.view.transformMode
  const dirty = useSyncExternalStore(subscribeDocument, isDocumentDirty, isDocumentDirty)
  const title = useSyncExternalStore(subscribeDocument, currentWindowTitle, currentWindowTitle)
  const openName = useSyncExternalStore(subscribeDocument, documentName, documentName)

  async function onImport(file: File) {
    const text = await file.text()
    openDocumentJson(text, file.name)
  }

  async function requestImport() {
    if (!(await confirmDiscardUnsaved())) return
    if (window.fynixDesktop?.openSceneFile) {
      await openDocumentFromDesktop()
      return
    }
    fileRef.current?.click()
  }

  return (
    <header className="flex h-14 shrink-0 items-center gap-2 border-b border-border bg-[#10141b] px-2.5">
      <div className="flex items-center gap-2 pr-1">
        <svg viewBox="0 0 32 32" className="size-7" aria-hidden>
          <rect x="3" y="9" width="16" height="16" rx="3.5" fill="#8ee0c6" />
          <rect x="13" y="5" width="16" height="16" rx="3.5" fill="#e3a15a" />
        </svg>
        <div className="leading-tight">
          <div className="text-[15px] font-semibold tracking-tight whitespace-nowrap" title={title}>
            Fynix Studio{openName ? ` — ${openName}` : ''}{dirty ? ' •' : ''}
          </div>
          <div className="text-[10px] tracking-[0.16em] text-muted-foreground uppercase">0.7.21</div>
        </div>
      </div>
      <Separator orientation="vertical" className="mx-1 hidden h-7 sm:block" />
      <MenuBar onImport={() => requestImport()} />
      <Separator orientation="vertical" className="mx-1 hidden h-7 sm:block" />
      {compact && (
        <IconTip label={dockOpen ? 'Hide scene dock' : 'Show scene dock'}>
          <Button variant={dockOpen ? 'secondary' : 'ghost'} size="icon" onClick={onToggleDock} aria-label="Toggle scene dock">
            <PanelRight />
          </Button>
        </IconTip>
      )}
      <div className="flex items-center gap-0.5 overflow-x-auto">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="secondary" size="sm" aria-label="Add primitive">
              <Plus />
              Add
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuLabel>Primitives</DropdownMenuLabel>
            {PRIMITIVES.map((item) => (
              <DropdownMenuItem key={item.type} onSelect={() => engine.execute('create_primitive', { type: item.type }, { source: 'human' })}>
                <item.icon /> {item.label}
              </DropdownMenuItem>
            ))}
            <DropdownMenuItem onSelect={() => {
              void pickReferenceImageFile().then((file) => {
                if (file) void addReferenceImageFromFile(file)
              })
            }}>
              <ImageIcon /> Reference Image…
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <IconTip label="Add reference image">
          <Button
            variant="ghost"
            size="icon"
            aria-label="Add reference image"
            onClick={() => {
              void pickReferenceImageFile().then((file) => {
                if (file) void addReferenceImageFromFile(file)
              })
            }}
          >
            <ImageIcon />
          </Button>
        </IconTip>
        <Separator orientation="vertical" className="mx-1 h-7" />
        <div className="flex items-center gap-0.5" aria-label="Transform">
          <span className="hidden px-1 text-[10px] font-medium tracking-[0.14em] text-muted-foreground uppercase sm:inline">Transform</span>
          <IconTip label={`Move (${formatChord(keymap.translate)})`}>
            <Button variant={mode === 'translate' ? 'secondary' : 'ghost'} size="icon" aria-label={`Move (${formatChord(keymap.translate)})`} aria-pressed={mode === 'translate'} onClick={() => { engine.execute('set_transform_mode', { mode: 'translate' }, { source: 'human' }); if (engine.getScene().selection.length) armTransformGesture('translate') }}>
              <TranslateToolIcon />
            </Button>
          </IconTip>
          <IconTip label={`Rotate (${formatChord(keymap.rotate)})`}>
            <Button variant={mode === 'rotate' ? 'secondary' : 'ghost'} size="icon" aria-label={`Rotate (${formatChord(keymap.rotate)})`} aria-pressed={mode === 'rotate'} onClick={() => { engine.execute('set_transform_mode', { mode: 'rotate' }, { source: 'human' }); if (engine.getScene().selection.length) armTransformGesture('rotate') }}>
              <RotateToolIcon />
            </Button>
          </IconTip>
          <IconTip label={`Scale (${formatChord(keymap.scale)})`}>
            <Button variant={scaling ? 'secondary' : 'ghost'} size="icon" aria-label={`Scale (${formatChord(keymap.scale)}). Click again or press Escape to exit.`} aria-pressed={scaling} className={scaling ? 'bg-[#8ee0c6] text-[#10241c] hover:bg-[#8ee0c6]' : ''} onClick={() => engine.execute('begin_scale', {}, { source: 'human' })}>
              <ScaleToolIcon />
            </Button>
          </IconTip>
          <IconTip label={`Constraint (${formatChord(keymap.constrain)})`}>
            <Button variant={constraining ? 'secondary' : 'ghost'} size="icon" aria-label={`Constraint (${formatChord(keymap.constrain)}). Click again or press Escape to exit.`} aria-pressed={constraining} className={constraining ? 'bg-[#f2d7a4] text-[#1a140c] hover:bg-[#f2d7a4]' : ''} onClick={() => engine.execute('begin_constraint', {}, { source: 'human' })}>
              <Ruler />
            </Button>
          </IconTip>
        </div>
        <IconTip label={snap.view.space === 'world' ? 'World space' : 'Local space'}>
          <Button
            variant="ghost"
            size="sm"
            className="px-2 font-mono text-[11px] tracking-wide"
            onClick={() => engine.execute('set_coordinate_space', { space: snap.view.space === 'world' ? 'local' : 'world' }, { source: 'human' })}
          >
            <Globe />
            {snap.view.space === 'world' ? 'World' : 'Local'}
          </Button>
        </IconTip>
        <div className="flex items-center">
          <IconTip label="Grid snap">
            <Button
              variant={snap.view.gridSnap ? 'secondary' : 'ghost'}
              size="icon"
              aria-label="Toggle grid snap"
              onClick={() => engine.execute('set_grid_snap', {}, { source: 'human' })}
            >
              <Magnet />
            </Button>
          </IconTip>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" className="w-6" aria-label="Grid size">
                <ChevronDown className="size-3.5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-44">
              <DropdownMenuLabel>Grid size ({snap.view.snapTranslation})</DropdownMenuLabel>
              {GRID_SIZE_PRESETS.map((size) => (
                <DropdownMenuItem key={size} onSelect={() => chooseGridSize(size)}>
                  {size}{snap.view.snapTranslation === size ? ' · current' : ''}
                </DropdownMenuItem>
              ))}
              <form
                className="flex gap-1 px-2 py-1.5"
                onSubmit={(event) => {
                  event.preventDefault()
                  const value = Number(new FormData(event.currentTarget).get('size'))
                  if (value > 0) chooseGridSize(value)
                }}
              >
                <input name="size" inputMode="decimal" placeholder="Custom" className="w-full rounded border border-white/10 bg-transparent px-2 py-1 text-xs" />
              </form>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <Separator orientation="vertical" className="mx-1 h-7" />
        <IconTip label="Place on ground">
          <Button variant="ghost" size="icon" aria-label="Place on ground" onClick={() => engine.execute('place_on_ground', {}, { source: 'human' })}>
            <ArrowDownToLine />
          </Button>
        </IconTip>
        <IconTip label={`Duplicate (${formatChord(keymap.duplicate)})`}>
          <Button variant="ghost" size="icon" aria-label="Duplicate" onClick={() => engine.execute('duplicate_object', {}, { source: 'human' })}>
            <Copy />
          </Button>
        </IconTip>
        <IconTip label={`Group (${formatChord(keymap.group)})`}>
          <Button variant="ghost" size="icon" aria-label="Group" onClick={() => engine.execute('group_objects', { ids: snap.scene.selection }, { source: 'human' })}>
            <Boxes />
          </Button>
        </IconTip>
        <IconTip label={`Delete (${formatChord(keymap.delete)})`}>
          <Button variant="ghost" size="icon" aria-label="Delete" onClick={() => engine.execute('delete_object', {}, { source: 'human' })}>
            <Trash2 />
          </Button>
        </IconTip>
        <Separator orientation="vertical" className="mx-1 h-7" />
        <IconTip label={snap.undoLabel ? `Undo ${snap.undoLabel}` : 'Nothing to undo'}>
          <Button variant="ghost" size="icon" aria-label="Undo" disabled={!snap.canUndo} onClick={() => engine.undo('human')}>
            <Undo2 />
          </Button>
        </IconTip>
        <IconTip label={snap.redoLabel ? `Redo ${snap.redoLabel}` : 'Nothing to redo'}>
          <Button variant="ghost" size="icon" aria-label="Redo" disabled={!snap.canRedo} onClick={() => engine.redo('human')}>
            <Redo2 />
          </Button>
        </IconTip>
      </div>
      <input
        ref={fileRef}
        type="file"
        accept="application/json,.json,.fynix"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0]
          if (file) void onImport(file)
          event.target.value = ''
        }}
      />
    </header>
  )
}

function IconTip({ label, children }: { label: string; children: ReactElement }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}
