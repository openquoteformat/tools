/** The eased value `elapsed` ms into a tween from a to b; stays between a and b even if a frame time comes before the start. */
export function tweenAt(a, b, elapsed, ms) {
  const k = Math.min(1, Math.max(0, elapsed / ms));
  return a + (b - a) * (1 - (1 - k) ** 3);
}
