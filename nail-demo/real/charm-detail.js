import sharp from "sharp";

const unit = (x) => Math.max(0, Math.min(1, x));
const rgb = (width, height) => ({ raw: { width, height, channels: 3 } });
const luma = (b, k) => (b[k] + 2 * b[k + 1] + b[k + 2]) / 4;

// Fit each visible cutout separately, including a narrow strip of its background.
// A shift is a lookup into the model image. The destination never moves.
function register(indices, guide, model, width, height, size) {
  const radius = Math.max(2, Math.min(12, Math.ceil(size * 0.18)));
  const samples = [];
  const stride = Math.max(1, Math.ceil(indices.length / 1400));
  for (let n = 0; n < indices.length; n += stride) {
    const k = indices[n],
      x = k % width,
      y = Math.floor(k / width);
    if (x < radius || x >= width - radius || y < radius || y >= height - radius)
      continue;
    samples.push(k * 3);
  }
  const count = samples.length;
  if (count < 16) return null;
  let best = null;
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      const offset = (dy * width + dx) * 3;
      let sumA = 0,
        sumB = 0,
        aa = 0,
        bb = 0,
        ab = 0,
        error = 0;
      for (const k of samples) {
        const j = k + offset;
        const a = luma(guide, k),
          b = luma(model, j);
        sumA += a;
        sumB += b;
        aa += a * a;
        bb += b * b;
        ab += a * b;
        for (let i = 0; i < 3; i++)
          error += Math.abs(guide[k + i] - model[j + i]);
      }
      const va = aa - (sumA * sumA) / count,
        vb = bb - (sumB * sumB) / count;
      const corr =
        (ab - (sumA * sumB) / count) / Math.sqrt(Math.max(1, va * vb));
      const mae = error / (count * 3);
      const score =
        corr - mae / 125 - (0.04 * (dx * dx + dy * dy)) / (radius * radius);
      if (!best || score > best.score) best = { dx, dy, corr, mae, score };
    }
  }
  // A missing, recoloured or displaced object must not replace a placed layer.
  if (
    best.corr < 0.6 ||
    best.mae > 42 ||
    Math.hypot(best.dx, best.dy) > Math.max(1.5, size * 0.16)
  )
    return null;
  best.trust = unit((best.corr - 0.56) / 0.24) * unit((48 - best.mae) / 21);
  return best;
}

// Keep the top visible layer in overlaps. Extend only a few pixels beyond
// the silhouette for antialiasing and contact shadows, inside the original mask.
function regions({ crop, owners, mask, scene }) {
  const { width, height, left, top } = crop;
  const ids = Buffer.alloc(width * height),
    distance = Buffer.alloc(ids.length);
  const queue = [];
  for (let y = 0; y < height; y++) {
    const row = (top + y) * scene.width + left;
    for (let x = 0; x < width; x++) {
      const k = y * width + x;
      if (owners[row + x]) {
        ids[k] = owners[row + x];
        queue.push(k);
      }
    }
  }
  for (let i = 0; i < queue.length; i++) {
    const k = queue[i],
      x = k % width,
      y = Math.floor(k / width);
    if (distance[k] >= 4) continue;
    for (let v = Math.max(0, y - 1); v <= Math.min(height - 1, y + 1); v++)
      for (let u = Math.max(0, x - 1); u <= Math.min(width - 1, x + 1); u++) {
        const n = v * width + u;
        if (ids[n] || !mask[(top + v) * scene.width + left + u]) continue;
        ids[n] = ids[k];
        distance[n] = distance[k] + 1;
        queue.push(n);
      }
  }
  return { ids, distance };
}

// Estimate the amount of fine detail in the unadorned polish. Compare
// second and first differences so a brighter nail needn't look sharper.
function localFocus(clean, ids, width, count) {
  const stats = Array.from({ length: count }, () => ({ slope: 0, curve: 0 }));
  for (let p = width; p < ids.length - width; p++) {
    const s = stats[ids[p] - 1];
    if (!s || p % width === 0 || p % width === width - 1) continue;
    const mid = luma(clean, p * 3);
    for (const step of [1, width]) {
      const a = luma(clean, (p - step) * 3);
      const b = luma(clean, (p + step) * 3);
      s.slope += (a - b) ** 2;
      s.curve += (a + b - 2 * mid) ** 2;
    }
  }
  // Regularise small, nearly flat regions toward a moderate focus.
  return stats.map(({ slope, curve }) =>
    unit((Math.sqrt((curve + 4000) / (slope + 10000)) - 0.5) / 0.45),
  );
}

