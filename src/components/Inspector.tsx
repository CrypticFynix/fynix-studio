import { RotateCcw } from 'lucide-react'
import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react'
import * as THREE from 'three'
import { GEOMETRY_FIELDS, defaultGeometry } from '../core/geometry.ts'
import { MATERIAL_PRESETS, PRESET_NAMES } from '../core/materials.ts'
import { summarize } from '../core/summary.ts'
import { isAncestor } from '../core/graph.ts'
import type { MaterialProps, SceneObject, Transform, Vec3 } from '../core/types.ts'
import { useEngine } from '../hooks/useEngine.ts'
import { formatNumber } from '../lib/utils.ts'
import { getNode, isAnyDragging, isDragging, setDragging } from '../lib/nodes.ts'
import { isScaling, subscribeScale } from '../lib/scaleSession.ts'
import { requestModalExtrude } from '../lib/extrudeSession.ts'
import { engine } from '../studio.ts'
import { NumericField } from './NumericField.tsx'
import { ScrollArea } from './ui/scroll-area.tsx'
import { Slider } from './ui/slider.tsx'
import { Switch } from './ui/switch.tsx'
import { Tabs, TabsContent, TabsList, TabsTrigger } from './ui/tabs.tsx'

const MAP_SLOTS = [
  ['albedo', 'Base color'],
  ['normal', 'Normal'],
  ['roughness', 'Roughness'],
  ['metalness', 'Metalness'],
  ['ao', 'Ambient occlusion'],
  ['height', 'Height'],
] as const

export function Inspector() {
  const snap = useEngine()
  const summary = useMemo(() => summarize(snap.scene), [snap.scene])
  const primaryId = summary.primarySelection
  const object = primaryId ? snap.scene.objects[primaryId] : undefined
  const described = summary.objects.find((item) => item.id === primaryId)
  const live = useLiveRevision()

  return (
    <aside className="flex h-full min-h-0 w-full flex-col overflow-hidden bg-[#141820]">
      <div className="px-3 pt-3 pb-2">
        <div className="text-sm font-medium">Inspector</div>
        <div className="text-[11px] text-muted-foreground">
          {summary.selectedIds.length > 1 ? `${summary.selectedIds.length} selected` : 'Object and material'}
        </div>
      </div>
      {!object || !described ? (
        <p className="px-3 py-6 text-sm leading-relaxed text-muted-foreground">
          Select something in the viewport or the scene list.
        </p>
      ) : (
        <Tabs defaultValue="object" className="min-h-0 flex-1">
          <TabsList className="mx-3 mb-2">
            <TabsTrigger value="object">Object</TabsTrigger>
            <TabsTrigger value="material">Material</TabsTrigger>
          </TabsList>
          <TabsContent value="object" className="min-h-0">
            <ScrollArea className="h-full">
              <ObjectTab object={object} live={live} childCount={described.childIds.length} />
            </ScrollArea>
          </TabsContent>
          <TabsContent value="material" className="min-h-0">
            <ScrollArea className="h-full">
              <MaterialTab object={object} />
            </ScrollArea>
          </TabsContent>
        </Tabs>
      )}
    </aside>
  )
}

function useLiveRevision() {
  const scaling = useSyncExternalStore(subscribeScale, isScaling)
  const [tick, setTick] = useState(0)
  useEffect(() => {
    let frame = 0
    const loop = () => {
      frame = requestAnimationFrame(loop)
      if (isAnyDragging() || isScaling()) setTick((value) => (value + 1) % 1_000_000)
    }
    frame = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(frame)
  }, [])
  return tick + (scaling ? 1 : 0)
}

