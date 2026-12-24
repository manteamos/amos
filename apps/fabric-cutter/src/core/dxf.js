// Garment-pattern DXF reader (AAMA / ASTM D6673 layer conventions).
import { arcPoints, area, bbox, closestOnPolygon, dedupe, dist, heading, placer, pointInPolygon } from './geom.js';

const UNIT_MM = { 1: 25.4, 2: 304.8, 4: 1, 5: 10, 6: 1000 };
// ASTM D6673 layers
const L = { cut: '1', notch: ['4', '80', '81', '82', '83'], mirror: '6', grain: '7', internal: '8', cutout: '11', drill: '13', sew: '14' };

function pairs(text) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/), out = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = parseInt(lines[i], 10);
    if (Number.isNaN(code)) throw new Error(`Not a text DXF file (line ${i + 1})`);
    out.push([code, lines[i + 1].trim()]);
  }
  return out;
}

const num = (e, c, d = 0) => { const v = parseFloat(e.first[c]); return Number.isFinite(v) ? v : d; };

function entity(type) { return { type, first: {}, all: [], verts: [] }; }

function parseStructure(text) {
  const ps = pairs(text);
  if (!ps.some(([c, v]) => c === 0 && v === 'SECTION')) throw new Error('Not a DXF file: no SECTION found');
  const header = {}, blocks = new Map(), entities = [];
  let section = '', block = null, cur = null, poly = null, hvar = '';
  const target = () => (block ? block.entities : section === 'ENTITIES' ? entities : null);
  for (let i = 0; i < ps.length; i++) {
    const [c, v] = ps[i];
    if (c === 0) {
      cur = null;
      if (v === 'SECTION') { section = ps[i + 1]?.[1] ?? ''; i++; }
      else if (v === 'ENDSEC') section = '';
      else if (v === 'BLOCK') { block = { name: '', base: [0, 0], entities: [] }; cur = entity('BLOCK'); cur.block = block; }
      else if (v === 'ENDBLK') { if (block) blocks.set(block.name, block); block = null; }
      else if (v === 'VERTEX' && poly) { cur = entity('VERTEX'); poly.verts.push(cur); }
      else if (v === 'SEQEND') poly = null;
      else if (section === 'BLOCKS' || section === 'ENTITIES') {
        cur = entity(v);
        poly = v === 'POLYLINE' ? cur : null;
        target()?.push(cur);
      }
      continue;
    }
    if (section === 'HEADER') {
      if (c === 9) hvar = v; else header[hvar] ??= v;
      continue;
    }
    if (!cur) continue;
    if (cur.type === 'BLOCK') {
      if (c === 2) cur.block.name = v;
      if (c === 10) cur.block.base[0] = parseFloat(v) || 0;
      if (c === 20) cur.block.base[1] = parseFloat(v) || 0;
    }
    cur.first[c] ??= v;
    cur.all.push([c, v]);
  }
  return { header, blocks, entities };
}

function bulgeSegment(a, b, bulge, tol) {
  if (!bulge) return [b];
  const sweep = 4 * Math.atan(bulge), chord = dist(a, b);
  if (!chord) return [];
  const r = chord / (2 * Math.sin(Math.abs(sweep) / 2));
  const h = (chord / 2) / Math.tan(sweep / 2);
  const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
  const cx = mx - ((b[1] - a[1]) / chord) * h, cy = my + ((b[0] - a[0]) / chord) * h;
  return arcPoints([cx, cy], r, heading([cx, cy], a), (sweep * 180) / Math.PI, tol).slice(1);
}

