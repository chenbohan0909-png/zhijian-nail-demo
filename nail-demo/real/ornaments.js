import { region } from "./transfer.js";

// Compare only nail interiors. No skin samples, image orientation assumptions,
// or reference to user-specific landmarks. Numbers are fractions of the sample.
function features(frame, data) {
  const rim = [];
  let count = 0,
    white = 0,
    red = 0,
    graphite = 0,
    black = 0;
  frame.each((x, y, coverage, i) => {
    const [u, v] = frame.uv(x, y);
    const radius = Math.hypot(u / frame.w, v / frame.h);
    if (coverage > 0.98 && radius > 0.3 && radius < 0.42) rim.push(data[i + 1]);
    if (
      coverage < 0.95 ||
      Math.abs(u) > 0.32 * frame.w ||
      Math.abs(v) > 0.3 * frame.h
    )
      return;
    count++;
    const r = data[i],
      g = data[i + 1],
      b = data[i + 2];
    if (g > 165 && b > 165 && r - g < 28) white++;
    if (r > g * 1.5 && r - g > 48) red++;
    if (g < 130 && Math.abs(r - g) < 30) graphite++;
    if (r < 70 && g < 70) black++;
  });
  if (count < 100) return null;
  return {
    rim: rim.length >= 48 ? rim.sort((a, b) => a - b)[rim.length >> 1] : null,
    white: white / count,
    red: red / count,
    graphite: graphite / count,
    black: black / count,
  };
}

// Only recognize high-contrast mistakes in the reviewed, unedited designs.
// Ambiguous, partially detected and already-correct patterns are left untouched.
export function misplaced(style, features, partial = false) {
  if (features.length !== 5 || features.some((x) => !x)) return [];
  const [thumb, index, middle, ring, pinky] = features;
  // Ignore the opposite-colour star in the centre of each plate.
  if (
    style === "星夜薄巧" &&
    index.rim != null &&
    index.rim < 100 &&
    ring.rim > 165 &&
    [thumb, middle, pinky].every((n) => n.rim != null && n.rim < 120)
  )
    return [[1, 3]];
  if (
    style === "圣诞礼盒" &&
    thumb.black > 0.055 &&
    thumb.white < 0.18 &&
    pinky.white > 0.32 &&
    index.white > 0.42 &&
    index.black > 0.025 &&
    ring.red > 0.4 &&
    ring.red > index.red * 1.6 &&
    middle.red > 0.15
  )
    return [
      [0, 4],
      [1, 3],
    ];
  // Both end fingers can be correct while the two white bases are swapped.
  // Require a white, dark-lined cane AND a compact, red-dominant apple.
  if (
    partial &&
    style === "圣诞礼盒" &&
    thumb.white > 0.24 &&
    pinky.black > 0.055 &&
    pinky.white < 0.18 &&
    middle.red > 0.15 &&
    index.white > 0.48 &&
    index.black > 0.025 &&
    ring.red > 0.4 &&
    ring.red > index.red * 1.8 &&
    ring.white < index.white * 0.6
  )
    return [[1, 3]];
  // The silver relief has a cluster of dark neutral facets. Flat white
  // snowflakes and the individual studs near the cuticle do not.
  if (
    style === "初雪渐变" &&
    index.graphite > 0.035 &&
    features.every((x) => x.red < 0.08) &&
    index.graphite >
      3 *
        Math.max(thumb.graphite, middle.graphite, ring.graphite, pinky.graphite)
  )
    return [[1, 3]];
  return [];
}

