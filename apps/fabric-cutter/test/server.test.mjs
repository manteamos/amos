import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createServer, request } from 'node:http';

const PORT = 5197, BASE = `http://localhost:${PORT}`;
let reply;
const claude = createServer((req, res) => { req.resume(); req.on('end', () => { res.writeHead(reply.status ?? 200, { 'Content-Type': 'application/json', 'x-should-retry': 'false' }); res.end(JSON.stringify(reply.body)); }); });
let server;
test.before(async () => {
  await new Promise((r) => claude.listen(0, '127.0.0.1', r));
  server = spawn(process.execPath, [fileURLToPath(new URL('../tools/serve.mjs', import.meta.url))], { env: { ...process.env, PORT, ANTHROPIC_API_KEY: 'test', ANTHROPIC_BASE_URL: `http://127.0.0.1:${claude.address().port}`, NO_PROXY: '127.0.0.1' } });
  await new Promise((r) => server.stdout.once('data', r));
});
test.after(() => { server.kill(); claude.close(); });

const post = (body, headers = {}) => fetch(`${BASE}/api/style`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: BASE, ...headers }, body: JSON.stringify(body) });
const message = (text, stop_reason = 'end_turn') => ({ body: { id: 'm', type: 'message', role: 'assistant', model: 'x', content: [{ type: 'text', text }], stop_reason, usage: { input_tokens: 1, output_tokens: 1 } } });
const image = '/9j/AAAA';

test('private files are never served', async () => {
  for (const p of ['/.env', '/.env.example', '/package.json', '/tools/serve.mjs', '/node_modules/@anthropic-ai/sdk/package.json', '/src/..%2f.env', '/src/%2e%2e/package.json', '/samples/..%5c.env']) assert.equal((await fetch(BASE + p)).status, 404, p);
  // fetch tidies ".." away, so send one raw as well
  const raw = await new Promise((r) => request({ port: PORT, path: '/src/../.env.example' }, (x) => r(x.statusCode)).end());
  assert.equal(raw, 404);
  assert.equal((await fetch(BASE + '/')).status, 200);
  assert.equal((await fetch(BASE + '/src/core/draft.js')).status, 200);
});

test('other websites cannot spend the key', async () => {
  reply = message('{}');
  assert.equal((await post({ image }, { Origin: 'https://evil.example' })).status, 403);
  assert.equal((await post({ image }, { 'Content-Type': 'text/plain' })).status, 403);
  assert.equal((await post({ image: 'hello' })).status, 400);
});

test('answers are cleaned; refusals, bad keys and nonsense become plain messages', async () => {
  reply = message(JSON.stringify({ garment: 'trousers', description: 'Slim trousers', trousers: { fit: 'slim', pleats: '9' }, unsure: ['x'], cannotDraft: 'no' }));
  assert.deepEqual(await (await post({ image })).json(), { garment: 'trousers', style: { fit: 'slim', pleats: '0', frontPocket: 'slant', backPocket: '2' }, description: 'Slim trousers', unsure: ['x'], cannotDraft: [] });
  reply = message(JSON.stringify({ garment: 'dress', description: 'A dress' }));
  assert.equal((await (await post({ image })).json()).garment, 'other');
  for (const [r, status, text] of [
    [message('', 'refusal'), 502, /clearer/], [message('{"garment":', 'schema_enforcement_failed'), 502, /clearer/], [message('not json'), 502, /unreadable/],
    [{ status: 401, body: { type: 'error', error: { type: 'authentication_error', message: 'bad' } } }, 401, /API key/],
    [{ status: 400, body: { type: 'error', error: { type: 'invalid_request_error', message: 'Your credit balance is too low' } } }, 502, /no credit/],
  ]) { reply = r; const x = await post({ image }); assert.equal(x.status, status); assert.match((await x.json()).error, text); }
});
