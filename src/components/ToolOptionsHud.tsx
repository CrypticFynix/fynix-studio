import { useEffect, useSyncExternalStore } from 'react'
import { useEngine } from '../hooks/useEngine.ts'
import { GEOMETRY_FIELDS, defaultGeometry } from '../core/geometry.ts'
import { isModelToolActive } from '../lib/modelToolSession.ts'
import { isExtruding, subscribeExtrudeStructure } from '../lib/extrudeSession.ts'
import { editOpIdForSelection } from '../core/editGeometry.ts'
import { engine } from '../studio.ts'
import { cancelRevolve, revolveSession, subscribeRevolve, updateRevolve } from '../lib/revolveSession.ts'
import { pickReferenceImageFile, replaceReferenceImageFromFile } from '../lib/referenceImageFile.ts'

export function PrimitiveOptionsHud() {
  const snap = useEngine()
  const extruding = useSyncExternalStore(subscribeExtrudeStructure, isExtruding, () => false)
  if (isModelToolActive() || extruding) return null
  const sub = snap.scene.subSelection
  const selectedId = snap.scene.selection[snap.scene.selection.length - 1]
  const object = selectedId ? snap.scene.objects[selectedId] : undefined
  if (!object?.geometry || !object.primitive) return null
  if (snap.view.editorMode === 'edit' && sub && editOpIdForSelection(object, sub)) return null
  const fields = GEOMETRY_FIELDS[object.geometry.type]
  const record = object.geometry as unknown as Record<string, number>
  return (
    <div className="pointer-events-auto absolute bottom-16 left-1/2 z-30 flex -translate-x-1/2 flex-wrap items-center gap-2 rounded-2xl border border-[#8ee0c6]/40 bg-[#10241c]/95 px-3 py-2 text-[12px] text-[#d7efe4] shadow-lg" aria-label={`${object.name} options`}>
      <span className="font-medium capitalize">{object.primitive === 'box' ? 'Cube' : object.primitive}</span>
      {fields.map((field) => (
        <label key={field.key} className="flex items-center gap-1">
          {field.label}
          <input
            aria-label={field.label}
            type="number"
            step={field.step}
            min={field.min}
            max={field.max}
            disabled={object.locked}
            value={record[field.key] ?? 0}
            className="w-16 rounded bg-black/40 px-1 py-0.5 font-mono text-white outline-none"
            onChange={(event) => {
              const next = Number(event.target.value)
              if (!Number.isFinite(next)) return
              engine.execute('set_geometry_params', { id: object.id, [field.key]: field.integer ? Math.round(next) : next }, { source: 'human', coalesceKey: `geo:${object.id}:${field.key}` })
            }}
          />
        </label>
      ))}
      <button
        type="button"
        className="rounded bg-white/10 px-2 py-0.5"
        disabled={object.locked}
        onClick={() => {
          const defaults = defaultGeometry(object.primitive!)
          engine.execute('set_geometry_params', { id: object.id, ...defaults }, { source: 'human' })
        }}
      >
        Reset
      </button>
    </div>
  )
}

export function ReferenceImageHud() {
  const snap = useEngine()
  const selectedId = snap.scene.selection[snap.scene.selection.length - 1]
  const object = selectedId ? snap.scene.objects[selectedId] : undefined
  if (!object || object.kind !== 'image' || !object.image || snap.view.editorMode !== 'object') return null
  const image = object.image
  const set = (patch: Record<string, unknown>) => engine.execute('set_reference_image', { id: object.id, ...patch }, { source: 'human', coalesceKey: `image:${object.id}` })
  return (
    <div className="pointer-events-auto absolute bottom-16 left-1/2 z-30 flex -translate-x-1/2 flex-wrap items-center gap-2 rounded-2xl border border-[#8ee0c6]/40 bg-[#10241c]/95 px-3 py-2 text-[12px] text-[#d7efe4] shadow-lg" aria-label={`${object.name} reference image options`}>
      <span className="font-medium">Reference</span>
      <label className="flex items-center gap-1">
        Opacity
        <input
          aria-label="Opacity"
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={image.opacity}
          onChange={(event) => set({ opacity: Number(event.target.value) })}
        />
      </label>
      <button type="button" className={`rounded px-2 py-0.5 ${image.inFront ? 'bg-[#8ee0c6] text-[#10241c]' : 'bg-white/10'}`} onClick={() => set({ inFront: !image.inFront })}>
        {image.inFront ? 'Show in front' : 'Show behind'}
      </button>
      <button type="button" className={`rounded px-2 py-0.5 ${object.locked ? 'bg-[#8ee0c6] text-[#10241c]' : 'bg-white/10'}`} onClick={() => engine.execute('set_locked', { id: object.id, locked: !object.locked }, { source: 'human' })}>
        {object.locked ? 'Unlock' : 'Lock'}
      </button>
      <button type="button" className={`rounded px-2 py-0.5 ${image.flipped ? 'bg-[#8ee0c6] text-[#10241c]' : 'bg-white/10'}`} onClick={() => set({ flipped: !image.flipped })}>
        Flip horizontal
      </button>
      <button
        type="button"
        className="rounded bg-white/10 px-2 py-0.5"
        onClick={() => {
          void pickReferenceImageFile().then((file) => {
            if (file) void replaceReferenceImageFromFile(object.id, file)
          })
        }}
      >
        Replace image
      </button>
    </div>
  )
}

