/** Keep the faded fraction of the grid stable as the camera distance changes. */
export function gridFadeDistance(cameraDistance: number) {
  const distance = Math.max(cameraDistance, 0.5)
  return distance * 3.4
}

export function gridFadeRatio(cameraDistance: number) {
  return gridFadeDistance(cameraDistance) / Math.max(cameraDistance, 0.5)
}
