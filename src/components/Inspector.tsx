import { useMemo, useState, type ReactNode } from 'react'
import { GEOMETRY_FIELDS } from '../core/geometry.ts'
import { MATERIAL_PRESETS, PRESET_NAMES } from '../core/materials.ts'
import { summarize } from '../core/summary.ts'
import { isAncestor } from '../core/graph.ts'
import { useEngine } from '../hooks/useEngine.ts'
import { formatNumber } from '../lib/utils.ts'
import { getNode, setDragging } from '../lib/nodes.ts'
import { engine } from '../studio.ts'
import { NumericField } from './NumericField.tsx'
import { ScrollArea } from './ui/scroll-area.tsx'
import { Slider } from './ui/slider.tsx'
import { Switch } from './ui/switch.tsx'

export function Inspector() {
  const snap = useEngine()
  const summary = useMemo(() => summarize(snap.scene), [snap.scene])
  const primaryId = summary.primarySelection
  const object = primaryId ? snap.scene.objects[primaryId] : undefined
  const described = summary.objects.find((item) => item.id === primaryId)

  return (
    <aside className="flex h-full min-h-0 w-[300px] shrink-0 flex-col overflow-hidden border-l border-border bg-[#141820]">
      <div className="px-3 pt-3 pb-2">
        <div className="text-sm font-medium">Inspector</div>
        <div className="text-[11px] text-muted-foreground">
          {summary.selectedIds.length > 1 ? `${summary.selectedIds.length} selected` : 'Dimensions, material, bounds'}
        </div>
      </div>
      <ScrollArea className="min-h-0 flex-1">
        {!object || !described ? (
          <p className="px-3 py-6 text-sm leading-relaxed text-muted-foreground">
            Select something in the viewport or the outliner. Its position, parametric dimensions, and the bounds an agent sees show up here.
          </p>
        ) : (
          <div className="space-y-2 px-3 pb-3">
            <div>
              <NameField id={object.id} name={object.name} disabled={object.locked} />
              <button
                type="button"
                className="font-mono text-[11px] text-muted-foreground hover:text-foreground"
                onClick={() => void navigator.clipboard?.writeText(object.id)}
              >
                {object.id}
                {object.primitive ? ` · ${object.primitive}` : ' · group'}
              </button>
            </div>
            {snap.scene.subSelection?.objectId === object.id && (
              <p className="rounded-md bg-[#1c2a28] px-2 py-1.5 font-mono text-xs text-[#8ee0c6]">
                Selected: {object.name} › {snap.scene.subSelection.kind} #{snap.scene.subSelection.index}
              </p>
            )}
            {snap.scene.subSelection?.objectId === object.id && snap.scene.subSelection.kind === 'face' && (
              <Section title="Extrude face">
                <ExtrudeControl id={object.id} faceIndex={snap.scene.subSelection.index} disabled={object.locked} />
              </Section>
            )}
            {object.locked && <p className="rounded-md bg-secondary px-2 py-1.5 text-xs text-muted-foreground">Locked. Unlock it in the outliner to edit.</p>}
            <Section title="Local transform">
              <Vec3Fields
                label="Position"
                value={object.transform.position}
                step={0.1}
                disabled={object.locked}
                onPreview={(axis, next) => preview(object.id, 'position', axis, next)}
                onCommit={(axis, next) => commitTransform(object.id, 'position', axis, next)}
              />
              <Vec3Fields
                label="Rotation"
                value={object.transform.rotation}
                step={1}
                disabled={object.locked}
                onPreview={(axis, next) => preview(object.id, 'rotation', axis, next)}
                onCommit={(axis, next) => commitTransform(object.id, 'rotation', axis, next)}
              />
              <Vec3Fields
                label="Scale"
                value={object.transform.scale}
                step={0.05}
                min={0.001}
                max={1000}
                disabled={object.locked}
                onPreview={(axis, next) => preview(object.id, 'scale', axis, next)}
                onCommit={(axis, next) => commitTransform(object.id, 'scale', axis, next)}
              />
            </Section>
            <Section title="World bounds">
              <p className="font-mono text-[11px] leading-5 text-muted-foreground">
                Size {formatNumber(described.bounds.size.x, 2)} × {formatNumber(described.bounds.size.y, 2)} × {formatNumber(described.bounds.size.z, 2)} m
                <br />
                Center {formatNumber(described.bounds.center.x, 2)}, {formatNumber(described.bounds.center.y, 2)}, {formatNumber(described.bounds.center.z, 2)}
              </p>
            </Section>
            {object.kind === 'mesh' && object.geometry && (
              <Section title="Geometry">
                <div className="grid grid-cols-2 gap-x-2 gap-y-1">
                  {GEOMETRY_FIELDS[object.geometry.type].map((field) => {
                    const record = object.geometry as unknown as Record<string, number>
                    return (
                      <div key={field.key} className="min-w-0">
                        <div className="truncate text-[10px] text-muted-foreground">{field.label}</div>
                        <NumericField
                          label="·"
                          value={record[field.key] ?? 0}
                          step={field.step}
                          min={field.min}
                          max={field.max}
                          disabled={object.locked}
                          onCommit={(value) => engine.execute('set_geometry_params', { id: object.id, [field.key]: field.integer ? Math.round(value) : value }, { source: 'human', coalesceKey: `geo:${object.id}:${field.key}` })}
                        />
                      </div>
                    )
                  })}
                </div>
                <p className="text-[11px] text-muted-foreground">Drag a label to scrub. The object keeps its id.</p>
              </Section>
            )}
            {object.kind === 'mesh' && object.material && (
              <Section title="Material">
                <div className="flex flex-wrap gap-1.5">
                  {PRESET_NAMES.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      title={preset}
                      aria-label={preset}
                      disabled={object.locked}
                      className="size-5 rounded-full border border-white/20"
                      style={{ background: MATERIAL_PRESETS[preset].color }}
                      onClick={() => engine.execute('set_material', { id: object.id, preset }, { source: 'human' })}
                    />
                  ))}
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    aria-label="Color"
                    disabled={object.locked}
                    value={object.material.color}
                    className="h-8 w-10 cursor-pointer rounded border border-border bg-transparent"
                    onChange={(event) => engine.execute('set_material', { id: object.id, color: event.target.value }, { source: 'human', coalesceKey: `color:${object.id}` })}
                  />
                  <span className="font-mono text-xs">{object.material.color}</span>
                </div>
                <MaterialSlider label="Roughness" value={object.material.roughness} disabled={object.locked} onChange={(value) => engine.execute('set_material', { id: object.id, roughness: value }, { source: 'human', coalesceKey: `rough:${object.id}` })} />
                <MaterialSlider label="Metalness" value={object.material.metalness} disabled={object.locked} onChange={(value) => engine.execute('set_material', { id: object.id, metalness: value }, { source: 'human', coalesceKey: `metal:${object.id}` })} />
                <MaterialSlider label="Opacity" value={object.material.opacity} disabled={object.locked} onChange={(value) => engine.execute('set_material', { id: object.id, opacity: value }, { source: 'human', coalesceKey: `opacity:${object.id}` })} />
                <label className="flex items-center justify-between text-xs">
                  Wireframe
                  <Switch
                    checked={object.material.wireframe}
                    disabled={object.locked}
                    onCheckedChange={(checked) => engine.execute('set_material', { id: object.id, wireframe: checked }, { source: 'human' })}
                    aria-label="Wireframe"
                  />
                </label>
              </Section>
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
              {object.kind === 'group' && <p className="text-[11px] text-muted-foreground">{described.childIds.length} children</p>}
            </Section>
          </div>
        )}
      </ScrollArea>
    </aside>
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
  value: { x: number; y: number; z: number }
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

function MaterialSlider({ label, value, disabled, onChange }: { label: string; value: number; disabled?: boolean; onChange: (value: number) => void }) {
  return (
    <label className="grid grid-cols-[4.5rem_1fr_2rem] items-center gap-2 text-[11px] text-muted-foreground">
      {label}
      <Slider disabled={disabled} min={0} max={1} step={0.01} value={[value]} onValueChange={([next]) => onChange(next)} aria-label={label} />
      <span className="font-mono text-foreground">{formatNumber(value, 2)}</span>
    </label>
  )
}

function ExtrudeControl({ id, faceIndex, disabled }: { id: string; faceIndex: number; disabled: boolean }) {
  const [distance, setDistance] = useState(0.25)
  return (
    <div className="space-y-2">
      <NumericField label="Dist" value={distance} step={0.05} disabled={disabled} onCommit={setDistance} />
      <button
        type="button"
        disabled={disabled}
        className="h-8 w-full rounded-md bg-[#8ee0c6] text-xs font-medium text-[#10241c] disabled:opacity-40"
        onClick={() => engine.execute('extrude_face', { id, faceIndex, distance }, { source: 'human' })}
      >
        Extrude face (E)
      </button>
    </div>
  )
}

function commitTransform(id: string, channel: 'position' | 'rotation' | 'scale', axis: 'x' | 'y' | 'z', value: number) {
  setDragging(id, false)
  const key = channel === 'position' ? 'pos' : channel === 'rotation' ? 'rot' : 'scl'
  engine.execute('set_transform', { id, [channel]: { [axis]: value } }, { source: 'human', coalesceKey: `${key}:${id}` })
}

function NameField({ id, name, disabled }: { id: string; name: string; disabled: boolean }) {
  return (
    <input
      key={name}
      aria-label="Object name"
      defaultValue={name}
      disabled={disabled}
      className="h-8 w-full bg-transparent text-base font-medium outline-none disabled:opacity-60"
      onBlur={(event) => {
        const next = event.currentTarget.value.trim()
        if (!next || next === name) {
          event.currentTarget.value = name
          return
        }
        engine.execute('rename_object', { id, name: next }, { source: 'human' })
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur()
      }}
    />
  )
}

function preview(id: string, channel: 'position' | 'rotation' | 'scale', axis: 'x' | 'y' | 'z', value: number) {
  const node = getNode(id)
  if (!node) return
  setDragging(id, true)
  if (channel === 'position') node.position[axis] = value
  else if (channel === 'scale') node.scale[axis] = value
  else node.rotation[axis] = (value * Math.PI) / 180
}
