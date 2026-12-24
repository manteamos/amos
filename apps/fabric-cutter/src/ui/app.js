import { area, bbox, dist, placer, pointInPolygon, rect } from '../core/geom.js';
import { parseDxf } from '../core/dxf.js';
import { apply, fitHomography, invert, residuals } from '../core/homography.js';
import { checkLayout, expandCopies } from '../core/nest.js';
import { DEFAULT_CUT, buildStrokes } from '../core/toolpath.js';
import { checkBounds, toGcode } from '../core/gcode.js';
import { Machine, webSerialTransport } from '../core/machine.js';
import { virtualTransport } from '../core/virtual.js';
import { THEMES, cross, drawScene, shapesOf } from './draw.js';
import { cameraDialog } from './camera.js';
import { makerPanel } from './maker.js';

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
const note = (text, kind = '') => el('div', { className: `note ${kind}`, textContent: text });

const fresh = () => ({
  version: 1, pieces: [], placements: [],
  bed: { w: 2000, h: 1600 }, laser: { x: 0, y: 60 },
  fabric: { outline: rect(50, 50, 1800, 1450), defects: [], oneWay: false, stripe: { on: false, x: 0, y: 40, ox: 0, oy: 0 } },
  opts: { gap: 3, margin: 5, seconds: 4 }, cut: { ...DEFAULT_CUT }, proj: null, cam: null,
});
const KEY = 'fabric-cutter-project';
let P = fresh();

function accept(raw) {
  if (!raw || raw.version !== 1 || !Array.isArray(raw.pieces) || !Array.isArray(raw.placements) || !Array.isArray(raw.fabric?.outline)) throw new Error('This is not a fabric cutter project');
  const f = fresh();
  const ids = new Set(raw.pieces.map((p) => p.id));
  return { ...f, ...raw, bed: { ...f.bed, ...raw.bed }, laser: { ...f.laser, ...raw.laser }, opts: { ...f.opts, ...raw.opts }, cut: { ...f.cut, ...raw.cut },
    fabric: { ...f.fabric, ...raw.fabric, stripe: { ...f.fabric.stripe, ...raw.fabric.stripe } }, placements: raw.placements.filter((p) => ids.has(p.pieceId)) };
}
try { const s = localStorage.getItem(KEY); if (s) P = accept(JSON.parse(s)); } catch { /* start fresh */ }

let tab = 'pattern', selected = null, problems = new Map(), tool = null, draft = [], undoStack = [], flash = '';
let cal = null, projector = null, blank = false, testGrid = false;
let machine = null, simulated = false, job = null, machineNote = null;

// ---------- state changes ----------
let saveTimer = 0;
function changed() {
  problems = checkLayout(P.placements, P.pieces, P.fabric, { gap: Math.max(0, P.opts.gap - 0.01), margin: Math.max(0, P.opts.margin - 0.01) });
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { try { localStorage.setItem(KEY, JSON.stringify(P)); } catch { flash = 'This browser could not autosave. Use Save project.'; hint(); } }, 300);
  render();
}
const remember = () => { undoStack.push(JSON.stringify([P.placements, P.fabric])); if (undoStack.length > 60) undoStack.shift(); };
const locked = () => !!job;

function usePattern(text, label) {
  const r = parseDxf(text, { unitMm: +$('units').value || undefined });
  // Cloth is cut in a single layer, so "cut 2" nearly always means one left and one right.
  P.pieces = r.pieces.map((p, i) => ({ ...p, id: `p${i}`, pair: p.qty % 2 === 0 }));
  P.placements = []; selected = null; undoStack = [];
  $('warnings').replaceChildren(...(r.unitKnown ? [] : [note(r.warnings.find((w) => /units/.test(w)), 'bad')]),
    ...r.warnings.filter((w) => !/units/.test(w)).map((w) => note(w, 'warn')), note(`${label}: ${r.pieces.length} pieces read`, 'good'),
    ...(P.pieces.some((p) => p.pair) ? [note('Pieces cut in twos are mirrored into left and right. Untick any that should be identical.')] : []));
  changed();
}

