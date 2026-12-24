// Draws the bed scene through any point mapping, so the screen view and the
// keystoned projector picture come from the same code.
import { bbox, placer } from '../core/geom.js';

export function shapesOf(placements, pieces, problems = new Map(), selected = null) {
  const byId = new Map(pieces.map((p) => [p.id, p]));
  return placements.map((pl) => {
    const p = byId.get(pl.pieceId), f = placer(pl), m = (a) => a.map((q) => q.map(f)), b = bbox(p.outline);
    return {
      id: pl.id, outline: p.outline.map(f), cutouts: m(p.cutouts), internals: m(p.internals), sew: m(p.sew),
      notches: p.notches.map(f), drills: p.drills.map(f), grain: [f([b.x0 * 0.7, 0]), f([b.x1 * 0.7, 0])],
      centre: f([0, 0]), rot: pl.rot, label: p.name + (p.size ? `  ${p.size}` : ''), textSize: Math.min(26, b.h * 0.22, (b.w / (p.name.length + 6)) * 1.3),
      bad: problems.has(pl.id), selected: pl.id === selected,
    };
  });
}

export const THEMES = {
  screen: { fill: '#e79aa6', line: '#ffffff', selected: '#59c7e8', bad: '#ff5a4a', text: '#3b1c23', cloth: '#5a6470', edge: '#aeb7c2', bed: '#383d44', grid: '#454b53', stripe: '#8ba0b8', width: 1.5 },
  // On cloth, black is "no light"; the picture must read on dark and pale fabric alike.
  projector: { fill: '#b0405a', line: '#ffffff', selected: '#00a5d8', bad: '#ff2000', text: '#ffffff', cloth: null, edge: '#ffe000', bed: '#000000', grid: null, stripe: '#00ff70', width: 2 },
};

function trace(ctx, map, pts, close) {
  ctx.beginPath();
  pts.forEach((p, i) => { const q = map(p); if (i) ctx.lineTo(q[0], q[1]); else ctx.moveTo(q[0], q[1]); });
  if (close) ctx.closePath();
}

export function drawScene(ctx, map, scene, t) {
  const { bed, fabric, shapes } = scene, k = t.width;
  const line = (pts, colour, w = 1, close = false, dash = []) => {
    trace(ctx, map, pts, close);
    ctx.strokeStyle = colour; ctx.lineWidth = w * k; ctx.setLineDash(dash.map((d) => d * k)); ctx.stroke(); ctx.setLineDash([]);
  };
  const corners = [[0, 0], [bed.w, 0], [bed.w, bed.h], [0, bed.h]];
  if (t.grid) {
    trace(ctx, map, corners, true); ctx.fillStyle = t.bed; ctx.fill();
    for (let x = 100; x < bed.w; x += 100) line([[x, 0], [x, bed.h]], t.grid, x % 500 ? 0.4 : 1);
    for (let y = 100; y < bed.h; y += 100) line([[0, y], [bed.w, y]], t.grid, y % 500 ? 0.4 : 1);
  }
  if (scene.testGrid) {
    for (let x = 0; x <= bed.w; x += 100) line([[x, 0], [x, bed.h]], '#fff');
    for (let y = 0; y <= bed.h; y += 100) line([[0, y], [bed.w, y]], '#fff');
    return;
  }
  if (fabric.outline.length) {
    trace(ctx, map, fabric.outline, true);
    if (t.cloth) { ctx.fillStyle = t.cloth; ctx.fill(); }
    line(fabric.outline, t.edge, 1, true, [8, 5]);
    const s = fabric.stripe;
    if (s?.on) {
      ctx.save(); trace(ctx, map, fabric.outline, true); ctx.clip();
      const mod = (a, n) => ((a % n) + n) % n;
      if (s.x >= 5) for (let x = mod(s.ox, s.x); x < bed.w; x += s.x) line([[x, 0], [x, bed.h]], t.stripe, 0.5);
      if (s.y >= 5) for (let y = mod(s.oy, s.y); y < bed.h; y += s.y) line([[0, y], [bed.w, y]], t.stripe, 0.5);
      ctx.restore();
    }
  }
  for (const s of shapes) {
    trace(ctx, map, s.outline, true);
    ctx.fillStyle = s.bad ? t.bad : s.selected ? t.selected : t.fill;
    ctx.globalAlpha = 0.85; ctx.fill(); ctx.globalAlpha = 1;
    line(s.outline, t.line, s.selected ? 2 : 1, true);
    for (const c of s.cutouts) line(c, t.line, 1, true);
    for (const c of [...s.internals, ...s.sew]) line(c, t.line, 0.6, false, [5, 4]);
    line(s.grain, t.line, 0.6);
    for (const n of s.notches) line([[n[0], n[1] - 5], [n[0], n[1] + 5]], t.line, 1.5);
    for (const n of s.drills) { line([[n[0] - 5, n[1]], [n[0] + 5, n[1]]], t.line); line([[n[0], n[1] - 5], [n[0], n[1] + 5]], t.line); }
    // Local affine frame so the name lies flat on the cloth, through keystone and all.
    const a = (s.rot * Math.PI) / 180, c = map(s.centre);
    const u = map([s.centre[0] + Math.cos(a), s.centre[1] + Math.sin(a)]), v = map([s.centre[0] - Math.sin(a), s.centre[1] + Math.cos(a)]);
    ctx.save();
    ctx.transform(u[0] - c[0], u[1] - c[1], -(v[0] - c[0]), -(v[1] - c[1]), c[0], c[1]);
    ctx.font = `600 ${s.textSize}px system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.fillStyle = t.text;
    ctx.fillText(s.label, 0, -s.textSize * 0.35);
    ctx.restore();
  }
  for (const d of fabric.defects) { trace(ctx, map, d, true); ctx.fillStyle = t.bad; ctx.globalAlpha = 0.5; ctx.fill(); ctx.globalAlpha = 1; line(d, t.bad, 1.5, true); }
  for (const c of scene.cut ?? []) line(c, '#20e070', 2);
  if (scene.draft?.length) { line(scene.draft, '#ffe000', 2); for (const p of scene.draft) dot(ctx, map(p), 4 * k, '#ffe000'); }
}

export function dot(ctx, [x, y], r, colour) { ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fillStyle = colour; ctx.fill(); }

export function cross(ctx, [x, y], r, colour, w = 2) {
  ctx.beginPath(); ctx.moveTo(x - r, y); ctx.lineTo(x + r, y); ctx.moveTo(x, y - r); ctx.lineTo(x, y + r);
  ctx.strokeStyle = colour; ctx.lineWidth = w; ctx.stroke();
}
