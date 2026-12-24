// Draft trousers and shirts from body measurements.
//
// Drafts are made with u across the body and v down it, in mm, then turned so the grain (v)
// runs along X. Each edge carries its own seam allowance. Seams that are sewn together are
// solved to match, and their lengths are returned in `checks`.
import { bezierPoints, closestOnPolygon, dist, pathLength, selfIntersects, signedArea } from './geom.js';
import { normalisePiece } from './dxf.js';
import { MEASURES, SIZES, gradeMeasures } from './style.js';

const SEAM = 10;
const curve = (...p) => bezierPoints(...p, 24);

/** Outline built edge by edge, remembering the allowance of each. */
class Shape {
  constructor(start) { this.pts = [start]; this.sa = []; }
  to(path, sa = SEAM) {
    for (const p of Array.isArray(path[0]) ? path : [path]) if (dist(p, this.pts[this.pts.length - 1]) > 0.05) { this.pts.push(p); this.sa.push(sa); }
    return this;
  }
  close(sa = SEAM) {
    if (dist(this.pts[0], this.pts[this.pts.length - 1]) <= 0.05) this.pts.pop(); else this.sa.push(sa);
    return this;
  }
}

/** Grow an outline by a different allowance on each edge. */
export function addAllowance(pts, sa) {
  const n = pts.length, sign = signedArea(pts) > 0 ? 1 : -1, out = [];
  const edge = (i) => {
    const a = pts[i], b = pts[(i + 1) % n], L = dist(a, b), d = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
    return { d, nrm: [d[1] * sign, -d[0] * sign], s: sa[i] };
  };
  for (let i = 0; i < n; i++) {
    const e = edge((i - 1 + n) % n), f = edge(i), p = pts[i];
    const on = (g) => [p[0] + g.nrm[0] * g.s, p[1] + g.nrm[1] * g.s];
    const sin = e.d[0] * f.d[1] - e.d[1] * f.d[0], a = on(e), b = on(f);
    if (Math.abs(sin) < 0.03) { if (dist(a, b) < 0.5) out.push(a); else out.push(a, b); continue; }
    const t = ((b[0] - a[0]) * f.d[1] - (b[1] - a[1]) * f.d[0]) / sin, q = [a[0] + e.d[0] * t, a[1] + e.d[1] * t];
    if (dist(q, p) > 2.6 * Math.max(e.s, f.s)) out.push(a, b); else out.push(q);
  }
  return out;
}

function piece(name, qty, shape, { pair = false, internals = [], notches = [], drills = [] } = {}) {
  const turn = ([u, v]) => [v, u], cut = addAllowance(shape.pts, shape.sa);
  const p = normalisePiece({
    name, qty, pair, outline: cut.map(turn), sew: [[...shape.pts, shape.pts[0]].map(turn)], internals: internals.map((l) => l.map(turn)),
    // Notches are given on the sewing line; the cut slit belongs on the cloth's edge.
    notches: notches.map((q) => turn(closestOnPolygon(q, cut).point)), drills: drills.map(turn), grain: [[0, 0], [100, 0]],
  });
  p.single = !pair;
  return p;
}

const box = (name, qty, w, len, opts) => piece(name, qty, new Shape([0, 0]).to([w, 0]).to([w, len]).to([0, len]).close(), opts);
const patch = (name, qty, w, h) => piece(name, qty, new Shape([0, 0]).to([w, 0], 30).to([w, h - 20]).to([w / 2, h]).to([0, h - 20]).close());

/** Smallest x in [lo, hi] where increasing f reaches `want`. */
function solve(f, want, lo, hi, what) {
  if (f(lo) > want || f(hi) < want) throw new Error(what);
  for (let i = 0; i < 50; i++) { const m = (lo + hi) / 2; if (f(m) < want) lo = m; else hi = m; }
  return (lo + hi) / 2;
}
const between = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
const along = (path, d) => {
  for (let i = 1; i < path.length; i++) { const L = dist(path[i - 1], path[i]); if (d <= L) return between(path[i - 1], path[i], d / L); d -= L; }
  return path[path.length - 1];
};
const mirrored = (half) => half.slice().reverse().map(([u, v]) => [-u, v]);