function ObjectTab({ object, live, childCount }: { object: SceneObject; live: number; childCount: number }) {
  const snap = useEngine()
  const transform = liveTransform(object, live)
  const sub = snap.scene.subSelection
  return (
    <div className="space-y-3 px-3 pb-4">
      {sub?.objectId === object.id && (
        <p className="rounded-md bg-[#1c2a28] px-2 py-1.5 font-mono text-xs text-[#8ee0c6]">
          Selected: {sub.kind} #{sub.index}
        </p>
      )}
      {sub?.objectId === object.id && sub.kind === 'face' && (
        <Section title="Extrude face">
          <ExtrudeControl id={object.id} faceIndex={sub.index} disabled={object.locked} />
        </Section>
      )}
      {object.locked && <p className="rounded-md bg-secondary px-2 py-1.5 text-xs text-muted-foreground">Locked. Unlock it in the scene list to edit.</p>}
      <Section title="Transform">
        <Vec3Fields label="Position" value={transform.position} step={0.1} disabled={object.locked} onPreview={(axis, next) => preview(object.id, 'position', axis, next)} onCommit={(axis, next) => commitTransform(object.id, 'position', axis, next)} />
        <Vec3Fields label="Rotation" value={transform.rotation} step={1} disabled={object.locked} onPreview={(axis, next) => preview(object.id, 'rotation', axis, next)} onCommit={(axis, next) => commitTransform(object.id, 'rotation', axis, next)} />
        <Vec3Fields label="Scale" value={transform.scale} step={0.05} min={0.001} max={1000} disabled={object.locked} onPreview={(axis, next) => preview(object.id, 'scale', axis, next)} onCommit={(axis, next) => commitTransform(object.id, 'scale', axis, next)} />
      </Section>
      {object.kind === 'mesh' && object.geometry && <GeometryGroups object={object} />}
      {object.editStack && object.editStack.ops.length > 0 && <EditsSection object={object} />}
      {object.kind === 'mesh' && (
        <Group title="Rotation point">
          <p className="text-[10px] leading-4 text-muted-foreground">Local offset from the center. Rotation and scale use this point. The geometry stays put.</p>
          {(['x', 'y', 'z'] as const).map((axis) => {
            const value = object.pivot?.[axis] ?? 0
            return (
              <div key={axis} className="flex items-center gap-1">
                <div className="min-w-0 flex-1">
                  <NumericField
                    wide
                    label={axis.toUpperCase()}
                    value={value}
                    step={0.05}
                    disabled={object.locked}
                    onCommit={(next) => engine.execute('set_rotation_point', { id: object.id, [axis]: next }, { source: 'human', coalesceKey: `pivot:${object.id}:${axis}` })}
                  />
                </div>
                <ResetButton label={`rotation point ${axis.toUpperCase()}`} disabled={object.locked} onClick={() => engine.execute('set_rotation_point', { id: object.id, reset: axis }, { source: 'human' })} />
              </div>
            )
          })}
        </Group>
      )}
      <Section title="Hierarchy">
        <label className="grid gap-1 text-xs text-muted-foreground">
          Parent
          <select
            aria-label="Parent"
            disabled={object.locked}
            value={object.parentId ?? ''}
            className="h-8 rounded-md border border-input bg-[#10141b] px-2 text-sm text-foreground"
            onChange={(event) => engine.execute('set_parent', { id: object.id, parentId: event.target.value || null }, { source: 'human' })}
          >
            <option value="">Scene root</option>
            {Object.values(snap.scene.objects)
              .filter((candidate) => candidate.id !== object.id && !isAncestor(snap.scene, object.id, candidate.id))
              .sort((a, b) => a.createdIndex - b.createdIndex)
              .map((candidate) => (
                <option key={candidate.id} value={candidate.id}>{candidate.name}</option>
              ))}
          </select>
        </label>
        {object.kind === 'group' && <p className="text-[11px] text-muted-foreground">{childCount} children</p>}
      </Section>
    </div>
  )
}

