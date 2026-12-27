import { root } from "./inputs.js";
import { locate } from "./locate.js";
import { readFile, writeFile } from "node:fs/promises";
const dir = root + "seedream/";
for (const [name, detect] of [
  [
    "geometry",
    () => locate({ H01: dir + "H01-output.img", L4: dir + "L4-output.img" }),
  ],
  ["target", () => locate(dir + "L4-output.img", true)],
]) {
  const file = dir + name + ".json";
  try {
    JSON.parse(await readFile(file));
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
    await writeFile(file, JSON.stringify(await detect()), { flag: "wx" });
  }
}
await import("./lock.js");