function draftTrousers(m, s) {
  const rise = m.length - m.inseam, H = m.hip, warnings = [];
  if (rise < 170 || rise > 420) throw new Error(`Trouser length minus inside leg is ${Math.round(rise / 10)} cm. It should be about 20 to 35 cm, so check those two.`);
  if (m.waist > H + 250) throw new Error('The waist is much larger than the hip. Check both.');
  const ease = { slim: 40, regular: 80, loose: 130 }[s.fit], pleats = +s.pleats, take = [0, 35, 60][pleats];
  const FH = (H + ease) / 4 - 10 + take * 0.4, BH = (H + ease) / 4 + 10, fExt = H * 0.05, bExt = H * 0.11;
  const vh = rise * 0.7, vk = rise + Math.max(m.inseam / 2 - 50, m.inseam * 0.35), hem = m.length, waist = (m.waist + 10) / 4;
  if (m.knee / 2 > FH + fExt + 60) warnings.push('The knee is wider than the thigh, so the leg will flare.');

  // Front. The side seam is near u = 0 and the centre front is on the right.
  const uf = (FH + fExt) / 2, kf = (m.knee / 2 - 10) / 2, bf = (m.bottom / 2 - 10) / 2;
  const cf = [FH - 10, 0], sideF = [cf[0] - waist - take, 0], forkF = [FH + fExt, rise];
  const sideSeam = (top, uc, k, b) => {
    const hip = [0, vh], knee = [uc - k, vk];
    return [...curve(top, [top[0] * 0.4, vh * 0.35], [0, vh * 0.65], hip),
      ...curve(hip, [0, vh + (vk - vh) * 0.35], [knee[0] - ((uc - b - knee[0]) / (hem - vk)) * (vk - vh) * 0.35, vk - (vk - vh) * 0.35], knee).slice(1), [uc - b, hem]];
  };
  const inSeam = (fork, uc, k, b) => {
    const knee = [uc + k, vk], slope = (uc + b - knee[0]) / (hem - vk);
    return [...curve(fork, [fork[0] + (knee[0] - fork[0]) * 0.5, fork[1] + (vk - fork[1]) * 0.25], [knee[0] - slope * (vk - fork[1]) * 0.4, vk - (vk - fork[1]) * 0.4], knee), [uc + b, hem]];
  };
  const frontSide = sideSeam(sideF, uf, kf, bf), frontIn = inSeam(forkF, uf, kf, bf);
  const frontCrotch = curve([FH, vh], [FH, vh + (rise - vh) * 0.65], [FH + fExt * 0.25, rise], forkF);

  // Back. The centre-back seam leans in and rises for sitting; the fork drops until the inside legs match.
  const ub = uf + 20, kb = (m.knee / 2 + 10) / 2, bb = (m.bottom / 2 + 10) / 2, dart = 25, up = 30;
  const cb = [BH - 30, -up], back = Math.sqrt((waist + dart) ** 2 - up ** 2), sideB = [cb[0] - back, 0];
  const backSide = sideSeam(sideB, ub, kb, bb);
  const wantIn = pathLength(frontIn), forkAt = (drop) => [BH + bExt, rise + drop];
  const drop = solve((d) => -pathLength(inSeam(forkAt(d), ub, kb, bb)), -wantIn, -10, m.inseam * 0.3, 'The inside leg could not be matched. Check the knee and bottom widths.');
  const forkB = forkAt(drop), backIn = inSeam(forkB, ub, kb, bb), lean = (30 / (vh + up)) * (forkB[1] - vh) * 0.6;
  const backCrotch = curve([BH, vh], [BH + lean, vh + (forkB[1] - vh) * 0.6], [BH + bExt * 0.35, forkB[1]], forkB);
  for (const [side, name] of [[sideF[0], 'front'], [sideB[0], 'back']]) if (side < -45) warnings.push(`The waist is wide for this hip, so the ${name} side seam slopes outwards. Make a paper or cheap-cloth trial first.`);

  const pieces = [], slant = s.frontPocket === 'slant', slit = [between(sideF, cf, 45 / dist(sideF, cf)), along(frontSide, 180)];
  const front = new Shape(slant ? slit[0] : sideF).to(cf).to([FH, vh], 15).to(frontCrotch).to(frontIn);
  const hemF = [uf - bf, hem], upSide = frontSide.slice().reverse();
  front.to(hemF, 40);
  if (slant) front.to([...upSide.filter((p) => p[1] > slit[1][1]), slit[1]]).close(); else front.to(upSide).close();
  const pleatLines = [], pleatMarks = [];
  let at = uf; // the first pleat sits on the crease
  for (let i = 0; i < pleats; i++) {
    const w = i ? 25 : 35;
    for (const u of [at - w / 2, at + w / 2]) { pleatLines.push([[u, 0], [u, 60]]); pleatMarks.push([u, 0]); }
    at -= w / 2 + 30 + 12.5;
  }
  const kneeMarks = (uc, k) => [[uc - k, vk], [uc + k, vk]];
  pieces.push(piece('FRONT', 2, front, { pair: true, notches: [...kneeMarks(uf, kf), ...pleatMarks], internals: [...pleatLines, [[uf, rise * 0.5], [uf, hem]]] }));

  const mid = between(sideB, cb, 0.5), nx = [(cb[0] - sideB[0]) / (waist + dart), (cb[1] - sideB[1]) / (waist + dart)];
  const leg = (k) => [mid[0] + nx[0] * k, mid[1] + nx[1] * k], tip = [mid[0] - nx[1] * 100, mid[1] + nx[0] * 100];
  const backShape = new Shape(sideB).to(cb).to([BH, vh], 25).to(backCrotch, 12).to(backIn).to([ub - bb, hem], 40).to(backSide.slice().reverse()).close();
  pieces.push(piece('BACK', 2, backShape, { pair: true, notches: [...kneeMarks(ub, kb), leg(-dart / 2), leg(dart / 2)], internals: [[leg(-dart / 2), tip, leg(dart / 2)]], drills: [[tip[0], tip[1] - 10]] }));

  const band = m.waist + 10 + 40;
  pieces.push(box('WAISTBAND', 1, 80, band, { internals: [[[40, 0], [40, band]]], notches: [[0, 40], [0, 40 + (m.waist + 10) / 2]] }));
  pieces.push(piece('FLY', 2, new Shape([0, 0]).to([45, 0]).to([45, 130]).to(curve([45, 130], [45, 165], [20, 180], [0, 185])).close()));
  if (s.frontPocket !== 'none') {
    const inner = Math.min(120, dist(sideF, cf) * 0.55), facing = new Shape(sideF).to([sideF[0] + inner, 0]).to([sideF[0] + inner, 240]).to(along(frontSide, 240)).to(upSide.filter((p) => p[1] < along(frontSide, 240)[1])).close();
    pieces.push(piece('POCKET FACING', 2, facing, { pair: true, internals: slant ? [slit] : [] }));
    pieces.push(piece('POCKET BAG', 4, new Shape([0, 0]).to([165, 0]).to([165, 250]).to(curve([165, 250], [165, 290], [130, 300], [80, 300])).to(curve([80, 300], [30, 300], [0, 270], [0, 225])).close(), { pair: true }));
  }
  if (+s.backPocket) pieces.push(patch('BACK POCKET', +s.backPocket, 140, 155));
  pieces.push(box('BELT LOOPS', 1, 24, 480));

  const crotch = pathLength(frontCrotch) + pathLength([cf, [FH, vh]]) + pathLength(backCrotch) + pathLength([cb, [BH, vh]]);
  return {
    pieces, warnings, checks: [
      ['Inside leg, front and back', wantIn, pathLength(backIn)], ['Side seam, front and back', pathLength(frontSide), pathLength(backSide)],
      ['Waist and waistband', 2 * (dist(sideF, cf) - take + dist(sideB, cb) - dart), band - 40],
    ], info: { crotch, waistRing: band - 40 },
    // One leg's panels as named edges in loop order; the other leg is the mirror image.
    fit: {
      FRONT: { waist: [sideF, cf], crotch: [cf, [FH, vh], ...frontCrotch.slice(1)], inseam: frontIn, hem: [[uf + bf, hem], [uf - bf, hem]], side: upSide },
      BACK: { waist: [sideB, cb], crotch: [cb, [BH, vh], ...backCrotch.slice(1)], inseam: backIn, hem: [[ub + bb, hem], [ub - bb, hem]], side: backSide.slice().reverse() },
    },
  };
}

