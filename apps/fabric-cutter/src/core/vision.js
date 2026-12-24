// Find the fabric on the bed from an overhead camera: compare "empty" with "loaded" stills.
import { apply } from './homography.js';
import { simplifyClosed } from './geom.js';

/** Resample a camera image into a top-down bed image. `H` maps bed mm to camera pixels. */
export function rectify({ data, width, height }, H, bed, cell) {
  const w = Math.floor(bed.w / cell), h = Math.floor(bed.h / cell), out = new Uint8ClampedArray(w * h * 3);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const [u, v] = apply(H, [(i + 0.5) * cell, (j + 0.5) * cell]);
    const x = Math.round(u), y = Math.round(v);
    if (x < 0 || y < 0 || x >= width || y >= height) continue;
    for (let k = 0; k < 3; k++) out[(j * w + i) * 3 + k] = data[(y * width + x) * 4 + k];
  }
  return { data: out, w, h, cell };
}

function morph(mask, w, h, r, grow) {
  // Separable box dilate / erode. Outside the image counts as empty.
  const pass = (src, len, count, at) => {
    const dst = new Uint8Array(src.length);
    for (let c = 0; c < count; c++) {
      let sum = 0;
      for (let k = 0; k < Math.min(r, len); k++) sum += src[at(c, k)];
      for (let k = 0; k < len; k++) {
        if (k + r < len) sum += src[at(c, k + r)];
        if (k - r - 1 >= 0) sum -= src[at(c, k - r - 1)];
        dst[at(c, k)] = grow ? +(sum > 0) : +(sum === 2 * r + 1);
      }
    }
    return dst;
  };
  return pass(pass(mask, w, h, (row, k) => row * w + k), h, w, (col, k) => k * w + col);
}

/** Otsu's threshold on a 0-255 histogram. */
export function otsu(values) {
  const hist = new Float64Array(256);
  for (const v of values) hist[v]++;
  let total = 0;
  for (let i = 0; i < 256; i++) total += i * hist[i];
  let wB = 0, sB = 0, best = 0, t = 0;
  for (let i = 0; i < 256; i++) {
    wB += hist[i];
    const wF = values.length - wB;
    if (!wB || !wF) continue;
    sB += i * hist[i];
    const v = wB * wF * (sB / wB - (total - sB) / wF) ** 2;
    if (v > best) { best = v; t = i; }
  }
  return t;
}

/**
 * Outline of the largest changed region, in bed mm, or null when nothing stands out.
 * @param empty,loaded  results of rectify() on the same grid
 */
export function detectFabric(empty, loaded, { minChange = 18, tolerance = 4 } = {}) {
  const { w, h, cell } = loaded, diff = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    let d = 0;
    for (let k = 0; k < 3; k++) d = Math.max(d, Math.abs(loaded.data[i * 3 + k] - empty.data[i * 3 + k]));
    diff[i] = d;
  }
  const t = Math.max(minChange, otsu(diff));
  let mask = Uint8Array.from(diff, (d) => +(d > t));
  mask = morph(morph(mask, w, h, 2, true), w, h, 2, false);  // close pinholes and dark stripes
  mask = morph(morph(mask, w, h, 2, false), w, h, 2, true);  // drop specks

  const label = new Int32Array(w * h), sizes = [0];
  for (let s = 0; s < w * h; s++) {
    if (!mask[s] || label[s]) continue;
    const id = sizes.length, stack = [s];
    let n = 0;
    label[s] = id;
    while (stack.length) {
      const c = stack.pop(), x = c % w;
      n++;
      for (const q of [x > 0 ? c - 1 : -1, x < w - 1 ? c + 1 : -1, c - w, c + w]) if (q >= 0 && q < w * h && mask[q] && !label[q]) { label[q] = id; stack.push(q); }
    }
    sizes.push(n);
  }
  const id = sizes.indexOf(Math.max(...sizes));
  if (!id || sizes[id] * cell * cell < 10000) return null; // under 100 cm2 is not a workpiece

  // Walk the boundary between cells, keeping fabric on the left.
  const on = (x, y) => x >= 0 && y >= 0 && x < w && y < h && label[y * w + x] === id;
  const first = label.indexOf(id), sx = first % w, sy = Math.floor(first / w), path = [];
  const D = [[1, 0], [0, 1], [-1, 0], [0, -1]];
  const left = (x, y, d) => [[x, y], [x - 1, y], [x - 1, y - 1], [x, y - 1]][d];   // cell left of a step from corner (x,y)
  const right = (x, y, d) => [[x, y - 1], [x, y], [x - 1, y], [x - 1, y - 1]][d];
  let x = sx, y = sy, d = 0;
  do {
    path.push([x * cell, y * cell]);
    x += D[d][0]; y += D[d][1];
    if (on(...right(x, y, d))) d = (d + 3) % 4;
    else if (!on(...left(x, y, d))) d = (d + 1) % 4;
  } while ((x !== sx || y !== sy || d !== 0) && path.length < 4 * w * h);
  return simplifyClosed(path, Math.max(tolerance, cell));
}