function GeometryGroups({ object }: { object: SceneObject }) {
  if (!object.geometry || !object.primitive) return null
  const fields = GEOMETRY_FIELDS[object.geometry.type]
  const sizes = fields.filter((field) => !field.integer)
  const segments = fields.filter((field) => field.integer)
  const defaults = defaultGeometry(object.primitive)
  const record = object.geometry as unknown as Record<string, number>
  const defaultsRecord = defaults as unknown as Record<string, number>
  const reset = (key: string, integer: boolean) => {
    const value = defaultsRecord[key]
    engine.execute('set_geometry_params', { id: object.id, [key]: integer ? Math.round(value) : value }, { source: 'human' })
  }
  return (
    <div className="space-y-3">
      <Group title="Size">
        {sizes.map((field) => (
          <div key={field.key} className="flex items-center gap-1">
            <div className="min-w-0 flex-1">
              <NumericField
                wide
                label={field.label}
                value={record[field.key] ?? 0}
                step={field.step}
                min={field.min}
                max={field.max}
                disabled={object.locked}
                onCommit={(value) => engine.execute('set_geometry_params', { id: object.id, [field.key]: value }, { source: 'human', coalesceKey: `geo:${object.id}:${field.key}` })}
              />
            </div>
            <ResetButton label={field.label} disabled={object.locked} onClick={() => reset(field.key, false)} />
          </div>
        ))}
      </Group>
      {segments.length > 0 && (
        <Group title="Segments">
          {segments.map((field) => (
            <div key={field.key} className="flex items-center gap-1">
              <div className="min-w-0 flex-1">
                <NumericField
                  wide
                  label={field.label}
                  value={record[field.key] ?? 0}
                  step={field.step}
                  min={field.min}
                  max={field.max}
                  disabled={object.locked}
                  onCommit={(value) => engine.execute('set_geometry_params', { id: object.id, [field.key]: Math.round(value) }, { source: 'human', coalesceKey: `geo:${object.id}:${field.key}` })}
                />
              </div>
              <ResetButton label={field.label} disabled={object.locked} onClick={() => reset(field.key, true)} />
            </div>
          ))}
        </Group>
      )}
    </div>
  )
}

