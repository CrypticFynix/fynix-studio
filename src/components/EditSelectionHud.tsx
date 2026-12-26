import { useEngine } from '../hooks/useEngine.ts'
import { editOpIdForSelection } from '../core/editGeometry.ts'
import { flipBevelProfile } from '../core/modelTools.ts'
import { isModelToolActive } from '../lib/modelToolSession.ts'
import { engine } from '../studio.ts'
import type { EditOp } from '../core/types.ts'

export function EditSelectionHud() {
  const snap = useEngine()
  if (snap.view.editorMode !== 'edit' || isModelToolActive()) return null
  const sub = snap.scene.subSelection
  const object = sub ? snap.scene.objects[sub.objectId] : undefined
  const opId = editOpIdForSelection(object, sub)
  const op = object?.editStack?.ops.find((item) => item.id === opId)
  if (!object || !op) return null
  return <EditOpBar objectId={object.id} op={op} locked={object.locked} />
}

function EditOpBar({ objectId, op, locked }: { objectId: string; op: EditOp; locked: boolean }) {
  const set = (patch: Record<string, unknown>) => {
    engine.execute('set_edit_op', { id: objectId, opId: op.id, ...patch }, { source: 'human', coalesceKey: `edit:${objectId}:${op.id}:${Object.keys(patch)[0]}` })
  }
  const num = (key: string, fallback: number) => (typeof op.args[key] === 'number' ? op.args[key] as number : fallback)
  const profile = num('profile', 0.65)
  return (
    <div className="pointer-events-auto absolute bottom-16 left-1/2 z-30 flex -translate-x-1/2 flex-wrap items-center gap-2 rounded-2xl border border-[#8ee0c6]/40 bg-[#10241c]/95 px-3 py-2 text-[12px] text-[#d7efe4] shadow-lg" aria-label={`${op.label} edit`}>
      <span className="font-medium">{op.label}</span>
      {(op.tool === 'bevel' || op.tool === 'chamfer') && <Field label="Width" value={num('width', 0.1)} step={0.01} disabled={locked} onChange={(width) => set({ width })} />}
      {op.tool === 'bevel' && (
        <>
          <Field label="Segments" value={num('segments', 3)} step={1} disabled={locked} onChange={(segments) => set({ segments: Math.max(1, Math.round(segments)) })} />
          <Field label="Profile" value={profile} step={0.05} disabled={locked} onChange={(next) => set({ profile: Math.min(1, Math.max(-1, next)) })} />
          <button type="button" className="rounded bg-white/10 px-2 py-0.5" disabled={locked} onClick={() => set({ profile: flipBevelProfile(profile) })}>Flip</button>
        </>
      )}
      {op.tool === 'extrude' && (
        <>
          <Field label="Depth" value={num('distance', 0)} step={0.01} disabled={locked} onChange={(distance) => set({ distance })} />
          <Field label="Scale" value={num('scale', 1)} step={0.05} disabled={locked} onChange={(scale) => set({ scale })} />
        </>
      )}
      {(op.tool === 'loopCut' || op.tool === 'subdivide') && <Field label="Cuts" value={num('cuts', 1)} step={1} disabled={locked} onChange={(cuts) => set({ cuts: Math.max(1, Math.round(cuts)) })} />}
      {op.tool === 'loopCut' && <Field label="Slide" value={num('slide', 0.5)} step={0.05} disabled={locked} onChange={(slide) => set({ slide: Math.min(0.95, Math.max(0.05, slide)) })} />}
      {op.tool === 'inset' && (
        <>
          <Field label="Thickness" value={Math.abs(num('thickness', 0.1))} step={0.01} disabled={locked} onChange={(thickness) => set({ thickness })} />
          <Field label="Depth" value={num('depth', 0)} step={0.01} disabled={locked} onChange={(depth) => set({ depth })} />
          <button type="button" className="rounded bg-white/10 px-2 py-0.5" disabled={locked} onClick={() => set({ outset: num('thickness', 0.1) >= 0, thickness: Math.abs(num('thickness', 0.1)) })}>
            {num('thickness', 0.1) < 0 ? 'Outset' : 'Inset'}
          </button>
          <label className="flex items-center gap-1">
            <input type="checkbox" checked={op.args.individual !== false} disabled={locked} onChange={(event) => set({ individual: event.target.checked })} />
            Individual
          </label>
        </>
      )}
      {op.tool === 'merge' && (
        <>
          {(['center', 'first', 'last', 'distance'] as const).map((mode) => (
            <button key={mode} type="button" className={`rounded px-2 py-0.5 ${op.args.mode === mode || (!op.args.mode && mode === 'center') ? 'bg-[#8ee0c6] text-[#10241c]' : 'bg-white/10'}`} disabled={locked} onClick={() => set({ mergeMode: mode })}>
              {mode === 'center' ? 'At Center' : mode === 'first' ? 'At First' : mode === 'last' ? 'At Last' : 'By Distance'}
            </button>
          ))}
          <Field label="Distance" value={num('threshold', 0.001)} step={0.001} disabled={locked} onChange={(threshold) => set({ threshold })} />
        </>
      )}
      <button
        type="button"
        aria-pressed={op.enabled}
        className={`rounded px-2 py-0.5 ${op.enabled ? 'bg-[#8ee0c6] text-[#10241c]' : 'bg-white/10'}`}
        disabled={locked}
        onClick={() => engine.execute('set_edit_op_enabled', { id: objectId, opId: op.id, enabled: !op.enabled }, { source: 'human' })}
      >
        {op.enabled ? 'On' : 'Off'}
      </button>
      <button type="button" className="rounded bg-white/10 px-2 py-0.5" disabled={locked} onClick={() => engine.execute('remove_edit_op', { id: objectId, opId: op.id }, { source: 'human' })}>Remove</button>
      <button type="button" className="rounded bg-white/10 px-2 py-0.5" disabled={locked} onClick={() => engine.execute('bake_edit_stack', { id: objectId }, { source: 'human' })}>Bake</button>
    </div>
  )
}

function Field({ label, value, step, disabled, onChange }: { label: string; value: number; step: number; disabled: boolean; onChange: (value: number) => void }) {
  return (
    <label className="flex items-center gap-1">
      {label}
      <input
        aria-label={label}
        type="number"
        step={step}
        disabled={disabled}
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
