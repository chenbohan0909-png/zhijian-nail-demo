import { root } from "./inputs.js";
import { refined as geometry, finish as project } from "./finish.js";
import { atlas } from "./transfer.js";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
const dir = root + "seedream/",
  get = async (name) => JSON.parse(await readFile(dir + name + ".json"));
export async function compose(input) {
  const h = (await geometry()).H01,
    g = (await get("geometry")).H01,
    t = await get("target");
  const target = h.nails[4];
  const candidates = t.candidates.filter(
    (n) =>
      n.score > 0.75 &&
      n.bounds.every(
        (v, i) =>
          Math.abs(
            v * (i % 2 ? h.height / t.height : h.width / t.width) -
              target.bounds[i],
          ) < 12,
      ),
  );
  assert.equal(candidates.length, 1, "HAND_UNCLEAR");
  t.nails = { 4: { ...candidates[0], axis: target.axis } };
  const a = await atlas(dir + "H01-output.img", g),
    b = await atlas(dir + "L4-output.img", t);

  assert.ok(
    Object.values(a).every(({ rgb: [r, g, b] }) => r > g && g > b + 50) &&
      b[4].rgb[2] > b[4].rgb[1] &&
      b[4].rgb[0] > b[4].rgb[1] + 20,
  );
  const first = await project(input, h, a, (n) => n, true, {
      matchLight: true,
      tone: [237, 196, 102],
    }),
    second = await project(
      first[1],
      h,
      b,
      (n) => (n === "4" ? n : null),
      true,
      { matchLight: true },
    );
  return { first, second, confidence: candidates[0].score, h };
}
