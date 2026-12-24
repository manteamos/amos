// 2D geometry. Points are [x, y] in millimetres; angles are degrees.
// Polygons are point arrays without a repeated closing point.

export const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const heading = (a, b) => (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;

/** Wrap an angle to (-180, 180]. */
export function wrap180(a) {
  a = ((a % 360) + 360) % 360;
  return a > 180 ? a - 360 : a;
}

export function signedArea(p) {
  let s = 0;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) s += p[j][0] * p[i][1] - p[i][0] * p[j][1];
  return s / 2;
}
export const area = (p) => Math.abs(signedArea(p));

export function bbox(pts) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of pts) {
    if (x < x0) x0 = x;
    if (y < y0) y0 = y;
    if (x > x1) x1 = x;
    if (y > y1) y1 = y;
  }
  return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0 };
}

export function pathLength(p, closed = false) {
  let s = 0;
  for (let i = 1; i < p.length; i++) s += dist(p[i - 1], p[i]);
  if (closed && p.length > 1) s += dist(p[p.length - 1], p[0]);
  return s;
}

export function pointInPolygon([x, y], p) {
  let inside = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const [xi, yi] = p[i], [xj, yj] = p[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function closestOnSegment(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
  return [a[0] + t * dx, a[1] + t * dy];
}
export const pointSegmentDistance = (p, a, b) => dist(p, closestOnSegment(p, a, b));

/** Nearest point on a polygon's boundary, with the index of its edge. */
export function closestOnPolygon(p, poly) {
  let best = { d: Infinity, point: null, edge: -1 };
  for (let i = 0; i < poly.length; i++) {
    const q = closestOnSegment(p, poly[i], poly[(i + 1) % poly.length]);
    const d = dist(p, q);
    if (d < best.d) best = { d, point: q, edge: i };
  }
  return best;
}

const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);

export function segmentsCross(a, b, c, d) {
  const d1 = cross(c, d, a), d2 = cross(c, d, b), d3 = cross(a, b, c), d4 = cross(a, b, d);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

export function segmentDistance(a, b, c, d) {
  if (segmentsCross(a, b, c, d)) return 0;
  return Math.min(
    pointSegmentDistance(a, c, d), pointSegmentDistance(b, c, d),
    pointSegmentDistance(c, a, b), pointSegmentDistance(d, a, b),
  );
}

/** True when two polygons overlap or come closer than `gap`. */
export function polygonsCloserThan(p, q, gap) {
  const a = bbox(p), b = bbox(q);
  if (a.x0 - gap >= b.x1 || b.x0 - gap >= a.x1 || a.y0 - gap >= b.y1 || b.y0 - gap >= a.y1) return false;
  if (pointInPolygon(p[0], q) || pointInPolygon(q[0], p)) return true;
  for (let i = 0; i < p.length; i++) {
    const s = p[i], t = p[(i + 1) % p.length];
    if (Math.max(s[0], t[0]) + gap < b.x0 || Math.min(s[0], t[0]) - gap > b.x1 ||
        Math.max(s[1], t[1]) + gap < b.y0 || Math.min(s[1], t[1]) - gap > b.y1) continue;
    for (let j = 0; j < q.length; j++) {
      const u = q[j], v = q[(j + 1) % q.length];
      const d = segmentDistance(s, t, u, v);
      if (d === 0 || d < gap) return true;
    }
  }
  return false;
}

/** True when `inner` lies inside `outer`, at least `margin` from its edge. */
export function polygonInside(inner, outer, margin = 0) {
  if (!inner.every((p) => pointInPolygon(p, outer))) return false;
  for (let i = 0; i < inner.length; i++) {
    for (let j = 0; j < outer.length; j++) {
      const d = segmentDistance(inner[i], inner[(i + 1) % inner.length], outer[j], outer[(j + 1) % outer.length]);
      if (d === 0 || d < margin) return false;
    }
  }
  return true;
}

export function selfIntersects(p) {
  const n = p.length;
  for (let i = 0; i < n; i++) {
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      if (segmentsCross(p[i], p[i + 1], p[j], p[(j + 1) % n])) return true;
    }
  }
  return false;
}

/** Drop consecutive duplicates, and a repeated closing point when closed. */
export function dedupe(p, closed = false, eps = 0.01) {
  const out = [];
  for (const q of p) if (!out.length || dist(out[out.length - 1], q) > eps) out.push(q);
  while (closed && out.length > 1 && dist(out[0], out[out.length - 1]) <= eps) out.pop();
  return out;
}

/** Douglas-Peucker on an open polyline. */
export function simplify(p, tol) {
  if (p.length < 3) return p.slice();
  const keep = new Uint8Array(p.length);
  keep[0] = keep[p.length - 1] = 1;
  const stack = [[0, p.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    let worst = tol, at = -1;
    for (let i = a + 1; i < b; i++) {
      const d = pointSegmentDistance(p[i], p[a], p[b]);
      if (d > worst) { worst = d; at = i; }
    }
    if (at >= 0) { keep[at] = 1; stack.push([a, at], [at, b]); }
  }
  return p.filter((_, i) => keep[i]);
}

export function simplifyClosed(p, tol) {
  if (p.length < 4) return p.slice();
  let far = 0;
  for (let i = 1; i < p.length; i++) if (dist(p[i], p[0]) > dist(p[far], p[0])) far = i;
  const a = simplify(p.slice(0, far + 1), tol), b = simplify([...p.slice(far), p[0]], tol);
  return [...a.slice(0, -1), ...b.slice(0, -1)];
}

/** Points along an arc; angles in degrees, sweep signed. */
export function arcPoints([cx, cy], r, start, sweep, tol = 0.1) {
  const step = r > tol ? 2 * Math.acos(1 - tol / r) : Math.PI / 4;
  const n = Math.max(2, Math.ceil((Math.abs(sweep) * Math.PI) / 180 / Math.min(step, Math.PI / 12)));
  return Array.from({ length: n + 1 }, (_, i) => {
    const a = ((start + (sweep * i) / n) * Math.PI) / 180;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  });
}

export function bezierPoints(a, b, c, d, n = 24) {
  return Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n, u = 1 - t;
    return [0, 1].map((k) => u * u * u * a[k] + 3 * u * u * t * b[k] + 3 * u * t * t * c[k] + t * t * t * d[k]);
  });
}

/** Placement transform: optional mirror across the grain (X), rotate, translate. */
export function placer({ x = 0, y = 0, rot = 0, flip = false }) {
  const c = Math.cos((rot * Math.PI) / 180), s = Math.sin((rot * Math.PI) / 180);
  return ([px, py]) => {
    if (flip) py = -py;
    return [px * c - py * s + x, px * s + py * c + y];
  };
}

export const rect = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