let worker = null;
function autoNest() {
  if (worker) { worker.terminate(); worker = null; $('nestbar').hidden = true; render(); return; }
  worker = new Worker(new URL('./nest-worker.js', import.meta.url), { type: 'module' });
  $('nestbar').hidden = false; $('nestbar').value = 0;
  const stop = () => { worker?.terminate(); worker = null; $('nestbar').hidden = true; };
  worker.onmessage = ({ data }) => {
    if (data.progress !== undefined) { $('nestbar').value = data.progress; return; }
    stop();
    if (data.error) flash = data.error;
    else {
      remember(); P.placements = data.done.placements; selected = null;
      flash = data.done.unplaced.length ? `${data.done.unplaced.length} pieces did not fit. Use more fabric, or place them by hand.` : `Tried ${data.done.tries.toLocaleString()} arrangements.`;
    }
    changed();
  };
  worker.onerror = () => { stop(); flash = 'Arranging failed. Reload the page and try again.'; render(); };
  worker.postMessage({ pieces: P.pieces, fabric: P.fabric, opts: { gap: P.opts.gap, margin: P.opts.margin, timeMs: P.opts.seconds * 1000 } });
  render();
}

const current = () => P.placements.find((p) => p.id === selected);
function snap(p) {
  const s = P.fabric.stripe;
  if (!s.on) return;
  if (s.x > 0) p.x = Math.round((p.x - s.ox) / s.x) * s.x + s.ox;
  if (s.y > 0) p.y = Math.round((p.y - s.oy) / s.y) * s.y + s.oy;
}
function edit(f) { const p = current(); if (!p || locked()) return; remember(); f(p); changed(); }
function undo() {
  if (!undoStack.length || locked()) return;
  [P.placements, P.fabric] = JSON.parse(undoStack.pop());
  if (!current()) selected = null;
  bindInputs(); changed();
}

// ---------- program ----------
let cached = { key: '', value: null };
function program(dry) {
  const key = JSON.stringify([P.placements, P.pieces, P.cut, dry]);
  if (cached.key !== key) {
    const strokes = buildStrokes(P.placements, P.pieces, P.cut);
    cached = { key, value: { strokes, ...toGcode(strokes, { ...P.cut, dry }) } };
  }
  return cached.value;
}
function blockers() {
  const out = [];
  if (!P.placements.length) return ['Nothing is laid out yet. Go to Layout first.'];
  if (problems.size) out.push(`${problems.size} pieces overlap, touch a flaw or leave the fabric. They are red in the layout.`);
  if (P.opts.gap < 2 * P.cut.overcut) out.push(`Overcut could nick a neighbour. Leave at least ${(2 * P.cut.overcut).toFixed(1)} mm between pieces.`);
  if (P.cut.zTravel <= P.cut.zCut + 1) out.push('Travel height must be above cut height.');
  try { out.push(...checkBounds(program(false).bounds, P.bed)); } catch (e) { out.push(e.message); }
  return out;
}
const time = (s) => (s < 90 ? `${Math.round(s)} s` : `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`);

async function start(dry) {
  const stop = blockers();
  if (stop.length || job) return;
  const dlg = $('ask');
  dlg.querySelector('p').textContent = dry
    ? 'The head will trace every cut with the knife raised and stopped. Clear the bed and keep hands away.'
    : 'The knife will start cutting. Clear the bed, keep hands away, and stand within reach of the emergency stop.';
  dlg.returnValue = 'no';
  dlg.showModal();
  await new Promise((r) => dlg.addEventListener('close', r, { once: true }));
  if (dlg.returnValue !== 'yes') return;
  const prog = program(dry);
  job = { dry, prog, done: 0, paused: false };
  selected = null; machineNote = null;
  render();
  try { await machine.run(prog.lines, { zTravel: P.cut.zTravel }); machineNote = [dry ? 'Dry run finished.' : 'Cut finished.', 'good']; }
  catch (e) { machineNote = [e.message, 'bad']; }
  job = null;
  render();
}

