// Real fittings in the Blender on this computer. Run: npm run test:blender
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findBlender } from '../tools/blender.mjs';
import { draftSizes, fitting } from '../src/core/draft.js';
import { cleanStyle, defaultMeasures } from '../src/core/style.js';

try { process.loadEnvFile(fileURLToPath(new URL('../.env', import.meta.url))); } catch { /* no .env */ }
const exe = findBlender(), script = fileURLToPath(new URL('../tools/blender/fit.py', import.meta.url));
assert.ok(exe, 'Blender was not found; set BLENDER_PATH');
const T = defaultMeasures('trousers'), S = defaultMeasures('shirt');
const cases = {
  trousers: fitting('trousers', T, cleanStyle('trousers')),
  'loose pleated shorts': fitting('trousers', { ...T, length: 520, inseam: 260, knee: 620, bottom: 600 }, cleanStyle('trousers', { fit: 'loose', pleats: '2' })),
  'large trousers': fitting('trousers', { waist: 1160, hip: 1200, length: 1080, inseam: 780, knee: 540, bottom: 460 }, cleanStyle('trousers')),
  shirt: fitting('shirt', S, cleanStyle('shirt')),
  'long kaftan, short sleeves': fitting('shirt', { ...S, chest: 1220, waist: 1200, hip: 1200, shoulder: 510, neck: 450, arm: 410, length: 1050, sleeve: 250 }, cleanStyle('shirt', { fit: 'loose', sleeve: 'short', collar: 'stand', opening: 'half' })),
  'sleeveless round neck': fitting('shirt', S, cleanStyle('shirt', { sleeve: 'none', collar: 'none', opening: 'none', fit: 'slim' })),
};
// The same pattern on a body with 14 cm more hip must be reported as tight.
cases['too small'] = { ...cases.trousers, measures: { ...cases.trousers.measures, hip: T.hip + 140 } };

const cuts = { 'sizes trousers': draftSizes('trousers', T, cleanStyle('trousers'), { base: 'M', sizes: ['S', 'M', 'L', 'XL'], step: 50 }), 'sizes shirt': draftSizes('shirt', S, cleanStyle('shirt'), { base: 'M', sizes: ['M', '3XL'], step: 50 }) };
const out = {}, root = process.env.KEEP ?? mkdtempSync(join(tmpdir(), 'fitting-'));
const todo = [...Object.entries(cases), ...Object.entries(cuts).map(([k, sizes]) => [k, { sizes }])];
await Promise.all([0, 1, 2].map(async () => { // three at a time
  for (let next; (next = todo.shift());) {
    const [name, job] = next, dir = mkdtempSync(join(root, `${name.replace(/\W+/g, '-')}-`)), input = join(dir, 'in.json');
    writeFileSync(input, JSON.stringify(job));
    let log = '';
    const code = await new Promise((r) => { const p = spawn(exe, ['--background', '--factory-startup', '--python-exit-code', '1', '--python', job.sizes ? script.replace('fit.py', 'cut.py') : script, '--', input, dir]); for (const s of [p.stdout, p.stderr]) s.on('data', (d) => { log += d; }); p.on('close', r); });
    assert.equal(code, 0, `${name}\n${log.slice(-1500)}`);
    if (job.sizes) {
      job.sizes.forEach((_, i) => assert.ok(statSync(join(dir, `size-${i}.png`)).size > 5000));
      assert.ok(statSync(join(dir, 'result.blend')).size > 5000);
      console.log(name, readFileSync(join(dir, 'result.json'), 'utf8'));
      continue;
    }
    out[name] = JSON.parse(readFileSync(join(dir, 'result.json'), 'utf8'));
    for (const f of ['front.png', 'back.png', 'result.blend']) assert.ok(statSync(join(dir, f)).size > 5000, `${name} ${f}`);
    console.log(name, JSON.stringify(out[name]));
  }
}));
if (!process.env.KEEP) rmSync(root, { recursive: true });
for (const [name, r] of Object.entries(out)) {
  assert.ok(r.movingMm < 6, `${name} did not settle`);
  assert.ok(r.stretch[0] < 0.02, `${name}: the cloth is stretched all over`);
}
const hip = (n) => out[n].zones.find((z) => z.zone === 'Hip');
assert.ok(hip('too small').tight > hip('trousers').tight + 0.3 && hip('too small').easeMm < 0);
assert.ok(out.shirt.zones.every((z) => z.tight < 0.15));
console.log('Fittings passed');
