import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findBlender, tryOn } from '../tools/blender.mjs';
import { fitting } from '../src/core/draft.js';
import { defaultMeasures, defaultStyle } from '../src/core/style.js';

test('finds the newest Blender in the usual Windows places', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'blender-'));
  t.after(() => rmSync(root, { recursive: true }));
  for (const v of ['4.5', '5.1', '4.10']) { const p = join(root, 'Blender Foundation', `Blender ${v}`, 'blender.exe'); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, ''); }
  assert.match(findBlender({ ProgramFiles: root }, 'win32'), /Blender 5\.1/);
  assert.equal(findBlender({ ProgramFiles: join(root, 'none') }, 'win32'), null);
  assert.equal(findBlender({ ProgramFiles: root, BLENDER_PATH: join(root, 'wrong.exe') }, 'win32'), null);
});

test('panel edges join up, and sewn edges match in length', () => {
  const len = (p) => p.slice(1).reduce((a, q, i) => a + Math.hypot(q[0] - p[i][0], q[1] - p[i][1]), 0), near = (a, b, d = 0.1) => assert.ok(Math.abs(a - b) < d, `${a} ${b}`);
  const get = (g) => fitting(g, defaultMeasures(g), defaultStyle(g)).panels, t = get('trousers'), s = get('shirt');
  for (const p of [t.FRONT, t.BACK, s.SLEEVE]) { const e = Object.values(p); e.forEach((a, i) => { const b = e[(i + 1) % e.length][0], z = a.at(-1); near(Math.hypot(b[0] - z[0], b[1] - z[1]), 0); }); }
  near(len(t.FRONT.inseam), len(t.BACK.inseam)); near(len(t.FRONT.side), len(t.BACK.side), 8);
  near(len(s.SLEEVE.capFront), len(s.FRONT.arm), 8); near(len(s.SLEEVE.capBack), len(s.BACK.arm), 8);
});

test('bad requests and a failing Blender give plain messages', { skip: process.platform === 'win32' && 'the stand-in is a shell script' }, async (t) => {
  process.env.FITTINGS_DIR = mkdtempSync(join(tmpdir(), 'fittings-'));
  t.after(() => { rmSync(process.env.FITTINGS_DIR, { recursive: true }); delete process.env.FITTINGS_DIR; delete process.env.BLENDER_PATH; delete process.env.FAKE_FAIL; });
  process.env.BLENDER_PATH = '/nowhere/blender';
  await assert.rejects(tryOn({ garment: 'trousers' }), /not found/);
  process.env.BLENDER_PATH = fileURLToPath(new URL('./fake-blender.sh', import.meta.url));
  await assert.rejects(tryOn({ garment: '__proto__' }), /Unknown garment/);
  await assert.rejects(tryOn({ garment: 'trousers', measures: { waist: 860 } }), /Enter the hip/);
  process.env.FAKE_FAIL = '1';
  const error = console.error; console.error = () => {};
  try { await assert.rejects(tryOn({ garment: 'shirt', measures: defaultMeasures('shirt'), style: {} }), /could not finish/); } finally { console.error = error; }
});
