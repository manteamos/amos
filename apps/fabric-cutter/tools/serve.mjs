// Serves the app, the photo reader and the Blender fitting; listens on this computer only.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FitError, cutSizes, openLast, tryOn } from './blender.mjs';
import { StyleError, readStyle } from './read-style.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
try { process.loadEnvFile(join(root, '.env')); } catch { /* no .env: photo reading needs a key from elsewhere */ }
const port = Number(process.env.PORT ?? 5180);
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.dxf': 'text/plain' };
const PUBLIC = ['index.html', 'projector.html', `src${sep}`, `samples${sep}`]; // never .env, tools or node_modules
const MAX = 6_000_000;

const json = (res, status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };

const actions = {
  '/api/style': async ({ image }) => {
    if (typeof image !== 'string' || !/^\/9j\/[A-Za-z0-9+/]+=*$/.test(image)) throw new StyleError('That is not a JPEG photo.', 400);
    return readStyle(image);
  },
  '/api/fit': tryOn,
  '/api/sizes': cutSizes,
  '/api/fit/open': openLast,
};

async function act(action, req, res) {
  // These spend money or start programs, so another website open in the browser must not be able to trigger them.
  const local = [`localhost:${port}`, `127.0.0.1:${port}`];
  if (!local.includes(req.headers.host) || !local.some((h) => req.headers.origin === `http://${h}`) || req.headers['content-type'] !== 'application/json') return json(res, 403, { error: 'Not allowed' });
  try {
    const parts = [];
    let size = 0;
    for await (const c of req) { size += c.length; if (size > MAX) throw new StyleError('The photo is too large.', 413); parts.push(c); }
    let body;
    try { body = JSON.parse(Buffer.concat(parts).toString()); } catch { /* checked by the action */ }
    json(res, 200, await action(body ?? {}));
  } catch (e) {
    const known = e instanceof StyleError || e instanceof FitError;
    if (!known) console.error(e);
    json(res, known ? e.status : 500, { error: known ? e.message : 'Something went wrong. The details are in the black window.' });
  }
}

createServer(async (req, res) => {
  try {
    let path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (Object.hasOwn(actions, path) && req.method === 'POST') return await act(actions[path], req, res);
    if (path === '/') path = '/index.html';
    const rel = normalize(path).replace(/^[\\/]+/, '');
    if (!PUBLIC.some((p) => (p.endsWith(sep) ? rel.startsWith(p) : rel === p))) throw new Error('not public');
    const body = await readFile(join(root, rel));
    res.writeHead(200, { 'Content-Type': `${types[extname(rel)] ?? 'application/octet-stream'}; charset=utf-8`, 'Cache-Control': 'no-cache' });
    res.end(body);
  } catch {
    res.writeHead(404).end('Not found');
  }
}).on('error', (e) => {
  console.error(e.code === 'EADDRINUSE' ? `Port ${port} is already in use. The app may already be running: try http://localhost:${port}, or close the other window first.` : `Could not start: ${e.message}`);
  process.exit(1);
}).listen(port, '127.0.0.1', () => console.log(`Fabric cutter: http://localhost:${port}`));
