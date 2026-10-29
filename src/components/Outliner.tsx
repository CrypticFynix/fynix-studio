import { Box, Boxes, ChevronDown, ChevronRight, Circle, Cone, Cylinder, Eye, EyeOff, Lock, LockOpen, Pyramid, Square, Torus } from 'lucide-react'
import { useState } from 'react'
import type { PrimitiveType, SceneObject } from '../core/types.ts'
import { useEngine } from '../hooks/useEngine.ts'
import { cn } from '../lib/utils.ts'
import { engine } from '../studio.ts'
import { Button } from './ui/button.tsx'
import { Input } from './ui/input.tsx'
import { ScrollArea } from './ui/scroll-area.tsx'

const ICONS: Record<PrimitiveType, typeof Box> = {
  box: Box,
  sphere: Circle,
  cylinder: Cylinder,
  cone: Cone,
  torus: Torus,
  plane: Square,
  pyramid: Pyramid,
}

export function Outliner({ className }: { className?: string }) {
  const snap = useEngine()
  const [query, setQuery] = useState('')
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [editing, setEditing] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const roots = childrenOf(snap.scene.objects, null)
  const count = Object.keys(snap.scene.objects).length

  function commitRename(id: string) {
    const name = draft.trim()
    setEditing(null)
    if (!name || snap.scene.objects[id]?.name === name) return
    engine.execute('rename_object', { id, name }, { source: 'human' })
  }

  return (
    <aside className={cn('flex h-full min-h-0 w-full flex-col overflow-hidden border-b border-border bg-[#141820]', className)}>
      <div className="flex items-center justify-between px-3 pt-3 pb-2">
        <div>
          <div className="text-sm font-medium">Scene</div>
          <div className="text-[11px] text-muted-foreground">{count === 0 ? 'Empty stage' : `${count} objects`}</div>
        </div>
      </div>
      <div className="grid grid-cols-3 gap-1 px-3 pb-2">
        <Button variant="outline" size="sm" onClick={() => engine.execute('load_preset', { name: 'robot' }, { source: 'human' })}>Robot</Button>
        <Button variant="outline" size="sm" onClick={() => engine.execute('load_preset', { name: 'cottage' }, { source: 'human' })}>Cottage</Button>
        <Button variant="outline" size="sm" onClick={() => engine.execute('load_preset', { name: 'workshop' }, { source: 'human' })}>Workshop</Button>
      </div>
      <div className="px-3 pb-2">
        <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Filter by name or id" aria-label="Filter scene" />
      </div>
      <ScrollArea
        className="min-h-0 flex-1"
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          const id = event.dataTransfer.getData('text/plain')
          if (!id) return
          event.preventDefault()
          engine.execute('set_parent', { id, parentId: null }, { source: 'human' })
        }}
      >
        <div className="px-2 pb-4">
          {count === 0 && (
            <p className="px-2 py-6 text-sm leading-relaxed text-muted-foreground">Nothing here yet. Add a primitive, or load Robot, Cottage, or Workshop.</p>
          )}
          {roots.map((object) => (
            <OutlinerRow
              key={object.id}
              object={object}
              objects={snap.scene.objects}
              selection={snap.scene.selection}
              depth={0}
              query={query.trim().toLowerCase()}
              expanded={expanded}
              editing={editing}
              draft={draft}
              onToggle={(id) => setExpanded((current) => ({ ...current, [id]: current[id] === false }))}
              onDraft={setDraft}
              onEdit={(id, name) => {
                setEditing(id)
                setDraft(name)
              }}
              onCommit={commitRename}
            />
          ))}
        </div>
      </ScrollArea>
    </aside>
  )
}

