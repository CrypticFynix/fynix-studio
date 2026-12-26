let depth = 0
const listeners = new Set<() => void>()

function emit() {
  for (const listener of listeners) listener()
}

export function beginPivotEdit() {
  depth += 1
  emit()
}

export function endPivotEdit() {
  depth = Math.max(0, depth - 1)
  emit()
}

export function isPivotEditing() {
  return depth > 0
}

export function subscribePivotEdit(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
