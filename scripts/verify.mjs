// End-to-end startup check, using only a public sample and a disposable store.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { client } from "../nail-demo/check-session.js";
import { start } from "../nail-demo/server.js";
import { raw, region } from "../nail-demo/real/transfer.js";
import { detectHand } from "../nail-demo/real/locate.js";
import { frontend } from "../nail-ui/server.mjs";

process.env.NAIL_LIVE_IMAGES = "0";
process.env.NAIL_LIVE_VISION = "0";
process.env.NAIL_FIRST_CHECK = "1";
const dir = await mkdtemp(join(tmpdir(), "nail-check-"));
let service, ui;
try {
  service = await start(dir, 0, () => {}, { references: true, manual: true });
  ui = frontend(service.origin);
  await new Promise((ok, fail) => ui.once("error", fail).listen(0, "127.0.0.1", ok));
  const call = await client({ origin: "http://127.0.0.1:" + ui.address().port });
  const caps = await call("try-ons/capabilities");
  assert.ok(caps.fast && !caps.live);
  const works = (await call("works")).items;
  const work_id = works.find(w => w.name === "蔷薇微光")?.work_id ?? works[0].work_id;
  const form = new FormData();
  form.set("kind", "hand");
  form.set("mode", "live");
  const sample = await readFile(new URL("../nail-ui/public/hand.jpg", import.meta.url));
  form.set("file", new Blob([sample], {type: "image/jpeg"}), "sample.jpg");
  const {hand_asset_id} = await call("assets", form, 201);
  const {rows} = await service.db.sql`SELECT object_key FROM assets WHERE id=${hand_asset_id}`;
  const path = join(service.folder, rows[0].object_key);
  const geometry = await detectHand(path);
  assert.equal((await call("assets/" + hand_asset_id + "/locate", {})).count, 5);
  const {design_version_id} = await call("designs", {work_id, hand_asset_id}, 201);
  const {job_id} = await call("try-ons", {design_version_id, scenario:"fast"}, 202);
  await service.runner.tick();
  const job = await call("try-ons/" + job_id);
  assert.equal(job.status, "succeeded", job.reason || "未生成试戴图");
  assert.equal(job.config, "local-texture-v1");
  const output = await raw(await call(job.result_url.slice("/api/v1/".length)));
  const input = await raw(path);
  assert.equal(output.length, input.length);
  for (const nail of Object.values(geometry.nails)) {
    let different = 0;
    (await region(nail, geometry)).each((x, y, a, i) => {
      if (input[i] !== output[i]) different++;
    });
    assert.ok(different > 10, "有指甲未成功贴合");
  }
  assert.equal((await call("try-ons/capabilities")).remaining, caps.remaining);
  console.log("快速试戴自检通过，5 枚指甲均已贴合，未调用云端。");
} finally {
  if (ui?.listening) await new Promise(ok => ui.close(ok));
  await service?.stop();
  await rm(dir, {recursive: true, force: true});
}
