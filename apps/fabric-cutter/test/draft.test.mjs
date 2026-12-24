import test from 'node:test';
import assert from 'node:assert/strict';
import { STYLES, MEASURES, SIZES, gradeMeasures, cleanStyle, defaultMeasures, defaultStyle, styleSchema } from '../src/core/style.js';
import { addAllowance, draft, draftSizes } from '../src/core/draft.js';
import { area, bbox, closestOnPolygon, pointInPolygon, rect } from '../src/core/geom.js';
import { nest, checkLayout } from '../src/core/nest.js';

const combos = (g) => Object.entries(STYLES[g].fields).reduce((all, [k, f]) => all.flatMap((s) => Object.keys(f.options).map((v) => ({ ...s, [k]: v }))), [{}]);
const T = [
  { waist: 700, hip: 880, length: 980, inseam: 750, knee: 400, bottom: 340 }, defaultMeasures('trousers'),
  { waist: 1160, hip: 1200, length: 1080, inseam: 780, knee: 540, bottom: 460 }, { waist: 860, hip: 1020, length: 520, inseam: 260, knee: 560, bottom: 540 },
];
const S = [
  { chest: 860, waist: 720, hip: 880, shoulder: 410, neck: 350, length: 680, sleeve: 590, arm: 270, wrist: 155 }, defaultMeasures('shirt'),
  { chest: 1220, waist: 1200, hip: 1200, shoulder: 510, neck: 450, length: 1050, sleeve: 640, arm: 410, wrist: 200 },
];

for (const [g, sizes] of [['trousers', T], ['shirt', S]]) for (const [n, m] of sizes.entries()) test(`${g}, size ${n + 1}: every style gives clean pieces and seams that match`, () => {
  const seen = new Set(); // many styles share identical pieces; measure each distinct one once
  for (const s of combos(g)) {
    const mm = g === 'shirt' && s.sleeve === 'short' ? { ...m, sleeve: 240 } : m, r = draft(g, mm, s), tag = JSON.stringify([m, s]);
    for (const [name, a, b] of r.checks) assert.ok(Math.abs(a - b) <= 8, `${name}: ${a} vs ${b} ${tag}`);
    for (const p of r.pieces) {
      const key = JSON.stringify([p.name, p.outline, p.sew, p.notches]);
      if (seen.has(key)) continue;
      seen.add(key);
      const sew = p.sew[0].slice(0, -1);
      assert.ok(p.outline.flat().every(Number.isFinite), `${p.name} ${tag}`);
      assert.ok(area(p.outline) > area(sew), p.name);
      // draft() already refuses crossed edges, so every corner inside or on the cut line means the seam is inside.
      for (const q of sew) { const { d } = closestOnPolygon(q, p.outline); assert.ok(d <= 45 && (d < 0.01 || pointInPolygon(q, p.outline)), `${p.name} ${tag}`); }
      for (const n of p.notches) assert.ok(closestOnPolygon(n, p.outline).d < 0.01);
    }
  }
});

test('finished sizes follow the measurements', () => {
  const w = (p) => bbox(p.sew[0]).h, l = (p) => bbox(p.sew[0]).w, by = (r, n) => r.pieces.find((p) => p.name === n);
  const t = draft('trousers', defaultMeasures('trousers'), defaultStyle('trousers'));
  assert.equal(Math.round(l(by(t, 'FRONT'))), 1040);
  assert.equal(Math.round(l(by(t, 'WAISTBAND'))), 860 + 10 + 40);
  const s = draft('shirt', defaultMeasures('shirt'), defaultStyle('shirt'));
  assert.ok(Math.abs(w(by(s, 'SHIRT BACK')) * 2 - 1150) < 12, 'chest plus ease');
  assert.ok(Math.abs(l(by(s, 'SLEEVE')) + 60 - 630) < 1, 'sleeve plus cuff');
  assert.ok(Math.abs(t.info.crotch - 640) < 90, `crotch seam ${t.info.crotch}`);
});

test('bigger measurements give bigger pieces', () => {
  for (const [g, k] of [['trousers', 'hip'], ['shirt', 'chest']]) {
    const m = defaultMeasures(g), sum = (x) => draft(g, x, defaultStyle(g)).pieces.slice(0, 2).reduce((a, p) => a + area(p.outline), 0);
    assert.ok(sum({ ...m, [k]: m[k] + 60 }) > sum(m));
  }
});

