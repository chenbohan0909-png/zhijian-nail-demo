import { root, source, digest } from "./inputs.js";
import { readFile, writeFile } from "node:fs/promises";
import { locate } from "./locate.js";
const files = Object.fromEntries(
  ["H01", "H02", "H03", "H04", "ref"].map((k, i) => [k, source(i)]),
);
const plan = {
  rules: "02-A",
  release: "F-1",
  timestamp: new Date(),
  method:
    "nail-seg v09 + MediaPipe, reference projection, one run, PNG original size",
  consent:
    "2026-12-25 user: local test and AIHubMix Seedream 5.5 for this round only",
  hands: {},
};
for (const [k, f] of Object.entries(files))
  plan.hands[k] = {
    file: f.split("/").pop(),
    digest: digest(await readFile(f)),
    side: k === "ref" ? "LR" : k === "H02" ? "R" : "L",
    mirrored: false,
  };
await writeFile(root + "plan.json", JSON.stringify(plan, null, 2), {
  flag: "wx",
});
const data = await locate(files);
await writeFile(root + "geometry.json", JSON.stringify(data), { flag: "wx" });
for (const [k, d] of Object.entries(data))
  console.log(k, d.width, d.height, d.seconds, d.error || Object.keys(d.nails));