function OutlinerRow({
  object,
  objects,
  selection,
  depth,
  query,
  expanded,
  editing,
  draft,
  onToggle,
  onDraft,
  onEdit,
  onCommit,
}: {
  object: SceneObject
  objects: Record<string, SceneObject>
  selection: string[]
  depth: number
  query: string
  expanded: Record<string, boolean>
  editing: string | null
  draft: string
  onToggle: (id: string) => void
  onDraft: (value: string) => void
  onEdit: (id: string, name: string) => void
  onCommit: (id: string) => void
}) {
  const children = childrenOf(objects, object.id)
  const open = expanded[object.id] !== false
  const matches = !query || object.name.toLowerCase().includes(query) || object.id.includes(query)
  const childMatch = children.some((child) => subtreeMatches(child, objects, query))
  if (query && !matches && !childMatch) return null
  const Icon = object.kind === 'group' ? Boxes : ICONS[object.primitive ?? 'box']
  const selected = selection.includes(object.id)
  return (
    <div>
      <div
        draggable
        onDragStart={(event) => {
          event.dataTransfer.setData('text/plain', object.id)
          event.dataTransfer.effectAllowed = 'move'
        }}
        onDragOver={(event) => {
          event.preventDefault()
          event.stopPropagation()
        }}
        onDrop={(event) => {
          event.preventDefault()
          event.stopPropagation()
          const id = event.dataTransfer.getData('text/plain')
          if (!id || id === object.id) return
          engine.execute('set_parent', { id, parentId: object.id }, { source: 'human' })
        }}
        className={cn(
          'group flex h-8 items-center gap-1 rounded-md pr-1 text-sm',
          selected ? 'bg-[#243044] text-foreground' : 'hover:bg-secondary/70',
          !object.visible && 'opacity-45',
        )}
        style={{ paddingLeft: 6 + depth * 14 }}
        onClick={(event) => {
          engine.execute('select_object', { id: object.id, mode: event.shiftKey ? 'toggle' : 'replace' }, { source: 'human' })
        }}
      >
        {children.length > 0 ? (
          <button
            type="button"
            className="rounded p-0.5 text-muted-foreground hover:text-foreground"
            aria-label={open ? 'Collapse' : 'Expand'}
            onClick={(event) => {
              event.stopPropagation()
              onToggle(object.id)
            }}
          >
            {open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
          </button>
        ) : (
          <span className="w-4" />
        )}
        <Icon className="size-3.5 shrink-0 text-[#8ee0c6]" />
        {editing === object.id ? (
          <input
            autoFocus
            value={draft}
            className="h-6 min-w-0 flex-1 rounded bg-[#10141b] px-1 text-xs outline-none"
            onClick={(event) => event.stopPropagation()}
            onChange={(event) => onDraft(event.target.value)}
            onBlur={() => onCommit(object.id)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') onCommit(object.id)
              if (event.key === 'Escape') onDraft(object.name)
            }}
          />
        ) : (
          <button
            type="button"
            className="min-w-0 flex-1 truncate text-left"
            onDoubleClick={(event) => {
              event.stopPropagation()
              onEdit(object.id, object.name)
            }}
          >
            {object.name}
          </button>
        )}
        <button
          type="button"
          className="rounded p-1 text-muted-foreground opacity-0 group-hover:opacity-100 hover:text-foreground"
          aria-label={object.visible ? 'Hide' : 'Show'}
          onClick={(event) => {
            event.stopPropagation()
            engine.execute('set_visibility', { id: object.id, visible: !object.visible }, { source: 'human' })
          }}
        >
          {object.visible ? <Eye className="size-3.5" /> : <EyeOff className="size-3.5" />}
        </button>
        <button
          type="button"
          className={cn('rounded p-1 text-muted-foreground hover:text-foreground', object.locked ? 'opacity-100' : 'opacity-0 group-hover:opacity-100')}
          aria-label={object.locked ? 'Unlock' : 'Lock'}
          onClick={(event) => {
            event.stopPropagation()
            engine.execute('set_locked', { id: object.id, locked: !object.locked }, { source: 'human' })
          }}
        >
          {object.locked ? <Lock className="size-3.5" /> : <LockOpen className="size-3.5" />}
        </button>
      </div>
      {open && children.map((child) => (
        <OutlinerRow
          key={child.id}
          object={child}
          objects={objects}
          selection={selection}
          depth={depth + 1}
          query={query}
          expanded={expanded}
          editing={editing}
          draft={draft}
          onToggle={onToggle}
          onDraft={onDraft}
          onEdit={onEdit}
          onCommit={onCommit}
        />
      ))}
    </div>
  )
}

function childrenOf(objects: Record<string, SceneObject>, parentId: string | null) {
  return Object.values(objects).filter((object) => object.parentId === parentId).sort((a, b) => a.createdIndex - b.createdIndex)
}

function subtreeMatches(object: SceneObject, objects: Record<string, SceneObject>, query: string): boolean {
  if (!query) return true
  if (object.name.toLowerCase().includes(query) || object.id.includes(query)) return true
  return childrenOf(objects, object.id).some((child) => subtreeMatches(child, objects, query))
}
