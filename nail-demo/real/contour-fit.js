// Default post-processing C. No new model requests. All geometry and colour
// comparisons take place in pixels of the normalized customer photograph.
import sharp from "sharp";
import { raw, region, png } from "./transfer.js";
import { alignOrnaments } from "./ornaments.js";

const reject = (unsafe = false) => {
  throw Object.assign(Error("OUTPUT_INVALID"), { unsafe });
};
const clamp = (x) => Math.max(0, Math.min(1, x));
function smooth(value) {
  const x = clamp(value);
  return x * x * (3 - 2 * x);
}

// Chamfer distance to a rasterized plate. Feather OUTSIDE the contour; a
// cuticle, stone or tip in the solid core must never receive partial alpha.
function distances(d, w, h) {
  for (let y = 0; y < h; y++)
    for (let x = 0, i = y * w; x < w; x++, i++) {
      if (x) d[i] = Math.min(d[i], d[i - 1] + 1);
      if (y)
        d[i] = Math.min(
          d[i],
          d[i - w] + 1,
          x ? d[i - w - 1] + Math.SQRT2 : Infinity,
          x + 1 < w ? d[i - w + 1] + Math.SQRT2 : Infinity,
        );
    }
  for (let y = h - 1; y >= 0; y--)
    for (let x = w - 1, i = (y + 1) * w - 1; x >= 0; x--, i--) {
      if (x + 1 < w) d[i] = Math.min(d[i], d[i + 1] + 1);
      if (y + 1 < h)
        d[i] = Math.min(
          d[i],
          d[i + w] + 1,
          x ? d[i + w - 1] + Math.SQRT2 : Infinity,
          x + 1 < w ? d[i + w + 1] + Math.SQRT2 : Infinity,
        );
    }
}

// A clear extension can disappear from the detector while its edges and
// shadow remain visible. Only search ahead of an already validated plate.
// Stop at a gap; a distant reflection must not extend the search.
function traceTip(f, end, limit, base, generated, input, paint) {
  const { width, height } = input;
  const step = Math.max(1, Math.round(f.w / 16));
  let last = end;
  for (let v = end; v <= limit && v - last < 0.24 * f.w; v += step) {
    const marks = [];
    for (let u = -0.72 * f.w; u <= 0.72 * f.w; u += step) {
      const [x, y] = f.xy(u, v);
      if (x < 1 || y < 1 || x >= width - 1 || y >= height - 1) continue;
      let score = 0;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const k = 3 * ((y + dy) * width + x + dx);
          score += Math.max(
            Math.abs(base[k] - generated[k]),
            Math.abs(base[k + 1] - generated[k + 1]),
            Math.abs(base[k + 2] - generated[k + 2]),
          );
        }
      if (score > 9 * 18) marks.push([x, y]);
    }
    if (marks.length < 4) continue;
    last = v;
    for (const [x, y] of marks) paint(x, y);
  }
}

async function plateGeometry(input, output, frame, candidate) {
  const { f } = frame;
  const sx = input.width / output.width,
    sy = input.height / output.height;
  if (!candidate.poly?.length) reject();
  const poly = candidate.poly.map(([x, y]) => [x * sx, y * sy]);
  const uv = poly.map(([x, y]) => f.uv(x, y));
  const along = uv.map(([, v]) => v),
    across = uv.map(([u]) => u);
  const start = Math.min(...along),
    end = Math.max(...along);
  const breadth = Math.max(...across) - Math.min(...across);
  if (
    !Number.isFinite(start + end + breadth) ||
    start > -0.03 * f.h ||
    start < -1.45 * f.h ||
    end < 0.04 * f.h ||
    end > Math.max(4 * f.h, 3.8 * f.w) ||
    breadth < 0.4 * f.w ||
    breadth > 1.9 * f.w
  )
    reject();
  const shape = await region(
    {
      axis: input.nails[frame.id].axis,
      poly,
      bounds: candidate.bounds.map((x, i) => x * (i % 2 ? sy : sx)),
    },
    input,
  );
  let overlap = 0,
    area = 0;
  f.each((x, y, m) => {
    area += m;
    overlap += Math.min(m, shape.alpha(x, y));
  });
  if (!area || overlap < 0.28 * area) reject(true);
  return { ...frame, shape, end, poly };
}

