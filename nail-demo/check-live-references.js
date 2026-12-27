import { source, digest } from "./real/inputs.js";
import {
  cachedStyle,
  describe,
  skillVersion,
} from "./skills/nail-tryon-v2/scripts/plan.mjs";
import { styles } from "./references.js";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { start } from "./server.js";
import assert from "node:assert/strict";
import sharp from "sharp";
delete process.env.NAIL_PLAN;
const root = await mkdtemp(tmpdir() + "/reference-submit-");
const sent = [];
const adapter = {
  async submit(hand, ref, prompt) {
    sent.push({ hand: digest(hand), ref: digest(ref), prompt });
    if (sent.length === 13) throw Error("DELIVERY_UNKNOWN");
    return "local_" + sent.length;
  },
  // Stop at the transport boundary. Image-return handling is tested by check-loop.
  async inspect() {
    return { status: "failed" };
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
  const h = (await upload(await readFile(source(0)))).hand_asset_id;
  const works = (await call("works")).items;
  const create = async (i, hand = h) =>
    (
      await call(
        "designs",
        { work_id: works[i].work_id, hand_asset_id: hand },
        201,
      )
    ).design_version_id;

  const blank = (
    await upload(
      await sharp({
        create: { width: 400, height: 400, channels: 3, background: "white" },
      })
        .jpeg()
        .toBuffer(),
    )
  ).hand_asset_id;
  await other("assets/" + h + "/locate", {}, 404);
  await call("assets/" + blank + "/locate", {}, 422);
  assert.equal((await call("assets/" + h + "/locate", {})).count, 5);
  assert.equal(works.length, 12);
  assert.equal((await call("try-ons/capabilities")).skill, skillVersion);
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
  assert.equal((await run(await create(0, blank))).reason, "HAND_UNCLEAR");
  assert.equal(sent.length, 0);
  for (const [i, w] of works.entries()) {
    const job = await run(await create(i));
    assert.equal(job.reason, "MODEL_FAILED");
    assert.equal(sent.length, i + 1);
    const { hand, ref, prompt } = sent[i];
    assert.equal(hand, sent[0].hand);
    assert.notEqual(hand, ref);
    assert.equal(
      ref,
      digest(await readFile("../nail-ui/public/" + styles[i].file)),
    );
    const record = cachedStyle(
      await readFile("../nail-ui/public/" + styles[i].file),
      w.name,
    );
    assert.ok(record, w.name);
    for (const text of [w.name, "图1", "图2", record.shape, describe(record)])
      assert.ok(prompt.includes(text), text);
    for (const name of ["拇指", "食指", "中指", "无名指", "小指"])
      assert.ok(prompt.includes(name + "（"));
    assert.doesNotMatch(prompt, /#[0-9a-f]{6}|底色索引|[上下]半部/i);
    console.log("PASS", w.name);
  }
  assert.equal(new Set(sent.map((x) => x.ref)).size, 12);
  assert.equal((await call("try-ons/capabilities")).remaining, 37);
  const attempt = async (status) => {
    const design_version_id = await create(0);
    return call(
      "try-ons",
      {
        design_version_id,
        scenario: "live",
        consent: "aihubmix-seedream-5.5-once",
      },
      status,
    );
  };
  const noTask = await run(await create(1));
  assert.equal(noTask.status, "uncertain");
  assert.equal(noTask.config, "image-live-v1");
  await call("try-ons/" + noTask.job_id + "/refresh", {}, 409);
  await runner.tick();
  await runner.waitOnline();
  assert.equal(sent.length, 13);
  assert.equal((await call("try-ons/capabilities")).remaining, 36);
  console.log(
    "PASS ambiguous submission without provider ID cannot be replayed",
  );
  for (let i = 0; i < 36; i++) await attempt(202);
  assert.equal((await call("try-ons/capabilities")).remaining, 0);
  await attempt(429);
  assert.equal(sent.length, 13);
  console.log("PASS simulated 50 requests, duplicates free, 51 blocked");
  await call("assets/" + h, null, 202);
  await call("assets/" + h + "/locate", {}, 404);
  console.log(
    "PASS 12 distinct reference payloads, consent, invalid photo, isolation, deletion",
  );
} finally {
  await service.stop();
  await rm(root, { recursive: true, force: true });
}
