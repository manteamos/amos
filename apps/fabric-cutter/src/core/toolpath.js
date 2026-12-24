// Turn placed pieces into knife strokes for a steered (tangential) blade.
import { area, closestOnPolygon, dedupe, dist, heading, pathLength, placer, pointInPolygon, signedArea, wrap180 } from './geom.js';

export const DEFAULT_CUT = {
  bladeWidth: 2,      // mm, front to back edge of the blade, centred on the A axis
  overcut: 0.8,       // mm the blade runs past each corner so threads separate
  cornerAngle: 25,    // deg; sharper turns lift the blade, rotate it, and plunge again
  notchDepth: 4,      // mm
  drillSize: 4,       // mm; drill holes are cut as a small cross
  feed: 12000,        // mm/min along the cut
  plungeFeed: 3000,   // mm/min
  rapid: 40000,       // mm/min; only used for the time estimate
  maxTurnRate: 40000, // deg/min limit for the A axis
  maxTurn: 400,       // deg either side of zero before the head's cable twists
  zCut: -0.5,         // mm; Z0 is the top of the felt
  zTravel: 12,        // mm
};

/** Split a path at corners sharper than `limit`. A smooth loop comes back as one closed run. */
export function splitRuns(path, closed, limit) {
  const p = dedupe(path, closed), n = p.length;
  if (n < 2) return [];
  const turn = (i) => Math.abs(wrap180(heading(p[i], p[(i + 1) % n]) - heading(p[(i - 1 + n) % n], p[i])));
  const corners = [];
  for (let i = closed ? 0 : 1; i < (closed ? n : n - 1); i++) if (turn(i) > limit) corners.push(i);
  if (closed && !corners.length) return [{ pts: [...p, p[0]], loop: true }];
  const cuts = closed ? [...corners, corners[0] + n] : [0, ...corners, n - 1], runs = [];
  for (let k = 0; k + 1 < cuts.length; k++) {
    const pts = [];
    for (let i = cuts[k]; i <= cuts[k + 1]; i++) pts.push(p[i % n]);
    runs.push({ pts, loop: false });
  }
  return runs;
}

/** Lengthen (d > 0) or shorten (d < 0) the start of a path along itself. */
function shiftStart(pts, d) {
  if (d >= 0) {
    const L = dist(pts[0], pts[1]);
    return [[pts[0][0] - ((pts[1][0] - pts[0][0]) / L) * d, pts[0][1] - ((pts[1][1] - pts[0][1]) / L) * d], ...pts.slice(1)];
  }
  let left = -d;
  for (let i = 0; i + 1 < pts.length; i++) {
    const L = dist(pts[i], pts[i + 1]);
    if (L > left) {
      const t = left / L;
      return [[pts[i][0] + (pts[i + 1][0] - pts[i][0]) * t, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * t], ...pts.slice(i + 1)];
    }
    left -= L;
  }
  return null;
}

/**
 * Path of the blade's centre. The blade already reaches bladeWidth/2 ahead and behind, so the
 * centre stops short of a corner by that much, less the overcut.
 */
export function bladeCentrePath(run, { bladeWidth, overcut }) {
  if (run.loop) { // go past the start by the overcut
    const out = run.pts.slice();
    let left = overcut;
    for (let i = 0; left > 1e-6 && i + 1 < run.pts.length; i++) {
      const a = run.pts[i], b = run.pts[i + 1], L = dist(a, b), t = Math.min(1, left / L);
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      left -= L;
    }
    return out;
  }
  const ext = overcut - bladeWidth / 2;
  if (ext < 0 && pathLength(run.pts) + 2 * ext < 0.05) { // shorter than the blade: a single stab
    const a = run.pts[0], b = run.pts[run.pts.length - 1], L = dist(a, b) || 1, m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const u = [((b[0] - a[0]) / L) * 0.025, ((b[1] - a[1]) / L) * 0.025];
    return [[m[0] - u[0], m[1] - u[1]], [m[0] + u[0], m[1] + u[1]]];
  }
  return shiftStart(shiftStart(run.pts, ext).reverse(), ext).reverse();
}