function draftShirt(m, s) {
  const warnings = [], ease = { slim: 90, regular: 150, loose: 230 }[s.fit];
  const Q = (m.chest + ease) / 4, half = m.shoulder / 2;
  if (Q < half + 20) throw new Error('The shoulder is too wide for this chest. Check both, or choose a looser fit.');
  const QW = s.fit === 'slim' ? (m.waist + ease) / 4 : Math.max(Q, (m.waist + ease) / 4), QH = Math.max(QW, (m.hip + ease * 0.7) / 4);
  let sleeveFit = null, nw = m.neck / 5 - 3, fd = nw + 12, bd = 22;
  const neckB = () => curve([0, bd], [nw * 0.55, bd], [nw * 0.92, bd * 0.6], [nw, 0]);
  const neckF = () => curve([0, fd], [nw * 0.62, fd], [nw, fd * 0.55], [nw, 0]);
  if (s.collar === 'none') { nw += 12; fd += 15; }
  if (s.opening === 'none') { // must pass over the head
    while (2 * (pathLength(neckB()) + pathLength(neckF())) < 600) { nw += 1; fd += 2; }
    if (s.collar !== 'none') warnings.push('With no front opening, the collar has been made large enough to pull over the head.');
  }
  const drop = (half - nw) * 0.27, D = Math.max(m.chest / 6 + { slim: 65, regular: 78, loose: 95 }[s.fit], drop + 130), sp = [half, drop], under = [Q, D];
  if (half - nw < 60) throw new Error('The shoulder is too narrow for this neck. Check both.');
  if (m.length < D + 150) throw new Error('The top length is too short. Check it.');
  const armhole = (hollow) => {
    const a = half - hollow, vm = drop + (D - drop) * 0.58;
    return [...curve(sp, [sp[0] - (hollow * 0.7 + 3), sp[1] + (vm - drop) * 0.4], [a, vm - (vm - drop) * 0.35], [a, vm]), ...curve([a, vm], [a, vm + (D - vm) * 0.62], [a + (Q - a) * 0.4, D], under).slice(1)];
  };
  const armB = armhole(6), armF = armhole(20), rises = s.hem === 'curved' ? Math.min(60, (m.length - D) * 0.2) : 0;
  const vw = D + (m.length - D) * 0.42, sideEnd = [QH, m.length - rises], hemSa = rises ? 12 : 25;
  const side = [...curve(under, [Q, D + (vw - D) * 0.4], [QW, vw - (vw - D) * 0.4], [QW, vw]), ...curve([QW, vw], [QW, vw + (sideEnd[1] - vw) * 0.4], [QH, sideEnd[1] - (sideEnd[1] - vw) * 0.4], sideEnd).slice(1)];
  const hem = rises ? curve(sideEnd, [QH * 0.8, m.length - rises * 0.9], [QH * 0.6, m.length], [0, m.length]) : [sideEnd, [0, m.length]];
  const pieces = [], onArm = (arm, f) => along(arm, pathLength(arm) * f);
  const whole = (halfPath) => [...mirrored(halfPath), ...halfPath.slice(1)];

  // Back, cut whole; with a yoke it is split across the shoulders.
  const yoke = s.yoke === 'yes' ? Math.max(bd + 70, drop + 45) : 0;
  const lower = yoke ? armB.filter((p) => p[1] > yoke) : armB;
  let cutAt = null;
  if (yoke) { const i = armB.findIndex((p) => p[1] > yoke); cutAt = between(armB[i - 1], armB[i], (yoke - armB[i - 1][1]) / (armB[i][1] - armB[i - 1][1])); }
  const halfBack = [...(yoke ? [[0, yoke], cutAt, ...lower] : [...neckB(), ...armB])], bodyHem = [...hem, ...mirrored(hem).slice(1)];
  const top = whole(halfBack), bs = new Shape(top[0]);
  bs.to(top.slice(1)).to(side).to(bodyHem, hemSa).to(mirrored(side).slice(1)).close();
  const armMark = onArm(armB, 0.65);
  pieces.push(piece('SHIRT BACK', 1, bs, { notches: [armMark, [-armMark[0], armMark[1]], [0, yoke || bd]] }));
  if (yoke) {
    const upper = [...neckB(), ...armB.filter((p) => p[1] <= yoke), cutAt], y = whole(upper);
    pieces.push(piece('YOKE', 2, new Shape(y[0]).to(y.slice(1)).close(), { notches: [[0, bd], [0, yoke]] }));
  }

  // Front.
  const nf = neckF(), fMark = onArm(armF, 0.65);
  if (s.opening === 'full') {
    const lap = 15, face = 45; // the facing folds back along u = -lap, so its top mirrors the neckline
    const topAt = (u) => { if (u <= 0) return fd; const i = nf.findIndex((p) => p[0] >= u); return i < 1 ? fd : between(nf[i - 1], nf[i], (u - nf[i - 1][0]) / (nf[i][0] - nf[i - 1][0] || 1))[1]; };
    const facing = Array.from({ length: 10 }, (_, i) => { const u = -lap - face + (face * i) / 9; return [u, topAt(-2 * lap - u)]; });
    const f = new Shape(facing[0]).to([...facing.slice(1), ...nf]).to(armF).to(side).to(hem, hemSa).to([-lap - face, m.length], hemSa).close(0);
    const n = Math.max(5, Math.round((m.length - fd - 130) / 90)), gap = (m.length - fd - 130) / (n - 1);
    pieces.push(piece('SHIRT FRONT', 2, f, { pair: true, notches: [fMark, [-lap, fd]], internals: [[[-lap, fd], [-lap, m.length]], [[0, fd], [0, m.length]], ...Array.from({ length: n }, (_, i) => [[-6, fd + 25 + i * gap], [6, fd + 25 + i * gap]])] }));
  } else {
    const t = whole([...nf, ...armF]), f = new Shape(t[0]).to(t.slice(1)).to(side).to(bodyHem, hemSa).to(mirrored(side).slice(1)).close();
    const slit = Math.min(300, (m.length - fd) * 0.45);
    pieces.push(piece('SHIRT FRONT', 1, f, { notches: [fMark, [-fMark[0], fMark[1]], [0, fd]], internals: s.opening === 'half' ? [[[0, fd], [0, fd + slit]]] : [] }));
    if (s.opening === 'half') pieces.push(box('FRONT PLACKET', 2, 70, slit + 30, { internals: [[[35, 0], [35, slit + 30]]] }));
  }

  const neckHalf = pathLength(neckB()) + pathLength(nf), AF = pathLength(armF), AB = pathLength(armB), checks = [['Shoulder, front and back', dist([nw, 0], sp), dist([nw, 0], sp)], ['Side seam, front and back', pathLength(side), pathLength(side)]];

  if (s.sleeve !== 'none') {
    // Fit each half of the sleeve head to its armhole; lower the head if the arm needs more width.
    const cap = (w, h) => curve([0, 0], [w * 0.5, 0], [w * 0.52, h], [w, h]), long = s.sleeve === 'long', room = m.arm + { slim: 40, regular: 65, loose: 95 }[s.fit];
    let h = (AF + AB) * 0.26, wf, wb;
    for (;; h -= 3) {
      if (h < 25) throw new Error('The upper arm is too large for this armhole. Check it, or choose a looser fit.');
      const fit = (len) => solve((w) => pathLength(cap(w, h)), len, 1, len, 'The sleeve could not be fitted to the armhole. Check chest, shoulder and upper arm.');
      wf = fit(AF + 4); wb = fit(AB + 4);
      if (wf + wb >= room) break;
    }
    const cuff = 60, L = m.sleeve - (long ? cuff : 0);
    if (L < h + 30) throw new Error('The sleeve length is too short for this style. Check it.');
    const full = wf + wb, end = long ? Math.min(full, m.wrist + 50 + 40) : Math.max(room - 20, full * 0.88), c = (wf - wb) / 2;
    const f = cap(wf, h), b = cap(wb, h).map(([u, v]) => [-u, v]);
    const sl = new Shape(b[b.length - 1]).to(b.slice().reverse()).to(f).to([c + end / 2, L]).to([c - end / 2, L], long ? SEAM : 25).close();
    pieces.push(piece('SLEEVE', 2, sl, { pair: true, notches: [[0, 0], along(f, (AF + 4) * 0.35), along(b, (AB + 4) * 0.35)], internals: long ? [[[c - end / 4, L], [c - end / 4, L - 110]]] : [] }));
    checks.push(['Sleeve head and armhole', pathLength(f) + pathLength(b), AF + AB + 8], ['Underarm seam, front and back', dist([wf, h], [c + end / 2, L]), dist([-wb, h], [c - end / 2, L])]);
    // For fitting, the sleeve runs on to the full length, standing in for the cuff.
    const E = m.sleeve, r2 = (a) => a.slice().reverse();
    sleeveFit = { capFront: f, underFront: [f[f.length - 1], [c + end / 2, E]], hem: [[c + end / 2, E], [c - end / 2, E]], underBack: [[c - end / 2, E], b[b.length - 1]], capBack: r2(b) };
    if (long) {
      const len = m.wrist + 50 + 25;
      pieces.push(box('CUFF', 2, cuff * 2, len, { internals: [[[cuff, 0], [cuff, len]]] }));
    }
  } else pieces.push(box('ARMHOLE BINDING', 2, 35, AF + AB + 10));

  // Collars are drawn lying along v, so their length follows the grain.
  const flip = (a) => a.map(([x, y]) => [y, x]);
  if (s.collar === 'none') pieces.push(box('NECK BINDING', 1, 35, 2 * neckHalf + 20));
  else {
    const lap = s.opening === 'full' ? 15 : 0, bow = (len) => curve([0, 0], [len * 0.4, 0], [len * 0.7, -2], [len, -12]);
    const len = solve((x) => pathLength(bow(x)), neckHalf, neckHalf * 0.8, neckHalf, 'The collar could not be fitted to the neckline. Check the neck.');
    const low = bow(len), e = low[low.length - 1], g = [e[0] + lap, e[1] - lap * 0.12], H = 32;
    const topEdge = [...curve(g, [g[0], g[1] - H * 0.75], [e[0], e[1] - H + 3], [e[0] - 4, e[1] - H + 3]), ...curve([e[0] - 4, e[1] - H + 3], [len * 0.7, -H], [len * 0.4, -H], [0, -H]).slice(1)];
    const halfStand = [...low, g, ...topEdge.slice(1)], st = [...halfStand, ...mirrored(halfStand).slice(1)];
    pieces.push(piece('COLLAR STAND', 2, new Shape(flip(st)[0]).to(flip(st).slice(1)).close(), { notches: flip([[0, 0], e, [-e[0], e[1]]]) }));
    checks.push(['Collar and neckline', 2 * pathLength(low), 2 * neckHalf]);
    if (s.collar === 'shirt') {
      const seam = pathLength(topEdge.slice(24)), inner = (x) => curve([0, 0], [x * 0.4, 0], [x * 0.75, 3], [x, 12]);
      const cl = solve((x) => pathLength(inner(x)), seam, seam * 0.8, seam, 'The collar could not be fitted to its stand.'), low2 = inner(cl), end = low2[low2.length - 1];
      const halfFall = [...low2, [end[0] + 14, end[1] - 68], ...curve([end[0] + 14, end[1] - 68], [cl * 0.7, -47], [cl * 0.4, -45], [0, -45]).slice(1)], fall = [...halfFall, ...mirrored(halfFall).slice(1)];
      pieces.push(piece('COLLAR', 2, new Shape(flip(fall)[0]).to(flip(fall).slice(1)).close(), { notches: flip([[0, 0]]) }));
      checks.push(['Collar and its stand', 2 * pathLength(low2), 2 * seam]);
    }
  }
  if (+s.chestPocket) pieces.push(patch('CHEST POCKET', +s.chestPocket, 110, 130));
  // Right half of each body panel, from the neck round to the centre hem.
  const body = (neck, arm) => ({ neck, shoulder: [[nw, 0], sp], arm, side, hem });
  return { pieces, warnings, checks, info: { armhole: AF + AB, chest: 4 * Q, sp, underarm: D }, fit: { FRONT: body(nf, armF), BACK: body(neckB(), armB), ...(sleeveFit && { SLEEVE: sleeveFit }) } };
}

