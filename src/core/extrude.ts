export function projectExtrudeDistance(
  pointerDelta: { x: number; y: number },
  normalPixels: { x: number; y: number },
  snap: number | null,
): number {
  const lengthSq = normalPixels.x * normalPixels.x + normalPixels.y * normalPixels.y
  let distance = lengthSq < 4
    ? -pointerDelta.y / 120
    : (pointerDelta.x * normalPixels.x + pointerDelta.y * normalPixels.y) / lengthSq
  if (snap != null && snap > 0 && Number.isFinite(snap)) distance = Math.round(distance / snap) * snap
  if (!Number.isFinite(distance) || Object.is(distance, -0)) return 0
  return distance
}

export function formatExtrudeHud(distance: number) {
  const shown = Number.isFinite(distance) ? distance : 0
  const magnitude = Math.abs(shown).toFixed(2)
  const signed = shown < 0 && magnitude !== '0.00' ? `-${magnitude}` : `+${magnitude}`
  return `Extrude: ${signed} m — Click to confirm · Esc / Right-click to cancel`
}
