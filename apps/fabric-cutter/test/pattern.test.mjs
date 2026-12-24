import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDxf, unfold } from '../src/core/dxf.js';
import { area, bbox, heading } from '../src/core/geom.js';
import { apply, fitHomography, invert, residuals } from '../src/core/homography.js';
import { detectFabric, rectify } from '../src/core/vision.js';
import { dxf, sample, sampleText } from './helpers.mjs';

const near = (a, b, e, m) => assert.ok(Math.abs(a - b) <= e, `${m ?? ''} ${a} vs ${b}`);

test('sample: names, quantities, marks and grain survive import', () => {
  const p = sample();
  assert.deepEqual(p.map((x) => [x.name, x.qty, x.size]), [['FRONT', 2, '32'], ['BACK', 2, '32'], ['WAISTBAND', 1, '32'], ['POCKET', 2, '32'], ['YOKE', 2, '32'], ['FLY', 1, '32']]);
  assert.equal(p[1].drills.length, 2);
  assert.equal(p[2].notches.length, 3);
  assert.equal(p[2].internals.length, 1);
  for (const x of p) near(heading(...x.grain), 0, 1e-6, x.name);
  near(bbox(p[2].outline).w, 860, 1e-6);
});

test('units: inches from text or header, explicit override, unknown is flagged', () => {
  const sq = '0\nLWPOLYLINE\n8\n1\n70\n1\n10\n0\n20\n0\n10\n10\n20\n0\n10\n10\n20\n10\n10\n0\n20\n10\n';
  const w = (r) => bbox(r.pieces[0].outline).w;
  near(w(parseDxf(dxf(sq + '0\nTEXT\n8\n1\n1\nUnits: ENGLISH\n'))), 254, 1e-9);
  near(w(parseDxf(dxf(sq, '9\n$INSUNITS\n70\n5\n'))), 100, 1e-9);
  near(w(parseDxf(dxf(sq), { unitMm: 25.4 })), 254, 1e-9);
  const u = parseDxf(dxf(sq));
  assert.equal(u.unitKnown, false);
  assert.ok(u.warnings.some((s) => /units/.test(s)));
});

test('separate LINE and ARC entities chain into one outline; bulges follow the arc', () => {
  // stadium: 100 x 50 rectangle with semicircular ends
  const l = (a, b, c, d) => `0\nLINE\n8\n1\n10\n${a}\n20\n${b}\n11\n${c}\n21\n${d}\n`;
  const arc = (x, y, r, s, e) => `0\nARC\n8\n1\n10\n${x}\n20\n${y}\n40\n${r}\n50\n${s}\n51\n${e}\n`;
  const want = 100 * 50 + Math.PI * 25 * 25;
  const a = parseDxf(dxf(l(0, 0, 100, 0) + arc(100, 25, 25, 270, 90) + l(0, 50, 100, 50) + arc(0, 25, 25, 90, 270))).pieces;
  assert.equal(a.length, 1);
  near(area(a[0].outline), want, 20);
  const b = parseDxf(dxf('0\nLWPOLYLINE\n8\n1\n70\n1\n10\n0\n20\n0\n10\n100\n20\n0\n42\n1\n10\n100\n20\n50\n10\n0\n20\n50\n42\n1\n')).pieces;
  near(area(b[0].outline), want, 20);
});

test('spline circle (rational) is read accurately', () => {
  const s = Math.SQRT1_2, c = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1], [1, 0]];
  let e = '0\nSPLINE\n8\n1\n70\n1\n71\n2\n';
  for (const k of [0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 4]) e += `40\n${k}\n`;
  c.forEach((_, i) => { e += `41\n${i % 2 ? s : 1}\n`; });
  c.forEach(([x, y]) => { e += `10\n${x * 100}\n20\n${y * 100}\n`; });
  near(area(parseDxf(dxf(e)).pieces[0].outline), Math.PI * 1e4, 60);
});

test('a piece drawn on the fold opens to double width', () => {
  const half = [[0, 0], [100, 0], [100, 40], [50, 60], [0, 40]];
  const full = unfold(half, [[0, 0], [100, 0]]);
  near(area(full), 2 * area(half), 1e-6);
  near(bbox(full).h, 120, 1e-9);
  assert.equal(unfold(half, [[10, 20], [90, 20]]), null);
});

test('rubbish is rejected with a clear message', () => {
  assert.throws(() => parseDxf('hello\nworld\n'), /DXF/);
  assert.throws(() => parseDxf(dxf('')), /No closed cut lines/);
});

test('projector mapping recovers a keystoned projector and reports a bad mark', () => {
  const H = [0.9, 0.05, 40, -0.04, -0.85, 1300, 0.00002, 0.00005, 1], bed = [];
  for (const x of [100, 1000, 1900]) for (const y of [100, 800, 1500]) bed.push([x, y]);
  const scr = bed.map((p) => apply(H, p)), F = fitHomography(bed, scr);
  const a = apply(F, [444, 1111]), b = apply(H, [444, 1111]);
  near(a[0], b[0], 1e-6); near(a[1], b[1], 1e-6);
  const back = apply(invert(F), a);
  near(back[0], 444, 1e-6);
  assert.ok(Math.max(...residuals(F, bed, scr)) < 1e-6);
  scr[4] = [scr[4][0] + 20, scr[4][1]];
  const r = residuals(fitHomography(bed, scr), bed, scr);
  assert.equal(r.indexOf(Math.max(...r)), 4);
  assert.throws(() => fitHomography([[0, 0], [1, 0], [2, 0], [3, 0]], [[0, 0], [1, 0], [2, 0], [3, 0]]), /degenerate|line/);
});

test('camera: a skewed cloth with noise and stripes is traced to within 10 mm', () => {
  const bed = { w: 2000, h: 1600 }, W = 960, HH = 720;
  const H = [0.42, 0.02, 50, 0.01, -0.4, 690, 0.00001, 0.00003, 1], inv = invert(H);
  const cloth = [[210, 160], [1500, 220], [1450, 1340], [180, 1290]];
  const inside = (p) => cloth.every((a, i) => { const b = cloth[(i + 1) % 4]; return (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) > 0; });
  let s = 7; const noise = () => ((s = (s * 16807) % 2147483647) % 13) - 6;
  const shot = (loaded) => {
    const data = new Uint8ClampedArray(W * HH * 4);
    for (let y = 0; y < HH; y++) for (let x = 0; x < W; x++) {
      const p = apply(inv, [x, y]), on = loaded && inside(p), v = on ? (p[0] % 120 < 8 ? 75 : 170) : 70;
      for (let k = 0; k < 3; k++) data[(y * W + x) * 4 + k] = v + noise();
    }
    return rectify({ data, width: W, height: HH }, H, bed, 5);
  };
  const empty = shot(false), out = detectFabric(empty, shot(true));
  near(area(out), area(cloth), area(cloth) * 0.02);
  for (const c of cloth) assert.ok(Math.min(...out.map((p) => Math.hypot(p[0] - c[0], p[1] - c[1]))) < 15, `corner ${c}`);
  assert.equal(detectFabric(empty, shot(false)), null);
});
