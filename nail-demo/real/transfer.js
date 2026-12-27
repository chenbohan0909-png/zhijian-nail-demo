import sharp from "sharp";
import { readFile } from "node:fs/promises";
import { root } from "./inputs.js";
export const geometry = async () =>
  JSON.parse(await readFile(root + "geometry.json"));
export const raw = async (file) => sharp(file).removeAlpha().raw().toBuffer();
export const png = (bytes, { width, height }) =>
  sharp(bytes, { raw: { width, height, channels: 3 } })
    .png()
    .toBuffer();
function frame({ poly, axis: [a, b] }) {
  const len = Math.hypot(a, b),
    vec = ([x, y]) => [(b * x - a * y) / len, (a * x + b * y) / len];
  const p = poly.map(vec),
    range = (i) => {
      const v = p.map((q) => q[i]);
      return [Math.min(...v), Math.max(...v)];
    };
  const [l, r] = range(0),
    [t, d] = range(1);
  return {
    w: r - l,
    h: d - t,
    uv(x, y) {
      const [u, v] = vec([x, y]);
      return [u - (r + l) / 2, v - (t + d) / 2];
    },
    xy(u, v, smooth = false) {
      u += (r + l) / 2;
      v += (t + d) / 2;
      if (smooth) return [(b * u + a * v) / len, (b * v - a * u) / len];
      return [
        Math.round((b * u + a * v) / len),
        Math.round((b * v - a * u) / len),
      ];
    },
  };
}
export async function region(n, g) {
  const [l, t, r, b] = n.bounds.map(Math.floor),
    w = r - l + 2,
    h = b - t + 2;
  const map = await sharp(
    Buffer.from(
      `<svg width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg"><polygon points="${n.poly.map(([x, y]) => [x - l, y - t].join(",")).join(" ")}" fill="white"/></svg>`,
    ),
  )
    .extractChannel(3)
    .raw()
    .toBuffer();
  return {
    ...frame(n),
    alpha(x, y) {
      return x < l || x >= l + w || y < t || y >= t + h
        ? 0
        : map[(y - t) * w + x - l] / 255;
    },
    each(cb) {
      map.forEach((m, i) => {
        const x = l + (i % w),
          y = t + Math.floor(i / w);
        if (m && x < g.width && y < g.height)
          cb(x, y, m / 255, 3 * (y * g.width + x));
      });
    },
  };
}
export async function atlas(file, g) {
  const pixels = await raw(file),
    out = {};
  for (const [id, n] of Object.entries(g.nails)) {
    const f = await region(n, g),
      samples = [[], [], []];
    f.each((x, y, m, i) => {
      const [u, v] = f.uv(x, y);
      if (Math.abs(u) < f.w * 0.34 && Math.abs(v) < f.h * 0.35)
        samples.forEach((s, c) => s.push(pixels[i + c]));
    });
    const rgb = samples.map((s) => s.sort((a, b) => a - b)[s.length >> 1]);
    out[id] = {
      ...f,
      rgb,
      get(u, v, inward = false, smooth = false) {
        const [x, y] = f.xy(u, v);
        if (
          [
            [0, 0],
            [2, 0],
            [-2, 0],
            [0, 2],
            [0, -2],
          ].some(([a, b]) => f.alpha(x + a, y + b) < 0.95)
        )
          return inward && Math.hypot(u, v) > 3
            ? this.get(
                (smooth ? 0.96 : 0.89) * u,
                (smooth ? 0.96 : 0.89) * v,
                true,
                smooth,
              )
            : rgb;
        if (smooth) {
          const [xx, yy] = f.xy(u, v, true),
            left = Math.floor(xx),
            top = Math.floor(yy),
            dx = xx - left,
            dy = yy - top;
          const i = 3 * (top * g.width + left),
            bottom = i + 3 * g.width;
          return [0, 1, 2].map(
            (c) =>
              (1 - dy) * ((1 - dx) * pixels[i + c] + dx * pixels[i + 3 + c]) +
              dy *
                ((1 - dx) * pixels[bottom + c] + dx * pixels[bottom + 3 + c]),
          );
        }
        const i = 3 * (y * g.width + x);
        return [...pixels.subarray(i, i + 3)];
      },
    };
  }
  return out;
}
export async function project(file, g, refs, choose, live = false) {
  const pixels = await raw(file),
    mask = Buffer.alloc(g.width * g.height);
  for (const [id, n] of Object.entries(g.nails)) {
    const key = choose(id);
    if (!key) continue;
    const f = await region(n, g),
      s = refs[key],
      scale = Math.max(s.w / f.w, s.h / f.h);
    f.each((x, y, m, i) => {
      const [u, v] = f.uv(x, y),
        a = u / f.w,
        b = v / f.h;
      const pat = live || ["L3", "L5", "R3", "R5"].includes(key);
      const rgb = pat
        ? s.get(
            u * (live ? s.w / f.w : scale),
            v * (live ? s.h / f.h : scale),
            live,
          )
        : s.rgb;
      const shine = live
        ? 0
        : 0.78 *
            Math.exp(
              -(
                ((a + 0.21 - 0.027 * id + 0.17 * b) * 19) ** 2 +
                ((b + 0.28 - 0.061 * id) * 5) ** 2
              ),
            ) +
          0.2 * Math.exp(-(((a - 0.23) * 10) ** 2 + (b * 3) ** 2));
      mask[i / 3] = Math.round(m * 255);
      rgb.forEach((val, c) => {
        const base = val * (live ? 1 : 1.04 - 0.86 * a * a - 0.44 * b * b);
        pixels[i + c] = Math.round(
          pixels[i + c] * (1 - m) +
            m * Math.min(255, base + (255 - base) * shine),
        );
      });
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
export async function sheet(files, g, path) {
  const layers = [],
    w = Math.max(
      ...Object.values(g.nails).map(
        (n) =>
          Math.ceil(
            Math.max(n.bounds[2] - n.bounds[0], n.bounds[3] - n.bounds[1]),
          ) + 28,
      ),
    );
  for (const [j, file] of files.entries())
    for (const [
      id,
      {
        bounds: [l, t, r, b],
      },
    ] of Object.entries(g.nails)) {
      const input = await sharp(file)
        .extract({
          left: Math.max(0, Math.min(g.width - w, Math.floor((l + r - w) / 2))),
          top: Math.floor((t + b - w) / 2),
          width: w,
          height: w,
        })
        .resize(w * 2)
        .png()
        .toBuffer();
      layers.push({ input, left: (id - 1) * w * 2, top: j * w * 2 });
    }
  await sharp({
    create: {
      width: w * 10,
      height: w * 2 * files.length,
      channels: 3,
      background: "white",
    },
  })
    .composite(layers)
    .png()
    .toFile(path);
}
