// Projective mapping between the cutting bed (mm) and a projector or camera (px).

/** Solve A x = b by Gaussian elimination with partial pivoting. */
export function solve(A, b) {
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-10) throw new Error('Calibration points are degenerate (three or more in a line?)');
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((r, i) => r[n] / r[i]);
}

function normaliser(pts) {
  const n = pts.length;
  const cx = pts.reduce((s, p) => s + p[0], 0) / n, cy = pts.reduce((s, p) => s + p[1], 0) / n;
  const d = pts.reduce((s, p) => s + Math.hypot(p[0] - cx, p[1] - cy), 0) / n;
  const s = d ? Math.SQRT2 / d : 1;
  return { T: [s, 0, -s * cx, 0, s, -s * cy, 0, 0, 1], Tinv: [1 / s, 0, cx, 0, 1 / s, cy, 0, 0, 1] };
}

export function multiply(a, b) {
  const o = new Array(9).fill(0);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) for (let k = 0; k < 3; k++) o[r * 3 + c] += a[r * 3 + k] * b[k * 3 + c];
  return o;
}

export function invert(m) {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h, B = f * g - d * i, C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-15) throw new Error('Mapping cannot be inverted');
  return [A, c * h - b * i, b * f - c * e, B, a * i - c * g, c * d - a * f, C, b * g - a * h, a * e - b * d].map((v) => v / det);
}

export function apply(m, [x, y]) {
  const w = m[6] * x + m[7] * y + m[8];
  return [(m[0] * x + m[1] * y + m[2]) / w, (m[3] * x + m[4] * y + m[5]) / w];
}

/** Least-squares homography from >= 4 pairs; `from` and `to` are point arrays. */
export function fitHomography(from, to) {
  if (from.length < 4 || from.length !== to.length) throw new Error('At least 4 matching points are needed');
  const nf = normaliser(from), nt = normaliser(to);
  const AtA = Array.from({ length: 8 }, () => new Array(8).fill(0)), Atb = new Array(8).fill(0);
  from.forEach((p, i) => {
    const [x, y] = apply(nf.T, p), [u, v] = apply(nt.T, to[i]);
    for (const [row, rhs] of [
      [[x, y, 1, 0, 0, 0, -u * x, -u * y], u],
      [[0, 0, 0, x, y, 1, -v * x, -v * y], v],
    ]) {
      for (let r = 0; r < 8; r++) {
        Atb[r] += row[r] * rhs;
        for (let c = 0; c < 8; c++) AtA[r][c] += row[r] * row[c];
      }
    }
  });
  return multiply(nt.Tinv, multiply([...solve(AtA, Atb), 1], nf.T));
}

/** Calibration error in mm at each point: how far the picture lands from its mark. */
export function residuals(H, bed, screen) {
  const inv = invert(H);
  return bed.map((p, i) => {
    const q = apply(inv, screen[i]);
    return Math.hypot(q[0] - p[0], q[1] - p[1]);
  });
}
