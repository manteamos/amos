// Drives the whole app in Chromium: import, nest, project, calibrate, home, cut.
// Needs Playwright. Run: npm run test:ui   (set SHOTS=dir to keep screenshots)
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');

const fittings = mkdtempSync(join(tmpdir(), 'fittings-'));
const PORT = 5199, shots = process.env.SHOTS;
let sent = null;
const claude = createServer(async (req, res) => { // stand-in for the Claude API
  let b = ''; for await (const c of req) b += c;
  sent = JSON.parse(b);
  const { cleanStyle } = await import('../src/core/style.js');
  const answer = { garment: 'shirt', description: 'A regular short-sleeved shirt.', trousers: cleanStyle('trousers'), shirt: { ...cleanStyle('shirt'), sleeve: 'short' }, unsure: ['back yoke'], cannotDraft: [] };
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ id: 'msg_1', type: 'message', role: 'assistant', model: sent.model, content: [{ type: 'text', text: JSON.stringify(answer) }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } }));
});
await new Promise((r) => claude.listen(0, '127.0.0.1', r));
const server = spawn(process.execPath, [fileURLToPath(new URL('../tools/serve.mjs', import.meta.url))], { env: { ...process.env, PORT, FITTINGS_DIR: fittings, BLENDER_PATH: fileURLToPath(new URL('./fake-blender.sh', import.meta.url)), ANTHROPIC_API_KEY: 'test', ANTHROPIC_BASE_URL: `http://127.0.0.1:${claude.address().port}`, NO_PROXY: '127.0.0.1' }, stdio: 'pipe' });
await new Promise((r) => server.stdout.once('data', r));
const browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
try {
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 860 }, deviceScaleFactor: shots ? 2 : 1 });
  const page = await ctx.newPage(), errors = [];
  ctx.on('page', (p) => p.on('pageerror', (e) => errors.push(`projector: ${e.message}`)));
  page.on('pageerror', (e) => errors.push(e.message));
  page.setDefaultTimeout(8000);
  const shot = (p, n) => shots && p.screenshot({ path: `${shots}/${n}.png` });
  const tab = (n) => page.click(`[data-tab=${n}]`);
  const project = () => page.evaluate(async () => { await new Promise((r) => setTimeout(r, 400)); return JSON.parse(localStorage.getItem('fabric-cutter-project')); });

  await page.goto(`http://localhost:${PORT}/`);
  // Make a pattern by hand first: missing and mistyped measurements are refused.
  await page.click('#draft');
  await page.waitForSelector('#maker .bad:has-text("Still needed: waist")');
  const inches = { waist: 34, hip: 40, length: 41, inseam: 31, knee: 18, bottom: 16 };
  for (const [k, v] of Object.entries({ ...inches, waist: 340 })) { await page.fill(`[data-measure=${k}]`, String(v)); await page.press(`[data-measure=${k}]`, 'Tab'); }
  await page.click('#draft');
  await page.waitForSelector('#maker .bad:has-text("Waist looks wrong")');
  await page.fill('[data-measure=waist]', '34'); await page.press('[data-measure=waist]', 'Tab');
  await page.click('#draft');
  await page.waitForSelector('#pieces li:nth-child(8)');
  assert.ok(await page.locator('#result .good').isVisible());
  await shot(page, '0-maker');

  // Virtual fitting, with a stand-in for Blender; changing a measurement clears the old result.
  await page.click('#tryon');
  await page.waitForSelector('#zones li:has-text("Hip: tight, 6.0 cm smaller than the body")');
  assert.equal(await page.locator('#fit img').count(), 2);
  await shot(page, '0b-fitting');
  await page.fill('[data-measure=waist]', '35'); await page.press('[data-measure=waist]', 'Tab');
  assert.equal(await page.locator('#fit *').count(), 0);

  // One design in several sizes.
  await page.locator('#maker select').filter({ hasText: 'One person' }).selectOption('M');
  for (const s of ['S', 'XL']) await page.uncheck(`#sizes [value=${s}]`);
  await page.click('#draft');
  await page.waitForSelector('#result .good:has-text("M, L: 16 pieces")');
  await page.waitForSelector('#pieces li:nth-child(16):has-text("L")');
  await page.click('#cutup');
  await page.waitForSelector('#fit h2:has-text("Size L: 15 pieces")');
  await page.click('#fit img >> nth=0'); await page.click('dialog.big'); await page.waitForSelector('dialog.big', { state: 'detached' });
  await shot(page, '0c-sizes');

  // Photo: the server talks to a stand-in for Claude that says "short-sleeved shirt".
  const jpeg = Buffer.from(await page.evaluate(() => { const c = document.createElement('canvas'); c.width = 1600; c.height = 1200; c.getContext('2d').fillRect(0, 0, 900, 900); return c.toDataURL('image/png').split(',')[1]; }), 'base64');
  await page.setInputFiles('#photo', { name: 'shirt.png', mimeType: 'image/png', buffer: jpeg });
  await page.waitForSelector('#maker .good:has-text("short-sleeved")');
  assert.equal(await page.locator('[data-measure=wrist]').count(), 0, 'no wrist for short sleeves');
  assert.equal(await page.locator('[data-measure=chest]').count(), 1);
  assert.equal(sent.model, 'claude-opus-5-6');
  assert.equal(sent.messages[0].content[0].source.media_type, 'image/jpeg');
  assert.ok(!JSON.stringify(sent).includes('waist": 34'));

  await page.click('#filebox summary');
  await page.click('#sample');
  await page.waitForSelector('#pieces li:nth-child(6)');
  await shot(page, '1-pattern');

  assert.equal(await page.isChecked('#pieces li:nth-child(1) [type=checkbox]'), true, 'two fronts default to left and right');

  await tab('layout');
  await page.fill('[data-bind="opts.seconds"]', '2');
  await page.click('#nest');
  await page.waitForFunction(() => document.querySelector('#stats dd')?.textContent === '10 of 10');
  await shot(page, '2-layout');

  // Drag one piece onto another: flagged, blocked from cutting, undone.
  let P = await project();
  const box = await page.locator('#view').boundingBox(), k = Math.min((box.width - 60) / P.bed.w, (box.height - 60) / P.bed.h);
  const px = ({ x, y }) => [box.x + (box.width - P.bed.w * k) / 2 + x * k, box.y + (box.height + P.bed.h * k) / 2 - y * k];
  const [a, b] = P.placements;
  await page.mouse.move(...px(a)); await page.mouse.down(); await page.mouse.move(...px(b), { steps: 6 }); await page.mouse.up();
  await page.waitForSelector('#selected .bad');
  await shot(page, '3-overlap');
  await tab('cut');
  await page.waitForSelector('#checks .bad');
  assert.equal(await page.isDisabled('#gcode'), true);
  await page.click('#undo');
  await page.waitForSelector('#checks .good');
  assert.deepEqual((await project()).placements, P.placements);

  // Projector: put each cross where a skewed projector would need it, then compare the mapping.
  await tab('projector');
  const [proj] = await Promise.all([ctx.waitForEvent('page'), page.click('#openproj')]);
  await proj.setViewportSize({ width: 1280, height: 720 });
  await page.waitForFunction(() => /1280|2560/.test(JSON.stringify(document.querySelector('#projstate').textContent)) || !document.querySelector('#calstart').disabled);
  await page.click('#calstart');
  const { apply, fitHomography } = await import('../src/core/homography.js');
  const truth = fitHomography([[0, 0], [2000, 0], [2000, 1600], [0, 1600]], [[0.14, 0.95], [0.9, 0.97], [0.82, 0.08], [0.2, 0.05]]);
  for (const y of [160, 800, 1440]) for (const x of [200, 1000, 1800]) {
    await page.waitForFunction(([u, v]) => document.querySelector('#cal .note').textContent.includes(`X ${u}, Y ${v} `), [x, y]);
    const q = apply(truth, [x, y]);
    await proj.mouse.move(q[0] * 1280, q[1] * 720); await proj.mouse.down(); await proj.mouse.up();
    await page.click('button:has-text("Next mark")');
  }
  await page.click('#cal button:has-text("Finish")');
  await page.waitForSelector('#cal .good');
  P = await project();
  for (const p of [[0, 0], [2000, 1600], [1000, 500]]) {
    const u = apply(P.proj.H, p), v = apply(truth, p);
    assert.ok(Math.hypot((u[0] - v[0]) * 1280, (u[1] - v[1]) * 720) < 1.5, 'projection within 1.5 px of truth');
  }
  await shot(proj, '4-testgrid');
  await page.click('button:has-text("Hide 100 mm")');
  await proj.waitForTimeout(150);
  await shot(proj, '5-projection');

  // Drag a piece with the mouse on the cloth.
  const t = P.placements[0], s0 = apply(truth, [t.x, t.y]), s1 = apply(truth, [t.x + 30, t.y]);
  await proj.mouse.move(s0[0] * 1280, s0[1] * 720); await proj.mouse.down(); await proj.mouse.move(s1[0] * 1280, s1[1] * 720, { steps: 4 }); await proj.mouse.up();
  const moved = (await project()).placements[0];
  assert.ok(Math.abs(moved.x - t.x - 30) < 4, `moved ${moved.x - t.x}`);
  await page.click('#undo');

  // Camera dialog opens on a (fake) camera and can be marked.
  await tab('fabric');
  await page.click('#camera');
  await page.waitForSelector('#cammark:enabled');
  await page.click('#cammark');
  const cv = await page.locator('#camview').boundingBox();
  for (const [u, v] of [[0.1, 0.9], [0.9, 0.9], [0.8, 0.1], [0.2, 0.1]]) await page.mouse.click(cv.x + cv.width * u, cv.y + cv.height * v);
  await page.click('#camempty');
  await page.waitForSelector('#camfind:enabled');
  await page.click('#camclose');

  // Simulated machine: home, start, watch it move, stop.
  await tab('cut');
  await page.click('#simulate');
  await page.click('#machine >> text=Home');
  await page.click('#machine button.primary:has-text("Cut"):enabled');
  await page.click('#ask button[value=no]');
  assert.equal(await page.locator('#jobbar').count(), 0);
  await page.click('#machine button.primary:has-text("Cut"):enabled');
  await page.click('#ask button[value=yes]');
  await page.waitForFunction(() => document.querySelector('#jobbar')?.value > 0.3, null, { timeout: 25000 });
  await shot(page, '6-cutting');
  await page.click('button:has-text("Stop and lift knife")');
  await page.waitForSelector('#machine .bad:has-text("stopped")');

  await page.reload();
  await tab('layout');
  await page.waitForFunction(() => document.querySelector('#stats dd')?.textContent === '10 of 10');
  assert.deepEqual(errors, []);
  console.log('UI flow passed');
} finally { await browser.close(); server.kill(); claude.close(); rmSync(fittings, { recursive: true, force: true }); }
