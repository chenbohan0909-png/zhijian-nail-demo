import sharp from "sharp";
import { readFile } from "node:fs/promises";
import { one } from "../db.js";
import {
  catalogItem,
  project,
  sceneOf,
  validLayers,
  fingerNames,
} from "../../nail-ui/public/charms.js";
import { raw, png } from "./transfer.js";
import { renderDetail } from "./charm-detail.js";

const fail = () => {
  throw Error("OUTPUT_INVALID");
};
const clamp = (v, l, h) => Math.max(l, Math.min(h, v));
const raster = (width, height, channels) => ({
  raw: { width, height, channels },
});

// Only catalogue assets are read. The client supplies nail-local transforms,
// never a file path, mask or arbitrarily composited image.
async function guide(base, scene, layers) {
  const { width, height } = scene,
    pixels = await raw(base);
  if (pixels.length !== width * height * 3 || !validLayers(layers)) fail();
  const alpha = Buffer.alloc(width * height);
  const owners = Buffer.alloc(alpha.length);
  const sizes = [];
  let l = width,
    t = height,
    r = 0,
    b = 0,
    biggest = 0;
  for (const c of layers) {
    const pos = project(scene, c);
    const edge = Math.max(5, Math.round(pos.width));
    const layer = sizes.push(edge);
    const url = new URL(
      "../../nail-ui/public/" + catalogItem(c.type).file,
      import.meta.url,
    );
    const tile = await sharp(await readFile(url))
      .resize(edge, edge)
      .ensureAlpha()
      .png()
      .toBuffer();
    const { data, info } = await sharp(tile)
      .rotate(pos.angle, { background: "#0000" })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const x0 = Math.round(pos.x - info.width / 2),
      y0 = Math.round(pos.y - info.height / 2);
    if (pos.x < 0 || pos.y < 0 || pos.x >= width || pos.y >= height) fail();
    biggest = Math.max(biggest, edge);
    for (let y = 0; y < info.height; y++)
      for (let x = 0; x < info.width; x++) {
        const u = x + x0,
          v = y + y0,
          src = (y * info.width + x) * 4,
          a = data[src + 3] / 255;
        if (!a || u < 0 || v < 0 || u >= width || v >= height) continue;
        const k = u + v * width;
        l = Math.min(l, u);
        r = Math.max(r, u);
        t = Math.min(t, v);
        b = Math.max(b, v);
        alpha[k] = Math.round(255 * a + alpha[k] * (1 - a));
        if (a >= 0.5) owners[k] = layer;
        for (let j = 0; j < 3; j++)
          pixels[k * 3 + j] = Math.round(
            data[src + j] * a + pixels[k * 3 + j] * (1 - a),
          );
      }
  }
  if (l >= r || t >= b) fail();
  // Leave the original hand outside a small, feathered halo around each cutout.
  const blur = await sharp(alpha, raster(width, height, 1))
    .blur(Math.max(0.65, biggest * 0.075))
    .extractChannel(0)
    .raw()
    .toBuffer();
  const mask = Buffer.alloc(alpha.length),
    shift = Math.max(1, Math.round(biggest * 0.046));
  for (let k = 0; k < alpha.length; k++) {
    const shadow = k >= shift * width ? blur[k - shift * width] : 0;
    const a = alpha[k] / 255;
    mask[k] = Math.max(
      alpha[k],
      Math.min(255, Math.round(Math.max(blur[k], shadow) * 2.4)),
    );
    if (mask[k] < 3) mask[k] = 0;
    if (!mask[k]) continue;
    const dim = 1 - ((0.38 * shadow) / 255) * (1 - a);
    for (let j = 0; j < 3; j++)
      pixels[k * 3 + j] = Math.round(pixels[k * 3 + j] * dim);
  }
  const side =
    Math.max(r - l, b - t) +
    Math.max(6 * biggest, Math.floor(Math.min(width, height) * 0.24));
  const w = Math.min(side, width),
    h = Math.min(side, height);
  const crop = {
    width: w,
    height: h,
    left: clamp(Math.round((l + r - w) / 2), 0, width - w),
    top: clamp(Math.round((t + b - h) / 2), 0, height - h),
  };
  return { pixels, alpha, mask, crop, owners, sizes };
}

export async function fusionInputs(db, folder, job, row, input) {
  const snap = row.template_snapshot;
  const ref =
    await one(db.sql`SELECT a.object_key FROM jobs j JOIN assets a ON j.result_id=a.id
  WHERE j.id=${snap.fusion.job} AND j.version_id=${row.parent_id} AND j.hand_id=${job.hand_id}
  AND j.scenario='live' AND j.status='succeeded' AND a.deleted_at IS NULL AND a.expires_at>now()`);
  if (!ref) throw Error("INVALID_INPUT");
  const base = await readFile(folder + "/" + ref.object_key),
    scene = sceneOf(input);
  const layers = snap.charms.slice(snap.fusion.from);
  const prepared = await guide(base, scene, layers);
  const { pixels, crop } = prepared;
  const extract = (im) => im.extract(crop).png().toBuffer();
  const hand = await extract(
    sharp(pixels, raster(scene.width, scene.height, 3)),
  );
  const reference = await extract(sharp(base));
  const anchors = layers.map((layer, i) => {
    const { x, y, width, angle } = project(scene, layer);
    const pc = (n) => Number((n * 100).toFixed(2)) + "%";
    return (
      i +
      1 +
      "." +
      fingerNames[layer.finger] +
      catalogItem(layer.type).name +
      "，中心距左" +
      pc((x - crop.left) / crop.width) +
      "、距顶" +
      pc((y - crop.top) / crop.height) +
      "，图层宽" +
      pc(width / crop.width) +
      "，顺时针" +
      Math.round(angle) +
      "度"
    );
  });
  const instruction =
    "对图1做美甲饰品局部写实融合。图1是唯一输出构图和位置依据，图2是未贴饰品的同一底图，仅供参照甲面弧度、材质与光源。图1已有" +
    layers.length +
    "件新增饰品，逐件严格保留原款、位置、大小、方向和遮挡顺序（后者在上）：" +
    anchors.join("；") +
    "。只让这些饰品自然贴合甲面，补足接触阴影、胶体折射、环境反光和细微透视。禁止新增、复制、挪动、移除饰品或改动原有彩绘、甲缘、手指、皮肤及背景。保持图1相同画幅和视角，输出单张照片，不作标记。";
  return { ...prepared, hand, reference, instruction, scene };
}

export async function finishFusion(prepared, bytes) {
  const { scene, mask } = prepared;
  const { pixels, detail, fits } = await renderDetail(prepared, bytes);
  return [
    await sharp(mask, raster(scene.width, scene.height, 1))
      .png()
      .toBuffer(),
    await png(pixels, scene),
    "fusion",
    detail,
    fits.filter((fit) => !fit).length,
  ];
}

// When an ordinary colour/shape edit replaces a decorated plate, reapply
// its decorations once. Other fingers are already baked into the parent.
export async function retainCharms(result, input, rows, only) {
  const layers = rows[0].template_snapshot.charms?.filter(
    (c) => !only || c.finger + 1 === Number(only),
  );
  if (!layers?.length) return result;
  const [mask, base, mode] = result,
    scene = sceneOf(input);
  const current = await guide(base, scene, layers);
  const old = await sharp(mask).extractChannel(0).raw().toBuffer();
  for (let i = 0; i < old.length; i++)
    old[i] = Math.max(old[i], current.mask[i]);
  return [
    await sharp(old, raster(input.width, input.height, 1))
      .png()
      .toBuffer(),
    await png(current.pixels, input),
    mode,
  ];
}
