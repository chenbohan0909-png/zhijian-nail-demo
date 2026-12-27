import { compose } from "./compose.js";
import { readFile } from "node:fs/promises";
import { digest, root, source } from "./inputs.js";
import { refined as geometry, finish as project } from "./finish.js";
import { atlas, raw, region, png } from "./transfer.js";
export async function render(t, folder, job) {
  const dir = root + "v9/";
  const info = JSON.parse(await readFile(dir + "verified.json"));
  const hand = await readFile(folder + "/" + job.object_key);
  if (digest(await raw(hand)) !== info.input) throw Error("HAND_UNCLEAR");
  const { rows } =
    await t.sql`SELECT finger,color_id,d.template_snapshot FROM design_fingers f JOIN design_versions d ON d.id=f.version_id WHERE f.version_id=${job.version_id} AND visible ORDER BY finger`;
  const colors = rows.map((r) => r.color_id).join();
  if (rows.map((r) => r.finger).join() !== "L1,L2,L3,L4,L5")
    throw Error("HAND_UNCLEAR");
  const g = await geometry();
  if (rows[0].template_snapshot.colors.length > 3) {
    const refs = {};
    const cached = new Map();
    for (const { finger, color_id, template_snapshot } of rows) {
      const hex = template_snapshot.colors.find((c) => c.code === color_id).hex;
      const rgb = hex
        .slice(1)
        .match(/../g)
        .map((x) => parseInt(x, 16));
      refs[finger[1]] = { rgb, w: 1, h: 1, get: () => rgb };
    }
    const shape = rows[0].template_snapshot.shape || "原甲";
    const [mask, base] = await project(hand, g.H01, refs, (k) => k, true, {
      matchLight: true,
      shape,
    });
    const pixels = await raw(base);
    // Reuse model pixels only for the exact shade and finger actually tested.
    for (const { finger, color_id } of rows) {
      const name =
        color_id === "S01"
          ? "H01"
          : finger === "L4" && color_id === "S07"
            ? "L4"
            : null;
      if (!name || shape !== "原甲") continue;
      if (!cached.has(name)) {
        const bytes = await readFile(dir + name + ".png");
        if (digest(bytes) !== info[name].result) throw Error("OUTPUT_INVALID");
        cached.set(name, await raw(bytes));
      }
      const layer = cached.get(name);
      const nail = await region(g.H01.nails[finger[1]], g.H01);
      nail.each((x, y, m, i) => layer.copy(pixels, i, i, i + 3));
    }
    return [
      mask,
      await png(pixels, g.H01),
      cached.size ? "seedream-mix-v9" : "local-reference-v1",
    ];
  }
  if (colors === "S02,S02,S02,S02,S02") {
    const ref = await readFile(source(4));
    if (
      digest(ref) !==
      JSON.parse(await readFile(root + "plan.json")).hands.ref.digest
    )
      throw Error("INPUT_CHANGED");
    return [
      ...(await project(hand, g.H01, await atlas(ref, g.ref), () => "L2")),
      "local-brown-v4",
    ];
  }
  const name =
    colors === "S01,S01,S01,S01,S01"
      ? "H01"
      : colors === "S01,S01,S01,S07,S01"
        ? "L4"
        : null;
  if (!name) throw Error("DESIGN_UNSUPPORTED");
  const { id, mask, result } = info[name];
  const { first, second } = await compose(hand);
  const files = name === "H01" ? first : second;
  if (digest(files[0]) !== mask || digest(files[1]) !== result)
    throw Error("OUTPUT_INVALID");
  return [...files, "seedream-5.5-locked-v9/" + id];
}
