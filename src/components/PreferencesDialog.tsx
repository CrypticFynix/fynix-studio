import { useEffect, useState } from 'react'
import {
  ACTION_IDS,
  ACTION_LABELS,
  applyRebind,
  chordFromEvent,
  conflictFor,
  formatChord,
  resetAction,
  resetAllKeymap,
  type ActionId,
  type Chord,
} from '../core/keymap.ts'
import { replaceKeymap, useKeymap } from '../lib/keybindings.ts'
import { APP_VERSION, checkForUpdates, downloadUpdate, installUpdate, useUpdateState } from '../lib/updates.ts'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from './ui/dialog.tsx'

export function AboutDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>About Fynix Studio</DialogTitle>
        </DialogHeader>
        <p className="text-sm leading-relaxed text-muted-foreground">
          Fynix Studio {APP_VERSION} is a desktop 3D studio where a person and an AI agent edit the same scene through one command bus. Length is meters, Y is up, and +Z faces the default camera.
        </p>
      </DialogContent>
    </Dialog>
  )
}

export function PreferencesDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const keymap = useKeymap()
  const updates = useUpdateState()
  const [listening, setListening] = useState<ActionId | null>(null)
  const [conflict, setConflict] = useState<{ action: ActionId; chord: Chord; other: ActionId } | null>(null)

  useEffect(() => {
    if (!open) {
      setListening(null)
      setConflict(null)
    }
  }, [open])

  useEffect(() => {
    if (!listening) return
    const onKey = (event: KeyboardEvent) => {
      event.preventDefault()
      event.stopPropagation()
      if (event.key === 'Escape') {
        setListening(null)
        return
      }
      const chord = chordFromEvent(event)
      if (!chord) return
      const other = conflictFor(keymap, listening, chord)
      if (other) setConflict({ action: listening, chord, other })
      else replaceKeymap(applyRebind(keymap, listening, chord, 'replace'))
      setListening(null)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [keymap, listening])

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[min(560px,calc(100%-2rem))]">
        <DialogHeader>
          <DialogTitle>Preferences</DialogTitle>
        </DialogHeader>
        <section className="mb-4 rounded-lg border border-border bg-secondary/40 p-3">
          <h3 className="text-sm font-medium">Updates</h3>
          <p className="mt-1 text-xs text-muted-foreground">Version {updates.currentVersion || APP_VERSION}</p>
          <p className="mt-1 text-xs text-[#d5dbe6]">{updates.message ?? 'Check GitHub Releases for a newer installed build.'}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button
              type="button"
              className="rounded-full bg-[#8ee0c6] px-3 py-1 text-xs text-[#10241c]"
              onClick={() => void checkForUpdates()}
            >
              Check for Updates
            </button>
            {updates.status === 'available' && (
              <button type="button" className="rounded-full border border-white/15 px-3 py-1 text-xs" onClick={() => void downloadUpdate()}>
                Download
              </button>
            )}
            {updates.status === 'downloaded' && (
              <button type="button" className="rounded-full border border-white/15 px-3 py-1 text-xs" onClick={() => void installUpdate()}>
                Restart to Update
              </button>
            )}
          </div>
        </section>
        <p className="mb-3 text-xs leading-relaxed text-muted-foreground">
          Fill is F. Frame selection is Home. Z cycles Wireframe, Solid, and Rendered. Click a binding, then press the new key. Hold Ctrl, Shift, or Alt to include it.
        </p>
        <h3 className="mb-2 text-sm font-medium">Keybindings</h3>
        <ul className="max-h-[min(420px,50vh)] space-y-1 overflow-y-auto pr-1">
          {ACTION_IDS.map((id) => (
            <li key={id} className="flex items-center justify-between gap-3 rounded-md px-1 py-1 text-sm hover:bg-secondary/60">
              <span>{ACTION_LABELS[id]}</span>
              <span className="flex items-center gap-1">
                <button
                  type="button"
                  className={`rounded border px-2 py-0.5 font-mono text-[11px] ${listening === id ? 'border-[#8ee0c6] text-[#8ee0c6]' : 'border-border bg-secondary'}`}
                  onClick={() => {
                    setConflict(null)
                    setListening(id)
                  }}
                >
                  {listening === id ? 'Press a key' : formatChord(keymap[id])}
                </button>
                <button
                  type="button"
                  className="rounded px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-secondary hover:text-foreground"
                  onClick={() => replaceKeymap(resetAction(keymap, id))}
                >
                  Reset
                </button>
              </span>
            </li>
          ))}
        </ul>
        {conflict && (
          <div className="mt-3 rounded-lg border border-[#e3a15a]/40 bg-[#2a2014] p-3 text-sm">
            <p>
              {formatChord(conflict.chord)} is used by {ACTION_LABELS[conflict.other]}.
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                type="button"
                className="rounded-full bg-[#8ee0c6] px-3 py-1 text-xs text-[#10241c]"
                onClick={() => {
                  replaceKeymap(applyRebind(keymap, conflict.action, conflict.chord, 'swap'))
                  setConflict(null)
                }}
              >
                Swap
              </button>
              <button
                type="button"
                className="rounded-full border border-white/15 px-3 py-1 text-xs"
                onClick={() => {
                  replaceKeymap(applyRebind(keymap, conflict.action, conflict.chord, 'replace'))
                  setConflict(null)
                }}
              >
                Replace
              </button>
              <button type="button" className="rounded-full px-3 py-1 text-xs text-muted-foreground" onClick={() => setConflict(null)}>
                Cancel
              </button>
            </div>
          </div>
        )}
        <button
          type="button"
          className="mt-4 rounded-full border border-white/15 px-3 py-1 text-xs text-[#d5dbe6] hover:bg-white/10"
          onClick={() => {
            replaceKeymap(resetAllKeymap())
            setConflict(null)
            setListening(null)
          }}
        >
          Reset all to defaults
        </button>
      </DialogContent>
    </Dialog>
  )
}