async function attach(make, sim) {
  try {
    const t = await make();
    machine?.close();
    const m = new Machine(t);
    machine = m; simulated = sim; machineNote = null;
    m.addEventListener('state', () => { if (m === machine) { if (m.state === 'Disconnected') { machine = null; machineNote ??= ['Machine disconnected.', 'warn']; } render(); } });
    m.addEventListener('status', () => { paint(); });
    m.addEventListener('progress', (e) => { if (job) { job.done = e.detail.done; const b = $('jobbar'); if (b) b.value = job.done / job.prog.lines.length; paint(); } });
    m.addEventListener('alarm', (e) => { machineNote = [e.detail.message, 'bad']; render(); });
  } catch (e) { machineNote = [e.name === 'NotFoundError' ? 'No port was chosen.' : e.message, 'warn']; }
  render();
}
const tell = (p) => p.catch((e) => { machineNote = [e.message, 'bad']; render(); });

// ---------- projector ----------
const ch = new BroadcastChannel('fabric-cutter');
const projH = () => (P.proj?.H && projector && Math.abs(P.proj.aspect - projector.w / projector.h) < 0.005 ? P.proj.H : null);
function calMarks(n) {
  const { w, h } = P.bed, at = n === 4 ? [0.1, 0.9] : [0.1, 0.5, 0.9];
  // First guess: the bed fills the picture, front edge at the bottom.
  return at.flatMap((v) => at.map((u) => ({ bed: [Math.round(u * w), Math.round(v * h)], screen: [u, 1 - v], set: false })));
}
function project() {
  let m;
  if (blank) m = { mode: 'blank' };
  else if (cal) m = { mode: 'cal', marks: cal.marks.map((k, i) => ({ screen: k.screen, active: i === cal.at, label: `X ${k.bed[0]}  Y ${k.bed[1]}` })) };
  else m = { mode: 'scene', H: projH(), scene: { ...scene(), testGrid } };
  ch.postMessage({ from: 'main', type: 'show', ...m });
}
function calMove(dx, dy) {
  const m = cal.marks[cal.at];
  m.screen = [m.screen[0] + dx / projector.w, m.screen[1] + dy / projector.h];
  render();
}
function calNext() {
  cal.marks[cal.at].set = true;
  const next = cal.marks.findIndex((m) => !m.set);
  if (next >= 0) {
    cal.at = next;
    const done = cal.marks.filter((m) => m.set);
    if (done.length >= 4) try { const H = fitHomography(done.map((m) => m.bed), done.map((m) => m.screen)); for (const m of cal.marks) if (!m.set) m.screen = apply(H, m.bed); } catch { /* keep guesses */ }
  }
  render();
}
function calFinish() {
  try {
    const bed = cal.marks.map((m) => m.bed), scr = cal.marks.map((m) => m.screen), H = fitHomography(bed, scr), r = residuals(H, bed, scr);
    P.proj = { H, aspect: projector.w / projector.h, error: Math.max(...r), worst: r.indexOf(Math.max(...r)), n: bed.length, marks: cal.marks };
    cal = null; testGrid = true;
    changed();
  } catch (e) { flash = e.message; render(); }
}
ch.onmessage = ({ data }) => {
  if (data.from !== 'projector') return;
  if (data.type === 'hello') { projector = { w: data.w, h: data.h }; render(); }
  else if (data.type === 'bye') { projector = null; cal = null; render(); }
  else if (data.type === 'key') { if (cal) { if (data.key === 'Enter') calNext(); else arrow(data.key, data.shift); } else arrow(data.key, data.shift); }
  else if (data.type === 'pointer') {
    if (cal) { if (data.kind !== 'dblclick') { cal.marks[cal.at].screen = data.at; render(); } return; }
    const H = projH();
    if (H) pointer(data.kind, apply(invert(H), data.at), 12);
  }
};
ch.postMessage({ from: 'main', type: 'who' });

