import assert from "node:assert/strict";
import { styles, palette } from "./references.js";
import { planTryOn } from "./skills/nail-tryon/scripts/plan.mjs";
import { misplaced } from "./real/ornaments.js";
import { fingerPositions, referenceInput } from "./real/style-guide.js";
import { selectComposite, compositor } from "./real/online.js";
import { blendTips } from "./real/tip-blend.js";
import { raw } from "./real/transfer.js";
import { readFile } from "node:fs/promises";
import sharp from "sharp";

for (const style of styles) {
  const s = {
    name: style.name,
    colors: palette.map(([code, material, hex]) => ({ code, material, hex })),
    original: style.fingers,
  };
  const rows = Array.from({ length: 5 }, (_, i) => ({
    finger: "L" + (i + 1),
    color_id: style.fingers["L" + (i + 1)],
    template_snapshot: s,
  }));
  const plan = await referenceInput(rows);
  assert.deepEqual(
    plan.reference,
    await readFile("../nail-ui/public/" + style.file),
  );
  assert.equal(plan.mapping.length, 5);
  assert.equal(
    plan.lengthen,
    ["珍珠花嫁", "初雪渐变", "香槟镜面"].includes(style.name),
  );
  assert.equal(plan.preserve, false);
  assert.doesNotMatch(plan.instruction, /禁止延长甲|缩小整组|在原甲长度内/);
  assert.throws(() => planTryOn(rows.slice(1), style.craft), /HAND_UNCLEAR/);
  s.shape = "原甲";
  assert.equal(planTryOn(rows, style.craft).lengthen, false);
  s.shape = "杏仁";
  for (let i = 0; i < 5; i++) {
    const edit = rows.map((x, j) =>
      j !== i ? x : { ...x, color_id: x.color_id === "S01" ? "S02" : "S01" },
    );
    const amended = planTryOn(edit, style.craft);
    assert.deepEqual(
      amended.mapping.filter((x) => x.changed).map((x) => x.finger),
      [rows[i].finger],
    );
    assert.equal(amended.shape, "杏仁");
  }
}
const width = 250,
  height = 120,
  nails = {};
for (let i = 1; i <= 5; i++) {
  const x = i * 45 - 15;
  nails[i] = {
    axis: [0, -1],
    bounds: [x - 9, 50, x + 9, 80],
    poly: [
      [x - 9, 50],
      [x + 9, 50],
      [x + 9, 80],
      [x - 9, 80],
    ],
  };
}
const solid = (background) =>
  sharp({ create: { width, height, channels: 3, background } })
    .png()
    .toBuffer();
const a = await solid("black"),
  b = await solid("white");
const input = { width, height, nails },
  output = {
    width,
    height,
    candidates: Object.values(nails).map((n) => ({ ...n, score: 0.8 })),
  };
const [, result] = await blendTips(a, input, b, output, "2", true);
const pixels = await raw(result);
const sample = (x, y) => pixels[3 * (width * y + x)];
assert.equal(sample(75, 35), 255);
assert.equal(sample(75, 109), 0);
for (const x of [30, 120, 165, 210]) assert.equal(sample(x, 60), 0);
await assert.rejects(
  blendTips(
    a,
    input,
    b,
    { ...output, candidates: output.candidates.slice(1) },
    null,
    true,
  ),
  /OUTPUT_INVALID/,
);
const broken = { ...output, candidates: output.candidates.slice(1) };
let recoveries = 0;
const rescue = async () => {
  recoveries++;
  return output;
};
await blendTips(a, input, b, output, null, true, rescue);
assert.equal(recoveries, 0);
await blendTips(a, input, b, broken, null, true, rescue);
assert.equal(recoveries, 1);
await assert.rejects(
  blendTips(a, input, b, broken, null, false, rescue),
  /OUTPUT_INVALID/,
);
assert.equal(recoveries, 1);
const tip = {
  bounds: [21, 26, 39, 45],
  poly: [
    [21, 26],
    [39, 26],
    [39, 45],
    [21, 45],
  ],
  score: 0.96,
};
for (const candidate of [
  { ...nails[1], score: 0.44 },
  output.candidates[1],
  tip,
]) {
  await assert.rejects(
    blendTips(a, input, b, broken, null, true, async () => ({
      width,
      height,
      candidates: [candidate],
    })),
    /OUTPUT_INVALID/,
  );
}
const labels = [
  { finger: "L1", label: "拇指" },
  { finger: "L5", label: "小指" },
];
assert.match(fingerPositions(input, labels), /拇指（12，54）、小指（84，54）/);
assert.match(
  fingerPositions({ ...input, nails: { 1: nails[5], 5: nails[1] } }, labels),
  /拇指（84，54）、小指（12，54）/,
);
const plain = { white: 0.6, red: 0, graphite: 0.01, black: 0 };
const silver = { ...plain, graphite: 0.06 };
const reversed = [
  { ...plain, black: 0.08, white: 0.12 },
  { ...plain, black: 0.04 },
  { ...plain, red: 0.22 },
  { ...plain, red: 0.7 },
  plain,
];
assert.deepEqual(misplaced("圣诞礼盒", reversed), [
  [0, 4],
  [1, 3],
]);
assert.deepEqual(misplaced("圣诞礼盒", reversed.toReversed()), []);
assert.deepEqual(misplaced("初雪渐变", [plain, silver, plain, plain, plain]), [
  [1, 3],
]);
assert.deepEqual(
  misplaced("初雪渐变", [plain, silver, plain, silver, plain]),
  [],
);
assert.deepEqual(
  misplaced("初雪渐变", [plain, plain, plain, silver, plain]),
  [],
);
assert.deepEqual(misplaced("珍珠花嫁", reversed), []);
console.log(
  "PASS 12 styles, 60 overrides, single-finger isolation, extension rescue, low score, duplicate and tip-only rejection, mirrored positions, charm guards",
);

