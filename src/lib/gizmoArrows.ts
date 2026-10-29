/** True when the cone tip is at least as far from the origin as the base, on the same side. */
export function arrowPointsOutward(tip: number, base: number) {
  return Math.abs(tip) + 1e-5 >= Math.abs(base)
}

/** Mirror a flipped cone around its own center so the tip stays on the outer end. */
export function mirrorArrowEnd(tip: number, base: number) {
  const mid = (tip + base) / 2
  return { tip: mid * 2 - tip, base: mid * 2 - base }
}
