import test from 'node:test';
import assert from 'node:assert/strict';
import { Machine } from '../src/core/machine.js';
import { virtualTransport } from '../src/core/virtual.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function ready(ctx, o = {}) {
  const t = virtualTransport({ speed: 50, ...o }), m = new Machine(t);
  ctx.after(() => m.close());
  await wait(250);
  return { t, m };
}
const prog = (n) => ['G21 G90', 'M3 S1000', 'G0 Z12', 'G0 X100 Y100 A0', 'G1 Z-0.5 F3000', ...Array.from({ length: n }, (_, i) => `G1 X${100 + (i % 2) * 800} Y${100 + i} A${i} F12000`), 'G0 Z12', 'M5', 'G0 X0 Y0 A0'];

test('will not run before homing', async (ctx) => {
  const { m } = await ready(ctx);
  await assert.rejects(m.run(prog(1), { zTravel: 12 }), /Home/);
  await assert.rejects(m.moveTo(10, 10, 12), /Home/);
});

test('streams a job to the end without overfilling the controller', async (ctx) => {
  const { t, m } = await ready(ctx);
  await m.home();
  await wait(250);
  let last = 0;
  m.addEventListener('progress', (e) => { last = e.detail.done / e.detail.total; });
  await m.run(prog(60), { zTravel: 12 });
  assert.equal(last, 1);
  assert.deepEqual(t.position.map(Math.round), [0, 0, 12, 0]);
  assert.ok(t.maxBuffered <= 127, `${t.maxBuffered}`);
  assert.equal(t.spindle, false);
});

test('stopping mid-cut lifts the knife, stops it, and keeps position', async (ctx) => {
  const { t, m } = await ready(ctx, { speed: 5 });
  await m.home();
  await wait(250);
  const run = m.run(prog(200), { zTravel: 12 }), failed = assert.rejects(run, /stopped/);
  await wait(900);
  assert.ok(t.position[2] < 0, 'should be cutting');
  await m.abort();
  await failed;
  await wait(400);
  assert.equal(t.position[2], 12);
  assert.equal(t.spindle, false);
  assert.equal(m.homed, true);
  assert.equal(m.state, 'Idle');
});

test('pause holds position and resume finishes', async (ctx) => {
  const { t, m } = await ready(ctx, { speed: 10 });
  await m.home();
  await wait(250);
  const run = m.run(prog(6), { zTravel: 12 });
  await wait(300);
  m.pause();
  await wait(250);
  const p = t.position;
  await wait(150);
  assert.deepEqual(t.position, p);
  assert.equal(m.state, 'Hold');
  m.resume();
  await run;
});

test('a rejected command stops the job and lifts the knife', async (ctx) => {
  const { t, m } = await ready(ctx, { speed: 20, failOn: 'A7' });
  await m.home();
  await wait(250);
  await assert.rejects(m.run(prog(40), { zTravel: 12 }), /A axis/);
  await wait(900);
  assert.equal(t.position[2], 12);
});

test('an alarm cancels the job and requires homing again', async (ctx) => {
  const { m } = await ready(ctx);
  await m.home();
  await wait(250);
  await assert.rejects(m.run(['G21 G90', 'G0 X5000 Y0'], { zTravel: 12 }), /alarm/i);
  assert.equal(m.homed, false);
});

test('losing the connection fails the job', async (ctx) => {
  const { t, m } = await ready(ctx, { speed: 2 });
  await m.home();
  await wait(250);
  const r = assert.rejects(m.run(prog(100), { zTravel: 12 }), /lost/);
  await wait(100);
  t.close();
  await r;
  assert.equal(m.state, 'Disconnected');
});

test('stopping right after the start never resets a moving machine', async (ctx) => {
  for (const delay of [0, 15, 40, 90, 150]) {
    const { t, m } = await ready(ctx, { speed: 3 });
    await m.home();
    await wait(250);
    const failed = assert.rejects(m.run(prog(80), { zTravel: 12 }), /stopped/);
    await wait(delay);
    await m.abort();
    await failed;
    await wait(150);
    assert.equal(m.state === 'Alarm', false, `delay ${delay}`);
    assert.equal(t.position[2], 12);
  }
});
