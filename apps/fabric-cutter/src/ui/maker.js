// "Make a pattern": photo -> style -> measurements -> drafted pieces.
import { MEASURES, SIZES, STYLES, cleanStyle, defaultMeasures, defaultStyle } from '../core/style.js';
import { draft, draftSizes } from '../core/draft.js';

const UNITS = { in: 25.4, cm: 10 };
const post = async (url, body) => {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => { throw new Error('The app is not running. Start it again.'); });
  const r = await res.json().catch(() => ({ error: 'This is not available here.' }));
  if (!res.ok) throw new Error(r.error);
  return r;
};
const KEY = 'fabric-cutter-maker';

/** Shrink to at most 1024 px and re-encode, which also strips location data from the photo. */
async function toJpeg(file) {
  const img = await createImageBitmap(file), k = Math.min(1, 1024 / Math.max(img.width, img.height));
  const c = document.createElement('canvas');
  c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  const x = c.getContext('2d');
  x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.85);
}

export function makerPanel({ box, el, note, onPieces }) {
  // `typed` holds only what the tailor entered; examples are shown as placeholders and never drafted.
  let S = { garment: 'trousers', style: { trousers: defaultStyle('trousers'), shirt: defaultStyle('shirt') }, typed: { trousers: {}, shirt: {} }, unit: 'in', cloth: 'open', base: '', sizes: ['S', 'M', 'L', 'XL'], step: 50.8 };
  try {
    const o = JSON.parse(localStorage.getItem(KEY));
    if (o && STYLES[o.garment] && UNITS[o.unit]) S = { ...S, ...o, style: { trousers: cleanStyle('trousers', o.style?.trousers), shirt: cleanStyle('shirt', o.style?.shirt) }, typed: { trousers: { ...o.typed?.trousers }, shirt: { ...o.typed?.shirt } } };
  } catch { /* start fresh */ }
  if (!Array.isArray(S.sizes)) S.sizes = [];
  let photo = null, busy = false, message = [], result = [], fitted = null; // fitted: null, or what the Try it on area shows
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch { /* not essential */ } };
  const show = (mm) => { const v = mm / UNITS[S.unit]; return String(S.unit === 'in' ? Math.round(v * 8) / 8 : Math.round(v * 10) / 10); };

  async function read(file) {
    busy = true; result = []; message = [note('Reading the style…')]; render();
    try {
      photo = await toJpeg(file).catch(() => { throw new Error('This file could not be opened as a photo. Use a JPEG or PNG.'); });
      render();
      const res = await fetch('/api/style', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ image: photo.split(',')[1] }) }).catch(() => { throw new Error('The app is not running. Start it again with "npm start".'); });
      const r = await res.json().catch(() => ({ error: 'The photo reader is not available. Choose the style by hand.' }));
      if (!res.ok) throw new Error(r.error);
      message = [note(r.description, r.garment === 'other' ? 'warn' : 'good')];
      if (r.garment === 'other') message.push(note('The app can only draft trousers and shirts so far.', 'warn'));
      else { S.garment = r.garment; S.style[r.garment] = r.style; save(); }
      if (r.unsure.length) message.push(note(`Guessed, please check: ${r.unsure.join('; ')}.`, 'warn'));
      if (r.cannotDraft.length) message.push(note(`Not included in the pattern: ${r.cannotDraft.join('; ')}.`, 'warn'));
    } catch (e) { message = [note(e.message, 'bad')]; }
    busy = false; render();
  }

  function make() {
    const used = Object.entries(MEASURES[S.garment]).filter(([, d]) => !d.when || d.when(S.style[S.garment]));
    const missing = used.filter(([k]) => !(S.typed[S.garment][k] > 0)).map(([, d]) => d.label.toLowerCase());
    fitted = null;
    try {
      if (missing.length) throw new Error(`Still needed: ${missing.join(', ')}.`);
      const all = S.base ? draftSizes(S.garment, S.typed[S.garment], S.style[S.garment], S, S.cloth) : null;
      const r = all ? { pieces: all.flatMap((s) => s.pieces), warnings: all.flatMap((s) => s.warnings.map((w) => `Size ${s.label}: ${w}`)) } : draft(S.garment, S.typed[S.garment], S.style[S.garment], S.cloth);
      onPieces(r.pieces, STYLES[S.garment].label);
      result = [note(`${all ? `${all.map((s) => s.label).join(', ')}: ` : ''}${r.pieces.length} pieces drafted, seam allowances included. Cut a trial in cheap cloth before using good fabric.`, 'good'), ...r.warnings.map((w) => note(w, 'warn'))];
      fitted = [];
      if (all?.length > 1) result.push(note('All these sizes are now in the layout. If they do not fit on the table together, tick one size at a time.'));
      if (S.cloth === 'folded') result.push(note('Folded cloth gives the left and right together. Afterwards, choose "Remaining pieces" and cut those from a single layer.'));
    } catch (e) { result = [note(e.message, 'bad')]; }
    render();
    box.querySelector('#result').scrollIntoView({ block: 'center' });
  }

  const openButton = () => el('button', { textContent: 'Look around it in Blender', className: 'wide', onclick: () => post('/api/fit/open', {}).catch((e) => { fitted = [note(e.message, 'bad')]; render(); }) });
  const enlarge = (src, alt) => el('img', { src, alt, title: 'Click to enlarge', className: 'photo', onclick: () => {
    const d = el('dialog', { className: 'big', onclick: () => d.close(), onclose: () => d.remove() }, el('img', { src, alt }));
    document.body.append(d); d.showModal();
  } });

  async function cutUp() {
    busy = true; fitted = [note('Blender is cutting out every size…')]; render();
    try {
      const r = await post('/api/sizes', { garment: S.garment, measures: S.typed[S.garment], style: S.style[S.garment], base: S.base, sizes: S.sizes, step: S.step, cloth: S.cloth });
      fitted = [...r.sizes.flatMap((s) => [el('h2', { textContent: `Size ${s.label}: ${s.pieces} pieces to cut` }), enlarge(s.picture, `Pieces of size ${s.label}`)]), openButton()];
    } catch (e) { fitted = [note(e.message, 'bad')]; }
    busy = false; render();
    box.querySelector('#fit').scrollIntoView({ block: 'nearest' });
  }

  async function tryOn() {
    busy = true; fitted = [note('Blender is sewing the pieces together. This takes about half a minute, longer on a slow computer.')]; render();
    try {
      const r = await post('/api/fit', { garment: S.garment, measures: S.typed[S.garment], style: S.style[S.garment] });
      const row = (z) => {
        if (z.zone === 'Crotch seam' && z.tight > 0.15) return el('li', { textContent: 'Crotch seam: looks tight, but the simple body may be the cause. Check it in your trial.' });
        const say = z.tight > 0.5 ? 'tight' : z.tight > 0.15 ? 'a little tight' : 'comfortable', cm = (z.easeMm / 10).toFixed(1);
        return el('li', { textContent: `${z.zone}: ${say}${z.easeMm == null ? '' : z.easeMm < 0 ? `, ${cm.slice(1)} cm smaller than the body` : `, ${cm} cm of room`}` });
      };
      fitted = [el('div', { className: 'row' }, enlarge(r.front, 'Front view'), enlarge(r.back, 'Back view')),
        el('small', { textContent: 'Blue is comfortable, yellow is snug, red is tight.' }), el('ul', { id: 'zones' }, ...r.zones.map(row)),
        note('The body is a simple shape made from your measurements, so this finds big mistakes. It does not replace a trial in cheap cloth.', 'warn'), openButton()];
    } catch (e) { fitted = [note(e.message, 'bad')]; }
    busy = false; render();
    box.querySelector('#fit').scrollIntoView({ block: 'nearest' });
  }

  const select = (label, options, value, set) => {
    const s = el('select', { onchange: () => { set(s.value); save(); result = []; fitted = null; render(); }, disabled: busy }, ...Object.entries(options).map(([v, t]) => el('option', { value: v, textContent: t, selected: v === String(value) })));
    return el('label', {}, label, s);
  };
  const pairs = (nodes) => { const out = []; for (let i = 0; i < nodes.length; i += 2) out.push(el('div', { className: 'row' }, ...nodes.slice(i, i + 2))); return out; };

  function render() {
    const g = S.garment, style = S.style[g], input = el('input', { type: 'file', accept: 'image/*', hidden: true, disabled: busy, id: 'photo' });
    input.onchange = () => { if (input.files[0]) read(input.files[0]); };
    const fields = Object.entries(MEASURES[g]).filter(([, d]) => !d.when || d.when(style)).map(([k, d]) => {
      const v = S.typed[g][k], i = el('input', { type: 'number', min: 0, step: 'any', value: v ? show(v) : '', disabled: busy, placeholder: `e.g. ${show(d.def)}`, title: d.how });
      i.dataset.measure = k;
      i.onchange = () => { const n = parseFloat(i.value); if (n > 0) S.typed[g][k] = n * UNITS[S.unit]; else delete S.typed[g][k]; save(); if (fitted) { fitted = null; box.querySelector('#fit').replaceChildren(); } };
      return el('label', {}, d.label, i, el('small', { textContent: d.how }));
    });
    box.replaceChildren(
      el('label', { className: `btn primary wide${busy ? ' off' : ''}` }, busy ? 'Reading photo…' : 'Read style from a photo', input),
      ...(photo ? [el('img', { src: photo, alt: 'The garment photo', className: 'photo' })] : []),
      ...message,
      el('h2', { textContent: 'Style' }),
      select('Garment', Object.fromEntries(Object.entries(STYLES).map(([k, v]) => [k, v.label])), g, (v) => { S.garment = v; }),
      ...pairs(Object.entries(STYLES[g].fields).map(([k, f]) => select(f.label, f.options, style[k], (v) => { style[k] = v; }))),
      el('h2', { textContent: 'Body measurements' }),
      select('Measured in', { in: 'Inches', cm: 'Centimetres' }, S.unit, (v) => { S.unit = v; }),
      ...pairs(fields),
      el('h2', { textContent: 'Sizes' }),
      select('These measurements are', { '': 'One person, no other sizes', ...Object.fromEntries(SIZES.map((s) => [s, `Size ${s}`])) }, S.base, (v) => { S.base = v; if (v && !S.sizes.includes(v)) S.sizes.push(v); }),
      ...(S.base ? [
        el('div', { id: 'sizes' }, ...SIZES.map((s) => el('label', { className: 'check' }, el('input', { type: 'checkbox', value: s, checked: S.sizes.includes(s), disabled: busy, onchange: (e) => { S.sizes = SIZES.filter((x) => (x === s ? e.target.checked : S.sizes.includes(x))); save(); result = []; fitted = null; render(); } }), s))),
        el('label', {}, `${g === 'shirt' ? 'Chest' : 'Waist and hip'} grow by, each size`, el('input', { type: 'number', min: 0, step: 'any', id: 'step', value: show(S.step), disabled: busy, onchange: (e) => { S.step = parseFloat(e.target.value) * UNITS[S.unit] || 0; save(); result = []; fitted = null; render(); } }), el('small', { textContent: 'Lengths and other parts grow in proportion' })),
      ] : []),
      select('Cloth', { open: 'Open, single layer: all pieces', folded: 'Folded in half: left and right together', single: 'Remaining pieces, after the folded cut' }, S.cloth, (v) => { S.cloth = v; }),
      el('button', { textContent: 'Draft the pattern', className: 'primary wide', id: 'draft', onclick: make, disabled: busy }),
      el('div', { id: 'result' }, ...result),
      el('div', { id: 'fit' }, ...(fitted ? [el('button', { textContent: busy ? 'Blender is working…' : S.base ? `Try on size ${S.base} (Blender)` : 'Try it on (Blender)', className: 'wide', id: 'tryon', onclick: tryOn, disabled: busy }), ...(S.base ? [el('button', { textContent: 'Cut into sizes (Blender)', className: 'wide', id: 'cutup', onclick: cutUp, disabled: busy })] : []), ...fitted] : [])),
    );
  }
  render();
}
