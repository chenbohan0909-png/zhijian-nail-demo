// Local-only reference transfer. The cache holds public catalog pixels only.
import { fileURLToPath } from "node:url";
import { styles } from "../references.js";
import { plates } from "./plates.js";
import { atlas } from "./transfer.js";
import { finish } from "./finish.js";
import { detectHand } from "./locate.js";
import { retainCharms } from "./charm-fusion.js";

const cache = new Map();
function contour([degrees, ...points]) {
  const angle = degrees * Math.PI / 180;
  const x = points.filter((_, i) => !(i % 2));
  const y = points.filter((_, i) => i % 2);
  return {
    axis: [Math.sin(angle), -Math.cos(angle)],
    poly: x.map((u, i) => [u, y[i]]),
    bounds: [Math.min(...x), Math.min(...y), Math.max(...x), Math.max(...y)],
  };
}
async function textures(file) {
  if (cache.has(file)) return cache.get(file);
  const { width, height, fingers } = plates[file];
  const path = fileURLToPath(new URL("../../nail-ui/public/" + file, import.meta.url));
  const nails = Object.fromEntries(fingers.map((f, i) => [i + 1, contour(f)]));
  const samples = await atlas(path, { width, height, nails });
  if (cache.size >= 3) cache.delete(cache.keys().next().value);
  cache.set(file, samples);
  return samples;
}

// Work from the same original hand on every edit. Preserve highlights and
// the design contrast around each plate's median rather than tinting skin.
function recolor(source, hex) {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) throw Error("DESIGN_UNSUPPORTED");
  const rgb = [...Buffer.from(hex.slice(1), "hex")];
  const light = ([r, g, b]) => 0.26 * r + 0.62 * g + 0.12 * b;
  const median = light(source.rgb);
  return {
    ...source, rgb,
    get(...args) {
      const delta = light(source.get(...args)) - median;
      const factor = delta / Math.max(48, delta > 0 ? 255 - median : median);
      return rgb.map(c => c + factor * (delta > 0 ? 255 - c : c));
    },
  };
}

export async function renderFast(db, folder, job) {
  const { rows } = await db.sql`SELECT f.finger,f.color_id,d.template_snapshot
    FROM design_fingers f JOIN design_versions d ON d.id=f.version_id
    WHERE f.version_id=${job.version_id} AND f.visible ORDER BY f.finger`;
  const snap = rows[0]?.template_snapshot;
  const style = styles.find(s => s.name === snap?.name);
  if (!plates[style?.file] || rows.length !== 5 ||
      rows.some((r, i) => r.finger !== "L" + (i + 1)))
    throw Error("DESIGN_UNSUPPORTED");
  const path = folder + "/" + job.object_key;
  const [input, samples] = await Promise.all([detectHand(path), textures(style.file)]);
  const refs = { ...samples };
  rows.forEach(({ finger, color_id }, i) => {
    if (color_id !== snap.original[finger]) {
      const color = snap.colors.find(c => c.code === color_id);
      refs[i + 1] = recolor(samples[i + 1], color?.hex);
    }
  });
  const result = await finish(path, input, refs, id => id, true, {
    matchLight: true, detailed: true, shape: snap.shape || "原甲",
  });
  return retainCharms(result, input, rows, null);
}