function splinePoints(e) {
  const deg = num(e, 71, 3), knots = [], ctrl = [], w = [], fit = [];
  for (const [c, v] of e.all) {
    const f = parseFloat(v);
    if (c === 40) knots.push(f);
    else if (c === 41) w.push(f);
    else if (c === 10) ctrl.push([f, 0]);
    else if (c === 20) ctrl[ctrl.length - 1][1] = f;
    else if (c === 11) fit.push([f, 0]);
    else if (c === 21) fit[fit.length - 1][1] = f;
  }
  if (ctrl.length <= deg || knots.length < ctrl.length + deg + 1) return fit;
  const at = (t) => { // de Boor in homogeneous coordinates
    let k = deg;
    while (k < ctrl.length - 1 && t >= knots[k + 1]) k++;
    const d = [];
    for (let j = 0; j <= deg; j++) {
      const i = j + k - deg, wi = w[i] ?? 1;
      d.push([ctrl[i][0] * wi, ctrl[i][1] * wi, wi]);
    }
    for (let r = 1; r <= deg; r++) for (let j = deg; j >= r; j--) {
      const lo = knots[j + k - deg], hi = knots[j + 1 + k - r], a = hi > lo ? (t - lo) / (hi - lo) : 0;
      d[j] = d[j].map((v, m) => (1 - a) * d[j - 1][m] + a * v);
    }
    return [d[deg][0] / d[deg][2], d[deg][1] / d[deg][2]];
  };
  const t0 = knots[deg], t1 = knots[ctrl.length], n = Math.max(16, (ctrl.length - deg) * 12);
  return Array.from({ length: n + 1 }, (_, i) => at(t0 + ((t1 - t0) * i) / n));
}

/** Flatten entities to {layer, kind:'path'|'point'|'text', pts, closed, text}, resolving INSERTs. */
function flatten(ents, blocks, tol, xf = (p) => p, depth = 0, parentLayer = null) {
  const out = [];
  for (const e of ents) {
    const own = e.first[8] ?? '0', layer = own === '0' && parentLayer ? parentLayer : own;
    const p1 = [num(e, 10), num(e, 20)];
    const path = (pts, closed = false) => out.push({ layer, kind: 'path', pts: pts.map(xf), closed });
    switch (e.type) {
      case 'LINE': path([p1, [num(e, 11), num(e, 21)]]); break;
      case 'POINT': out.push({ layer, kind: 'point', pts: [xf(p1)] }); break;
      case 'CIRCLE': path(arcPoints(p1, num(e, 40), 0, 360, tol).slice(0, -1), true); break;
      case 'ARC': {
        const a = num(e, 50), s = (((num(e, 51) - a) % 360) + 360) % 360 || 360;
        path(arcPoints(p1, num(e, 40), a, s, tol));
        break;
      }
      case 'SPLINE': path(splinePoints(e), !!(num(e, 70) & 1)); break;
      case 'LWPOLYLINE': case 'POLYLINE': {
        const vs = [];
        if (e.type === 'POLYLINE') for (const v of e.verts) vs.push([num(v, 10), num(v, 20), num(v, 42)]);
        else for (const [c, v] of e.all) {
          const f = parseFloat(v);
          if (c === 10) vs.push([f, 0, 0]);
          else if (c === 20 && vs.length) vs[vs.length - 1][1] = f;
          else if (c === 42 && vs.length) vs[vs.length - 1][2] = f;
        }
        if (!vs.length) break;
        const closed = !!(num(e, 70) & 1), pts = [[vs[0][0], vs[0][1]]];
        for (let i = 0; i < vs.length - (closed ? 0 : 1); i++) {
          const b = vs[(i + 1) % vs.length];
          pts.push(...bulgeSegment(vs[i], [b[0], b[1]], vs[i][2], tol));
        }
        path(pts, closed);
        break;
      }
      case 'TEXT': case 'MTEXT': out.push({ layer, kind: 'text', pts: [xf(p1)], text: e.first[1] ?? '' }); break;
      case 'INSERT': {
        const b = blocks.get(e.first[2]);
        if (!b || depth > 8) break;
        const sx = num(e, 41, 1), sy = num(e, 42, 1), move = placer({ x: p1[0], y: p1[1], rot: num(e, 50) });
        out.push(...flatten(b.entities, blocks, tol, (p) => xf(move([(p[0] - b.base[0]) * sx, (p[1] - b.base[1]) * sy])), depth + 1, layer));
        break;
      }
    }
  }
  return out;
}