// Estimate lateral displacement of each skin boundary just below the nail.
// An ambiguous side (low contrast, a neighbouring finger or a poor match)
// keeps the original sampling grid. Never move the nail or its decoration.
function sideShift(input, f, sign, src, dst) {
  const { width, height } = input;
  const at = (u, v) => {
    const [x, y] = f.xy(u * sign, v);
    return x >= 0 && y >= 0 && x < width && y < height
      ? 3 * (y * width + x)
      : -1;
  };
  const step = Math.max(1, f.w / 28);
  const offsets = [];
  for (let j = 0; j < 7; j++) {
    const v = -(1.36 + 0.11 * j) * f.h;
    const samples = [];
    for (let u = 0.35 * f.w; u < 1.9 * f.w; u += step) {
      const i = at(u, v);
      if (i >= 0) samples.push([i, u]);
    }
    if (samples.length < 20) continue;
    let best = Infinity,
      shift = 0,
      zero;
    for (let du = -Math.floor(0.43 * f.w); du <= 0.43 * f.w; du++) {
      let err = 0;
      for (const [i, u] of samples) {
        const k = at(u + du, v);
        if (k < 0) {
          err += 120;
          continue;
        }
        err += Math.min(
          120,
          Math.abs(src[i] - dst[k]) +
            Math.abs(src[i + 1] - dst[k + 1]) +
            Math.abs(src[i + 2] - dst[k + 2]),
        );
      }
      err = err / samples.length + Math.abs(du) * 0.23;
      if (du === 0) zero = err;
      if (err < best) {
        best = err;
        shift = du;
      }
    }
    if (best < 0.79 * zero && zero - best > 6) offsets.push(shift);
  }
  if (offsets.length < 4) return 0;
  offsets.sort((a, b) => a - b);
  const median = offsets[offsets.length >> 1];
  if (offsets.filter((v) => Math.abs(v - median) < 0.12 * f.w).length < 4)
    return 0;
  return sign * median;
}

function sampleSide(input, src, target, i, x, y) {
  const l = Math.floor(x),
    t = Math.floor(y);
  if (l < 0 || t < 0 || l + 1 >= input.width || t + 1 >= input.height) return;
  const dx = x - l,
    dy = y - t,
    j = (t * input.width + l) * 3,
    k = j + 3 * input.width;
  for (let c = 0; c < 3; c++)
    target[i + c] = Math.round(
      (1 - dy) * (src[j + c] * (1 - dx) + src[j + c + 3] * dx) +
        dy * (src[k + c] * (1 - dx) + src[k + c + 3] * dx),
    );
}

// In a transition area, retain the customer's fine skin and cloth texture
// wherever the local mean colour is unchanged. Strong edges keep their alpha.
function contrast(src, dst, x, y, width, height) {
  if (x < 4 || y < 4 || x + 4 >= width || y + 4 >= height) return 1;
  let r = 0,
    g = 0,
    b = 0;
  for (let j = -4; j <= 4; j += 2)
    for (let i = -4; i <= 4; i += 2) {
      const k = 3 * ((y + j) * width + x + i);
      r += src[k] - dst[k];
      g += src[k + 1] - dst[k + 1];
      b += src[k + 2] - dst[k + 2];
    }
  return smooth(
    (Math.max(Math.abs(r), Math.abs(g), Math.abs(b)) / 25 - 6) / 10,
  );
}

