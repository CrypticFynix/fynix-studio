export const UNSAVED_BUTTONS = ['Save', "Don't Save", 'Cancel']

export const UNSAVED_DIALOG = {
  type: 'warning',
  buttons: UNSAVED_BUTTONS,
  defaultId: 2,
  cancelId: 2,
  noLink: true,
  title: 'Unsaved changes',
  message: 'Save changes to this scene before closing?',
  detail: 'Your latest edits have not been saved.',
}

/** @param {number} index */
export function choiceFromButtonIndex(index) {
  if (index === 0) return 'save'
  if (index === 1) return 'dont-save'
  return 'cancel'
}

/**
 * Pure close decision used by the window close path, Restart to Update, and New/Open.
 * @param {{ dirty: boolean, choice?: 'save' | 'dont-save' | 'cancel' | null, saveSucceeded?: boolean }} input
 * @returns {'close' | 'stay' | 'save-then-close'}
 */
export function closeDecision({ dirty, choice = null, saveSucceeded = false }) {
  if (!dirty) return 'close'
  if (choice === 'dont-save') return 'close'
  if (choice === 'save') return saveSucceeded ? 'close' : 'save-then-close'
  return 'stay'
}

export function shouldPromptUnsaved(dirty) {
  return Boolean(dirty)
}