export function RevolveOptionsHud() {
  const snap = useEngine()
  const session = useSyncExternalStore(subscribeRevolve, revolveSession, revolveSession)
  const selectedId = snap.scene.selection[snap.scene.selection.length - 1]
  const object = selectedId ? snap.scene.objects[selectedId] : undefined
  useEffect(() => {
    if (!session.active || session.profile.length >= 2 || !object?.mesh) return
    const wire = object.mesh.wires?.[0]
    const profile = wire ? wire.map((index) => object.mesh!.positions[index]) : object.mesh.faces[0]?.map((index) => object.mesh!.positions[index]) ?? []
    if (profile.length >= 2) updateRevolve({ profile })
  }, [object, session.active, session.profile.length])
  if (session.active) {
    return (
      <div className="pointer-events-auto absolute bottom-16 left-1/2 z-30 flex -translate-x-1/2 flex-wrap items-center gap-2 rounded-2xl border border-[#8ee0c6]/40 bg-[#10241c]/95 px-3 py-2 text-[12px] text-[#d7efe4] shadow-lg" aria-label="Revolve options">
        <span className="font-medium">Revolve</span>
        <span>{session.profile.length} pts</span>
        {(['x', 'y', 'z'] as const).map((axis) => (
          <button key={axis} type="button" className={`rounded px-2 py-0.5 ${session.axis === axis ? 'bg-[#8ee0c6] text-[#10241c]' : 'bg-white/10'}`} onClick={() => updateRevolve({ axis, axisA: null, axisB: null })}>
            {axis.toUpperCase()}
          </button>
        ))}
        <Field label="Angle" value={session.angle} step={1} onChange={(angle) => updateRevolve({ angle })} />
        <Field label="Steps" value={session.steps} step={1} onChange={(steps) => updateRevolve({ steps: Math.max(3, Math.round(steps)) })} />
        <label className="flex items-center gap-1"><input type="checkbox" checked={session.capEnds} onChange={(event) => updateRevolve({ capEnds: event.target.checked })} />Cap</label>
        <label className="flex items-center gap-1"><input type="checkbox" checked={session.flipNormals} onChange={(event) => updateRevolve({ flipNormals: event.target.checked })} />Flip</label>
        <label className="flex items-center gap-1"><input type="checkbox" checked={session.mergeAxis} onChange={(event) => updateRevolve({ mergeAxis: event.target.checked })} />Merge axis</label>
        <button type="button" className="rounded bg-[#8ee0c6] px-2 py-0.5 font-medium text-[#10241c]" onClick={() => applyRevolve()}>Apply</button>
        <button type="button" className="rounded bg-white/10 px-2 py-0.5" onClick={() => { cancelRevolve(); engine.execute('set_select_tool', { tool: 'click' }, { source: 'system' }) }}>Cancel</button>
      </div>
    )
  }
  if (!object?.revolve) return null
  const params = object.revolve
  const set = (patch: Record<string, unknown>) => engine.execute('set_revolve_params', { id: object.id, ...patch }, { source: 'human', coalesceKey: `revolve:${object.id}` })
  return (
    <div className="pointer-events-auto absolute bottom-16 left-1/2 z-30 flex -translate-x-1/2 flex-wrap items-center gap-2 rounded-2xl border border-[#8ee0c6]/40 bg-[#10241c]/95 px-3 py-2 text-[12px] text-[#d7efe4] shadow-lg" aria-label="Revolve options">
      <span className="font-medium">Revolve</span>
      <Field label="Angle" value={params.angle} step={1} onChange={(angle) => set({ angle })} />
      <Field label="Steps" value={params.steps} step={1} onChange={(steps) => set({ steps: Math.max(3, Math.round(steps)) })} />
      <label className="flex items-center gap-1"><input type="checkbox" checked={params.capEnds} onChange={(event) => set({ capEnds: event.target.checked })} />Cap</label>
      <label className="flex items-center gap-1"><input type="checkbox" checked={params.flipNormals} onChange={(event) => set({ flipNormals: event.target.checked })} />Flip</label>
      <label className="flex items-center gap-1"><input type="checkbox" checked={params.mergeAxis} onChange={(event) => set({ mergeAxis: event.target.checked })} />Merge axis</label>
    </div>
  )
}

export function applyRevolve() {
  const session = revolveSession()
  if (!session.active || session.profile.length < 2) return false
  const args: Record<string, unknown> = {
    profile: session.profile,
    angle: session.angle,
    steps: session.steps,
    capEnds: session.capEnds,
    flipNormals: session.flipNormals,
    mergeAxis: session.mergeAxis,
  }
  if (session.axisA && session.axisB) {
    args.axisA = session.axisA
    args.axisB = session.axisB
  } else {
    args.axis = session.axis === 'edge' ? 'y' : session.axis
  }
  const result = engine.execute('revolve', args, { source: 'human' })
  if (result.ok) {
    cancelRevolve()
    engine.execute('set_select_tool', { tool: 'click' }, { source: 'system' })
  }
  return result.ok
}

function Field({ label, value, step, onChange }: { label: string; value: number; step: number; onChange: (value: number) => void }) {
  return (
    <label className="flex items-center gap-1">
      {label}
      <input
        aria-label={label}
        type="number"
        step={step}
        value={Number(value.toFixed(3))}
        className="w-16 rounded bg-black/40 px-1 py-0.5 font-mono text-white outline-none"
        onChange={(event) => {
          const next = Number(event.target.value)
          if (Number.isFinite(next)) onChange(next)
        }}
      />
    </label>
  )
}
