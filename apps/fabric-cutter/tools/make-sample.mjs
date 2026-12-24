// Writes samples/trousers.dxf: a made-up trouser pattern in ASTM-style layers, for trying the app.
// It is a demonstration shape, not a fitted block.
import { writeFileSync } from 'node:fs';
import { bezierPoints } from '../src/core/geom.js';

const out = [];
const g = (c, v) => out.push(String(c), String(v));
const n = (v) => v.toFixed(3);
const poly = (layer, pts, closed) => {
  g(0, 'POLYLINE'); g(8, layer); g(66, 1); g(70, closed ? 1 : 0);
  for (const [x, y] of pts) { g(0, 'VERTEX'); g(8, layer); g(10, n(x)); g(20, n(y)); }
  g(0, 'SEQEND');
};
const line = (layer, a, b) => { g(0, 'LINE'); g(8, layer); g(10, n(a[0])); g(20, n(a[1])); g(11, n(b[0])); g(21, n(b[1])); };
const point = (layer, p) => { g(0, 'POINT'); g(8, layer); g(10, n(p[0])); g(20, n(p[1])); };
const text = (p, s) => { g(0, 'TEXT'); g(8, 1); g(10, n(p[0])); g(20, n(p[1])); g(40, 5); g(1, s); };
const curve = (...p) => bezierPoints(...p, 20).slice(1);
const box = (w, h) => [[0, 0], [w, 0], [w, h], [0, h]];

// Leg patterns: X runs from hem (0) to waist, Y across.
const front = [
  [0, 40], [0, 230], ...curve([0, 230], [350, 238], [600, 262], [770, 290]),
  ...curve([770, 290], [800, 262], [830, 246], [880, 243]), [1030, 236], [1040, 20],
  ...curve([1040, 20], [900, -4], [820, 0], [740, 4]), ...curve([740, 4], [480, 18], [240, 34], [0, 40]),
];
const back = [
  [0, 20], [0, 250], ...curve([0, 250], [350, 262], [600, 300], [750, 350]),
  ...curve([750, 350], [790, 290], [840, 262], [900, 250]), [1070, 205], [1040, -30],
  ...curve([1040, -30], [900, -34], [800, -30], [720, -18]), ...curve([720, -18], [480, 4], [240, 16], [0, 20]),
];
const pocketBag = [[0, 0], [190, 0], [190, 150], ...curve([190, 150], [130, 178], [50, 172], [0, 130])];
const yoke = [[0, 0], ...curve([0, 0], [80, 22], [160, 22], [240, 0]), [250, 62], ...curve([250, 62], [160, 88], [80, 88], [-10, 62])];

const last = (p) => { const q = p.slice(), a = q[0], b = q[q.length - 1]; if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.01) q.pop(); return q; };
const pieces = [
  { name: 'FRONT', qty: 2, cut: last(front), grain: [[200, 135], [850, 135]], notch: [[480, 252], [740, 4]], drill: [[930, 90]] },
  { name: 'BACK', qty: 2, cut: last(back), grain: [[200, 135], [850, 135]], notch: [[480, 281], [720, -18]], drill: [[920, 60], [920, 180]] },
  { name: 'WAISTBAND', qty: 1, cut: box(860, 80), grain: [[100, 20], [760, 20]], notch: [[215, 0], [430, 0], [645, 0]], fold: [[0, 40], [860, 40]] },
  { name: 'POCKET', qty: 2, cut: last(pocketBag), grain: [[30, 80], [160, 80]], notch: [[95, 0]] },
  { name: 'YOKE', qty: 2, cut: last(yoke), grain: [[40, 45], [200, 45]], notch: [[120, 16.5]] },
  { name: 'FLY', qty: 1, cut: [[0, 0], [180, 0], [180, 60], ...curve([180, 60], [110, 62], [30, 60], [0, 20])], grain: [[20, 20], [160, 20]] },
];

g(0, 'SECTION'); g(2, 'HEADER'); g(9, '$INSUNITS'); g(70, 4); g(0, 'ENDSEC');
g(0, 'SECTION'); g(2, 'BLOCKS');
for (const p of pieces) {
  g(0, 'BLOCK'); g(8, 1); g(2, p.name); g(70, 0); g(10, 0); g(20, 0);
  text([20, 10], `Piece Name: ${p.name}`);
  text([20, 10], 'Size: 32');
  text([20, 10], `Quantity: ${p.qty}`);
  poly(1, p.cut, true);
  line(7, ...p.grain);
  for (const q of p.notch ?? []) point(4, q);
  for (const q of p.drill ?? []) point(13, q);
  if (p.fold) line(8, ...p.fold);
  g(0, 'ENDBLK');
}
g(0, 'ENDSEC');
g(0, 'SECTION'); g(2, 'ENTITIES');
text([0, -200], 'Units: METRIC');
let x = 0;
for (const p of pieces) { g(0, 'INSERT'); g(8, 1); g(2, p.name); g(10, x); g(20, 0); x += 1200; }
g(0, 'ENDSEC'); g(0, 'EOF');
writeFileSync(new URL('../samples/trousers.dxf', import.meta.url), out.join('\n') + '\n');
