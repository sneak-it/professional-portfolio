/** Fired when a typed word lands; the shader sends a ripple out from (x, y). */
export const PULSE_EVENT = 'terrain-pulse';
export interface PulseDetail {
  x: number;
  y: number;
}

const RISE_S = 0.2;
const SETTLE_S = 0.9;
const END_S = 2.8;
const SPEED = 0.45; // screen heights per second

/** Ripple strength (0 to 1) and ring radius (screen heights) `t` s after a word lands. */
export function pulseAt(t: number): { strength: number; radius: number } {
  if (!(t > 0 && t < END_S)) return { strength: 0, radius: 0 };
  const rise = Math.min(t / RISE_S, 1);
  const settle = Math.exp(-Math.max(t - RISE_S, 0) / SETTLE_S);
  return { strength: rise * rise * (3 - 2 * rise) * settle, radius: SPEED * t };
}
