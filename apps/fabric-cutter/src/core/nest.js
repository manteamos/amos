// Automatic layout ("nesting") of pieces on fabric, including irregular remnants.
//
// Pieces and fabric are rasterised to bit masks for a fast search. The rasterisation is
// conservative: a cell is taken when its centre is within gap/2 + half a cell diagonal of
// the piece, so two pieces that share no cell are always at least `gap` apart.
import { bbox, placer, pointInPolygon, pointSegmentDistance, polygonInside, polygonsCloserThan } from './geom.js';

const edgeDistance = (p, poly) => {
  let d = Infinity;
  for (let i = 0; i < poly.length; i++) d = Math.min(d, pointSegmentDistance(p, poly[i], poly[(i + 1) % poly.length]));
  return d;
};

function rasterPiece(poly, cx, cy, r) {
  const b = bbox(poly);
  const i0 = Math.floor((b.x0 - r) / cx), j0 = Math.floor((b.y0 - r) / cy);
  const ni = Math.ceil((b.x1 + r) / cx) - i0, nj = Math.ceil((b.y1 + r) / cy) - j0;
  const words = Math.ceil(nj / 32), bits = new Uint32Array(ni * words);
  for (let i = 0; i < ni; i++) for (let j = 0; j < nj; j++) {
    const c = [(i + i0 + 0.5) * cx, (j + j0 + 0.5) * cy];
    if (pointInPolygon(c, poly) || edgeDistance(c, poly) <= r) bits[i * words + (j >> 5)] |= 1 << (j & 31);
  }
  // Test the middle columns first: that is where collisions show up soonest.
  const order = Array.from({ length: ni }, (_, i) => i).sort((a, b2) => Math.abs(a - ni / 2) - Math.abs(b2 - ni / 2));
  return { i0, j0, ni, nj, words, bits, order };
}

function hits(occ, W, ras, ci, cj) {
  const s = cj & 31, w0 = cj >> 5;
  for (const i of ras.order) {
    const o = (ci + i) * W + w0, p = i * ras.words;
    for (let w = 0; w < ras.words; w++) {
      const v = ras.bits[p + w];
      if (!v) continue;
      if (occ[o + w] & (v << s)) return true;
      if (s && occ[o + w + 1] & (v >>> (32 - s))) return true;
    }
  }
  return false;
}

function stamp(occ, W, ras, ci, cj) {
  const s = cj & 31, w0 = cj >> 5;
  for (let i = 0; i < ras.ni; i++) for (let w = 0; w < ras.words; w++) {
    const v = ras.bits[i * ras.words + w], o = (ci + i) * W + w0 + w;
    if (!v) continue;
    occ[o] |= v << s;
    if (s) occ[o + 1] |= v >>> (32 - s);
  }
}

