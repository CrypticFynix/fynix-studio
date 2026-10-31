import {
  ArrowDownToLine,
  Box,
  Circle,
  Cone,
  Copy,
  Cylinder,
  Download,
  Globe,
  House,
  Keyboard,
  LampDesk,
  Magnet,
  PanelRight,
  Plus,
  Pyramid,
  Redo2,
  Square,
  Torus,
  Trash2,
  Undo2,
  Upload,
  Bot,
  Boxes,
} from 'lucide-react'
import { useRef, type ReactElement } from 'react'
import type { PrimitiveType } from '../core/types.ts'
import { useEngine } from '../hooks/useEngine.ts'
import { downloadText } from '../lib/utils.ts'
import { formatChord } from '../core/keymap.ts'
import { useKeymap } from '../lib/keybindings.ts'
import { engine } from '../studio.ts'
import { RotateToolIcon, ScaleToolIcon, TranslateToolIcon } from './ModeIcons.tsx'
import { Button } from './ui/button.tsx'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from './ui/dropdown-menu.tsx'
import { Separator } from './ui/separator.tsx'
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip.tsx'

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
  onShowShortcuts,
  onShowPreferences,
}: {
  compact: boolean
  dockOpen: boolean
  onToggleDock: () => void
  onShowShortcuts: () => void
  onShowPreferences: () => void
}) {
  const snap = useEngine()
  const keymap = useKeymap()
  const fileRef = useRef<HTMLInputElement>(null)
  const mode = snap.view.transformMode

  async function onImport(file: File) {
    const text = await file.text()
    engine.execute('import_scene_json', { json: text, mode: 'replace' }, { source: 'human' })
  }

  function exportAs(kind: 'json' | 'obj' | 'stl' | 'gltf' | 'fbx') {
    const command = { json: 'export_scene_json', obj: 'export_obj', stl: 'export_stl', gltf: 'export_gltf', fbx: 'export_scene_fbx' }[kind]
    const result = engine.execute(command, {}, { source: 'human' })
    if (!result.ok || !result.data || typeof result.data !== 'object') return
    const file = result.data as { filename: string; text: string; mime: string }
    downloadText(file.filename, file.text, file.mime)
  }

  return (
    <header className="flex h-14 shrink-0 items-center gap-2 border-b border-border bg-[#10141b] px-2.5">
      <div className="flex items-center gap-2 pr-1">
        <svg viewBox="0 0 32 32" className="size-7" aria-hidden>
          <rect x="3" y="9" width="16" height="16" rx="3.5" fill="#8ee0c6" />
          <rect x="13" y="5" width="16" height="16" rx="3.5" fill="#e3a15a" />
        </svg>
        <div className="leading-tight">
          <div className="text-[15px] font-semibold tracking-tight whitespace-nowrap">Fynix Studio</div>
          <div className="text-[10px] tracking-[0.16em] text-muted-foreground uppercase">0.7.3</div>
        </div>
      </div>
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
          </DropdownMenuContent>
        </DropdownMenu>
        <Separator orientation="vertical" className="mx-1 h-7" />
        <div className="flex items-center gap-0.5" aria-label="Transform">
          <span className="hidden px-1 text-[10px] font-medium tracking-[0.14em] text-muted-foreground uppercase sm:inline">Transform</span>
          <IconTip label={`Move (${formatChord(keymap.translate)})`}>
            <Button variant={mode === 'translate' ? 'secondary' : 'ghost'} size="icon" aria-label={`Move (${formatChord(keymap.translate)})`} aria-pressed={mode === 'translate'} onClick={() => engine.execute('set_transform_mode', { mode: 'translate' }, { source: 'human' })}>
              <TranslateToolIcon />
            </Button>
          </IconTip>
          <IconTip label={`Rotate (${formatChord(keymap.rotate)})`}>
            <Button variant={mode === 'rotate' ? 'secondary' : 'ghost'} size="icon" aria-label={`Rotate (${formatChord(keymap.rotate)})`} aria-pressed={mode === 'rotate'} onClick={() => engine.execute('set_transform_mode', { mode: 'rotate' }, { source: 'human' })}>
              <RotateToolIcon />
            </Button>
          </IconTip>
          <IconTip label={`Scale (${formatChord(keymap.scale)})`}>
            <Button variant={mode === 'scale' ? 'secondary' : 'ghost'} size="icon" aria-label={`Scale (${formatChord(keymap.scale)})`} aria-pressed={mode === 'scale'} onClick={() => engine.execute('set_transform_mode', { mode: 'scale' }, { source: 'human' })}>
              <ScaleToolIcon />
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
      <div className="ml-auto flex items-center gap-1">
        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0]
            if (file) void onImport(file)
            event.target.value = ''
          }}
        />
        <Button variant="ghost" size="sm" onClick={() => fileRef.current?.click()}>
          <Upload />
          Import
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="sm">
              <Download />
              Export
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuLabel>Scene</DropdownMenuLabel>
            <DropdownMenuItem onSelect={() => exportAs('json')}>Scene JSON</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>Mesh</DropdownMenuLabel>
            <DropdownMenuItem onSelect={() => exportAs('gltf')}>glTF</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => exportAs('obj')}>OBJ</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => exportAs('stl')}>STL</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => exportAs('fbx')}>FBX</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="secondary" size="sm">
              Examples
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => engine.execute('load_preset', { name: 'robot' }, { source: 'human' })}>
              <Bot /> Robot
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => engine.execute('load_preset', { name: 'cottage' }, { source: 'human' })}>
              <House /> Cottage
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => engine.execute('load_preset', { name: 'workshop' }, { source: 'human' })}>
              <LampDesk /> Workshop
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <IconTip label={`Preferences (${formatChord(keymap.preferences)})`}>
          <Button variant="ghost" size="sm" aria-label="Preferences" onClick={onShowPreferences}>
            Preferences
          </Button>
        </IconTip>
        <IconTip label="Shortcuts">
          <Button variant="ghost" size="icon" aria-label="Keyboard shortcuts" onClick={onShowShortcuts}>
            <Keyboard />
          </Button>
        </IconTip>
      </div>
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
