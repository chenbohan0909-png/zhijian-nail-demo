import { root, source, digest } from "./inputs.js";
import { raw, sheet } from "./transfer.js";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
const dir = root + "v9/",
  get = async (name) =>
    JSON.parse(await readFile(root + "seedream/" + name + ".json"));
import { compose } from "./compose.js";
await mkdir(dir, { recursive: true, mode: 0o700 });
const { first, second, confidence, h } = await compose(source(0));
const info = {
  input: digest(await raw(source(0))),
  confidence,
};
for (const [name, [mask, result], before] of [
  ["H01", first, source(0)],
  ["L4", second, first[1]],
]) {
  const [x, y, m] = await Promise.all([before, result, mask].map(raw));
  let changed = 0,
    outside = 0;
  for (let i = 0; i < x.length; i += 3)
    if (x[i] !== y[i] || x[i + 1] !== y[i + 1] || x[i + 2] !== y[i + 2]) {
      changed++;
      if (!m[i]) outside++;
    }
  assert.ok(changed > 2000 && outside === 0);
  const run = await get(name);
  assert.equal(run.status, "completed");
  assert.equal(run.hand, digest(await readFile(source(0))));
  info[name] = {
    id: run.id,
    changed,
    outside,
    mask: digest(mask),
    result: digest(result),
  };
  await writeFile(dir + name + "-mask.png", mask);
  await writeFile(dir + name + ".png", result);
}
console.log(info);
await sheet([source(0), first[1], second[1]], h, dir + "compare.png");
await writeFile(dir + "verified.json", JSON.stringify(info, null, 2));