function MaterialTab({ object }: { object: SceneObject }) {
  const snap = useEngine()
  if (object.kind !== 'mesh' || !object.material) {
    return <p className="px-3 py-6 text-sm text-muted-foreground">This object has no material.</p>
  }
  const faces = (snap.scene.subSelections ?? []).filter((item) => item.objectId === object.id && item.kind === 'face')
  const paintingFaces = snap.view.editorMode === 'edit' && faces.length > 0
  const blocked = snap.view.editorMode === 'edit' && faces.length === 0
  const indices = faces.map((item) => item.index)
  const current = paintingFaces ? object.mesh?.faceMaterials?.[indices[indices.length - 1]] ?? object.material : object.material
  const paint = (patch: Record<string, unknown>) => {
    if (blocked || object.locked) return
    const args = paintingFaces ? { id: object.id, faces: indices, ...patch } : { id: object.id, ...patch }
    const key = typeof patch.color === 'string' ? 'color' : typeof patch.roughness === 'number' ? 'rough' : typeof patch.metalness === 'number' ? 'metal' : typeof patch.opacity === 'number' ? 'opacity' : ''
    engine.execute('set_material', args, { source: 'human', ...(key ? { coalesceKey: `${key}:${object.id}:${paintingFaces ? indices.join('.') : 'object'}` } : {}) })
  }
  return (
    <div className="space-y-3 px-3 pb-4">
      <p className="rounded-md bg-[#1c2a28] px-2 py-1.5 text-xs text-[#8ee0c6]">
        {paintingFaces ? `Editing ${indices.length} selected face${indices.length === 1 ? '' : 's'}` : blocked ? 'Select one or more faces to paint them' : 'Editing the whole object'}
      </p>
      {blocked && <p className="text-[11px] text-muted-foreground">Faces with no override use the object material. Switch to Object mode to paint every face.</p>}
      <div className="flex flex-wrap gap-1.5">
        {PRESET_NAMES.map((preset) => (
          <button
            key={preset}
            type="button"
            title={preset}
            aria-label={preset}
            disabled={object.locked || blocked}
            className="size-5 rounded-full border border-white/20"
            style={{ background: MATERIAL_PRESETS[preset].color }}
            onClick={() => paint({ preset })}
          />
        ))}
      </div>
      <div className="flex items-center gap-2">
        <input
          type="color"
          aria-label="Color"
          disabled={object.locked || blocked}
          value={current.color}
          className="h-8 w-10 cursor-pointer rounded border border-border bg-transparent"
          onChange={(event) => paint({ color: event.target.value })}
        />
        <span className="font-mono text-xs">{current.color}</span>
      </div>
      <MapSlot objectId={object.id} label="Base color" slot="albedo" material={current} disabled={object.locked || blocked} onPaint={paint} />
      <Group title="UV">
        <NumericField wide label="Tiling" value={current.uv?.repeat ?? 1} min={0.01} max={64} step={0.1} disabled={object.locked || blocked} onCommit={(value) => paint({ uv: { ...(current.uv ?? { repeat: 1, offsetU: 0, offsetV: 0, rotation: 0 }), repeat: value } })} />
        <NumericField wide label="Offset U" value={current.uv?.offsetU ?? 0} min={-8} max={8} step={0.05} disabled={object.locked || blocked} onCommit={(value) => paint({ uv: { ...(current.uv ?? { repeat: 1, offsetU: 0, offsetV: 0, rotation: 0 }), offsetU: value } })} />
        <NumericField wide label="Offset V" value={current.uv?.offsetV ?? 0} min={-8} max={8} step={0.05} disabled={object.locked || blocked} onCommit={(value) => paint({ uv: { ...(current.uv ?? { repeat: 1, offsetU: 0, offsetV: 0, rotation: 0 }), offsetV: value } })} />
        <NumericField wide label="Rotation" value={current.uv?.rotation ?? 0} min={-360} max={360} step={1} disabled={object.locked || blocked} onCommit={(value) => paint({ uv: { ...(current.uv ?? { repeat: 1, offsetU: 0, offsetV: 0, rotation: 0 }), rotation: value } })} />
      </Group>
      <MaterialSlider label="Roughness" value={current.roughness} disabled={object.locked || blocked} onChange={(value) => paint({ roughness: value })} />
      <MaterialSlider label="Metalness" value={current.metalness} disabled={object.locked || blocked} onChange={(value) => paint({ metalness: value })} />
      <MaterialSlider label="Opacity" value={current.opacity} disabled={object.locked || blocked} onChange={(value) => paint({ opacity: value })} />
      <MaterialSlider label="Normal" value={current.normalScale ?? 1} min={0} max={4} disabled={object.locked || blocked} onChange={(value) => paint({ normalScale: value })} />
      <MaterialSlider label="AO" value={current.aoIntensity ?? 1} min={0} max={2} disabled={object.locked || blocked} onChange={(value) => paint({ aoIntensity: value })} />
      <MaterialSlider label="Height" value={current.bumpScale ?? 0.05} min={0} max={1} disabled={object.locked || blocked} onChange={(value) => paint({ bumpScale: value })} />
      <div className="space-y-2">
        {MAP_SLOTS.filter(([slot]) => slot !== 'albedo').map(([slot, label]) => (
          <MapSlot key={slot} objectId={object.id} label={label} slot={slot} material={current} disabled={object.locked || blocked} onPaint={paint} />
        ))}
      </div>
      <label className="flex items-center justify-between text-xs">
        Wireframe
        <Switch checked={current.wireframe} disabled={object.locked || blocked} onCheckedChange={(checked) => paint({ wireframe: checked })} aria-label="Wireframe" />
      </label>
    </div>
  )
}

