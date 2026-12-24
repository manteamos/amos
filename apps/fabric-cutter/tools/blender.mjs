// Runs the virtual fitting in the user's own Blender.
import { spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MEASURES, STYLES, cleanStyle } from '../src/core/style.js';
import { fitting } from '../src/core/draft.js';

const app = fileURLToPath(new URL('..', import.meta.url));
export class FitError extends Error { constructor(message, status = 502) { super(message); this.status = status; } }

/** Path of the newest Blender on this computer, or null. BLENDER_PATH in .env wins. */
export function findBlender(env = process.env, platform = process.platform) {
  if (env.BLENDER_PATH) return existsSync(env.BLENDER_PATH) ? env.BLENDER_PATH : null;
  const tries = [];
  if (platform === 'win32') {
    for (const base of [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'Programs')].filter(Boolean)) {
      const dir = join(base, 'Blender Foundation');
      let versions = [];
      try { versions = readdirSync(dir); } catch { /* not installed here */ }
      versions.sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
      tries.push(...versions.map((v) => join(dir, v, 'blender.exe')), join(base, 'Steam', 'steamapps', 'common', 'Blender', 'blender.exe'));
    }
  } else if (platform === 'darwin') tries.push('/Applications/Blender.app/Contents/MacOS/Blender');
  const name = platform === 'win32' ? 'blender.exe' : 'blender';
  tries.push(...(env.PATH ?? env.Path ?? '').split(delimiter).filter(Boolean).map((d) => join(d, name)));
  if (platform === 'win32' && env.LOCALAPPDATA) tries.push(join(env.LOCALAPPDATA, 'Microsoft', 'WindowsApps', 'blender.exe'));
  return tries.find((p) => existsSync(p)) ?? null;
}

const need = () => {
  const exe = findBlender();
  if (!exe) throw new FitError('Blender was not found. In the app folder, add a line to the .env file such as BLENDER_PATH=C:\\Program Files\\Blender Foundation\\Blender 5.0\\blender.exe, then start the app again.', 503);
  return exe;
};

let running = false, last = null;

/** @returns zones, pictures and where the Blender file was saved */
export async function tryOn({ garment, measures, style } = {}) {
  if (!Object.hasOwn(STYLES, garment)) throw new FitError('Unknown garment', 400);
  const exe = need();
  if (running) throw new FitError('A fitting is already running. Wait for it to finish.', 409);
  let job;
  try { job = fitting(garment, Object.fromEntries(Object.keys(MEASURES[garment]).filter((k) => Number.isFinite(measures?.[k])).map((k) => [k, measures[k]])), cleanStyle(garment, style)); } catch (e) { throw new FitError(e.message, 400); }
  running = true;
  try {
    const dir = join(process.env.FITTINGS_DIR || join(app, 'fittings'), `${new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-')}-${garment}`), input = join(dir, 'fitting.json');
    await mkdir(dir, { recursive: true });
    await writeFile(input, JSON.stringify(job));
    let log = '';
    const code = await new Promise((resolve, reject) => {
      const p = spawn(exe, ['--background', '--factory-startup', '--python-exit-code', '1', '--python', join(app, 'tools', 'blender', 'fit.py'), '--', input, dir], { windowsHide: true, timeout: 300_000 });
      for (const s of [p.stdout, p.stderr]) s.on('data', (d) => { log = (log + d).slice(-4000); });
      p.on('error', reject).on('close', resolve);
    }).catch((e) => { throw new FitError(`Blender could not be started: ${e.message}`); });
    let result;
    try { result = JSON.parse(await readFile(join(dir, 'result.json'), 'utf8')); } catch { /* reported below */ }
    if (code !== 0 || !result) { console.error(log); throw new FitError('Blender could not finish the fitting. The details are in the black window. It needs Blender 4.2 or newer.'); }
    last = join(dir, 'fitting.blend');
    const picture = async (n) => `data:image/png;base64,${(await readFile(join(dir, n))).toString('base64')}`;
    return { ...result, front: await picture('front.png'), back: await picture('back.png'), file: last };
  } finally { running = false; }
}

/** Open the latest fitting in Blender's own window. */
export async function openLast() {
  if (!last) throw new FitError('Run a fitting first.', 409);
  const exe = need();
  await new Promise((resolve, reject) => {
    const p = spawn(exe, [last], { detached: true, stdio: 'ignore' });
    p.on('error', () => reject(new FitError('Blender could not be started.'))).on('spawn', () => { p.unref(); resolve(); });
  });
  return { ok: true };
}