/** Join open paths that share endpoints. */
function chain(paths, eps) {
  const open = paths.filter((p) => !p.closed && p.pts.length > 1).map((p) => p.pts.slice());
  const done = paths.filter((p) => p.closed).map((p) => ({ pts: p.pts, closed: true }));
  while (open.length) {
    let cur = open.pop(), grew = true;
    while (grew && dist(cur[0], cur[cur.length - 1]) > eps) {
      grew = false;
      for (let i = 0; i < open.length; i++) {
        const o = open[i], end = cur[cur.length - 1];
        let next = null;
        if (dist(end, o[0]) <= eps) next = [...cur, ...o.slice(1)];
        else if (dist(end, o[o.length - 1]) <= eps) next = [...cur, ...o.slice().reverse().slice(1)];
        else if (dist(cur[0], o[o.length - 1]) <= eps) next = [...o, ...cur.slice(1)];
        else if (dist(cur[0], o[0]) <= eps) next = [...o.slice().reverse(), ...cur.slice(1)];
        if (next) { cur = next; open.splice(i, 1); grew = true; break; }
      }
    }
    done.push({ pts: cur, closed: cur.length > 2 && dist(cur[0], cur[cur.length - 1]) <= eps });
  }
  return done;
}

const reflect = (a, b) => {
  const dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy;
  return (p) => {
    const t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l;
    return [2 * (a[0] + t * dx) - p[0], 2 * (a[1] + t * dy) - p[1]];
  };
};

/** Open out a half piece drawn on the fold. Returns null if the line is not on the outline. */
export function unfold(outline, [a, b]) {
  const ia = outline.findIndex((p) => dist(p, a) < 1), ib = outline.findIndex((p) => dist(p, b) < 1);
  if (ia < 0 || ib < 0 || ia === ib) return null;
  const walk = (i, j) => { const o = []; for (let k = i; ; k = (k + 1) % outline.length) { o.push(outline[k]); if (k === j) return o; } };
  const p = walk(ia, ib), q = walk(ib, ia);
  const off = (w) => Math.max(...w.map((v) => dist(v, reflect(a, b)(v)) / 2));
  const half = off(p) > off(q) ? p : q; // the other walk is the fold edge itself
  return [...half, ...half.slice(1, -1).reverse().map(reflect(a, b))];
}

/** Rotate so the grain runs along +X, centre on the origin, and give every field a value. */
export function normalisePiece(raw) {
  const g = raw.grain, rot = g ? -heading(g[0], g[1]) : 0;
  const turn = placer({ rot }), b = bbox(raw.outline.map(turn));
  const f = (p) => { const q = turn(p); return [q[0] - (b.x0 + b.x1) / 2, q[1] - (b.y0 + b.y1) / 2]; };
  const m = (a) => (a ?? []).map((p) => p.map(f));
  return {
    name: raw.name, size: raw.size ?? '', qty: raw.qty ?? 1, pair: raw.pair ?? false,
    outline: raw.outline.map(f), grain: g ? g.map(f) : null, cutouts: m(raw.cutouts), internals: m(raw.internals),
    sew: m(raw.sew), notches: (raw.notches ?? []).map(f), drills: (raw.drills ?? []).map(f),
  };
}