// The default contour path needs both the original nail bed and a distinct
// replacement. Enabling it must never force an ambiguous ornament swap.
const cane = { ...plain, black: 0.06, red: 0.15 };
const apple = { ...plain, red: 0.56, white: 0.2 };
const partialOrder = [plain, cane, { ...plain, red: 0.33 }, apple, reversed[0]];
assert.deepEqual(misplaced("圣诞礼盒", partialOrder), []);
assert.deepEqual(misplaced("圣诞礼盒", partialOrder, true), [[1, 3]]);
assert.deepEqual(
  misplaced(
    "圣诞礼盒",
    [plain, apple, partialOrder[2], cane, reversed[0]],
    true,
  ),
  [],
);
assert.deepEqual(
  misplaced(
    "圣诞礼盒",
    [plain, cane, partialOrder[2], cane, reversed[0]],
    true,
  ),
  [],
);
for (const candidate of [
  { ...nails[1], score: 0.44 },
  output.candidates[1],
  tip,
]) {
  const extra = async () => ({ width, height, candidates: [candidate] });
  await assert.rejects(
    blendTips(a, input, b, broken, null, true, extra, "珍珠花嫁", true),
    /OUTPUT_INVALID/,
  );
  await assert.rejects(
    blendTips(a, input, b, broken, null, false, extra, "圣诞礼盒", true),
    /OUTPUT_INVALID/,
  );
}
await assert.rejects(
  blendTips(a, input, b, broken, null, true, null, "珍珠花嫁", true),
  /OUTPUT_INVALID/,
);
const single = await blendTips(
  a,
  input,
  b,
  output,
  "2",
  true,
  null,
  null,
  true,
);
// Single-finger changes now use C too. Check isolation and selection,
// independently of the old mask's exact rectangular pixel extent.
const edited = await raw(single[1]);
assert.equal(edited[3 * (width * 65 + 75)], 255);
for (let y = 0; y < height; y++)
  for (let x = 0; x < width; x++)
    if (x <= 52 || x >= 98)
      assert.equal(edited[3 * (width * y + x)], 0, "non-target change");
const env = process.env.NAIL_COMPOSITE;
delete process.env.NAIL_COMPOSITE;
assert.equal(compositor(), "C");
let fallbacks = 0;
const original = async () => {
  fallbacks++;
  return [1, 2];
};
const unavailable = async () => {
  throw Error("OUTPUT_INVALID");
};
assert.equal(
  (await selectComposite({}, unavailable, original))[2],
  "B-fallback",
);
assert.equal(fallbacks, 1);
await assert.rejects(
  selectComposite({}, unavailable, unavailable),
  /OUTPUT_INVALID/,
);
await assert.rejects(
  selectComposite(
    {},
    async () => {
      throw Error("DELIVERY_UNKNOWN");
    },
    original,
  ),
  /DELIVERY_UNKNOWN/,
);
await assert.rejects(
  selectComposite(
    {},
    async () => {
      throw Object.assign(Error("OUTPUT_INVALID"), { unsafe: true });
    },
    original,
  ),
  /OUTPUT_INVALID/,
);
assert.equal(fallbacks, 1);
assert.equal(
  (await selectComposite({ preserve: true }, unavailable, original))[2],
  "B-lock",
);
process.env.NAIL_COMPOSITE = "original";
assert.equal((await selectComposite({}, unavailable, original))[2], "B");
if (env === undefined) delete process.env.NAIL_COMPOSITE;
else process.env.NAIL_COMPOSITE = env;
console.log(
  "PASS default C + validated B fallback + unsafe rejection + shape lock + rollback",
);
const [protectedMask, adaptive] = await blendTips(
  a,
  input,
  b,
  output,
  null,
  false,
  null,
  null,
  true,
);
for (const photo of [protectedMask, adaptive]) {
  const samples = await raw(photo);
  for (const x of [30, 75, 120, 165, 210]) {
    assert.equal(samples[3 * (width * 65 + x)], 255);
    assert.equal(samples[3 * (width * 112 + x)], 0);
  }
}
console.log(
  "PASS C contour protection, single-finger isolation, invalid rescue rejection and partial swap controls",
);