test('mistakes are refused in plain words', () => {
  const t = defaultMeasures('trousers'), s = defaultStyle('trousers');
  assert.throws(() => draft('trousers', { ...t, waist: 34 }, s), /Waist looks wrong/);
  assert.throws(() => draft('trousers', { ...t, waist: NaN }, s), /Enter the waist/);
  assert.throws(() => draft('trousers', { ...t, inseam: 1000 }, s), /minus inside leg/);
  assert.throws(() => draft('shirt', { ...defaultMeasures('shirt'), shoulder: 640 }, defaultStyle('shirt')), /shoulder is too wide/);
});

test('folded and single modes together give exactly the open set', () => {
  for (const g of ['trousers', 'shirt']) {
    const get = (c) => draft(g, defaultMeasures(g), defaultStyle(g), c).pieces, n = new Map();
    for (const p of get('folded')) { assert.equal(p.pair, false); n.set(p.name, p.qty * 2); }
    for (const p of get('single')) n.set(p.name, (n.get(p.name) ?? 0) + p.qty);
    assert.deepEqual([...n].sort(), get('open').map((p) => [p.name, p.qty]).sort());
  }
});

test('drafted trousers nest on a small folded table', () => {
  const pieces = draft('trousers', defaultMeasures('trousers'), defaultStyle('trousers'), 'folded').pieces.map((p, i) => ({ ...p, id: `p${i}` })), fabric = { outline: rect(0, 0, 1800, 750) };
  const r = nest({ pieces, fabric, opts: { gap: 3, margin: 5, timeMs: 1500 } });
  assert.equal(r.unplaced.length, 0);
  assert.equal(checkLayout(r.placements, pieces, fabric, { gap: 2.99, margin: 4.99 }).size, 0);
});

test('allowance: different widths per edge', () => {
  const b = bbox(addAllowance(rect(0, 0, 100, 50), [10, 20, 30, 0]));
  assert.deepEqual([b.x0, b.y0, b.x1, b.y1], [0, -10, 120, 80]);
});

test('photo answers are cleaned, and the schema lists every choice', () => {
  assert.deepEqual(cleanStyle('trousers', { fit: 'huge', pleats: 2, extra: 1 }), { fit: 'regular', pleats: '2', frontPocket: 'slant', backPocket: '2' });
  assert.deepEqual(cleanStyle('shirt', { fit: 'constructor' }).fit, 'regular');
  const s = styleSchema();
  assert.deepEqual(s.properties.shirt.required, Object.keys(STYLES.shirt.fields));
  assert.ok(Object.keys(MEASURES.shirt).length > 5);
});

test('sizes: each grows, the base is unchanged, and seams match in all of them', () => {
  for (const g of ['trousers', 'shirt']) {
    const m = defaultMeasures(g), s = defaultStyle(g), all = draftSizes(g, m, s, { base: 'M', sizes: [...SIZES].reverse(), step: 50 });
    assert.deepEqual(all.map((x) => x.label), SIZES);
    assert.deepEqual(all[2].pieces.map((p) => p.outline), draft(g, m, s).pieces.map((p) => p.outline));
    const cloth = all.map((x) => x.pieces.reduce((a, p) => a + area(p.outline) * p.qty, 0));
    for (let i = 1; i < cloth.length; i++) assert.ok(cloth[i] > cloth[i - 1]);
    for (const x of all) { assert.ok(x.pieces.every((p) => p.size === x.label)); for (const [name, a, b] of draft(g, x.measures, s).checks) assert.ok(Math.abs(a - b) <= 8, `${x.label} ${name}`); }
  }
  assert.equal(gradeMeasures('trousers', { waist: 860 }, 'M', 'XL', 50).waist, 960);
  const t = defaultMeasures('trousers'), st = defaultStyle('trousers');
  assert.throws(() => draftSizes('trousers', t, st, { base: 'M', sizes: [], step: 50 }), /Tick at least one/);
  assert.throws(() => draftSizes('trousers', { ...t, waist: 560, hip: 720 }, st, { base: 'M', sizes: ['XS'], step: 50 }), /Size XS: Waist looks wrong/);
});