// ---------- pointer tools, shared by screen and projector ----------
let drag = null;
function finishDraft() {
  if (draft.length >= 3) { remember(); if (tool === 'flaw') P.fabric.defects.push(draft); else P.fabric.outline = draft; flash = ''; }
  draft = []; tool = null; changed();
}
function pointer(kind, at, reach) {
  if (locked()) return;
  if (tool) {
    if (kind === 'pointerdown') { if (draft.length > 2 && dist(at, draft[0]) < reach) finishDraft(); else { draft.push(at); render(); } }
    else if (kind === 'dblclick') { draft.pop(); finishDraft(); }
    return;
  }
  if (kind === 'pointerdown') {
    const byId = new Map(P.pieces.map((p) => [p.id, p]));
    const hit = P.placements.findLast((p) => pointInPolygon(at, byId.get(p.pieceId).outline.map(placer(p))));
    selected = hit?.id ?? null;
    if (hit) { drag = { dx: at[0] - hit.x, dy: at[1] - hit.y, moved: false }; if (tab === 'pattern' || tab === 'fabric') tab = 'layout'; }
    render();
  } else if (kind === 'pointermove' && drag && current()) {
    const p = current();
    if (!drag.moved) { remember(); drag.moved = true; }
    p.x = at[0] - drag.dx; p.y = at[1] - drag.dy; snap(p);
    changed();
  } else if (kind === 'pointerup') drag = null;
}
function arrow(key, big) {
  const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[key], k = big ? 10 : 1;
  if (!d) return;
  if (cal) return calMove(d[0] * k, -d[1] * k);
  const s = P.fabric.stripe;
  edit((p) => { p.x += d[0] * (s.on && s.x > 0 ? s.x : k); p.y += d[1] * (s.on && s.y > 0 ? s.y : k); snap(p); });
}

// ---------- main view ----------
const view = $('view'), vctx = view.getContext('2d');
const scene = () => ({ bed: P.bed, fabric: P.fabric, draft,
  shapes: shapesOf(P.placements, P.pieces, problems, selected).sort((a, b) => a.selected - b.selected) }); // selected on top
function mapping() {
  const m = 30, k = Math.min((view.clientWidth - 2 * m) / P.bed.w, (view.clientHeight - 2 * m) / P.bed.h);
  const ox = (view.clientWidth - P.bed.w * k) / 2, oy = (view.clientHeight + P.bed.h * k) / 2;
  return { k, to: ([x, y]) => [ox + x * k, oy - y * k], from: ([x, y]) => [(x - ox) / k, (oy - y) / k] };
}
function paint() {
  const r = devicePixelRatio, w = Math.round(view.clientWidth * r), h = Math.round(view.clientHeight * r);
  if (view.width !== w || view.height !== h) { view.width = w; view.height = h; }
  vctx.setTransform(r, 0, 0, r, 0, 0);
  vctx.clearRect(0, 0, view.clientWidth, view.clientHeight);
  const { to } = mapping(), s = scene();
  if (job) {
    const n = job.prog.strokeAtLine[Math.min(job.done, job.prog.lines.length - 1)];
    s.cut = job.prog.strokes.slice(0, Math.max(0, n)).map((q) => q.pts);
  }
  drawScene(vctx, to, s, THEMES.screen);
  if (machine?.pos && machine.homed) cross(vctx, to(machine.pos), 14, '#ff3b30', 2.5);
  if (cal) for (const [i, m] of cal.marks.entries()) cross(vctx, to(m.bed), i === cal.at ? 16 : 7, i === cal.at ? '#ffe000' : '#7fd6a0');
}
const at = (e) => { const r = view.getBoundingClientRect(); return mapping().from([e.clientX - r.left, e.clientY - r.top]); };
for (const k of ['pointerdown', 'pointermove', 'pointerup', 'dblclick']) view.addEventListener(k, (e) => {
  if (k === 'pointerdown') { view.setPointerCapture(e.pointerId); view.focus(); }
  if (k !== 'pointermove' || drag) pointer(k, at(e), 12 / mapping().k);
});
new ResizeObserver(paint).observe(view);
addEventListener('keydown', (e) => {
  if (e.target.matches('input,select') || document.querySelector('dialog[open]')) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); undo(); }
  else if (e.key.startsWith('Arrow') && (cal || current())) { e.preventDefault(); arrow(e.key, e.shiftKey); }
  else if (cal && e.key === 'Enter' && !e.target.matches('button')) calNext();
  else if (tool && e.key === 'Enter') finishDraft();
  else if (e.key === 'Escape') { tool = null; draft = []; selected = null; render(); }
  else if (e.key.toLowerCase() === 'r' && !e.ctrlKey && !e.metaKey) turn();
  else if (e.key === 'Delete') removeSelected();
});
const turn = () => edit((p) => { p.rot = (p.rot + 180) % 360; });
const removeSelected = () => { if (!current() || locked()) return; remember(); P.placements = P.placements.filter((p) => p.id !== selected); selected = null; changed(); };