function MapSlot({
  objectId,
  label,
  slot,
  material,
  disabled,
  onPaint,
}: {
  objectId: string
  label: string
  slot: (typeof MAP_SLOTS)[number][0]
  material: MaterialProps
  disabled: boolean
  onPaint: (patch: Record<string, unknown>) => void
}) {
  const image = material.maps?.[slot]
  return (
    <div className="flex items-center justify-between gap-2 text-xs">
      <span className="text-muted-foreground">{label}</span>
      <span className="flex items-center gap-1">
        <label className={`rounded border border-white/10 px-2 py-1 ${disabled ? 'opacity-40' : 'cursor-pointer hover:bg-white/10'}`}>
          {image ? 'Replace' : 'Upload'}
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            disabled={disabled}
            aria-label={`Upload ${label}`}
            onChange={(event) => {
              const file = event.target.files?.[0]
              event.target.value = ''
              if (!file) return
              const reader = new FileReader()
              reader.onload = () => {
                if (typeof reader.result !== 'string') return
                onPaint({ maps: { [slot]: { name: file.name, mime: file.type || 'image/png', dataUrl: reader.result } } })
              }
              reader.readAsDataURL(file)
            }}
          />
        </label>
        {image && (
          <button type="button" className="rounded px-2 py-1 text-muted-foreground hover:bg-white/10 hover:text-foreground" aria-label={`Remove ${label}`} onClick={() => onPaint({ maps: { [slot]: null } })}>
            Remove
          </button>
        )}
      </span>
      {image && <span className="max-w-24 truncate font-mono text-[10px] text-muted-foreground" title={image.name}>{image.name}</span>}
      <span className="sr-only">{objectId}</span>
    </div>
  )
}

function EditsSection({ object }: { object: SceneObject }) {
  const [open, setOpen] = useState<string | null>(object.editStack?.ops[0]?.id ?? null)
  const stack = object.editStack
  if (!stack) return null
  return (
    <section className="space-y-2 rounded-md border border-white/10 bg-[#10141b] px-2 py-2" aria-label="Edits">
      <div className="flex items-center justify-between">
        <h3 className="text-[10px] font-medium tracking-[0.16em] text-muted-foreground uppercase">Edits</h3>
        <button
          type="button"
          className="rounded px-2 py-0.5 text-[11px] text-[#d7efe4] hover:bg-white/10"
          disabled={object.locked}
          onClick={() => engine.execute('bake_edit_stack', { id: object.id }, { source: 'human' })}
        >
          Bake
        </button>
      </div>
      {stack.ops.map((op) => {
        const expanded = open === op.id
        const editable = op.tool === 'bevel' || op.tool === 'chamfer' || op.tool === 'loopCut' || op.tool === 'inset' || op.tool === 'subdivide' || op.tool === 'merge'
        return (
          <div key={op.id} className="rounded border border-white/10 px-2 py-1.5">
            <div className="flex items-center gap-1">
              <button
                type="button"
                aria-pressed={op.enabled}
                aria-label={op.enabled ? `Disable ${op.label}` : `Enable ${op.label}`}
                className={`rounded px-1.5 py-0.5 text-[10px] ${op.enabled ? 'bg-[#8ee0c6] text-[#10241c]' : 'bg-white/10 text-muted-foreground'}`}
                disabled={object.locked}
                onClick={() => engine.execute('set_edit_op_enabled', { id: object.id, opId: op.id, enabled: !op.enabled }, { source: 'human' })}
              >
                {op.enabled ? 'On' : 'Off'}
              </button>
              <button type="button" className="min-w-0 flex-1 truncate text-left text-xs" onClick={() => setOpen(expanded ? null : op.id)}>
                {op.label}{op.warning ? ' · skipped' : ''}
              </button>
              {editable && (
                <button type="button" className="px-1 text-[11px] text-muted-foreground" aria-label={expanded ? `Collapse ${op.label}` : `Expand ${op.label}`} onClick={() => setOpen(expanded ? null : op.id)}>
                  {expanded ? '▾' : '▸'}
                </button>
              )}
              <button
                type="button"
                aria-label={`Remove ${op.label}`}
                className="px-1 text-muted-foreground hover:text-foreground"
                disabled={object.locked}
                onClick={() => engine.execute('remove_edit_op', { id: object.id, opId: op.id }, { source: 'human' })}
              >
                ×
              </button>
            </div>
            {expanded && editable && <EditOpFields objectId={object.id} op={op} locked={object.locked} />}
          </div>
        )
      })}
    </section>
  )
}

