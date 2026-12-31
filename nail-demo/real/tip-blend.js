import { alignOrnaments } from "./ornaments.js";
import sharp from "sharp";
import { raw, png, region } from "./transfer.js";

// The same plate can appear in the original, flipped and padded views.
function samePlate(a, b) {
  if (a === b) return true;
  const [x, y, r, t] = a.bounds,
    [u, v, s, z] = b.bounds;
  const overlap =
    Math.max(0, Math.min(r, s) - Math.max(x, u)) *
    Math.max(0, Math.min(t, z) - Math.max(y, v));
  return overlap > 0.6 * Math.min((r - x) * (t - y), (s - u) * (z - v));
}

function span(candidate, f, input, output) {
  const uv = candidate.poly.map(([x, y]) =>
    f.uv((x * input.width) / output.width, (y * input.height) / output.height),
  );
  const across = uv.map(([u]) => u / f.w);
  const along = uv.map(([, v]) => v / f.h);
  return {
    widthRatio: Math.max(...across) - Math.min(...across),
    start: Math.min(...along),
    end: Math.max(...along),
  };
}

function matchPlates(frames, input, output, lengthen, supplement, contours) {
  const { width, height } = input;
  let fragments = 0;
  const chosen = [];
  const extra = [
    ...(supplement?.candidates ?? []),
    ...(supplement?.alternate ?? []),
  ];
  const candidates = [
    ...output.candidates,
    ...(output.alternate || []),
    ...extra,
  ];
  if (candidates.length < 5) return null;
  for (const { f } of frames) {
    const reach = lengthen ? 1.85 : 0.94;
    const nearby = candidates.filter((c) => {
      if (!(c.score >= 0.45) || chosen.some((d) => samePlate(c, d)))
        return false;
      const [l, t, r, b] = c.bounds;
      const [u, v] = f.uv(
        ((l + r) * width) / (2 * output.width),
        ((t + b) * height) / (2 * output.height),
      );
      return (
        Math.abs(u) < 0.72 * f.w && v > -0.54 * f.h && v < (reach - 0.22) * f.h
      );
    });
    const size = ({ bounds: [l, t, r, b] }) =>
      ((r - l) * (b - t) * width * height) /
      (output.width * output.height * f.w * f.h);
    const matches = nearby.filter((c) => {
      // A diagonal extension can have a large axis-aligned bounding box.
      // Use its actual transverse and longitudinal spans in the C path.
      if (contours && c.poly?.length && !extra.includes(c)) {
        const { widthRatio, start, end } = span(c, f, input, output);
        return (
          size(c) > 0.16 &&
          widthRatio >= 0.4 &&
          widthRatio <= 1.9 &&
          start >= -1.45 &&
          start < -0.03 &&
          end > 0.04 &&
          end - start > 0.52 &&
          end < (lengthen ? 4 : 2.2)
        );
      }
      if (!(size(c) > 0.16 && size(c) < 4)) return false;
      if (!extra.includes(c)) return true;
      // A zoomed-out detection must cover the original nail bed, not just
      // a reflection, a piece of jewellery, or the free edge in isolation.
      const { widthRatio, start, end } = span(c, f, input, output);
      return (
        widthRatio >= 0.42 &&
        widthRatio < 1.65 &&
        start >= -1.08 &&
        start < 0 &&
        end > (contours ? 0.04 : -0.15) &&
        end - start >= 0.55
      );
    });
    // One occluded plate is acceptable only with agreement across two views.
    if (!matches.length && !lengthen && fragments === 0 && !contours) {
      const fragment = nearby.find(
        (c) =>
          size(c) >= 0.02 &&
          size(c) <= 0.16 &&
          output.candidates.includes(c) &&
          nearby.some(
            (d) =>
              output.alternate?.includes(d) &&
              d.bounds.every(
                (x, i) =>
                  Math.abs(x - c.bounds[i]) <
                  0.08 *
                    f.w *
                    (i % 2 ? output.height / height : output.width / width),
              ),
          ),
      );
      if (fragment) {
        fragments++;
        matches.push(fragment);
      }
    }
    if (!matches.length) return null;
    const rank = (c) => {
      if (!contours || !lengthen) return c.score;
      const { start, end } = span(c, f, input, output);
      return c.score + 0.23 * Math.min(2, end - start);
    };
    chosen.push(matches.sort((a, b) => rank(b) - rank(a))[0]);
  }
  return chosen;
}

