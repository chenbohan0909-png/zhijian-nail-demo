import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { styleNote } from "./real/style-vision.js";
import { referenceInput } from "./real/style-guide.js";
import { palette, styles } from "./references.js";
import { cachedStyle, describe, planTryOn } from "./skills/nail-tryon-v2/scripts/plan.mjs";

const colors = palette.map(([code, material, hex]) => ({ code, material, hex }));
const records = new Set();
assert.equal(styles.length, 12);
delete process.env.NAIL_PLAN;
for (const style of styles) {
  const snapshot = { name: style.name, colors, original: style.fingers };
  const rows = Array.from({ length: 5 }, (_, index) => {
    const finger = "L" + (index + 1);
    return { finger, color_id: style.fingers[finger], template_snapshot: snapshot };
  });
  const plan = await referenceInput(rows);
  const ref = await readFile(new URL("../nail-ui/public/" + style.file, import.meta.url));
  const record = cachedStyle(ref, style.name);
  assert.ok(record && plan.cacheHit, style.name);
  records.add(record);
  assert.ok(plan.instruction.includes(describe(record)));
  assert.ok(plan.instruction.includes(record.shape));
  assert.doesNotMatch(plan.instruction, /[上下]半|左侧|右侧|#[a-f0-9]{6}/i);
  for (const part of ["甲根", "甲面", "甲尖"])
    assert.equal(plan.instruction.split("【" + part + "】").length, 2);

  // Neither a different style under the same name nor an outdated label can hit.
  const replacement = Buffer.concat([ref, Buffer.from("replaced")]);
  assert.equal(cachedStyle(ref, "other"), null);
  const miss = planTryOn(rows, style.craft, replacement);
  assert.equal(miss.cacheHit, false);
  assert.equal(miss.instruction, planTryOn(rows, style.craft, ref, false).instruction);
  process.env.NAIL_PLAN = "v2-auto";
  assert.equal((await referenceInput(rows, "不应采用的在线描述")).instruction, plan.instruction);
  delete process.env.NAIL_PLAN;

  snapshot.shape = "方形";
  for (let n = 0; n < 5; n++) {
    const edited = rows.map((row, i) => i !== n ? row :
      { ...row, color_id: row.color_id === "S01" ? "S02" : "S01" });
    const next = await referenceInput(edited);
    assert.ok(next.instruction.includes("改为方形甲型"));
    assert.ok(!next.instruction.includes(record.shape));
    assert.ok(next.instruction.includes(describe(record)));
    assert.equal(next.instruction.match(/#[a-f0-9]{6}/ig)?.length, 1);
    assert.ok(next.instruction.includes(next.mapping[n].item));
  }
}
assert.equal(records.size, 12);

// Free, deterministic doubles for the optional, separately enabled analysis path.
let calls = 0;
const note = "甲尖有浅粉色碎片与金色亮点。";
const mock = async () => { calls++; return note; };
const unknown = Buffer.from("unreviewed");
assert.deepEqual(await Promise.all([1, 2].map(() => styleNote(unknown, mock))), [note, note]);
assert.equal(calls, 1);
const badRef = Buffer.from("invalid");
for (const bad of [async () => { throw Error("timeout"); }, async () => "无法识别图片中的甲片", async () => null])
  assert.equal(await styleNote(badRef, bad), "");
assert.equal(await styleNote(badRef, mock), note);
console.log("PASS 12 cached D records, 60 single-finger overrides, reference changes, fallback C, concurrent cache");