// ---------- panels ----------
function hint() {
  $('hint').textContent = tool ? `Click along the ${tool === 'flaw' ? 'flaw' : 'fabric edge'}, on screen or on the cloth itself. Click the first point to finish, Esc to cancel.`
    : job ? (job.dry ? 'Dry run: knife raised' : 'Cutting') : flash;
}
function button(text, onclick, cls = '', disabled = false) { return el('button', { textContent: text, onclick, className: cls, disabled }); }

function renderPieces() {
  $('pieces').replaceChildren(...P.pieces.map((p) => {
    const c = el('canvas', { width: 116, height: 88 }), x = c.getContext('2d'), b = bbox(p.outline), k = Math.min(108 / b.w, 80 / b.h);
    x.beginPath(); p.outline.forEach(([u, v], i) => x[i ? 'lineTo' : 'moveTo'](58 + u * k, 44 - v * k)); x.closePath(); x.fillStyle = '#e79aa6'; x.fill();
    const redo = () => { const keep = new Set(expandCopies(P.pieces).map((q) => q.id)); P.placements = P.placements.filter((q) => keep.has(q.id)); changed(); };
    const n = el('input', { type: 'number', min: 0, max: 200, value: p.qty, disabled: locked() });
    n.setAttribute('aria-label', `How many ${p.name}`);
    n.onchange = () => { p.qty = Math.max(0, Math.min(200, Math.round(+n.value) || 0)); redo(); };
    const pair = el('input', { type: 'checkbox', checked: p.pair, disabled: locked() });
    pair.onchange = () => { p.pair = pair.checked; const flips = new Map(expandCopies(P.pieces).map((q) => [q.id, q.flip])); for (const q of P.placements) if (q.pieceId === p.id) q.flip = flips.get(q.id); redo(); };
    return el('li', {}, c, el('div', {}, p.size ? `${p.name}, ${p.size}` : p.name, el('small', { textContent: `${Math.round(b.w)} × ${Math.round(b.h)} mm` })), n, el('label', { className: 'check' }, pair, 'Mirror every second one (left and right)'));
  }));
}
function renderLayout() {
  const used = P.placements.length ? Math.max(...P.placements.map((p) => bbox(P.pieces.find((q) => q.id === p.pieceId).outline.map(placer(p))).x1)) - bbox(P.fabric.outline).x0 : 0;
  const pieceArea = P.placements.reduce((s, p) => s + area(P.pieces.find((q) => q.id === p.pieceId).outline), 0), total = expandCopies(P.pieces);
  const row = (a, b) => [el('dt', { textContent: a }), el('dd', { textContent: b })];
  $('stats').replaceChildren(...row('Placed', `${P.placements.length} of ${total.length}`), ...row('Length used', `${Math.round(used)} mm`),
    ...row('Cloth used within that length', used ? `${Math.round((pieceArea / (used * bbox(P.fabric.outline).h)) * 100)}%` : '–'));
  const here = new Set(P.placements.map((p) => p.id)), out = total.filter((t) => !here.has(t.id));
  $('tray').replaceChildren(...(out.length ? [el('h2', { textContent: 'Not placed' }), ...out.slice(0, 40).map((t) => button(P.pieces.find((p) => p.id === t.pieceId).name, () => {
    remember(); const b = bbox(P.fabric.outline), q = { ...t, x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2, rot: 0 }; snap(q); P.placements.push(q); selected = q.id; changed();
  }, '', locked()))] : []));
  const p = current(), why = p && problems.get(p.id);
  $('selected').replaceChildren(...(p ? [
    el('h2', { textContent: P.pieces.find((q) => q.id === p.pieceId).name }), ...(why ? [note(`This piece is ${why.join(' and ')}.`, 'bad')] : []),
    el('div', { className: 'row' }, button('Turn round', turn), button('Remove', removeSelected)),
    el('div', { className: 'row' }, button('Tilt −1°', () => edit((q) => { q.rot -= 1; })), button('Tilt +1°', () => edit((q) => { q.rot += 1; }))),
    ...(p.rot % 180 ? [note(`Off grain by ${Math.abs(((p.rot % 180) + 270) % 180 - 90)}°`, 'warn')] : []),
    el('p', { textContent: 'Drag to move. Arrow keys nudge 1 mm, or 10 mm with Shift.' })] : [el('p', { textContent: 'Select a piece to move or turn it.' })]));
  $('nest').textContent = worker ? 'Stop' : 'Arrange automatically';
  $('nest').disabled = !P.pieces.length || locked();
}
function renderProjector() {
  $('projstate').textContent = !projector ? 'Not open. The window goes on the projector, like a second screen.' : projH() ? `Lined up, ${projector.w} × ${projector.h}.` : P.proj ? 'The projector picture changed shape since it was lined up. Do it again.' : 'Open, but not lined up with the bed yet.';
  $('calstart').disabled = !projector || !!cal || locked();
  const box = $('cal');
  if (!cal) {
    box.replaceChildren(...(P.proj ? [note(`Lined up with ${P.proj.n} marks. ${P.proj.n > 4 ? `Largest error ${P.proj.error.toFixed(1)} mm, at mark ${P.proj.worst + 1}.` : 'Four marks always fit exactly, so check the grid with a ruler.'}`, P.proj.error > 2 ? 'warn' : 'good'),
      button(testGrid ? 'Hide 100 mm test grid' : 'Show 100 mm test grid', () => { testGrid = !testGrid; render(); }, 'wide')] : []));
    return;
  }
  const m = cal.marks[cal.at];
  box.replaceChildren(
    note(`Mark ${cal.at + 1}: put the big projected cross exactly on X ${m.bed[0]}, Y ${m.bed[1]} mm.`),
    el('p', { textContent: 'Drag the cross on the bed, or use the arrow keys (Shift for 10 px). Press Enter for the next mark.' }),
    button('Send laser cross to this mark', () => tell(machine.moveTo(m.bed[0] - P.laser.x, m.bed[1] - P.laser.y, P.cut.zTravel)), 'wide', !machine?.homed),
    el('div', { className: 'marks' }, ...cal.marks.map((k, i) => button(`${i + 1}`, () => { cal.at = i; render(); }, `${k.set ? 'set' : ''} ${i === cal.at ? 'on' : ''}`))),
    el('div', { className: 'row' }, button('Next mark', calNext), button('Finish', calFinish, 'primary', !cal.marks.every((k) => k.set))), button('Cancel', () => { cal = null; render(); }));
}
function renderCut() {
  const stop = blockers();
  let good = [];
  if (!stop.length) { const g = program(false); good = [note(`Ready: ${(g.cutMm / 1000).toFixed(1)} m of cutting, at least ${time(g.seconds)}. A real machine takes longer, as it slows for bends.`, 'good')]; }
  $('checks').replaceChildren(...stop.map((s) => note(s, 'bad')), ...good);
  $('gcode').disabled = !!stop.length;
  $('connect').disabled = $('simulate').disabled = !!job;
  const box = $('machine'), kids = [];
  if (machineNote) kids.push(note(...machineNote));
  if (machine) {
    const idle = machine.state === 'Idle' && !job, ready = idle && machine.homed && !stop.length;
    kids.push(note(`${simulated ? 'Simulated machine' : 'Machine'}: ${machine.homed ? machine.state : 'needs homing'}`, simulated ? 'warn' : ''));
    if (job) {
      kids.push(el('progress', { id: 'jobbar', max: 1, value: job.done / job.prog.lines.length }), el('div', { className: 'row' },
        button(job.paused ? 'Resume' : 'Pause', () => { job.paused ? machine.resume() : machine.pause(); job.paused = !job.paused; render(); }), button('Stop and lift knife', () => tell(machine.abort()), 'danger')));
    } else {
      kids.push(el('div', { className: 'row' }, button('Home', () => tell(machine.home()), machine.homed ? '' : 'primary', !['Idle', 'Alarm'].includes(machine.state)), button('Disconnect', () => machine.close())));
      kids.push(el('div', { className: 'jog' }, ...[['X −', 'X', -10], ['X +', 'X', 10], ['Y −', 'Y', -10], ['Y +', 'Y', 10]].map(([t, a, d]) => button(t, () => tell(machine.jog(a, d, 6000)), '', !idle || !machine.homed))));
      kids.push(el('div', { className: 'row' }, button('Dry run', () => start(true), '', !ready), button('Cut', () => start(false), 'primary', !ready)));
    }
  }
  box.replaceChildren(...kids);
}
function render() {
  for (const b of document.querySelectorAll('[data-tab]')) b.setAttribute('aria-selected', b.dataset.tab === tab);
  for (const s of document.querySelectorAll('[data-panel]')) s.hidden = s.dataset.panel !== tab;
  $('stripes').hidden = !P.fabric.stripe.on;
  $('undo').disabled = !undoStack.length || locked();
  for (const i of document.querySelectorAll('[data-bind],#dxf,#sample,#open,#rect,#trace,#flaw,#noflaws,#camera')) i.disabled = locked();
  ({ pattern: renderPieces, layout: renderLayout, projector: renderProjector, cut: renderCut })[tab]?.();
  hint(); paint(); project();
}

