// Offline regression: only archived bytes are passed to the production compositor.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { fusionInputs, finishFusion } from "./real/charm-fusion.js";
import { renderDetail } from "./real/charm-detail.js";
import { raw } from "./real/transfer.js";

const folder = fileURLToPath(
  new URL("../图像模型横评/工作台融合实测/", import.meta.url),
);
const load = (name) => readFile(folder + "记录/" + name);
const { points, scene, crop } = JSON.parse(await load("layout.json"));
const geo = JSON.parse(await load("hand-geometry.json"));
const bytes = await load("provider.png");
const layers = points.map(({ u, v, size, type, finger, angle }) => ({
  u,
  v,
  size,
  type,
  finger,
  angle: Math.round(angle - scene.frames[finger].a),
}));
const database = { sql: async () => ({ rows: [{ object_key: "底图.png" }] }) };
const p = await fusionInputs(
  database,
  folder,
  {},
  { template_snapshot: { charms: layers, fusion: { from: 0 } } },
  geo,
);
assert.deepEqual(crop, p.crop);
assert.ok((await raw(p.hand)).equals(await raw(await load("guide.png"))));
assert.ok(p.alpha.equals(await load("alpha.gray")));
const { pixels, fits, detail, bounds } = await renderDetail(p, bytes);
assert.equal(fits.length, 4);
assert.ok(fits.every((f) => f && f.corr > 0.88));
const [mask, whole, mode, zoom, kept] = await finishFusion(p, bytes);
assert.equal(mode, "fusion");
assert.equal(kept, 0);
assert.ok((await raw(mask)).equals(await raw(await load("mask.png"))));
assert.ok((await raw(whole)).equals(pixels));
assert.ok(zoom.equals(detail));
const base = await raw(folder + "底图.png");
const prev = await raw(folder + "融合后.png");
const model = await raw(bytes);
const high = await raw(detail);
const { width: mw, height: mh } = await sharp(bytes).metadata();
const nearest = (x, y) =>
  points.reduce(
    (best, c, i) => {
      const d = Math.hypot(x - c.x, y - c.y);
      return d < best.d ? { d, i } : best;
    },
    { d: Infinity },
  ).i;
// Check texture and edge energy separately. Exact equality with the raw
// provider crop used to reward pasting optically sharper objects on the hand.
let count = 0,
  error = 0,
  cross = 0,
  texture = 0,
  source = 0;
let edge = 0,
  sourceEdge = 0;
for (let k = 0; k < p.mask.length; k++) {
  if (p.mask[k]) continue;
  for (let i = 0; i < 3; i++) assert.equal(base[k * 3 + i], pixels[k * 3 + i]);
}
for (let v = 0; v < bounds.height; v++)
  for (let u = 0; u < bounds.width; u++) {
    const x = u + bounds.left,
      y = v + bounds.top;
    const X = crop.left + Math.floor(((x + 0.5) * crop.width) / mw);
    const Y = crop.top + Math.floor(((y + 0.5) * crop.height) / mh);
    const a = p.alpha[Y * scene.width + X];
    if (!a || !u || !v) continue;
    const { dx, dy } = fits[nearest(X + 0.5, Y + 0.5)];
    const k = (v * bounds.width + u) * 3,
      j = ((y + dy) * mw + x + dx) * 3;
    for (let c = 0; c < 3; c++) {
      if (a >= 245) {
        error += Math.abs(high[k + c] - model[j + c]);
        count++;
      }
      for (const vertical of [false, true]) {
        const g = high[k + c] - high[k + c - (vertical ? bounds.width : 1) * 3];
        const ref = model[j + c] - model[j + c - (vertical ? mw : 1) * 3];
        if (a >= 245) {
          cross += g * ref;
          texture += g * g;
          source += ref * ref;
        } else {
          edge += g * g;
          sourceEdge += ref * ref;
        }
      }
    }
  }
const edgeRatio = Math.sqrt(edge / sourceEdge);
const textureCorrelation = cross / Math.sqrt(texture * source);
assert.ok(count > 3000 && error / count < 16);
assert.ok(textureCorrelation > 0.7);
assert.ok(edgeRatio > 0.35 && edgeRatio < 0.95);
function center(arr, i) {
  const a = points[i];
  let sum = 0,
    left = 0,
    top = 0;
  for (let y = Math.floor(a.y - 27); y <= a.y + 27; y++)
    for (let x = Math.floor(a.x - 27); x <= a.x + 27; x++) {
      if (
        Math.hypot(x + 0.5 - a.x, y + 0.5 - a.y) > a.width * 0.62 ||
        nearest(x + 0.5, y + 0.5) !== i
      )
        continue;
      const j = (y * scene.width + x) * 3 + 1;
      const wt = Math.max(0, Math.min(1, (arr[j] - base[j] - 25) / 60));
      sum += wt;
      left += (x + 0.5) * wt;
      top += (y + 0.5) * wt;
    }
  return [left / sum, top / sum];
}
const drift = (arr, i) => {
  const a = center(arr, i),
    b = center(p.pixels, i);
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
};
const shift = points.map((_, i) => drift(pixels, i));
assert.ok(
  shift.every((distance, i) => distance < 0.5 && distance < drift(prev, i)),
);
console.log(
  "PASS registered archived frame, same mask, zero background changes",
  { edgeRatio, textureCorrelation },
  "estimated shifts",
  shift,
);

// Remove all or some cutouts, swap the crop for a flat image, or move the
// entire stack far outside the search radius. None may paste an unrelated patch.
const flat = await sharp({
  create: {
    width: crop.width,
    height: crop.height,
    channels: 3,
    background: "#cf916e",
  },
})
  .png()
  .toBuffer();
const far = await sharp(p.hand)
  .extend({ left: 45, right: 0, top: 45, bottom: 0, background: "#FFFFFF" })
  .png()
  .toBuffer();
for (const image of [
  p.reference,
  flat,
  await sharp(far)
    .extract({ left: 0, top: 0, width: crop.width, height: crop.height })
    .png()
    .toBuffer(),
]) {
  const rejected = await renderDetail(p, image);
  assert.ok(rejected.fits.every((f) => !f));
  assert.ok(!rejected.detail && rejected.pixels.equals(p.pixels));
}
const partial = await sharp(p.hand)
  .composite([
    {
      input: await sharp(p.reference)
        .extract({ left: 0, top: 0, width: 220, height: crop.height })
        .png()
        .toBuffer(),
      left: 0,
      top: 0,
    },
  ])
  .png()
  .toBuffer();
const check = await renderDetail(p, partial);
assert.equal(check.fits[0], null);
assert.ok(check.fits.slice(1).every(Boolean));
for (let i = 0; i < p.owners.length; i++)
  if (p.owners[i] === 1)
    assert.ok(
      check.pixels
        .subarray(3 * i, 3 * i + 3)
        .equals(p.pixels.subarray(3 * i, 3 * i + 3)),
    );
console.log(
  "PASS missing, unrelated, displaced and partial model outputs retain original placement",
);