function EditOpFields({ objectId, op, locked }: { objectId: string; op: NonNullable<SceneObject['editStack']>['ops'][number]; locked: boolean }) {
  const set = (patch: Record<string, unknown>) => {
    engine.execute('set_edit_op', { id: objectId, opId: op.id, ...patch }, { source: 'human', coalesceKey: `edit:${objectId}:${op.id}:${Object.keys(patch)[0]}` })
  }
  const num = (key: string, fallback: number) => (typeof op.args[key] === 'number' ? op.args[key] as number : fallback)
  return (
    <div className="mt-2 space-y-1">
      {(op.tool === 'bevel' || op.tool === 'chamfer') && (
        <NumericField wide label="Width" value={num('width', 0.1)} step={0.01} min={0.001} disabled={locked} onCommit={(width) => set({ width })} />
      )}
      {op.tool === 'bevel' && (
        <>
          <NumericField wide label="Segments" value={num('segments', 3)} step={1} min={1} max={12} disabled={locked} onCommit={(segments) => set({ segments: Math.round(segments) })} />
          <NumericField wide label="Profile" value={num('profile', 0.65)} step={0.05} min={0} max={1} disabled={locked} onCommit={(profile) => set({ profile })} />
        </>
      )}
      {(op.tool === 'loopCut' || op.tool === 'subdivide') && (
        <NumericField wide label="Cuts" value={num('cuts', 1)} step={1} min={1} max={16} disabled={locked} onCommit={(cuts) => set({ cuts: Math.round(cuts) })} />
      )}
      {op.tool === 'loopCut' && (
        <NumericField wide label="Slide" value={num('slide', 0.5)} step={0.05} min={0.05} max={0.95} disabled={locked} onCommit={(slide) => set({ slide })} />
      )}
      {op.tool === 'inset' && (
        <>
          <NumericField wide label="Thickness" value={Math.abs(num('thickness', 0.1))} step={0.01} min={0.001} disabled={locked} onCommit={(thickness) => set({ thickness })} />
          <NumericField wide label="Depth" value={num('depth', 0)} step={0.01} disabled={locked} onCommit={(depth) => set({ depth })} />
          <button type="button" className="rounded bg-white/10 px-2 py-0.5 text-[11px]" disabled={locked} onClick={() => set({ outset: num('thickness', 0.1) >= 0, thickness: Math.abs(num('thickness', 0.1)) })}>
            {num('thickness', 0.1) < 0 ? 'Outset' : 'Inset'}
          </button>
          <label className="flex items-center gap-1 text-[11px] text-muted-foreground">
            <input type="checkbox" checked={op.args.individual !== false} disabled={locked} onChange={(event) => set({ individual: event.target.checked })} />
            Individual
          </label>
        </>
      )}
      {op.tool === 'merge' && (
        <>
          <div className="flex flex-wrap gap-1">
            {(['center', 'first', 'last', 'distance'] as const).map((mode) => (
              <button key={mode} type="button" className={`rounded px-1.5 py-0.5 text-[10px] ${op.args.mode === mode || (!op.args.mode && mode === 'center') ? 'bg-[#8ee0c6] text-[#10241c]' : 'bg-white/10'}`} disabled={locked} onClick={() => set({ mergeMode: mode })}>
                {mode === 'center' ? 'At Center' : mode === 'first' ? 'At First' : mode === 'last' ? 'At Last' : 'By Distance'}
              </button>
            ))}
          </div>
          <NumericField wide label="Distance" value={num('threshold', 0.001)} step={0.001} min={0} disabled={locked} onCommit={(threshold) => set({ threshold })} />
        </>
      )}
    </div>
  )
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2 rounded-md border border-white/10 bg-[#10141b] px-2 py-2">
      <h3 className="text-[10px] font-medium tracking-[0.16em] text-muted-foreground uppercase">{title}</h3>
      {children}
    </section>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="text-[10px] font-medium tracking-[0.16em] text-muted-foreground uppercase">{title}</h3>
      {children}
    </section>
  )
}