/**
 * @param {'trousers'|'shirt'} garment
 * @param {Record<string, number>} measures  body measurements in mm
 * @param {Record<string, string>} style     choices from STYLES
 * @param {'open'|'folded'|'single'} cloth   open: every piece; folded: left/right pairs, cut once
 *   through a folded cloth; single: only the pieces a folded cloth cannot give
 */
export function draft(garment, measures, style, cloth = 'open') {
  for (const [k, d] of Object.entries(MEASURES[garment])) {
    if (d.when && !d.when(style)) continue;
    const v = measures[k];
    if (!Number.isFinite(v)) throw new Error(`Enter the ${d.label.toLowerCase()} measurement`);
    if (v < d.min || v > d.max) throw new Error(`${d.label} looks wrong: ${Math.round(v / 10)} cm (${(v / 25.4).toFixed(1)} in). Check the number and the units.`);
  }
  const r = (garment === 'shirt' ? draftShirt : draftTrousers)(measures, style);
  for (const [name, a, b] of r.checks) if (Math.abs(a - b) > 8) r.warnings.push(`${name} differ by ${Math.round(Math.abs(a - b))} mm. Ease the longer one in, or check the measurements.`);
  for (const p of r.pieces) if (selfIntersects(p.outline) || selfIntersects(p.sew[0].slice(0, -1))) throw new Error(`The ${p.name.toLowerCase()} came out with a crossed edge. These measurements do not fit together; check them.`);
  const even = (p) => p.qty % 2 === 0; // two alike also come out of folded cloth
  if (cloth === 'folded') r.pieces = r.pieces.filter(even).map((p) => ({ ...p, qty: p.qty / 2, pair: false }));
  if (cloth === 'single') r.pieces = r.pieces.filter((p) => !even(p));
  return r;
}

/** Panels, measurements and seam lines for a virtual fitting. Details that do not change the fit are left out. */
export function fitting(garment, measures, style) {
  const r = draft(garment, measures, style);
  return { garment, measures: Object.fromEntries(Object.entries(measures).filter(([k]) => k in MEASURES[garment])), panels: r.fit, info: r.info };
}

/** One design in several sizes, each drafted afresh from its own measurements. */
export function draftSizes(garment, measures, style, { base, sizes, step }, cloth = 'open') {
  if (!SIZES.includes(base)) throw new Error('Choose which size your measurements are');
  if (!(step >= 10 && step <= 150)) throw new Error('Each size should grow by between 1 and 15 cm (about 0.4 to 6 in).');
  const wanted = SIZES.filter((s) => sizes.includes(s));
  if (!wanted.length) throw new Error('Tick at least one size to cut');
  return wanted.map((label) => {
    const m = gradeMeasures(garment, measures, base, label, step);
    try {
      const r = draft(garment, m, style, cloth);
      return { label, measures: m, pieces: r.pieces.map((p) => ({ ...p, size: label })), warnings: r.warnings };
    } catch (e) { throw new Error(label === base ? e.message : `Size ${label}: ${e.message}`); }
  });
}