function addPlate(mask, plate, all, src, dst, input, limit, aligned) {
  const { id, f, shape, end, poly } = plate;
  const { width, height } = input;
  const points = poly.concat(input.nails[id].poly, [f.xy(0, limit)]);
  const xs = points.map(([x]) => x),
    ys = points.map(([, y]) => y);
  const pad = Math.ceil(f.w * 1.85);
  const l = Math.max(0, Math.floor(Math.min(...xs)) - pad);
  const t = Math.max(0, Math.floor(Math.min(...ys)) - pad);
  const w = Math.min(width, Math.ceil(Math.max(...xs)) + pad) - l;
  const h = Math.min(height, Math.ceil(Math.max(...ys)) + pad) - t;
  const d = new Float32Array(w * h).fill(Infinity);
  const paint = (x, y) => {
    if (x >= l && x < l + w && y >= t && y < t + h) d[(y - t) * w + x - l] = 0;
  };
  const fill = (x, y, m) => {
    if (m > 0.1) paint(x, y);
  };
  f.each(fill);
  shape.each(fill);
  if (limit > end) traceTip(f, end, limit, src, dst, input, paint);
  distances(d, w, h);
  const left = sideShift(input, f, -1, src, dst),
    right = sideShift(input, f, 1, src, dst);
  for (let y = t; y < t + h; y++)
    for (let x = l; x < l + w; x++) {
      const dist = d[(y - t) * w + x - l] / f.w;
      if (dist >= 1.48) continue;
      const [u, v] = f.uv(x, y);
      // More space by the free edge for relief and contact shadows. Keep the
      // transition short toward the knuckle to avoid rings and skin drift.
      const tip = smooth(v / f.h + 0.6);
      const weight =
        (1 -
          smooth((dist - 0.1) / 0.28) *
            (1 - contrast(src, dst, x, y, width, height))) *
        (1 - smooth((dist - (0.57 + 0.08 * tip)) / (0.87 - 0.18 * tip))) *
        (1 - smooth((-v - 1.48 * f.h) / (0.93 * f.w)));
      if (!weight) continue;
      if (
        all.some((n) => n.id !== id && (n.f.alpha(x, y) || n.shape.alpha(x, y)))
      ) {
        if (!dist) reject(true);
        continue;
      }
      const k = y * width + x;
      if (weight * 255 <= mask[k]) continue;
      mask[k] = Math.round(weight * 255);
      const du =
        (u < 0 ? left : right) *
        smooth((Math.abs(u) / f.w - 0.22) / 0.56) *
        smooth((dist - 0.08) / 0.5) *
        smooth((-v / f.h - 0.22) / 1.05);
      if (du) sampleSide(input, dst, aligned, k * 3, ...f.xy(u + du, v, true));
      else {
        aligned[k * 3] = dst[k * 3];
        aligned[k * 3 + 1] = dst[k * 3 + 1];
        aligned[k * 3 + 2] = dst[k * 3 + 2];
      }
    }
}

export async function blendContours({
  base,
  input,
  bytes,
  output,
  frames,
  plates,
  only,
  style,
  lengthen,
}) {
  const { width, height } = input;
  const all = await Promise.all(
    frames.map((frame, i) => plateGeometry(input, output, frame, plates[i])),
  );
  const src = await raw(base);
  let dst = await sharp(bytes)
    .resize(width, height, { fit: "fill" })
    .removeAlpha()
    .toColourspace("srgb")
    .raw()
    .toBuffer();
  if (src.length !== width * height * 3 || src.length !== dst.length) reject();
  const mask = Buffer.alloc(width * height);
  const aligned = Buffer.from(dst);
  const typical = all.map((p) => p.end / p.f.h).sort((a, b) => a - b)[2];
  const selected = only ? all.filter((p) => p.id === only) : all;
  if (!selected.length) reject(true);
  for (const p of selected) {
    const limit = lengthen
      ? Math.min(p.end + 1.9 * p.f.w, (typical + 0.42) * p.f.h)
      : p.end;
    addPlate(mask, p, all, src, dst, input, Math.max(p.end, limit), aligned);
  }
  dst = await alignOrnaments(
    only ? null : style,
    input,
    output,
    frames,
    plates,
    aligned,
    true,
  );
  for (const { shape } of selected) {
    shape.each((x, y, m) => {
      if (m > 0.9 && mask[y * width + x] !== 255) reject();
    });
  }
  if (only) {
    // Previous versions may have longer tips. Check neighbouring plates and
    // protect a corridor up each of the other four finger axes as well.
    const target = selected[0];
    for (const peer of all) {
      if (peer.id === only) continue;
      const { f } = peer;
      const [cx, cy] = f.xy(0, 0);
      const radius = Math.ceil(Math.max(f.h * 4, f.w * 4) + f.w);
      for (
        let y = Math.max(0, cy - radius);
        y < Math.min(height, cy + radius);
        y++
      )
        for (
          let x = Math.max(0, cx - radius);
          x < Math.min(width, cx + radius);
          x++
        ) {
          const k = y * width + x;
          if (!mask[k]) continue;
          const [u, v] = f.uv(x, y);
          if (
            Math.abs(u) > 1.55 * f.w ||
            v < -1.25 * f.h ||
            v > Math.max(4 * f.h, 3.8 * f.w)
          )
            continue;
          const [tu] = target.f.uv(x, y);
          if (Math.abs(tu) / target.f.w < Math.abs(u) / f.w) continue;
          if (target.shape.alpha(x, y) > 0.9) reject(true);
          mask[k] = 0;
        }
    }
  }
  for (let k = 0; k < mask.length; k++) {
    if (!mask[k]) continue;
    for (let j = k * 3; j < k * 3 + 3; j++)
      src[j] = Math.round(src[j] + ((dst[j] - src[j]) * mask[k]) / 255);
  }
  return Promise.all([
    sharp(mask, { raw: { width, height, channels: 1 } })
      .png()
      .toBuffer(),
    png(src, input),
  ]);
}
