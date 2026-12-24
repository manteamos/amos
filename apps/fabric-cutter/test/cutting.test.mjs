import test from 'node:test';
import assert from 'node:assert/strict';
import { area, arcPoints, bbox, closestOnPolygon, dist, placer, pointInPolygon, pointSegmentDistance, polygonInside, polygonsCloserThan, rect } from '../src/core/geom.js';
import { checkLayout, nest } from '../src/core/nest.js';
import { DEFAULT_CUT, buildStrokes, notchSlit } from '../src/core/toolpath.js';
import { checkBounds, toGcode } from '../src/core/gcode.js';
import { sample } from './helpers.mjs';

const plain = (id, outline, more = {}) => ({ id, name: id, qty: 1, outline, cutouts: [], internals: [], sew: [], notches: [], drills: [], ...more });
const fabric = { outline: rect(50, 50, 1900, 1450), defects: [] };
const opts = { gap: 3, margin: 5, timeMs: 400 };

test('nesting places the sample legally, with the grain straight', () => {
  const pieces = sample(), r = nest({ pieces, fabric, opts });
  assert.equal(r.unplaced.length, 0);
  assert.equal(r.placements.length, 10);
  assert.equal(checkLayout(r.placements, pieces, fabric, { gap: 2.99, margin: 4.99 }).size, 0);
  assert.ok(r.placements.every((p) => p.rot === 0 || p.rot === 180));
  const used = r.placements.reduce((s, p) => s + area(pieces.find((q) => q.id === p.pieceId).outline), 0);
  assert.ok(used / (r.usedLength * 1450) > 0.6, `utilisation ${used / (r.usedLength * 1450)}`);
});

test('nesting respects one-way cloth, an irregular remnant and a flaw', () => {
  const pieces = sample();
  const f = { outline: [[50, 50], [1950, 50], [1950, 900], [1300, 1500], [50, 1500]], defects: [rect(600, 300, 60, 60)], oneWay: true };
  const r = nest({ pieces, fabric: f, opts });
  assert.ok(r.placements.length >= 8);
  assert.ok(r.placements.every((p) => p.rot === 0));
  assert.equal(checkLayout(r.placements, pieces, f, { gap: 2.99, margin: 4.99 }).size, 0);
});

test('stripe matching puts every piece on the repeat', () => {
  const pieces = sample(), stripe = { on: true, x: 0, y: 37, ox: 0, oy: 12 };
  const r = nest({ pieces, fabric: { ...fabric, stripe }, opts });
  assert.equal(checkLayout(r.placements, pieces, fabric, { gap: 2.99, margin: 4.99 }).size, 0);
  for (const p of r.placements) { const k = (p.y - 12) / 37; assert.ok(Math.abs(k - Math.round(k)) < 1e-6, `${p.y}`); }
});

test('pieces that cannot fit are reported, not squeezed in', () => {
  const r = nest({ pieces: [plain('big', rect(-500, -500, 1000, 1000)), plain('ok', rect(-50, -50, 100, 100))], fabric: { outline: rect(0, 0, 900, 900) }, opts });
  assert.deepEqual(r.unplaced.map((u) => u.pieceId), ['big']);
  assert.equal(r.placements.length, 1);
});

test('paired copies are mirrored', () => {
  const r = nest({ pieces: [plain('a', [[-50, -50], [50, -50], [-50, 50]], { qty: 2, pair: true })], fabric, opts });
  assert.deepEqual(r.placements.map((p) => p.flip).sort(), [false, true]);
});

test('layout check catches overlap, containment and leaving the cloth', () => {
  const ps = [plain('a', rect(-100, -100, 200, 200)), plain('b', rect(-10, -10, 20, 20))];
  const at = (id, x, y) => ({ id, pieceId: id, x, y, rot: 0, flip: false });
  assert.equal(checkLayout([at('a', 300, 300), at('b', 300, 300)], ps, fabric).size, 2);
  assert.equal(checkLayout([at('a', 300, 300), at('b', 500, 300)], ps, fabric).size, 0);
  assert.deepEqual(checkLayout([at('a', 100, 300)], ps, fabric).get('a'), ['off the fabric']);
});

/** Every spot the blade touches in a stroke, as segments along the blade. */
const sweep = (s, w) => s.pts.map(([x, y, a]) => {
  const c = Math.cos((a * Math.PI) / 180) * (w / 2), d = Math.sin((a * Math.PI) / 180) * (w / 2);
  return [[x - c, y - d], [x + c, y + d]];
});

test('the blade severs the whole outline and never strays beyond the overcut', () => {
  const pieces = sample(), placements = nest({ pieces, fabric, opts }).placements, strokes = buildStrokes(placements, pieces);
  for (const pl of placements) {
    const o = pieces.find((p) => p.id === pl.pieceId).outline.map(placer(pl));
    const cuts = strokes.filter((s) => s.placementId === pl.id && s.kind === 'outline');
    const segs = cuts.flatMap((s) => [...sweep(s, DEFAULT_CUT.bladeWidth), ...s.pts.slice(1).map((p, i) => [s.pts[i], p])]);
    for (let i = 0; i < o.length; i++) for (const t of [0, 0.37, 0.8]) {
      const b = o[(i + 1) % o.length], p = [o[i][0] + (b[0] - o[i][0]) * t, o[i][1] + (b[1] - o[i][1]) * t];
      const d = Math.min(...segs.map(([u, v]) => pointSegmentDistance(p, u, v)));
      assert.ok(d < 0.15, `uncut gap of ${d.toFixed(2)} mm at ${p}`);
    }
    for (const [u, v] of cuts.flatMap((s) => sweep(s, DEFAULT_CUT.bladeWidth))) for (const p of [u, v]) {
      assert.ok(closestOnPolygon(p, o).d <= DEFAULT_CUT.overcut + 0.2, `strayed ${closestOnPolygon(p, o).d}`);
    }
  }
});

