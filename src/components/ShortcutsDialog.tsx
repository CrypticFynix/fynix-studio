import { Dialog, DialogContent, DialogHeader, DialogTitle } from './ui/dialog.tsx'

const SHORTCUTS = [
  ['T / R / S', 'Translate, rotate, scale'],
  ['Tab', 'Toggle Object mode and Edit mode'],
  ['D', 'Draw mode. A selected face becomes the plane'],
  ['Click a face', 'Draw on that face'],
  ['Enter', 'Finish the stroke'],
  ['1 / 2 / 3 / 4', 'Edit mode: auto, vertex, edge, face'],
  ['E', 'Extrude the selected face with the mouse'],
  ['Fill', 'Two vertices, or a loop of vertices or edges'],
  ['Alt', 'Suspend snapping while drawing'],
  ['Click / Enter', 'Confirm the extrusion'],
  ['Right-click', 'Cancel the extrusion'],
  ['Middle drag', 'Orbit. In Draw mode this leaves Draw and keeps the view'],
  ['Shift + middle drag', 'Pan, including while drawing'],
  ['Scroll', 'Zoom'],
  ['F', 'Frame the selection'],
  ['Delete', 'Delete the selection'],
  ['Ctrl/Cmd D', 'Duplicate'],
  ['Ctrl/Cmd G', 'Group'],
  ['Ctrl/Cmd Z', 'Undo'],
  ['Ctrl/Cmd Shift Z', 'Redo'],
  ['Ctrl/Cmd Y', 'Redo'],
  ['Ctrl/Cmd A', 'Select all'],
  ['Escape', 'Cancel the stroke and clear acquired points, or clear selection'],
  ['/', 'Focus the prompt'],
]

export function ShortcutsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Shortcuts</DialogTitle>
        </DialogHeader>
        <ul className="space-y-2">
          {SHORTCUTS.map(([keys, label]) => (
            <li key={keys} className="flex items-center justify-between gap-4 text-sm">
              <span>{label}</span>
              <kbd className="rounded border border-border bg-secondary px-2 py-0.5 font-mono text-[11px]">{keys}</kbd>
            </li>
          ))}
        </ul>
        <p className="mt-4 text-xs leading-relaxed text-muted-foreground">
          The gizmo, these keys, and <code>window.aiModeler.executeCommand</code> (also <code>window.fynixStudio</code>) all write the same undoable history.
        </p>
      </DialogContent>
    </Dialog>
  )
}