function toPieces(items, name, scale, warnings) {
  const s = (pts) => pts.map(([x, y]) => [x * scale, y * scale]);
  const on = (layer) => items.filter((i) => (Array.isArray(layer) ? layer.includes(i.layer) : i.layer === layer));
  const paths = (layer) => chain(on(layer).filter((i) => i.kind === 'path').map((i) => ({ pts: s(i.pts), closed: i.closed })), 0.5);
  const points = (layer) => on(layer).filter((i) => i.kind === 'point').map((i) => s(i.pts)[0]);

  let loops = paths(L.cut).filter((p) => p.closed);
  if (!loops.length) { // plain CAD drawing without garment layers
    loops = chain(items.filter((i) => i.kind === 'path').map((i) => ({ pts: s(i.pts), closed: i.closed })), 0.5).filter((p) => p.closed);
    if (loops.length) warnings.push(`${name || 'Drawing'}: no garment layers, so every closed shape was read as a cut line`);
  }
  loops = loops.map((l) => dedupe(l.pts, true)).filter((l) => l.length > 2 && area(l) > 1).sort((a, b) => area(b) - area(a));
  const outers = [], holes = [];
  for (const l of loops) (outers.some((o) => pointInPolygon(l[0], o)) ? holes : outers).push(l);

  const meta = {};
  for (const t of items) if (t.kind === 'text') {
    const m = /^\s*(piece name|size|quantity|annotation|material)\s*:\s*(.*)$/i.exec(t.text);
    if (m) meta[m[1].toLowerCase()] ??= m[2].trim();
  }
  const qty = parseInt(meta.quantity, 10);
  return outers.map((o, k) => {
    const near = (p) => outers.length === 1 || pointInPolygon(p, o) || closestOnPolygon(p, o).d < 2;
    const own = (ps) => ps.filter((p) => near(p.pts[0]));
    const title = (meta['piece name'] || name || 'Piece') + (outers.length > 1 ? ` ${k + 1}` : '');
    const piece = {
      name: title, size: meta.size, qty: qty > 0 ? qty : 1, outline: o,
      cutouts: [...holes, ...paths(L.cutout).filter((p) => p.closed).map((p) => dedupe(p.pts, true))].filter((h) => pointInPolygon(h[0], o)),
      internals: own(paths(L.internal)).map((p) => (p.closed ? [...p.pts, p.pts[0]] : p.pts)),
      sew: own(paths(L.sew)).map((p) => (p.closed ? [...p.pts, p.pts[0]] : p.pts)),
      notches: points(L.notch).filter(near), drills: points(L.drill).filter(near),
      grain: own(paths(L.grain)).map((p) => [p.pts[0], p.pts[p.pts.length - 1]])[0],
    };
    const fold = own(paths(L.mirror))[0];
    if (fold) {
      const line = [fold.pts[0], fold.pts[fold.pts.length - 1]], full = unfold(o, line);
      if (!full) warnings.push(`${title}: its fold line does not touch the outline at both ends, so it was left as a half piece`);
      else {
        const r = reflect(...line), both = (a) => [...a, ...a.map((p) => p.map(r))];
        const pts = (a) => [...a, ...a.map(r).filter((q, i) => dist(q, a[i]) > 0.5)];
        Object.assign(piece, {
          outline: dedupe(full, true), cutouts: both(piece.cutouts), internals: both(piece.internals),
          sew: both(piece.sew), notches: pts(piece.notches), drills: pts(piece.drills),
        });
      }
    }
    if (!piece.grain) warnings.push(`${title}: no grain line, so its drawn horizontal is used as the grain`);
    return normalisePiece(piece);
  });
}

/**
 * Read a pattern file.
 * @param {{unitMm?: number}} opts  millimetres per drawing unit; overrides the file
 * @returns {{pieces: object[], unitMm: number, unitKnown: boolean, warnings: string[]}}
 */
export function parseDxf(text, opts = {}) {
  const { header, blocks, entities } = parseStructure(text), warnings = [];
  const everyText = [...entities, ...[...blocks.values()].flatMap((b) => b.entities)].map((e) => e.first[1] ?? '');
  const declared = everyText.map((t) => /^\s*units\s*:\s*(\w+)/i.exec(t)?.[1]?.toUpperCase()).find(Boolean);
  const byText = declared ? (declared.startsWith('E') ? 25.4 : declared.startsWith('M') ? 1 : null) : null;
  const known = opts.unitMm ?? byText ?? UNIT_MM[parseInt(header.$INSUNITS, 10)] ?? null;
  const scale = known ?? 1;
  if (!known) warnings.push('The file does not say its units, so millimetres were assumed. Check a piece size before cutting.');

  const pieces = [], loose = [], tol = 0.1 / scale;
  for (const e of entities) {
    if (e.type !== 'INSERT') { loose.push(e); continue; }
    pieces.push(...toPieces(flatten([e], blocks, tol), e.first[2], scale, warnings));
  }
  if (loose.length) pieces.push(...toPieces(flatten(loose, blocks, tol), '', scale, warnings));
  if (!pieces.length) for (const b of blocks.values()) { // some exporters never INSERT their blocks
    if (!b.name.startsWith('*')) pieces.push(...toPieces(flatten(b.entities, blocks, tol), b.name, scale, warnings));
  }
  if (!pieces.length) throw new Error('No closed cut lines were found in this file');
  return { pieces, unitMm: scale, unitKnown: !!known, warnings };
}
