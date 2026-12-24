// G-code for GRBL-family controllers with a rotary A axis (FluidNC, grblHAL).
import { DEFAULT_CUT } from './toolpath.js';

const f3 = (v) => { const s = v.toFixed(3); return (s.includes('.') ? s.replace(/\.?0+$/, '') : s).replace(/^-0$/, '0'); };

/** Pick the full-turn offset that rotates least while staying inside the cable limit. */
function turnOffset(pts, current, limit) {
  let lo = Infinity, hi = -Infinity;
  for (const p of pts) { lo = Math.min(lo, p[2]); hi = Math.max(hi, p[2]); }
  let best = null;
  for (let k = -6; k <= 6; k++) {
    if (lo + 360 * k < -limit || hi + 360 * k > limit) continue;
    const d = Math.abs(pts[0][2] + 360 * k - current);
    if (!best || d < best.d) best = { d, k };
  }
  if (!best) throw new Error(`One cut turns the knife ${Math.round(hi - lo)}°, more than the ±${limit}° limit allows`);
  return best.k * 360;
}

/**
 * @param {{pts:number[][]}[]} strokes
 * @param {object} options  cut settings, plus `dry` to trace with the knife up and stopped
 * @returns {{lines:string[], seconds:number, cutMm:number, travelMm:number, bounds:object, strokeAtLine:number[]}}
 */
export function toGcode(strokes, options = {}) {
  const o = { ...DEFAULT_CUT, ...options };
  const lines = ['G21 G90 G94 G17 G54', 'M5', `G0 Z${f3(o.zTravel)}`], strokeAtLine = [-1, -1, -1];
  const bounds = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  let at = [0, 0, 0], seconds = 0, cutMm = 0, travelMm = 0, idx = -1;
  const emit = (l) => { lines.push(l); strokeAtLine.push(idx); };
  if (!o.dry) { emit('M3 S1000'); emit('G4 P1'); seconds += 1; }
  const zTime = (2 * Math.abs(o.zTravel - o.zCut)) / (o.plungeFeed / 60);
  strokes.forEach((s, i) => {
    idx = i;
    const k = turnOffset(s.pts, at[2], o.maxTurn), pts = s.pts.map((p) => [p[0], p[1], p[2] + k]);
    const d0 = Math.hypot(pts[0][0] - at[0], pts[0][1] - at[1]);
    travelMm += d0;
    seconds += Math.max(d0 / (o.rapid / 60), Math.abs(pts[0][2] - at[2]) / (o.maxTurnRate / 60)) + 0.1;
    emit(`G0 X${f3(pts[0][0])} Y${f3(pts[0][1])} A${f3(pts[0][2])}`);
    if (!o.dry) { emit(`G1 Z${f3(o.zCut)} F${f3(o.plungeFeed)}`); seconds += zTime; }
    for (let j = 0; j < pts.length; j++) {
      const [x, y, a] = pts[j];
      bounds.x0 = Math.min(bounds.x0, x); bounds.y0 = Math.min(bounds.y0, y);
      bounds.x1 = Math.max(bounds.x1, x); bounds.y1 = Math.max(bounds.y1, y);
      if (!j) continue;
      const d = Math.hypot(x - pts[j - 1][0], y - pts[j - 1][1]), da = Math.abs(a - pts[j - 1][2]);
      // GRBL applies F to the combined XYA length, so scale it to hold the speed along the cloth.
      const minutes = Math.max(d / o.feed, da / o.maxTurnRate, 1e-7);
      emit(`G1 X${f3(x)} Y${f3(y)} A${f3(a)} F${Math.max(1, Math.round(Math.hypot(d, da) / minutes))}`);
      seconds += minutes * 60;
      cutMm += d;
    }
    if (!o.dry) emit(`G0 Z${f3(o.zTravel)}`);
    at = pts[pts.length - 1];
  });
  idx = strokes.length;
  emit('M5');
  emit(`G0 Z${f3(o.zTravel)}`);
  emit('G0 X0 Y0 A0');
  return { lines, seconds, cutMm, travelMm, bounds, strokeAtLine };
}

/** Problems that must stop a job from being sent. */
export function checkBounds(bounds, bed) {
  if (!Number.isFinite(bounds.x0)) return ['There is nothing to cut'];
  const over = [];
  if (bounds.x0 < 0 || bounds.x1 > bed.w) over.push(`X runs from ${bounds.x0.toFixed(1)} to ${bounds.x1.toFixed(1)} mm, but the bed is 0 to ${bed.w}`);
  if (bounds.y0 < 0 || bounds.y1 > bed.h) over.push(`Y runs from ${bounds.y0.toFixed(1)} to ${bounds.y1.toFixed(1)} mm, but the bed is 0 to ${bed.h}`);
  return over;
}