test('blade angle follows the direction of travel', () => {
  for (const s of buildStrokes([{ id: 'c', pieceId: 'c', x: 300, y: 300, rot: 0, flip: false }], [plain('c', arcPoints([0, 0], 80, 0, 360).slice(0, -1))])) {
    for (let i = 1; i < s.pts.length; i++) {
      const [a, b] = [s.pts[i - 1], s.pts[i]], h = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
      const off = Math.abs(((((a[2] + b[2]) / 2 - h) % 360) + 540) % 360 - 180);
      assert.ok(off < 6, `off by ${off}`);
    }
  }
});

test('inner cuts come before the outline that frees the piece', () => {
  const p = plain('a', rect(-100, -100, 200, 200), { cutouts: [arcPoints([0, 0], 20, 0, 360).slice(0, -1)], notches: [[0, -100]], drills: [[50, 50]] });
  const k = buildStrokes([{ id: 'a', pieceId: 'a', x: 200, y: 200, rot: 0, flip: true }], [p]).map((s) => s.kind);
  assert.ok(k.lastIndexOf('cutout') < k.indexOf('outline') && k.lastIndexOf('notch') < k.indexOf('outline') && k.lastIndexOf('drill') < k.indexOf('outline'));
});

test('notches point into the piece whichever way the outline winds', () => {
  const sq = rect(0, 0, 100, 100);
  for (const o of [sq, sq.slice().reverse()]) for (const p of [[50, 0], [100, 50], [50, 100], [0, 50]]) {
    const [a, b] = notchSlit(p, o, 5);
    assert.ok(pointInPolygon(b, o) && Math.abs(dist(a, b) - 5) < 1e-9);
  }
});

test('G-code: knife is up for every travel, rotation stays in range, cloth speed is held', () => {
  const pieces = sample(), strokes = buildStrokes(nest({ pieces, fabric, opts }).placements, pieces), g = toGcode(strokes);
  let z = null, p = [0, 0, 0];
  for (const l of g.lines) {
    const v = (k) => { const m = new RegExp(`${k}(-?[\\d.]+)`).exec(l); return m ? +m[1] : undefined; };
    const q = [v('X') ?? p[0], v('Y') ?? p[1], v('A') ?? p[2]];
    if (l.startsWith('G0') && v('X') !== undefined) assert.equal(z, DEFAULT_CUT.zTravel, l);
    if (l.startsWith('G1 X')) {
      assert.equal(z, DEFAULT_CUT.zCut, l);
      const d = Math.hypot(q[0] - p[0], q[1] - p[1]), all = Math.hypot(d, q[2] - p[2]);
      if (d > 1) assert.ok((v('F') * d) / all <= DEFAULT_CUT.feed * 1.02, l);
    }
    if (v('Z') !== undefined) z = v('Z');
    assert.ok(Math.abs(q[2]) <= DEFAULT_CUT.maxTurn, l);
    assert.ok(l.length < 80);
    p = q;
  }
  assert.equal(z, DEFAULT_CUT.zTravel);
  assert.equal(g.lines.length, g.strokeAtLine.length);
});

test('dry run never lowers the knife or starts it', () => {
  const pieces = sample(), g = toGcode(buildStrokes(nest({ pieces, fabric, opts }).placements, pieces), { dry: true });
  assert.ok(g.lines.every((l) => !/Z-|M3/.test(l)));
  assert.ok(g.lines.filter((l) => /Z/.test(l)).every((l) => l.includes(`Z${DEFAULT_CUT.zTravel}`)));
});

test('jobs outside the bed are refused', () => {
  assert.equal(checkBounds({ x0: 0, y0: 0, x1: 100, y1: 100 }, { w: 200, h: 200 }).length, 0);
  assert.equal(checkBounds({ x0: -1, y0: 0, x1: 100, y1: 300 }, { w: 200, h: 200 }).length, 2);
  assert.equal(checkBounds(toGcode([]).bounds, { w: 200, h: 200 }).length, 1);
});

test('exact polygon tests', () => {
  assert.equal(polygonsCloserThan(rect(0, 0, 10, 10), rect(12, 0, 10, 10), 1.9), false);
  assert.equal(polygonsCloserThan(rect(0, 0, 10, 10), rect(12, 0, 10, 10), 2.1), true);
  assert.equal(polygonsCloserThan(rect(0, 0, 10, 10), rect(0, 0, 10, 10), 0), true);
  assert.equal(polygonInside(rect(2, 2, 6, 6), rect(0, 0, 10, 10), 1.9), true);
  assert.equal(polygonInside(rect(2, 2, 6, 6), rect(0, 0, 10, 10), 2.1), false);
  assert.equal(bbox(rect(1, 2, 3, 4)).w, 3);
});
