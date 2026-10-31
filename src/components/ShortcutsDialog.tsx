import { ACTION_IDS, ACTION_LABELS, formatChord } from '../core/keymap.ts'
import { useKeymap } from '../lib/keybindings.ts'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from './ui/dialog.tsx'

const POINTER = [
  ['Middle drag', 'Orbit. In Draw mode this leaves Draw and keeps the view'],
  ['Shift + middle drag', 'Pan, including while drawing'],
  ['Scroll', 'Zoom'],
  ['Alt', 'Suspend snapping while drawing'],
  ['Click a face', 'Draw on that face'],
  ['Right-click', 'Cancel the stroke or extrusion'],
]

export function ShortcutsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const keymap = useKeymap()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Shortcuts</DialogTitle>
        </DialogHeader>
        <ul className="max-h-[min(420px,55vh)] space-y-2 overflow-y-auto">
          {ACTION_IDS.map((id) => (
            <li key={id} className="flex items-center justify-between gap-4 text-sm">
              <span>{ACTION_LABELS[id]}</span>
              <kbd className="rounded border border-border bg-secondary px-2 py-0.5 font-mono text-[11px]">{formatChord(keymap[id])}</kbd>
            </li>
          ))}
          {POINTER.map(([keys, label]) => (
            <li key={keys} className="flex items-center justify-between gap-4 text-sm">
              <span>{label}</span>
              <kbd className="rounded border border-border bg-secondary px-2 py-0.5 font-mono text-[11px]">{keys}</kbd>
            </li>
          ))}
        </ul>
        <p className="mt-4 text-xs leading-relaxed text-muted-foreground">
          Change any of these in Preferences. The gizmo and <code>window.fynixStudio.executeCommand</code> write the same history.
        </p>
      </DialogContent>
    </Dialog>
  )
}
