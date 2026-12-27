import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { client } from "./check-session.js";
import { start } from "./server.js";
import sharp from "sharp";
import { raw } from "./real/transfer.js";
import { project } from "../nail-ui/public/charms.js";
process.env.NAIL_LIVE_IMAGES = "0";
process.env.NAIL_LIVE_VISION = "0";
process.env.NAIL_PLAN = "v2-cached";
const folder = "../图像模型横评/新版D新手照实测/";
const dir = await mkdtemp(tmpdir() + "/fusion-");
let sent = 0,
  guide,
  clean,
  prompt;
const provider = {
  async submit(hand, ref, p) {
    sent++;
    if (sent === 2) {
      guide = hand;
      clean = ref;
      prompt = p;
    }
    return "offline_" + sent;
  },
  async inspect(id) {
    return {
      status: "completed",
      bytes:
        id === "offline_2"
          ? await sharp(guide).modulate({ brightness: 0.94 }).png().toBuffer()
          : await readFile(folder + "2-raw.png"),
    };
  },
};
const service = await start(dir, 0, () => {}, {
  references: true,
  manual: true,
  delay: 0,
  imageProvider: provider,
});
const { db, runner } = service;
try {
  const req = await client(service),
    other = await client(service);
  let f = new FormData();
  f.append("kind", "hand");
  f.append(
    "file",
    new Blob([await readFile(folder + "hand.jpg")], { type: "image/jpeg" }),
    "hand.jpg",
  );
  let h = (await req("assets", f, 201)).hand_asset_id;
  const { scene } = await req("assets/" + h + "/locate", { placement: true });
  assert.equal(scene.frames.length, 5);
  const work = (await req("works")).items.find((w) => w.name === "蔷薇微光");
  const v = await req(
    "designs",
    { hand_asset_id: h, work_id: work.work_id },
    201,
  );
  async function run(v) {
    const body = {
      design_version_id: v.design_version_id,
      scenario: "live",
      consent: "aihubmix-seedream-5.5-once",
    };
    const t = await req("try-ons", body, 202);
    assert.equal((await req("try-ons", body, 202)).job_id, t.job_id);
    await runner.tick();
    await runner.waitOnline();
    const j = await req("try-ons/" + t.job_id);
    assert.equal(j.status, "succeeded", j.reason);
    const result = await req(j.result_url.split("/api/v1/")[1]);
    const mask = await raw(
      service.folder +
        "/" +
        (
          await db.sql`SELECT a.object_key FROM jobs j JOIN assets a ON a.id=j.mask_id WHERE j.id=${t.job_id}`
        ).rows[0].object_key,
    );
    return { result, mask, j };
  }
  const before = await run(v);
  const url = "designs/" + v.design_version_id + "/charms";
  const charms = [
    { finger: 3, type: "pearl", u: 0.05, v: -0.22, angle: 0, size: 0.32 },
    { finger: 3, type: "A02-3", u: -0.03, v: 0.18, angle: 22, size: 0.7 },
    { finger: 1, type: "A03-1", u: 0.12, v: -0.18, angle: -35, size: 0.52 },
  ];
  await other(url, { charms }, 404);
  for (const invalid of [
    [],
    [...Array(13).fill(charms[0])],
    ...[
      { finger: 9 },
      { u: 1 },
      { size: -1 },
      { angle: 361 },
      { type: "../bad" },
      { url: "x" },
    ].map((change) => [{ ...charms[0], ...change }]),
  ])
    await req(url, { charms: invalid }, 422);
  const key = crypto.randomUUID(),
    edited = await req(url, { charms }, 201, key);
  assert.equal(
    (await req(url, { charms }, 201, key)).design_version_id,
    edited.design_version_id,
  );
  assert.deepEqual(edited.template_snapshot.charms, charms);
  await req(
    "try-ons",
    { design_version_id: edited.design_version_id, scenario: "success" },
    422,
  );
  await req(
    "try-ons",
    { design_version_id: edited.design_version_id, scenario: "live" },
    422,
  );
  assert.equal(sent, 1);
  for (const removal_state of ["unknown", "none", "required"]) {
    const bill = await req("estimates", { design_version_id: edited.design_version_id, removal_state }, 201);
    assert.equal(bill.total_cents, null);
    assert.deepEqual(bill.pending, removal_state === "unknown" ? ["removal", "charms"] : ["charms"]);
    assert.equal(bill.known_cents, bill.lines.reduce((sum, line) => sum + line.cents, 0));
  }
  console.log("PASS unpriced charms remain pending across all removal states");
  const fused = await run(edited);
  assert.equal(sent, 2);
  assert.equal(fused.j.compositor, "fusion");
  assert.ok(!before.j.detail_url);
  const detailPath = fused.j.detail_url.split("/api/v1/")[1];
  assert.equal((await sharp(await req(detailPath)).metadata()).format, "png");
  await other(detailPath, undefined, 404);
  assert.equal((await req("try-ons/capabilities")).remaining, 48);
  assert.match(prompt, /珠光蝴蝶结/);
  assert.match(prompt, /白珍珠/);
  assert.match(prompt, /食指银星/);
  assert.notDeepEqual(guide, clean);
  const a = await raw(before.result),
    b = await raw(fused.result);
  let changed = 0;
  for (let k = 0; k < b.length; k++)
    if (a[k] !== b[k]) {
      changed++;
      assert.ok(fused.mask[k]);
    }
  assert.ok(changed > 20 && changed < b.length * 0.04);
  for (let c of charms) {
    const { x, y, width } = project(scene, c);
    let matched = 0;
    for (let u = -width * 0.4; u < width * 0.4; u++)
      for (let v = -width * 0.4; v < width * 0.4; v++) {
        const k = (Math.round(y + v) * scene.width + Math.round(x + u)) * 3;
        if (a[k] !== b[k]) matched++;
      }
    assert.ok(matched > 0);
  }
  assert.deepEqual(
    await req(before.j.result_url.split("/api/v1/")[1]),
    before.result,
  );
  console.log(
    "PASS 3 layers, 2 nails, same parent, mask-limited model output, single submission, validation, consent, idempotency, no cross-session access",
    changed,
  );
  if (process.env.FUSION_TEST_DIR)
    for (const [name, bytes] of Object.entries({
      guide,
      clean,
      after: fused.result,
    }))
      await writeFile(process.env.FUSION_TEST_DIR + "/" + name + ".png", bytes);
  const recolor = await req(
    "designs/" + edited.design_version_id + "/colors",
    { finger: "L4", color_id: "S01" },
    201,
  );
  assert.ok(!recolor.template_snapshot.fusion);
  assert.deepEqual(recolor.template_snapshot.charms, charms);
  const again = await run(recolor);
  assert.equal(again.j.compositor, "C");
  assert.ok(!again.j.detail_url);
  await req("assets/" + h, null, 202);
  await req(detailPath, undefined, 404);
  assert.equal((await req("try-ons/" + fused.j.job_id)).detail_url, null);
  console.log(
    "PASS normal edits retain layers, resume C with no extra fusion dispatch",
  );
} finally {
  await service.stop();
  await rm(dir, { recursive: true, force: true });
}