// Allow the generated tip to extend beyond the old free edge. Require a
// distinct nail detection per original finger, even on single-finger changes.
export async function blendTips(
  base,
  input,
  bytes,
  output,
  only,
  lengthen,
  recover,
  style,
  contours = false,
  recoverAngles,
) {
  const { width, height } = input;
  const invalid = () => {
    throw Error("OUTPUT_INVALID");
  };
  if (Math.abs(((width / height) * output.height) / output.width - 1) > 0.18)
    invalid();
  const frames = await Promise.all(
    Object.entries(input.nails).map(async ([id, n]) => ({
      id,
      f: await region(n, input),
    })),
  );
  if (frames.length !== 5) invalid();
  let plates = matchPlates(frames, input, output, lengthen, null, contours);
  if (!plates && (lengthen || contours) && recover) {
    const extra = await recover();
    if (extra.width !== output.width || extra.height !== output.height)
      invalid();
    plates = matchPlates(frames, input, output, lengthen, extra, contours);
    if (!plates && contours && recoverAngles) {
      const rotated = await recoverAngles();
      if (rotated.width !== output.width || rotated.height !== output.height)
        invalid();
      plates = matchPlates(frames, input, output, lengthen, {
        candidates: [...extra.candidates, ...rotated.candidates],
        alternate: [...extra.alternate, ...rotated.alternate],
      }, contours);
    }
  }
  if (!plates) invalid();
  if (contours) {
    const { blendContours } = await import("./contour-fit.js");
    return blendContours({
      base,
      input,
      bytes,
      output,
      frames,
      plates,
      only,
      style,
      lengthen,
    });
  }
  const mask = Buffer.alloc(width * height);
  for (const [index, { id, f }] of frames.entries()) {
    const reach = lengthen ? 1.85 : 0.94;
    // A generated cuticle may sit a little closer to the knuckle. Leave
    // room for the feather outside that edge instead of cutting it in half.
    const inset =
      lengthen && plates[index].poly?.length
        ? Math.min(
            1.16,
            Math.max(
              0.82,
              -span(plates[index], f, input, output).start + (0.24 * f.w) / f.h,
            ),
          )
        : 0.82;
    if (only && only !== id) continue;
    const extent = f.w + (reach + 1) * f.h;
    const [cx, cy] = f.xy(0, 0);
    for (
      let y = Math.max(0, Math.floor(cy - extent));
      y < Math.min(height, cy + extent);
      y++
    )
      for (
        let x = Math.max(0, Math.floor(cx - extent));
        x < Math.min(width, cx + extent);
        x++
      ) {
        const [u, v] = f.uv(x, y);
        const edge = Math.min(
          (lengthen ? 1.16 : 0.91) * f.w - Math.abs(u),
          v + inset * f.h,
          reach * f.h - v,
        );
        if (edge <= 0) continue;
        // Do not borrow another finger's pixels when the tips are close.
        if (frames.some((o) => o.id !== id && o.f.alpha(x, y))) continue;
        const i = y * width + x;
        let weight = Math.min(1, edge / (0.24 * f.w));
        if (lengthen) {
          const side = Math.min(1, (1.16 - Math.abs(u) / f.w) / 0.6);
          weight *= side * side * (3 - 2 * side);
        }
        mask[i] = Math.max(mask[i], Math.round(255 * weight));
      }
  }
  const src = await raw(base);
  let dst = await sharp(bytes)
    .resize(width, height, { fit: "fill" })
    .removeAlpha()
    .toColourspace("srgb")
    .raw()
    .toBuffer();
  if (src.length !== dst.length || src.length !== mask.length * 3) invalid();
  if (!only && style)
    dst = await alignOrnaments(style, input, output, frames, plates, dst);
  for (let i = 0; i < mask.length; i++)
    if (mask[i])
      for (let j = 3 * i; j < 3 * i + 3; j++)
        src[j] = Math.round(src[j] + ((dst[j] - src[j]) * mask[i]) / 255);
  return Promise.all([
    sharp(mask, { raw: { width, height, channels: 1 } })
      .png()
      .toBuffer(),
    png(src, input),
  ]);
}
