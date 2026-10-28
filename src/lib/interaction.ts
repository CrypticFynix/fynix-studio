const gizmoGuard = { active: false, until: 0 }
let orbiting = false

export function gizmoBlocksPicking() {
  return gizmoGuard.active || performance.now() < gizmoGuard.until
}

export function armGizmo() {
  gizmoGuard.active = true
}

export function releaseGizmo() {
  gizmoGuard.active = false
  gizmoGuard.until = performance.now() + 250
}

export function blockPickingBriefly(ms = 250) {
  gizmoGuard.until = Math.max(gizmoGuard.until, performance.now() + ms)
}

export function setOrbiting(active: boolean) {
  orbiting = active
}

export function isOrbiting() {
  return orbiting
}

export function ignoreRaycast() {}