function rng(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** One entry per physical piece to cut. Paired pieces alternate left and right. */
export function expandCopies(pieces) {
  return pieces.flatMap((p) => Array.from({ length: p.qty }, (_, k) => ({ id: `${p.id}:${k}`, pieceId: p.id, flip: !!p.pair && k % 2 === 1 })));
}

/**
 * @param {object} job
 * @param {object[]} job.pieces  normalised pieces with id, outline, qty, pair
 * @param {object} job.fabric    {outline, defects, oneWay, stripe:{on,x,y,ox,oy}}
 * @param {{gap:number, margin:number, cell?:number, timeMs?:number, seed?:number}} job.opts
 * @returns {{placements: object[], unplaced: object[], usedLength: number, tries: number}}
 */
export function nest({ pieces, fabric, opts }, onProgress = () => {}) {
  const { gap = 3, margin = 5, cell = 4, timeMs = 4000, seed = 1 } = opts;
  const stripe = fabric.stripe?.on ? fabric.stripe : null;
  const px = stripe?.x > 0 ? stripe.x : 0, py = stripe?.y > 0 ? stripe.y : 0;
  // With stripes, the grid divides the repeat exactly so matched positions are grid nodes.
  const kx = px ? Math.max(1, Math.ceil(px / cell)) : 1, ky = py ? Math.max(1, Math.ceil(py / cell)) : 1;
  const cx = px ? px / kx : cell, cy = py ? py / ky : cell;
  const half = Math.hypot(cx, cy) / 2, fb = bbox(fabric.outline);
  const phase = (at, from, pitch) => (pitch ? from - (((from - at) % pitch) + pitch) % pitch : from);
  const X0 = phase(stripe?.ox ?? 0, fb.x0, px), Y0 = phase(stripe?.oy ?? 0, fb.y0, py);
  const NI = Math.ceil((fb.x1 - X0) / cx), NJ = Math.ceil((fb.y1 - Y0) / cy), W = Math.ceil(NJ / 32) + 1;

  const blocked = new Uint32Array(NI * W), keep = half + Math.max(0, margin - gap / 2);
  const defects = fabric.defects ?? [];
  for (let i = 0; i < NI; i++) for (let j = 0; j < NJ; j++) {
    const c = [X0 + (i + 0.5) * cx, Y0 + (j + 0.5) * cy];
    if (!pointInPolygon(c, fabric.outline) || edgeDistance(c, fabric.outline) < keep ||
        defects.some((d) => pointInPolygon(c, d) || edgeDistance(c, d) < half)) blocked[i * W + (j >> 5)] |= 1 << (j & 31);
  }

  const rots = fabric.oneWay ? [0] : [0, 180], cache = new Map(), byId = new Map(pieces.map((p) => [p.id, p]));
  const raster = (item, rot) => {
    const key = `${item.pieceId}|${item.flip}|${rot}`;
    if (!cache.has(key)) {
      const ras = rasterPiece(byId.get(item.pieceId).outline.map(placer({ rot, flip: item.flip })), cx, cy, gap / 2 + half);
      cache.set(key, { key, ras });
    }
    return cache.get(key);
  };

  const items = expandCopies(pieces);
  const size = new Map(pieces.map((p) => { const b = bbox(p.outline); return [p.id, b.w * b.h]; }));

  const place = (order) => {
    const occ = blocked.slice(), startAt = new Map(), placed = [], unplaced = [];
    let used = 0, sum = 0;
    for (const item of order) {
      let best = null;
      for (const rot of rots) {
        const { key, ras } = raster(item, rot);
        // Later copies of the same shape can never fit further left than earlier ones did.
        const from = startAt.get(key) ?? Math.ceil(-ras.i0 / kx);
        const limit = Math.min(NI - ras.ni, best ? best.end - ras.ni - 1 : Infinity);
        let found = false;
        for (let n = from; !found && n * kx + ras.i0 <= limit; n++) {
          const ci = n * kx + ras.i0;
          for (let m = Math.ceil(-ras.j0 / ky); m * ky + ras.j0 + ras.nj <= NJ; m++) {
            if (hits(occ, W, ras, ci, m * ky + ras.j0)) continue;
            best = { rot, ras, n, m, end: ci + ras.ni };
            startAt.set(key, n);
            found = true;
            break;
          }
        }
      }
      if (!best) { unplaced.push(item); continue; }
      stamp(occ, W, best.ras, best.n * kx + best.ras.i0, best.m * ky + best.ras.j0);
      placed.push({ ...item, x: X0 + best.n * kx * cx, y: Y0 + best.m * ky * cy, rot: best.rot });
      used = Math.max(used, best.end);
      sum += best.end;
    }
    const missing = unplaced.reduce((s, u) => s + size.get(u.pieceId), 0);
    return { placed, unplaced, cost: missing * 1e3 + used + (sum / Math.max(1, items.length)) * 0.05 };
  };

  // Largest first, then random swaps for as long as the time budget lasts.
  let order = items.slice().sort((a, b) => size.get(b.pieceId) - size.get(a.pieceId));
  let best = place(order), tries = 1;
  const rand = rng(seed), end = Date.now() + timeMs;
  let lastNote = 0;
  while (Date.now() < end && items.length > 1) {
    const next = order.slice();
    for (let k = rand() < 0.3 ? 2 : 1; k > 0; k--) {
      const a = Math.floor(rand() * next.length), b = Math.floor(rand() * next.length);
      if (rand() < 0.5) [next[a], next[b]] = [next[b], next[a]];
      else next.splice(b, 0, next.splice(a, 1)[0]);
    }
    const r = place(next);
    tries++;
    if (r.cost <= best.cost) { best = r; order = next; }
    if (Date.now() - lastNote > 150) { lastNote = Date.now(); onProgress(1 - (end - lastNote) / timeMs, tries); }
  }

  compact(best.placed, { byId, fabric, gap, margin, lockX: !!px, lockY: !!py });
  const usedLength = best.placed.reduce((m, p) => Math.max(m, bbox(byId.get(p.pieceId).outline.map(placer(p))).x1), fb.x0) - fb.x0;
  return { placements: best.placed, unplaced: best.unplaced, usedLength, tries };
}

/** Recover the slack left by the grid: slide each piece towards the origin, checking exact shapes. */
function compact(placed, { byId, fabric, gap, margin, lockX, lockY }) {
  const shape = (p) => byId.get(p.pieceId).outline.map(placer(p));
  const shapes = new Map(placed.map((p) => [p, shape(p)]));
  const ok = (p) => {
    const s = shape(p);
    return polygonInside(s, fabric.outline, margin) && !(fabric.defects ?? []).some((d) => polygonsCloserThan(s, d, 0.01)) &&
      placed.every((q) => q === p || !polygonsCloserThan(s, shapes.get(q), gap));
  };
  for (const p of placed.slice().sort((a, b) => a.x - b.x)) for (const step of [8, 4, 2, 1, 0.5]) for (const axis of ['x', 'y']) {
    if (axis === 'x' ? lockX : lockY) continue;
    for (let n = 0; n < 4; n++) {
      p[axis] -= step;
      if (!ok(p)) { p[axis] += step; break; }
      shapes.set(p, shape(p));
    }
  }
}

/** Exact check of a layout. Returns the problems found, by placement id. */
export function checkLayout(placements, pieces, fabric, { gap = 0, margin = 0 } = {}) {
  const byId = new Map(pieces.map((p) => [p.id, p])), problems = new Map();
  const add = (id, why) => problems.set(id, [...new Set([...(problems.get(id) ?? []), why])]);
  const shapes = placements.map((p) => byId.get(p.pieceId).outline.map(placer(p)));
  shapes.forEach((s, i) => {
    if (!polygonInside(s, fabric.outline, margin)) add(placements[i].id, 'off the fabric');
    if ((fabric.defects ?? []).some((d) => polygonsCloserThan(s, d, 0.01))) add(placements[i].id, 'on a flaw');
    for (let j = i + 1; j < shapes.length; j++) if (polygonsCloserThan(s, shapes[j], gap)) {
      add(placements[i].id, 'too close to another piece');
      add(placements[j].id, 'too close to another piece');
    }
  });
  return problems;
}
