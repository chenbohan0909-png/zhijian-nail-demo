import { source, root, digest } from "./inputs.js";
import { geometry, atlas, project, sheet } from "./transfer.js";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import sharp from "sharp";
import { refined, finish } from "./finish.js";
import { opticalGeometry, optical } from "./optical.js";
const v8 = process.argv[2] === "v8";
const v5 = process.argv[2] === "v5";
const dir =
    root +
    (v8
      ? "v8/"
      : v5
        ? "v5/"
        : process.argv[2] === "retest"
          ? "retest/"
          : "first/"),
  g = await (v8 ? opticalGeometry : v5 ? refined : geometry)(),
  plan = JSON.parse(await readFile(root + "plan.json"));
for (const [i, n] of Object.values(plan.hands).entries())
  if (digest(await readFile(source(i))) !== n.digest)
    throw Error("INPUT_CHANGED");
const refs = await atlas(source(4), g.ref);
console.log(Object.entries(refs).map(([k, v]) => [k, v.rgb]));
await mkdir(dir, { mode: 0o700 });
if (v8)
  await writeFile(dir + "geometry.json", JSON.stringify(g), { flag: "wx" });
for (let i = 0; i < 4; i++) {
  const num = "0" + (i + 1),
    h = g["H" + num],
    files = [source(i)];
  for (const style of "YCM") {
    const id = style + num,
      start = performance.now(),
      keys = {};
    const [mask, output] = await (v8 ? optical : v5 ? finish : project)(
      source(i),
      h,
      refs,
      (n) =>
        (keys[n] =
          style === "Y"
            ? "R2"
            : style === "C" || n === "1"
              ? "L2"
              : (i === 1 ? "R" : "L") + n),
    );
    await writeFile(dir + id + ".png", output, { flag: "wx" });
    const seconds = +((performance.now() - start) / 1000).toFixed(3);
    await writeFile(
      dir + id + ".json",
      JSON.stringify({
        id,
        keys,
        seconds,
        shared: h.seconds + (h.refine || 0) + (h.edgeSeconds || 0),
        mask: digest(mask),
        api: 0,
        sha256: digest(output),
      }),
      { flag: "wx" },
    );
    files.push(output);
  }
  await sheet(files, h, dir + "H" + num + ".png");
  const layers = await Promise.all(
    files.map(async (f, j) => ({
      input: await sharp(f).resize(300).png().toBuffer(),
      left: j * 300,
      top: 0,
    })),
  );
  await sharp({
    create: {
      width: 1200,
      height: Math.ceil((h.height * 300) / h.width),
      channels: 3,
      background: "white",
    },
  })
    .composite(layers)
    .jpeg({ quality: 94 })
    .toFile(dir + "all" + num + ".jpg");
}
