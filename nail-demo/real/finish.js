import sharp from "sharp";
import { region, raw, png } from "./transfer.js";
import { root } from "./inputs.js";
import { readFile } from "node:fs/promises";
export const refined = async () =>
  JSON.parse(await readFile(root + "geometry-consensus.json"));
const clamp = (x) => Math.min(1, Math.max(0, x));
// Filter connected dark regions by their dimensions in reference pixels.
const spots = new WeakMap();
function isolated(s, u, v) {
  if (!spots.has(s)) {
    const radius = Math.ceil(Math.max(s.w, s.h) / 2) + 2,
      stride = radius * 2 + 1;
    const index = (x, y) =>
      (Math.round(y) + radius) * stride + Math.round(x) + radius;
    const pending = new Set(),
      accepted = new Set();
    for (let y = -radius; y <= radius; y++)
      for (let x = -radius; x <= radius; x++) {
        if (s.get(x, y)[1] < s.rgb[1] - 32) pending.add(index(x, y));
      }
    for (const seed of pending) {
      const group = [seed];
      pending.delete(seed);
      for (const k of group)
        for (const off of [
          -1,
          1,
          stride,
          -stride,
          stride + 1,
          stride - 1,
          1 - stride,
          -1 - stride,
        ]) {
          if (pending.delete(k + off)) group.push(k + off);
        }
      const range = (values) => Math.max(...values) - Math.min(...values) + 1;
      const w = range(group.map((k) => k % stride)),
        h = range(group.map((k) => Math.floor(k / stride)));
      if (
        group.length >= 4 &&
        Math.max(w, h) < s.w * 0.16 &&
        Math.max(w, h) <= 2.6 * Math.min(w, h)
      )
        for (const k of group) accepted.add(k);
    }
    spots.set(
      s,
      (x, y) =>
        Math.abs(x) < radius &&
        Math.abs(y) < radius &&
        accepted.has(index(x, y)),
    );
  }
  return spots.get(s)(u, v);
}
export function pigment(s, key, u, v) {
  if (!["L3", "L5", "R3", "R5"].includes(key)) return s.rgb;
  const sample = s.get(u, v);
  if (key[0] === "L" && !isolated(s, u, v)) return s.rgb;
  // Extract only the contrast of the original dots, leaving the reference lighting behind.
  const weight =
    key[0] === "L"
      ? clamp((s.rgb[1] - sample[1] - 24) / 55)
      : clamp((sample[1] - s.rgb[1] - 23) / 46) *
        clamp((sample[1] - sample[2]) / 36);
  return s.rgb.map((c, i) => c + (sample[i] - c) * weight);
}
export async function finish(
  file,
  g,
  refs,
  choose,
  live = false,
  { matchLight = false, tone = null, detailed = false, shape = "原甲" } = {},
) {
  const pixels = await raw(file),
    mask = Buffer.alloc(g.width * g.height);
  for (const [id, n] of Object.entries(g.nails)) {
    const key = choose(id);
    if (!key) continue;
    const f = await region(n, g),
      s = refs[key],
      scale = Math.max(s.w / f.w, s.h / f.h);
    const angle = Math.atan2(n.axis[0], -n.axis[1]);
    const luminance = (i) =>
      0.26 * pixels[i] + 0.62 * pixels[i + 1] + 0.12 * pixels[i + 2];
    const values = [];
    f.each((x, y, m, i) => {
      if (m > 0.98) values.push(luminance(i));
    });
    values.sort((a, b) => a - b);
    const median = values[Math.floor(values.length / 2)];
    // Fit a softbox to the centroid of bright pixels without retaining old surface texture.
    let sum = 0,
      dx = 0,
      dy = 0;
    f.each((x, y, m, i) => {
      const [u, v] = f.uv(x, y),
        weight = m * Math.max(0, luminance(i) - median) ** 2;
      dx += (weight * u) / f.w;
      dy += (weight * v) / f.h;
      sum += weight;
    });
    const sx = dx / (sum + 1),
      sy = dy / (sum + 1);
    const exposure = 0.49 + 0.51 * clamp(median / 196);
    const { map, left, top, gridW, gridH } = fMap(f, n);
    const blur = await sharp(map, {
      raw: { width: gridW, height: gridH, channels: 1 },
    })
      .blur(Math.max(0.85, f.w * (matchLight ? 0.035 : 0.022)))
      .extractChannel(0)
      .raw()
      .toBuffer();
    f.each((x, y, m, i) => {
      const coverage = blur[(y - top) * gridW + x - left] / 255;
      const [u, v] = f.uv(x, y),
        a = u / f.w,
        b = v / f.h;
      // Narrow the transition near the cuticle while keeping it inside the mask.
      const rootWeight = clamp(-3 * b);
      m *= matchLight
        ? clamp((coverage - 0.38 + 0.16 * rootWeight) / 0.54)
        : clamp((coverage - 0.26) / 0.68);
      // Limit tip reshaping to the detected plate. Positive v points towards the fingertip.
      if (shape !== "原甲" && b > 0) {
        const side = Math.min(1, Math.abs(a) * 2);
        const tip =
          {
            杏仁: 0.5 - 0.4 * side ** 1.55,
            圆形: 0.47 - 0.28 * side ** 2,
            椭圆: 0.5 - 0.32 * side ** 2.3,
            方圆: 0.42 - 0.13 * side ** 5,
            方形: 0.38 - 0.035 * side ** 6,
          }[shape] ?? 0.5;
        m *= clamp(0.5 + ((tip - b) * f.h) / 2.4);
      }
      const rgb = live
        ? s.get(
            (detailed ? 0.975 : 0.91) * a * s.w,
            (detailed ? 0.975 : 0.92) * b * s.h,
            true,
            detailed,
          )
        : pigment(s, key, u * scale, v * scale);
      const ax =
        a -
        0.75 * sx +
        0.09 * Math.sin(angle * 2) +
        0.23 * b * b * Math.sin(angle);
      const by = b - 0.79 * sy - 0.045;
      const thin = 0.023 + 0.021 * (1 - Math.abs(Math.sin(angle)));
      const wide = 0.06 + 0.22 * Math.abs(sy);
      const highlight = Math.exp(-((ax / thin) ** 2 + (by / wide) ** 4));
      const side = Math.exp(
        -(((ax - 0.072) / 0.019) ** 2 + ((by + 0.045) / 0.063) ** 2),
      );
      const glow = Math.exp(-((ax / 0.13) ** 2 + (by / 0.32) ** 2));
      // Preserve local light direction but cap contrast so old nail art cannot dominate.
      const delta = matchLight ? luminance(i) - median : 0;
      const reflected =
        (detailed ? 0.24 : 1) * (0.48 * clamp((delta - 17) / 63) + 0.09 * glow);
      const gloss = matchLight
        ? reflected
        : live
          ? 0
          : (0.68 * highlight + 0.31 * side + 0.19 * glow + 0.03) * exposure;
      const shade = matchLight
        ? (0.87 + 0.13 * clamp(median / 180)) *
          (1.01 -
            0.47 * a * a -
            0.23 * b * b -
            0.14 * (1 - coverage) +
            Math.max(-0.12, Math.min(0.09, delta / (detailed ? 900 : 340))))
        : live
          ? 1
          : exposure *
            (1.055 -
              0.65 * a * a -
              0.34 * b * b -
              0.18 * (1 - coverage) +
              0.16 * b * sy +
              0.17 * a * Math.sin(angle));
      mask[i / 3] = Math.round(255 * m);
      m = mask[i / 3] / 255;
      for (let c = 0; c < 3; c++) {
        // Keep specular whites neutral when matching a solid polish swatch.
        const mix = tone ? 0.79 * (1 - clamp((rgb[2] - s.rgb[2]) / 150)) : 0;
        const base =
          Math.max(0, rgb[c] + (tone ? mix * (tone[c] - s.rgb[c]) : 0)) * shade;
        pixels[i + c] = Math.round(
          pixels[i + c] * (1 - m) +
            m * Math.min(255, base + (255 - base) * gloss),
        );
      }
    });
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
function fMap(f, n) {
  const [l, t, r, b] = n.bounds.map(Math.floor);
  const left = l - 10,
    top = t - 10,
    gridW = r - l + 22,
    gridH = b - t + 22;
  const map = Buffer.alloc(gridW * gridH);
  f.each(
    (x, y, m) => (map[(y - top) * gridW + x - left] = Math.round(m * 255)),
  );
  return { map, left, top, gridW, gridH };
}
