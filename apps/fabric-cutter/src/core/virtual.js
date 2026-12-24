// A pretend GRBL controller, for trying the app without hardware and for tests.
// It enforces the receive-buffer limit, locks until homed, and moves in (scaled) real time.

export function virtualTransport({ speed = 1, bed = { w: 2000, h: 1600 }, failOn = null } = {}) {
  const pos = [350, 240, 0, 0], plan = [];
  let state = 'Alarm', rx = '', rxQueue = [], f = 1000, held = false, last = Date.now(), dead = false, homing = 0, lastG = 'G0';
  let spindle = false;
  const say = (s) => queueMicrotask(() => !dead && t.onData(s + '\r\n'));

  function exec(line) {
    if (failOn && line.includes(failOn)) return say('error:20');
    if (line === '$H') { homing = 400 / speed; state = 'Home'; return; }
    if (line === '$X') { state = 'Idle'; return say('ok'); }
    if (state === 'Alarm') return say('error:9');
    const jog = line.startsWith('$J=');
    const src = jog ? line.slice(3) : line;
    if (/M3/.test(src)) spindle = true;
    if (/M5/.test(src)) spindle = false;
    const g = /\bG([01])\b/.exec(src);
    if (g) lastG = `G${g[1]}`;
    const fm = /F([\d.]+)/.exec(src);
    if (fm) f = +fm[1];
    const from = plan.length ? plan[plan.length - 1].to : pos, to = from.slice();
    let moves = false;
    ['X', 'Y', 'Z', 'A'].forEach((k, i) => {
      const m = new RegExp(`${k}(-?[\\d.]+)`).exec(src);
      if (m) { to[i] = jog ? from[i] + +m[1] : +m[1]; moves = true; }
    });
    if (moves) {
      if (to[0] < -0.01 || to[1] < -0.01 || to[0] > bed.w + 0.01 || to[1] > bed.h + 0.01) {
        if (jog) return say('error:15');
        plan.length = 0; state = 'Alarm';
        return say('ALARM:2');
      }
      plan.push({ to, rate: jog || lastG === 'G1' ? f : 40000 });
    }
    say('ok');
  }

  function tick() {
    if (dead) return;
    const now = Date.now();
    let ms = (now - last) * speed;
    last = now;
    if (homing > 0) { homing -= 20; if (homing <= 0) { pos.fill(0); pos[2] = 12; state = 'Idle'; say('ok'); } }
    while (!held && ms > 0 && plan.length) {
      const m = plan[0], d = Math.hypot(...m.to.map((v, i) => v - pos[i])), need = (d / m.rate) * 60000;
      if (need <= ms) { m.to.forEach((v, i) => { pos[i] = v; }); plan.shift(); ms -= need; }
      else { m.to.forEach((v, i) => { pos[i] += ((v - pos[i]) * ms) / need; }); ms = 0; }
      while (rxQueue.length && plan.length < 16) take();
    }
    while (rxQueue.length && plan.length < 16 && state !== 'Home' && !held) take();
    if (state !== 'Alarm' && state !== 'Home') state = held ? 'Hold' : plan.length ? 'Run' : 'Idle';
  }
  const take = () => exec(rxQueue.shift());
  const timer = setInterval(tick, 20);

  const t = {
    onData() {}, onClose() {}, maxBuffered: 0,
    get position() { return pos.slice(); },
    get spindle() { return spindle; },
    write(bytes) {
      for (const b of bytes) {
        if (b === 0x3f) say(`<${state}${state === 'Hold' ? ':0' : ''}|MPos:${pos.map((v) => v.toFixed(3)).join(',')}|FS:0,0|WCO:0.000,0.000,0.000,0.000>`);
        else if (b === 0x21) { if (state === 'Run') { held = true; state = 'Hold'; } }
        else if (b === 0x7e) held = false;
        else if (b === 0x85) plan.length = 0;
        else if (b === 0x18) {
          if (state === 'Run' || state === 'Home') state = 'Alarm'; else if (state !== 'Alarm') state = 'Idle';
          plan.length = 0; rx = ''; rxQueue = []; held = false; spindle = false; homing = 0;
          say("Grbl 1.1h ['$' for help]");
        } else if (b === 10) { rxQueue.push(rx); rx = ''; }
        else rx += String.fromCharCode(b);
      }
      t.maxBuffered = Math.max(t.maxBuffered, rx.length + rxQueue.reduce((s, l) => s + l.length + 1, 0));
      while (rxQueue.length && plan.length < 16 && state !== 'Home' && !held) take();
    },
    close() { if (!dead) { dead = true; clearInterval(timer); t.onClose(); } },
  };
  setTimeout(() => say("Grbl 1.1h ['$' for help]"), 5);
  return t;
}
