// GRBL-protocol driver. The transport is anything with write(Uint8Array), onData, onClose, close().

const RX_BUFFER = 127;
const enc = new TextEncoder();
export const REALTIME = { status: 0x3f, hold: 0x21, resume: 0x7e, reset: 0x18, jogCancel: 0x85 };

const ERRORS = {
  2: 'bad number format', 3: 'command not supported', 5: 'homing is not enabled', 8: 'machine must be idle for that',
  9: 'machine is locked; home it first', 15: 'jog would leave the machine area', 20: 'unsupported command (is the A axis configured?)',
  22: 'feed rate missing', 24: 'two commands need the axis words',
};
const ALARMS = {
  1: 'limit switch hit', 2: 'move would leave the machine area', 3: 'reset while moving, so position is lost',
  4: 'probe problem', 5: 'probe problem', 6: 'homing was reset', 7: 'safety door opened during homing',
  8: 'homing could not clear a limit switch', 9: 'homing could not find a limit switch',
};

export class Machine extends EventTarget {
  constructor(transport) {
    super();
    this.transport = transport;
    this.state = 'Connecting';
    this.pos = null;        // work position [x, y, z, a]
    this.wco = [0, 0, 0, 0];
    this.homed = false;
    this.job = null;
    this.inFlight = [];     // {length, resolve, reject, job}
    this.waiting = [];
    this.buffer = '';
    this.decoder = new TextDecoder();
    transport.onData = (d) => this.#receive(d);
    transport.onClose = () => this.#closed();
    this.poll = setInterval(() => this.realtime('status'), 200);
  }

  emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }
  realtime(name) { this.transport.write(Uint8Array.of(REALTIME[name])); }

  /** Queue a line; resolves on `ok`, rejects on `error`. */
  send(line, job = null) {
    return new Promise((resolve, reject) => {
      this.waiting.push({ line, length: line.length + 1, resolve, reject, job });
      this.#pump();
    });
  }

  #pump() {
    // Never put more bytes in flight than the controller's receive buffer holds.
    let used = this.inFlight.reduce((s, l) => s + l.length, 0);
    while (this.waiting.length && (used + this.waiting[0].length <= RX_BUFFER || !this.inFlight.length)) {
      const next = this.waiting.shift();
      this.inFlight.push(next);
      used += next.length;
      this.transport.write(enc.encode(next.line + '\n'));
    }
  }

  #receive(chunk) {
    this.buffer += typeof chunk === 'string' ? chunk : this.decoder.decode(chunk, { stream: true });
    const lines = this.buffer.split(/\r?\n/);
    this.buffer = lines.pop();
    for (const l of lines) if (l.trim()) this.#line(l.trim());
  }

  #line(l) {
    if (l.startsWith('<')) return this.#status(l);
    this.emit('line', l);
    if (l === 'ok') { this.inFlight.shift()?.resolve(); this.#pump(); return; }
    let m = /^error:(\d+)/.exec(l);
    if (m) {
      const item = this.inFlight.shift(), e = new Error(`${ERRORS[m[1]] ?? 'controller error'} (error ${m[1]}: ${item?.line ?? '?'})`);
      item?.reject(e);
      if (item?.job && item.job === this.job) this.#failJob(e, true);
      this.#pump();
      return;
    }
    m = /^ALARM:(\d+)/.exec(l);
    if (m) {
      this.homed = false;
      this.#setState('Alarm');
      const e = new Error(`Machine alarm: ${ALARMS[m[1]] ?? 'see the controller manual'} (alarm ${m[1]})`);
      this.#flush(e);
      this.#failJob(e, false);
      this.emit('alarm', e);
      return;
    }
    if (/^(Grbl|grblHAL)/i.test(l)) { this.#flush(new Error('Controller was reset')); this.emit('welcome', l); }
  }

  #status(l) {
    const parts = l.replace(/[<>]/g, '').split('|'), nums = (s) => s.split(',').map(Number);
    let mpos = null, wpos = null;
    for (const p of parts.slice(1)) {
      const [k, v] = p.split(':');
      if (k === 'MPos') mpos = nums(v);
      else if (k === 'WPos') wpos = nums(v);
      else if (k === 'WCO') this.wco = nums(v);
    }
    if (mpos) this.pos = mpos.map((v, i) => v - (this.wco[i] ?? 0));
    if (wpos) this.pos = wpos;
    this.substate = parts[0].split(':')[1] ?? '';
    this.reports = (this.reports ?? 0) + 1;
    this.#setState(parts[0].split(':')[0]);
    this.emit('status');
  }

  #setState(s) {
    const was = this.state;
    this.state = s;
    if (s === 'Alarm') this.homed = false;
    if (was !== s) this.emit('state', s);
    if (this.job?.sent && s === 'Idle' && !this.inFlight.length) {
      // Two idle reports in a row: the first can predate the last moves reaching the planner.
      if (++this.job.idle >= 2) { const j = this.job; this.job = null; j.resolve(); }
    } else if (this.job) this.job.idle = 0;
  }

  #flush(err) {
    const all = [...this.inFlight, ...this.waiting];
    this.inFlight = [];
    this.waiting = [];
    for (const i of all) i.reject(err);
  }

  #failJob(e, stop) {
    const j = this.job;
    if (!j) return;
    this.job = null;
    this.waiting = this.waiting.filter((i) => i.job !== j);
    j.reject(e);
    if (stop) this.abort().catch((err) => this.emit('alarm', err));
  }

  #closed() {
    clearInterval(this.poll);
    this.homed = false;
    this.#flush(new Error('Connection lost'));
    this.#failJob(new Error('Connection to the machine was lost. Use the emergency stop if it is still moving.'), false);
    this.#setState('Disconnected');
  }

  #until(test, ms, what) {
    return new Promise((resolve, reject) => {
      const t0 = Date.now(), t = setInterval(() => {
        if (test()) { clearInterval(t); resolve(); }
        else if (Date.now() - t0 > ms || this.state === 'Disconnected') { clearInterval(t); reject(new Error(what)); }
      }, 20);
    });
  }

  async home() {
    this.homed = false;
    await this.send('$H');
    this.homed = true;
    this.emit('state', this.state);
  }

  jog(axis, mm, feed) { return this.send(`$J=G91 G21 ${axis}${mm} F${feed}`); }

  /** Lift first, then travel. */
  async moveTo(x, y, zTravel) {
    if (!this.homed) throw new Error('Home the machine first');
    if (this.job) throw new Error('A job is running');
    await this.send('G21 G90 G54');
    await this.send(`G0 Z${zTravel}`);
    await this.send(`G0 X${x.toFixed(3)} Y${y.toFixed(3)}`);
  }

  /** Stream a program. Resolves when the machine has finished moving. */
  run(lines, { zTravel }) {
    if (this.job) return Promise.reject(new Error('A job is already running'));
    if (!this.homed) return Promise.reject(new Error('Home the machine first'));
    if (this.state !== 'Idle') return Promise.reject(new Error(`Machine is not ready (${this.state})`));
    this.zTravel = zTravel;
    return new Promise((resolve, reject) => {
      const job = (this.job = { total: lines.length, done: 0, sent: false, idle: 0, resolve, reject });
      for (const l of lines) this.send(l, job).then(() => {
        job.done++;
        job.sent = job.done === job.total;
        this.emit('progress', { done: job.done, total: job.total });
      }, () => {});
    });
  }

  pause() { this.realtime('hold'); }
  resume() { this.realtime('resume'); }

  /**
   * Controlled stop: decelerate, clear the controller, lift the knife.
   * This is not an emergency stop; that must be a hardware switch.
   */
  async abort() {
    const j = this.job;
    this.job = null;
    this.waiting = [];
    this.realtime('hold');
    j?.reject(new Error('Job stopped'));
    // Resetting before motion ends would lose the machine's position, so only trust reports that
    // arrive after the hold; the last known state may be out of date.
    let seen = this.reports ?? 0, still = 0;
    this.realtime('status');
    await this.#until(() => {
      if ((this.reports ?? 0) === seen) return false;
      seen = this.reports;
      const stopped = (this.state === 'Hold' && this.substate !== '1') || this.state === 'Idle' || this.state === 'Alarm';
      still = stopped ? still + 1 : 0;
      if (!stopped) this.realtime('hold');
      if (still < 2) this.realtime('status');
      return still >= 2;
    }, 5000, 'The machine did not confirm it stopped. Use the emergency stop.');
    let back = false;
    this.addEventListener('welcome', () => { back = true; }, { once: true });
    this.realtime('reset');
    await this.#until(() => back, 4000, 'The controller did not restart after the stop');
    this.state = 'Connecting';
    await this.#until(() => this.state !== 'Connecting', 2000, 'No status from the controller');
    if (this.state !== 'Idle') throw new Error('Stopped, but the machine is locked. Raise the knife by hand, then home it.');
    if (this.homed && this.zTravel !== undefined) {
      await this.send('G21 G90 G54');
      await this.send(`G0 Z${this.zTravel}`);
    }
  }

  close() { this.transport.close(); }
}

/** Browser USB connection (Chrome / Edge). Must be called from a click. */
export async function webSerialTransport(baudRate = 115200) {
  if (!('serial' in navigator)) throw new Error('This browser cannot use USB serial ports. Use Chrome or Edge on a computer.');
  const port = await navigator.serial.requestPort();
  await port.open({ baudRate });
  const writer = port.writable.getWriter(), reader = port.readable.getReader();
  let closed = false;
  const t = {
    onData() {}, onClose() {},
    write: (b) => { if (!closed) writer.write(b).catch(() => finish()); },
    close: () => finish(),
  };
  async function finish() {
    if (closed) return;
    closed = true;
    t.onClose();
    await reader.cancel().catch(() => {});
    reader.releaseLock();
    writer.releaseLock();
    await port.close().catch(() => {});
  }
  (async () => {
    try {
      for (;;) { const { value, done } = await reader.read(); if (done) break; t.onData(value); }
    } catch { /* unplugged */ }
    finish();
  })();
  return t;
}