function bindInputs() {
  for (const i of document.querySelectorAll('[data-bind]')) {
    const path = i.dataset.bind.split('.'), key = path.pop(), obj = () => path.reduce((o, k) => o[k], P);
    if (i.type === 'checkbox') { i.checked = obj()[key]; i.onchange = () => { obj()[key] = i.checked; changed(); }; continue; }
    i.value = obj()[key];
    i.onchange = () => {
      const v = parseFloat(i.value), lo = i.min === '' ? -Infinity : +i.min, hi = i.max === '' ? Infinity : +i.max;
      if (Number.isFinite(v)) obj()[key] = Math.min(hi, Math.max(lo, v));
      i.value = obj()[key];
      changed();
    };
  }
}

// ---------- wiring ----------
for (const b of document.querySelectorAll('[data-tab]')) b.onclick = () => { tab = b.dataset.tab; flash = ''; render(); };
const read = (input, f) => { input.onchange = async () => { const file = input.files[0]; input.value = ''; if (!file) return; try { f(await file.text(), file.name); } catch (e) { $('warnings').replaceChildren(note(e.message, 'bad')); flash = e.message; render(); } }; };
read($('dxf'), usePattern);
read($('open'), (t) => { P = accept(JSON.parse(t)); undoStack = []; selected = null; cached.key = ''; bindInputs(); changed(); });
$('sample').onclick = async () => usePattern(await (await fetch('samples/trousers.dxf')).text(), 'Sample trousers');
const download = (name, text) => { const a = el('a', { href: URL.createObjectURL(new Blob([text])), download: name }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); };
$('save').onclick = () => download('fabric-project.json', JSON.stringify(P));
$('gcode').onclick = () => download('cut.gcode', program(false).lines.join('\n') + '\n');
$('undo').onclick = undo;
$('rect').onclick = () => { const L = +$('fabL').value, W = +$('fabW').value; if (!(L > 0 && W > 0)) return; remember(); P.fabric.outline = rect(Math.max(0, Math.min(50, P.bed.w - L)), Math.max(0, Math.min(50, P.bed.h - W)), L, W); changed(); };
$('trace').onclick = () => { tool = 'fabric'; draft = []; render(); };
$('flaw').onclick = () => { tool = 'flaw'; draft = []; render(); };
$('noflaws').onclick = () => { remember(); P.fabric.defects = []; changed(); };
$('nest').onclick = autoNest;
$('openproj').onclick = () => { window.open('projector.html', 'projector', 'popup,width=960,height=540'); };
$('calstart').onclick = () => { cal = { marks: calMarks(+$('calcount').value), at: 0 }; testGrid = false; render(); };
$('connect').onclick = () => attach(() => webSerialTransport(), false);
$('simulate').onclick = () => attach(async () => virtualTransport({ speed: 8, bed: P.bed }), true);
$('camera').onclick = cameraDialog({
  getBed: () => P.bed, load: () => P.cam, store: (c) => { P.cam = c; changed(); }, blankProjector: (b) => { blank = b; project(); },
  onFound: (o) => { remember(); P.fabric.outline = o; flash = 'Fabric edge found. Check it against the cloth.'; changed(); },
});
makerPanel({ box: $('maker'), el, note, onPieces: (pieces) => {
  if (job) throw new Error('Wait for the cut to finish first.');
  P.pieces = pieces.map((p, i) => ({ ...p, id: `p${i}` })); P.placements = []; selected = null; undoStack = [];
  $('warnings').replaceChildren();
  changed();
} });
addEventListener('beforeunload', (e) => { if (job) e.preventDefault(); });
bindInputs();
changed();
