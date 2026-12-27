import { detectHand } from "./real/locate.js";
import { raw, region } from "./real/transfer.js";
import { digest } from "./real/inputs.js";
import { styles } from "./references.js";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { start } from "./server.js";
import assert from "node:assert/strict";
import sharp from "sharp";
const root = await mkdtemp(tmpdir() + "/reference-submit-");
import { writeFile } from "node:fs/promises";

const d = "real/evidence/star/";
const variant = process.argv.includes("--variant");
async function sample(file) {
  if (!variant) return readFile(file);
  return sharp(file)
    .resize(940, 940)
    .flop()
    .extend({ top: 100, bottom: 35, left: 12, right: 60, extendWith: "copy" })
    .jpeg({ quality: 95 })
    .toBuffer();
}
const photo = await sample("../nail-ui/public/hand.jpg");
const adapter = {
  async submit(hand, ref, prompt) {
    const expected = JSON.parse(await readFile(d + "request.json"));
    if (variant) {
      assert.notEqual(digest(hand), expected.hand);
      assert.equal(digest(await raw(hand)), digest(await raw(photo)));
    } else assert.equal(digest(hand), expected.hand);
    assert.equal(digest(ref), expected.ref);
    assert.match(prompt, /星夜薄巧/);
    return "cached_star";
  },
  async inspect() {
    return { status: "completed", bytes: await sample(d + "raw.img") };
  },
};
const service = await start(root, 0, () => {}, {
  references: true,
  manual: true,
  delay: 0,
  imageProvider: adapter,
});
const { origin, db, runner } = service;
const base = origin + "/api/v1/";
async function client() {
  const r = await fetch(base + "demo/bootstrap");
  const headers = {
    origin,
    cookie: r.headers.get("set-cookie").split(";")[0],
    "X-CSRF-Token": (await r.json()).csrf,
  };
  async function call(path, body, status = 200, key = crypto.randomUUID()) {
    const form = body instanceof FormData;
    const response = await fetch(base + path, {
      method: body === null ? "DELETE" : body ? "POST" : "GET",
      headers: {
        ...headers,
        "Idempotency-Key": key,
        ...(form ? {} : { "Content-Type": "application/json" }),
      },
      body: form ? body : body ? JSON.stringify(body) : undefined,
    });
    const data = response.headers.get("content-type").includes("json")
      ? await response.json()
      : Buffer.from(await response.arrayBuffer());
    assert.equal(
      response.status,
      status,
      path + " " + JSON.stringify(data.error),
    );
    return data;
  }
  await call("demo/sessions", { role: "customer" });
  return call;
}
try {
  const call = await client(),
    other = await client();
  const upload = (bytes, code = 201, key) => {
    const f = new FormData();
    f.append("kind", "hand");
    f.append("file", new Blob([bytes], { type: "image/jpeg" }), "test.jpg");
    return call("assets", f, code, key);
  };
  const h = (await upload(photo)).hand_asset_id;
  const works = (await call("works")).items;
  const create = async (i, hand = h) =>
    (
      await call(
        "designs",
        { work_id: works[i].work_id, hand_asset_id: hand },
        201,
      )
    ).design_version_id;

  const run = async (id) => {
    const body = { design_version_id: id, scenario: "live" };
    await call("try-ons", body, 422);
    body.consent = "aihubmix-seedream-5.5-once";
    const ticket = await call("try-ons", body, 202);
    assert.equal((await call("try-ons", body, 202)).job_id, ticket.job_id);
    await runner.tick();
    await runner.waitOnline();
    return call("try-ons/" + ticket.job_id);
  };

  const j = await run(await create(4));
  console.log(j.status, j.reason);
  assert.equal(j.status, "succeeded");
  const bytes = await call(j.result_url.split("/api/v1/")[1]);
  const { rows } =
    await db.sql`SELECT m.object_key FROM jobs j JOIN assets m ON m.id=j.mask_id`;
  const mask = await raw(service.folder + "/" + rows[0].object_key);
  const before = await raw(photo),
    after = await raw(bytes);
  assert.equal(before.length, after.length);
  assert.equal(mask.length, after.length);
  let changed = 0;
  for (let i = 0; i < before.length; i++) {
    if (before[i] === after[i]) continue;
    assert.ok(mask[i], "Edited outside nail");
    changed++;
  }
  assert.ok(changed > 0);
  if (!variant) {
    const path = (await db.sql`SELECT object_key FROM assets WHERE id=${h}`)
      .rows[0].object_key;
    const info = await detectHand(service.folder + "/" + path);
    const green = [];
    for (const n of Object.values(info.nails)) {
      const f = await region(n, info),
        samples = [];
      f.each((x, y, m, k) => {
        const [u, v] = f.uv(x, y);
        const radius = Math.hypot(u / f.w, v / f.h);
        if (m > 0.97 && radius > 0.3 && radius < 0.4)
          samples.push(after[k + 1]);
      });
      green.push(samples.sort((a, b) => a - b)[samples.length >> 1]);
    }
    console.log("star base samples", green, j.compositor);
    assert.ok(
      green[1] > 165 && green[3] < 100,
      "Star base colours must match index and ring",
    );
  }
  console.log("PASS offline replay, no changes outside mask", {
    variant,
    changed,
  });
  await writeFile(
    (process.env.NAIL_REPLAY_DIR || d) +
      "/" +
      (variant ? "variant.png" : "result.png"),
    bytes,
  );
} finally {
  await service.stop();
  await rm(root, { recursive: true, force: true });
}