// Cross-section of a detected plate in its own finger frame. Map fractions
// from cuticle to free edge and across the actual contour at each height.
function sections(poly, frame) {
  const pts = poly.map(([x, y]) => frame.uv(x, y));
  const cache = new Map();
  return (t) => {
    const row = Math.max(1, Math.min(511, Math.round(t * 512)));
    if (cache.has(row)) return cache.get(row);
    const v = (row / 512 - 0.5) * frame.h;
    let l = Infinity,
      r = -Infinity;
    for (let i = 0; i < pts.length; i++) {
      const [x, y] = pts[i],
        [u, w] = pts[(i + 1) % pts.length];
      if (y > v === w > v) continue;
      const p = x + ((v - y) * (u - x)) / (w - y);
      l = Math.min(l, p);
      r = Math.max(r, p);
    }
    const span = r - l > 1 ? [l, r] : null;
    cache.set(row, span);
    return span;
  };
}

function transfer(source, target, data, result, width, height) {
  target.each((x, y, m, i) => {
    const [u, v] = target.uv(x, y);
    const t = v / target.h + 0.5;
    const dst = target.section(t),
      src = source.section(t);
    if (!src || !dst || u < dst[0] || u > dst[1]) return;
    const fraction = (u - dst[0]) / (dst[1] - dst[0]);
    // Preserve the interior motif with an affine fit. Only bend the outer
    // margin to follow differences in the two nail contours.
    const curve = Math.min(1, Math.abs(fraction - 0.5) * 2) ** 3;
    const edge = src[0] + (0.045 + 0.91 * fraction) * (src[1] - src[0]);
    const affine = (u / target.w) * source.w;
    const dist = 0.04 * (src[1] - src[0]);
    const lateral = Math.max(
      src[0] + dist,
      Math.min(src[1] - dist, affine + (edge - affine) * curve),
    );
    const [a, b] = source.xy(lateral, (t - 0.5) * source.h * 0.96, true);
    const l = Math.floor(a),
      top = Math.floor(b);
    if (
      l < 0 ||
      top < 0 ||
      l + 1 >= width ||
      top + 1 >= height ||
      source.alpha(Math.round(a), Math.round(b)) < 0.9
    )
      return;
    const dx = a - l,
      dy = b - top,
      j = 3 * (top * width + l),
      k = j + 3 * width;
    const weight =
      m *
      Math.min(
        1,
        Math.min(u - dst[0], dst[1] - u, t * target.h, (1 - t) * target.h) / 4,
      );
    for (let c = 0; c < 3; c++) {
      const color =
        (1 - dy) * ((1 - dx) * data[j + c] + dx * data[j + 3 + c]) +
        dy * ((1 - dx) * data[k + c] + dx * data[k + 3 + c]);
      result[i + c] = Math.round(data[i + c] * (1 - weight) + color * weight);
    }
  });
}

export async function alignOrnaments(
  style,
  input,
  output,
  frames,
  plates,
  data,
  partial = false,
) {
  if (!["圣诞礼盒", "初雪渐变", "星夜薄巧"].includes(style)) return data;
  const sx = input.width / output.width,
    sy = input.height / output.height;
  const nails = [];
  for (let i = 0; i < frames.length; i++) {
    const c = plates[i],
      { id, f } = frames[i];
    if (id !== String(i + 1) || c.score < 0.7 || !c.poly?.length) return data;
    const poly = c.poly.map(([x, y]) => [x * sx, y * sy]);
    const nail = await region(
      {
        poly,
        axis: input.nails[id].axis,
        bounds: c.bounds.map((x, j) => x * (j % 2 ? sy : sx)),
      },
      input,
    );
    if (
      nail.w < 26 ||
      nail.w < 0.7 * f.w ||
      nail.w > (partial ? 1.55 : 1.4) * f.w ||
      nail.h < 0.68 * f.h ||
      nail.h > 1.7 * f.h
    )
      return data;
    nails.push({ ...nail, section: sections(poly, nail) });
  }
  const pairs = misplaced(
    style,
    nails.map((n) => features(n, data)),
    partial,
  );
  if (!pairs.length) return data;
  const result = Buffer.from(data);
  for (const [a, b] of pairs) {
    transfer(nails[a], nails[b], data, result, input.width, input.height);
    transfer(nails[b], nails[a], data, result, input.width, input.height);
  }
  return result;
}