/** Add a blade angle to each point. Rotation is kept close to the bends, not spread along straights. */
export function withAngles(pts, blend = 4) {
  const seg = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    const h = heading(pts[i], pts[i + 1]);
    seg.push(i ? seg[i - 1] + wrap180(h - seg[i - 1]) : h);
  }
  const out = [];
  pts.forEach((p, i) => {
    const before = seg[i - 1], after = seg[i];
    const a = before === undefined ? after : after === undefined ? before : (before + after) / 2;
    out.push([p[0], p[1], a]);
    if (after === undefined) return;
    const q = pts[i + 1], L = dist(p, q);
    if (L <= blend * 2.5) return;
    for (const d of [blend, L - blend]) out.push([p[0] + ((q[0] - p[0]) * d) / L, p[1] + ((q[1] - p[1]) * d) / L, after]);
  });
  return out;
}

/** Slit from the edge straight into the piece. */
export function notchSlit(p, outline, depth) {
  const { point, edge } = closestOnPolygon(p, outline);
  const a = outline[edge], b = outline[(edge + 1) % outline.length], L = dist(a, b) || 1;
  const side = signedArea(outline) > 0 ? 1 : -1; // inside is on the left of an anticlockwise edge
  const n = [(-(b[1] - a[1]) / L) * side, ((b[0] - a[0]) / L) * side];
  return [point, [point[0] + n[0] * depth, point[1] + n[1] * depth]];
}

/**
 * Strokes in cutting order. Within a piece, holes and notches come before the outline, because
 * once the outline is cut the piece can move.
 * @returns {{kind:string, placementId:string, pts:number[][]}[]}  pts are [x, y, angle]
 */
export function buildStrokes(placements, pieces, options = {}) {
  const o = { ...DEFAULT_CUT, ...options }, byId = new Map(pieces.map((p) => [p.id, p]));
  const jobs = placements.map((pl) => {
    const piece = byId.get(pl.pieceId), f = placer(pl), inner = [], outer = [];
    const outline = piece.outline.map(f);
    const add = (list, kind, path, closed) => {
      for (const run of splitRuns(path, closed, o.cornerAngle)) list.push({ kind, placementId: pl.id, pts: withAngles(bladeCentrePath(run, o)) });
    };
    for (const p of piece.drills) {
      const c = f(p), r = o.drillSize / 2;
      add(inner, 'drill', [[c[0] - r, c[1]], [c[0] + r, c[1]]], false);
      add(inner, 'drill', [[c[0], c[1] - r], [c[0], c[1] + r]], false);
    }
    for (const p of piece.notches) add(inner, 'notch', notchSlit(f(p), outline, o.notchDepth), false);
    for (const h of piece.cutouts.slice().sort((a, b) => area(a) - area(b))) add(inner, 'cutout', h.map(f), true);
    add(outer, 'outline', outline, true);
    return { inner, outer };
  });

  const out = [];
  let at = [0, 0];
  const nearest = (strokes) => {
    let best = 0, bd = Infinity;
    strokes.forEach((s, i) => { const d = dist(at, s.pts[0]); if (d < bd) { bd = d; best = i; } });
    return [best, bd];
  };
  const take = (s) => { out.push(s); at = s.pts[s.pts.length - 1]; };
  while (jobs.length) {
    let pick = 0, bd = Infinity;
    jobs.forEach((j, i) => { const d = nearest(j.inner.length ? j.inner : j.outer)[1]; if (d < bd) { bd = d; pick = i; } });
    const { inner, outer } = jobs.splice(pick, 1)[0];
    while (inner.length) take(inner.splice(nearest(inner)[0], 1)[0]);
    const s = nearest(outer)[0]; // strokes of an outline follow each other round
    for (let i = 0; i < outer.length; i++) take(outer[(s + i) % outer.length]);
  }
  return out;
}

/** Widest distance a stroke strays outside its own piece; used to warn when gap is too small. */
export function maxOverrun(strokes, placements, pieces) {
  const shape = new Map(placements.map((pl) => [pl.id, pieces.find((p) => p.id === pl.pieceId).outline.map(placer(pl))]));
  let worst = 0;
  for (const s of strokes) for (const p of s.pts) {
    const o = shape.get(s.placementId);
    if (!pointInPolygon(p, o)) worst = Math.max(worst, closestOnPolygon(p, o).d);
  }
  return worst;
}
