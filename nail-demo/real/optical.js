import sharp from "sharp";
import { raw, png, region } from "./transfer.js";
import { refined, pigment } from "./finish.js";
import { source } from "./inputs.js";
const clip = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const lum = ([r, g, b]) => 0.24 * r + 0.65 * g + 0.11 * b;
const length = ([x, y]) => Math.hypot(x, y);
const diff = ([x, y], [a, b]) => [x - a, y - b];
const shift = ([x, y], [a, b], d) => [x + a * d, y + b * d];
const unit = (p) => p.map((x) => x / Math.max(0.001, length(p)));
const smooth = (a) =>
  a.map((v, i) => (2 * v + a.at(i - 1) + a[(i + 1) % a.length]) / 4);
// Optimize normal offsets jointly around the entire closed contour.
function align(n, g, im) {
  const read = ([x, y]) => {
    const i =
      3 *
      (clip(Math.round(y - 0.5), 0, g.height - 1) * g.width +
        clip(Math.round(x - 0.5), 0, g.width - 1));
    return im.subarray(i, i + 3);
  };
  const p = n.poly,
    N = p.length,
    rad = clip(
      Math.round(
        Math.sqrt((n.bounds[2] - n.bounds[0]) * (n.bounds[3] - n.bounds[1])) *
          0.075,
      ),
      3,
      7,
    );
  const normals = p.map((_, i) => {
    const [a, b] = unit(diff(p[(i + 3) % N], p.at(i - 3)));
    return [b, -a];
  });
  const states = Array.from({ length: 2 * rad + 1 }, (_, j) => j - rad);
  const costs = p.map((pt, i) =>
    states.map((d) => {
      const sample = (t) => read(shift(pt, normals[i], d + t));
      const a = sample(-1.4),
        b = sample(1.4),
        c = sample(-3),
        e = sample(3);
      const dist = (a, b) =>
        Math.hypot(...[0, 1, 2].map((j) => a[j] - b[j])) / 1.73;
      const edge = 0.68 * dist(a, b) + 0.32 * dist(c, e);
      const chroma = Math.abs(a[0] - a[2] - b[0] + b[2]);
      return (
        1.45 * ((d - 0.12) / rad) ** 2 - Math.log1p((edge + 0.35 * chroma) / 12)
      );
    }),
  );
  let prev = states.map(() => 0),
    back = [];
  for (let j = 0; j < 2 * N; j++) {
    const path = [];
    const next = states.map((d, k) => {
      let best = Infinity,
        arg;
      for (let l = 0; l < states.length; l++) {
        const cost = prev[l] + 0.49 * (d - states[l]) ** 2;
        if (cost < best) {
          best = cost;
          arg = l;
        }
      }
      path.push(arg);
      return best + costs[j % N][k];
    });
    back.push(path);
    prev = next;
  }
  let at = prev.indexOf(Math.min(...prev)),
    offset = [];
  for (let j = 2 * N - 1; j >= N; j--) {
    offset[j - N] = states[at];
    at = back[j][at];
  }
  for (let i = 0; i < 24; i++) offset = smooth(offset);
  offset = offset.map((x) => clip(x * 0.6, -1.65, 1.35));
  // Bright background in a predicted tip must not turn into a painted extension.
  const tip = unit(n.axis);
  let retreat = p.map((pt, i) => {
    const normal = normals[i];
    if (normal[0] * tip[0] + normal[1] * tip[1] < 0.28) return 0;
    const y = (d) => lum(read(shift(pt, normal, d)));
    const outside = y(3);
    if (outside < 175 || outside - y(-rad - 1) < 48) return 0;
    let depth = 0;
    while (depth < rad && Math.abs(y(-depth - 0.5) - outside) < 27) depth++;
    return depth;
  });
  for (let k = 0; k < 10; k++) retreat = smooth(retreat);
  offset = offset.map((v, i) =>
    retreat[i] > 0.3 ? Math.min(v, -retreat[i]) : v,
  );
  const poly = p.map((pt, i) => shift(pt, normals[i], offset[i] + 0.12));
  const x = poly.map((p) => p[0]),
    y = poly.map((p) => p[1]);
  return {
    ...n,
    poly,
    bounds: [Math.min(...x), Math.min(...y), Math.max(...x), Math.max(...y)],
    meanShift: offset.reduce((a, b) => a + Math.abs(b + 0.12), 0) / N,
  };
}
export async function opticalGeometry() {
  const all = await refined();
  for (let i = 0; i < 4; i++) {
    const start = performance.now(),
      h = all["H0" + (i + 1)],
      im = await raw(source(i));
    for (const [k, n] of Object.entries(h.nails)) h.nails[k] = align(n, h, im);
    h.edgeSeconds = (performance.now() - start) / 1000;
    h.decorated = i >= 2;
    h.jewelry = i === 2;
  }
  return all;
}
export async function optical(file, g, refs, choose) {
  const pixels = await raw(file),
    mask = Buffer.alloc(g.width * g.height);
  for (const [id, n] of Object.entries(g.nails)) {
    const key = choose(id),
      s = refs[key],
      f = await region(n, g);
    const scale = Math.max(s.w / f.w, s.h / f.h);
    const [l, t, r, b] = n.bounds.map(Math.floor),
      w = r - l + 2,
      h = b - t + 2;
    const points = [],
      alpha = Buffer.alloc(w * h),
      light = Buffer.alloc(w * h);
    f.each((x, y, m, i) => {
      const j = (y - t) * w + x - l,
        [u, v] = f.uv(x + 0.5, y + 0.5);
      alpha[j] = Math.round(m * 255);
      light[j] = lum(pixels.subarray(i, i + 3));
      points.push({ a: u / f.w, b: v / f.h, u, v, j, i, m });
    });
    const values = points
      .filter((p) => p.m > 0.95)
      .map((p) => light[p.j])
      .sort((a, b) => a - b);
    const q = (t) => values[Math.floor(t * values.length)],
      mid = q(0.5),
      spread = q(0.9) - q(0.1);
    const diffuse = clip(0.38 + (0.63 * mid) / 185, 0.61, 1.03);
    const defocus = clip(1.7 - spread / 30, 0.65, 1.55);
    const blur = (data, sigma) =>
      sharp(data, { raw: { width: w, height: h, channels: 1 } })
        .blur(sigma)
        .extractChannel(0)
        .raw()
        .toBuffer();
    const normalized = Buffer.alloc(w * h, mid);
    for (const { j } of points)
      normalized[j] = clip(light[j], mid - 28, mid + 25);
    const ambient = await blur(normalized, Math.max(2, 0.12 * f.w)),
      edge = await blur(alpha, defocus);
    // Retain fine glints on bare nails. Suppress jewelry facets and old magnetic bands.
    const inner = await blur(alpha, Math.max(3, f.w * 0.07));
    const highlights = Buffer.alloc(w * h);
    let sx = 0,
      sy = 0,
      total = 0;
    for (const { a, b, j, m } of points) {
      const energy =
        clip((light[j] - q(0.74)) / Math.max(12, q(0.98) - q(0.74))) * m;
      sx += a * energy;
      sy += b * energy;
      total += energy;
      if (!g.jewelry)
        highlights[j] =
          255 *
          clip((light[j] - ambient[j] - (g.decorated ? 22 : 9)) / 40) *
          clip((inner[j] - 186) / 68) *
          clip((0.46 - b) * 11);
    }
    sx /= total + 1;
    sy /= total + 1;
    const glints = await blur(highlights, 1.05);
    const glintEnergy =
      glints.reduce((a, b) => a + b, 0) / (255 * values.length);
    const strength = clip(0.41 - glintEnergy * 9, 0.09, 0.41);
    const tilt = Math.atan2(n.axis[0], -n.axis[1]);
    const reflected = Buffer.alloc(w * h);
    for (const { a, b, j } of points) {
      const x =
          a -
          0.88 * sx +
          0.13 * Math.sin(tilt * 2) +
          0.38 * b * b * Math.sin(tilt),
        y = b - 0.86 * sy;
      const streak = Math.exp(
        -(
          (x / (0.017 + defocus * 0.011)) ** 2 +
          (y / (0.045 + 0.24 * Math.abs(sy))) ** 4
        ),
      );
      const window = Math.exp(
        -(((x + 0.105) / 0.024) ** 2 + ((y - 0.07) / 0.08) ** 2),
      );
      const sky = Math.exp(-((x / 0.21) ** 2 + (y / 0.41) ** 2));
      reflected[j] =
        255 *
        clip(
          0.135 * sky +
            strength * streak +
            strength * 0.59 * window +
            (0.86 * glints[j]) / 255,
        );
    }
    const spec = await blur(reflected, defocus * 1.03);
    for (const { a, b, u, v, j, i, m } of points) {
      const blend = m * clip((edge[j] - 50) / (g.decorated ? 125 : 188));
      mask[i / 3] = Math.round(blend * 255);
      const opacity = mask[i / 3] / 255;
      const color = pigment(s, key, u * scale, v * scale);
      const incident = (ambient[j] - mid) / 115;
      const gain =
        diffuse *
        (1.085 -
          1.14 * a * a -
          0.38 * b * b +
          incident * (g.decorated ? 0.45 : 0.9) -
          0.17 * (1 - edge[j] / 255));
      const gloss = clip(0.025 + spec[j] / 255) * diffuse;
      for (let c = 0; c < 3; c++) {
        const value = color[c] * gain;
        pixels[i + c] = clip(
          Math.round(
            pixels[i + c] * (1 - opacity) +
              opacity * (value + (255 - value) * gloss),
          ),
          0,
          255,
        );
      }
    }
  }
  return [
    await sharp(mask, {
      raw: { width: g.width, height: g.height, channels: 1 },
    })
      .png()
      .toBuffer(),
    await png(pixels, g),
  ];
}