export async function renderDetail(prepared, bytes) {
  const { hand, reference, crop, mask, alpha, scene, sizes } = prepared;
  const pixels = Buffer.from(prepared.pixels);
  const src = sharp(bytes, { limitInputPixels: 24000000 });
  const meta = await src.metadata();
  const scale = Math.max(
    1,
    Math.min(
      meta.width / crop.width,
      meta.height / crop.height,
      1600 / Math.max(crop.width, crop.height),
    ),
  );
  const w = Math.round(crop.width * scale),
    h = Math.round(crop.height * scale);
  const resample = (image) =>
    image
      .resize(w, h, { fit: "fill" })
      .removeAlpha()
      .toColourspace("srgb")
      .raw()
      .toBuffer();
  const [guide, model] = await Promise.all([
    resample(sharp(hand)),
    resample(src),
  ]);
  const { ids, distance } = regions(prepared);
  const patches = sizes.map(() => []),
    samples = sizes.map(() => []);
  const toCrop = (k) =>
    Math.floor(((Math.floor(k / w) + 0.5) * crop.height) / h) * crop.width +
    Math.floor((((k % w) + 0.5) * crop.width) / w);
  const toScene = (p) =>
    (crop.top + Math.floor(p / crop.width)) * scene.width +
    crop.left +
    (p % crop.width);
  for (let k = 0; k < w * h; k++) {
    const p = toCrop(k),
      i = ids[p] - 1;
    if (i < 0) continue;
    patches[i].push(k);
    if (distance[p] <= Math.min(3, Math.ceil(sizes[i] * 0.1)))
      samples[i].push(k);
  }
  const fits = sizes.map((size, i) =>
    register(samples[i], guide, model, w, h, size * scale),
  );
  if (!fits.some(Boolean)) return { pixels, fits };
  const clean = await sharp(reference)
    .removeAlpha()
    .toColourspace("srgb")
    .raw()
    .toBuffer();
  const focus = localFocus(clean, ids, crop.width, sizes.length);
  // Use the actual silhouette for a narrow contact shadow. The guide already
  // includes a wider shadow, so only supply the missing contrast below.
  const matte = await sharp(alpha, {
    raw: { width: scene.width, height: scene.height, channels: 1 },
  })
    .extract(crop)
    .resize(w, h, { fit: "fill", kernel: "linear" })
    .blur(Math.max(0.65, 1.05 * scale))
    .extractChannel(0)
    .raw()
    .toBuffer();
  const high = Buffer.from(guide);
  let l = w,
    r = 0,
    t = h,
    b = 0;
  for (const [i, patch] of patches.entries()) {
    const fit = fits[i];
    for (const k of patch) {
      const x = k % w,
        y = Math.floor(k / w);
      l = Math.min(l, x);
      r = Math.max(r, x);
      t = Math.min(t, y);
      b = Math.max(b, y);
      if (
        !fit ||
        x + fit.dx < 0 ||
        x + fit.dx >= w ||
        y + fit.dy < 0 ||
        y + fit.dy >= h
      )
        continue;
      const p = toCrop(k),
        m = toScene(p);
      const dst = k * 3,
        from = (k + fit.dy * w + fit.dx) * 3;
      const diff = Math.max(
        ...[0, 1, 2].map((c) => Math.abs(model[from + c] - guide[dst + c])),
      );
      const body = alpha[m] / 255;
      const support = unit(1 - distance[p] / 4);
      const similarity = unit((100 + body * 70 - diff) / 65);
      const weight = fit.trust * support * unit(mask[m] / 195);
      const mix = weight * similarity * (0.57 + 0.35 * body);
      const shade = matte[k - Math.min(y, Math.round(scale)) * w] / 255;
      const polish = luma(clean, p * 3);
      const light =
        luma(guide, dst) + mix * (luma(model, from) - luma(guide, dst));
      const missing = Math.max(
        0,
        0.44 * shade - Math.max(0, 1 - light / Math.max(1, polish)),
      );
      const contact = weight * (1 - body) * missing;
      // Let the local polish tint the midtones, leaving specular peaks white.
      const bounce = weight * body * unit((250 - light) / 45) * 0.075;
      for (let c = 0; c < 3; c++) {
        const value = guide[dst + c] + mix * (model[from + c] - guide[dst + c]);
        const tint = clean[p * 3 + c] - polish;
        high[dst + c] = Math.round(
          255 * unit((value * (1 - contact) + bounce * tint) / 255),
        );
      }
    }
  }
  // Match the camera softness before creating either output. Blend only
  // inside accepted patches, preserving the guide on rejected neighbours.
  const soft = await sharp(high, rgb(w, h))
    .blur(0.69 * scale)
    .raw()
    .toBuffer();
  for (const [i, patch] of patches.entries()) {
    if (!fits[i]) continue;
    for (const k of patch) {
      const p = toCrop(k),
        m = toScene(p);
      const amount =
        fits[i].trust *
        unit(mask[m] / 195) *
        unit(1 - distance[p] / 4) *
        ((0.54 + 0.38 * unit((sizes[i] - 10) / 26)) * (1 - 0.64 * focus[i])) *
        (1 - 0.16 * unit((matte[k] - 185) / 70));
      for (let c = 3 * k; c < 3 * k + 3; c++)
        high[c] = Math.round(high[c] + amount * (soft[c] - high[c]));
    }
  }
  const low = await sharp(high, rgb(w, h))
    .resize(crop.width, crop.height, { fit: "fill" })
    .raw()
    .toBuffer();
  for (let p = 0; p < ids.length; p++) {
    if (!ids[p] || !fits[ids[p] - 1]) continue;
    const m = toScene(p);
    if (!mask[m]) continue;
    const amount = unit(mask[m] / 90);
    for (let c = 0; c < 3; c++) {
      const j = m * 3 + c;
      pixels[j] = Math.round(pixels[j] + amount * (low[p * 3 + c] - pixels[j]));
    }
  }
  const pad = Math.ceil(Math.max(...sizes) * scale * 1.15);
  const left = Math.max(0, l - pad),
    top = Math.max(0, t - pad);
  const bounds = {
    left,
    top,
    width: Math.min(w, r + pad + 1) - left,
    height: Math.min(h, b + pad + 1) - top,
  };
  const detail = await sharp(high, rgb(w, h)).extract(bounds).png().toBuffer();
  return { pixels, fits, detail, bounds };
}
