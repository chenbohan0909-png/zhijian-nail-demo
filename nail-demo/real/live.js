import { readFile, writeFile, mkdir } from "node:fs/promises";
import { submit, inspect, model } from "./provider.js";
import { root, source, digest } from "./inputs.js";
const dir = root + "seedream/";
await mkdir(dir, { recursive: true, mode: 0o700 });
const single = process.argv[2] === "L4",
  name = single ? "L4" : "H01";
const prompt = single
  ? "只编辑照片中左手无名指（画面从左数第二枚，位于小指和中指之间）的现有甲面，涂上玫瑰粉色 #ce8594 细腻猫眼胶。保持原短甲形状和长度，保持其余四指、皮肤、姿势与背景完全不变。"
  : "仅编辑图1左手已有的五枚指甲表面，统一为图2画面左下方食指的纯亮黄亮面，不含棕色或斑点。所有指甲严格沿原甲根、甲缘、原甲长和短甲形状。保持原手的每一处姿势、皮肤、纹理、背景、电脑文字和原构图原色，禁止美白、磨皮或加长指甲。不要加入图2中的手。";
const state = dir + name + ".json";
let run;
try {
  run = JSON.parse(await readFile(state));
} catch (e) {
  if (e.code !== "ENOENT" || process.env.NAIL_F_PAID !== "1") throw e;
  const hand = await readFile(source(0)),
    ref = single ? null : await readFile(source(4));
  const { hands } = JSON.parse(await readFile(root + "plan.json"));
  if (
    digest(hand) !== hands.H01.digest ||
    (ref && digest(ref) !== hands.ref.digest)
  )
    throw Error("INPUT_CHANGED");
  run = {
    model,
    hand: digest(hand),
    reference: ref && digest(ref),
    prompt,
    status: "submitting",
    created: Date.now(),
  };
  await writeFile(state, JSON.stringify(run), { flag: "wx" });
  try {
    run.id = await submit(hand, ref, prompt);
    run.status = "pending";
  } catch (e) {
    run.status = e.message;
    run.http = e.http;
  }
  await writeFile(state, JSON.stringify(run, null, 2));
}
if (!run.id) throw Error(run.status);
console.log("request", run.id, run.status);
for (
  let i = 0;
  i < 75 && ["in_progress", "pending", "queued"].includes(run.status);
  i++
) {
  await new Promise((r) => setTimeout(r, 5500));
  const { bytes, ...data } = await inspect(run.id);
  if (bytes) await writeFile(dir + name + "-output.img", bytes);
  Object.assign(run, data, { elapsed: (Date.now() - run.created) / 1000 });
  await writeFile(state, JSON.stringify(run, null, 2));
}
console.log(run.status, run.elapsed, run.cost);
