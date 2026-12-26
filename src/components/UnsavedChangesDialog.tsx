import { useSyncExternalStore } from 'react'
import { resolveUnsavedPrompt, subscribeUnsavedPrompt, unsavedPromptOpen } from '../lib/documentSession.ts'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from './ui/dialog.tsx'

export function UnsavedChangesDialog() {
  const open = useSyncExternalStore(subscribeUnsavedPrompt, unsavedPromptOpen, unsavedPromptOpen)

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) resolveUnsavedPrompt('cancel') }}>
      <DialogContent className="w-[min(420px,calc(100%-2rem))]" data-unsaved-dialog>
        <DialogHeader>
          <DialogTitle>Unsaved changes</DialogTitle>
        </DialogHeader>
        <p className="text-sm leading-relaxed text-muted-foreground">
          Save changes to this scene before closing?
        </p>
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <button
            type="button"
            className="rounded-full bg-[#8ee0c6] px-3 py-1 text-xs text-[#10241c]"
            onClick={() => resolveUnsavedPrompt('save')}
          >
            Save
          </button>
          <button
            type="button"
            className="rounded-full border border-white/15 px-3 py-1 text-xs"
            onClick={() => resolveUnsavedPrompt('dont-save')}
          >
            Don't Save
          </button>
          <button
            type="button"
            className="rounded-full px-3 py-1 text-xs text-muted-foreground hover:bg-white/10"
            onClick={() => resolveUnsavedPrompt('cancel')}
          >
            Cancel
          </button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