function ResetButton({ label, disabled, onClick }: { label: string; disabled?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      title={`Reset ${label}`}
      aria-label={`Reset ${label}`}
      disabled={disabled}
      className="grid size-6 shrink-0 place-items-center rounded text-muted-foreground hover:bg-white/10 hover:text-foreground disabled:opacity-40"
      onClick={onClick}
    >
      <RotateCcw className="size-3" />
    </button>
  )
}

function Vec3Fields({
  label,
  value,
  step,
  min,
  max,
  disabled,
  onCommit,
  onPreview,
}: {
  label: string
  value: Vec3
  step: number
  min?: number
  max?: number
  disabled?: boolean
  onCommit: (axis: 'x' | 'y' | 'z', value: number) => void
  onPreview: (axis: 'x' | 'y' | 'z', value: number) => void
}) {
  return (
    <div className="space-y-1">
      <div className="text-[11px] text-muted-foreground">{label}</div>
      <div className="grid grid-cols-3 gap-1">
        {(['x', 'y', 'z'] as const).map((axis) => (
          <NumericField
            key={axis}
            label={axis.toUpperCase()}
            value={value[axis]}
            step={step}
            min={min}
            max={max}
            disabled={disabled}
            onPreview={(next) => onPreview(axis, next)}
            onCommit={(next) => onCommit(axis, next)}
          />
        ))}
      </div>
    </div>
  )
}

function MaterialSlider({ label, value, min = 0, max = 1, disabled, onChange }: { label: string; value: number; min?: number; max?: number; disabled?: boolean; onChange: (value: number) => void }) {
  return (
    <label className="grid grid-cols-[4.5rem_1fr_2rem] items-center gap-2 text-[11px] text-muted-foreground">
      {label}
      <Slider disabled={disabled} min={min} max={max} step={0.01} value={[value]} onValueChange={([next]) => onChange(next)} aria-label={label} />
      <span className="font-mono text-foreground">{formatNumber(value, 2)}</span>
    </label>
  )
}

function ExtrudeControl({ id, faceIndex, disabled }: { id: string; faceIndex: number; disabled: boolean }) {
  return (
    <button
      type="button"
      disabled={disabled}
      className="h-8 w-full rounded-md bg-[#8ee0c6] text-xs font-medium text-[#10241c] disabled:opacity-40"
      onClick={() => requestModalExtrude(id, faceIndex)}
    >
      Extrude face
    </button>
  )
}

function commitTransform(id: string, channel: 'position' | 'rotation' | 'scale', axis: 'x' | 'y' | 'z', value: number) {
  setDragging(id, false)
  const key = channel === 'position' ? 'pos' : channel === 'rotation' ? 'rot' : 'scl'
  engine.execute('set_transform', { id, [channel]: { [axis]: value } }, { source: 'human', coalesceKey: `${key}:${id}` })
}

function preview(id: string, channel: 'position' | 'rotation' | 'scale', axis: 'x' | 'y' | 'z', value: number) {
  const node = getNode(id)
  if (!node) return
  setDragging(id, true)
  if (channel === 'position') node.position[axis] = value
  else if (channel === 'scale') node.scale[axis] = value
  else node.rotation[axis] = (value * Math.PI) / 180
}

function liveTransform(object: SceneObject, live: number): Transform {
  void live
  const node = getNode(object.id)
  if (!node || !isDragging(object.id)) return object.transform
  return {
    position: { x: node.position.x, y: node.position.y, z: node.position.z },
    rotation: {
      x: THREE.MathUtils.radToDeg(node.rotation.x),
      y: THREE.MathUtils.radToDeg(node.rotation.y),
      z: THREE.MathUtils.radToDeg(node.rotation.z),
    },
    scale: { x: node.scale.x, y: node.scale.y, z: node.scale.z },
  }
}
