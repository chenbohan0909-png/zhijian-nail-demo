// A private, local test database. No image provider or generation endpoint.
import { client } from "./check-session.js";
import { start } from "./server.js";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { digest } from "./real/inputs.js";
import assert from "node:assert/strict";
process.env.NAIL_LIVE_IMAGES = "0";
process.env.NAIL_LIVE_VISION = "0";
const folder = "../阶段二验收/手照/";
const root = await mkdtemp(tmpdir() + "/photo-check-");
const service = await start(root, 0, () => {}, {
  references: true,
  manual: true,
});
try {
  const call = await client(service);
  assert.equal((await call("try-ons/capabilities")).live, false);
  let fails = 0;
  for (const file of (await readdir(folder))
    .filter((f) => /\.(png|jpg)$/.test(f))
    .sort()) {
    const src = await readFile(folder + file);
    const form = new FormData();
    form.append("kind", "hand");
    form.append(
      "file",
      new Blob([src], {
        type: file.endsWith(".png") ? "image/png" : "image/jpeg",
      }),
      file,
    );
    try {
      const asset = (await call("assets", form, 201)).hand_asset_id;
      const result = await call(
        "assets/" + asset + "/locate",
        {},
        file.startsWith("X") ? 422 : 200,
      );
      if (!file.startsWith("X")) assert.equal(result.count, 5);
      else assert.equal(result.error.code, "HAND_UNCLEAR");
      console.log(
        "PASS",
        file,
        result.count || result.error?.code,
        digest(src),
      );
    } catch (e) {
      console.log("FAIL", file, e.message);
      fails++;
    }
  }
  assert.equal(
    (await service.db.sql`SELECT count(*) FROM jobs`).rows[0].count.toString(),
    "0",
  );
  assert.equal(fails, 0);
  console.log("PASS 0 jobs created");
} finally {
  await service.stop();
  await rm(root, { recursive: true, force: true });
}
