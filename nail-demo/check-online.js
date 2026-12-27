import { locate } from "./real/locate.js";
import { sheet, region, raw } from "./real/transfer.js";
import { source, root as evidence, digest } from "./real/inputs.js";
import { readFile } from "node:fs/promises";

import { writeFile, mkdir } from "node:fs/promises";
import { start } from "./server.js";
import { one } from "./db.js";
import { mkdtemp, rm, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";

const root = await mkdtemp(tmpdir() + "/nail-c-");

const archive = evidence + "online/";
await mkdir(archive, { recursive: true, mode: 0o700 });
let calls = 0,
  original;
const adapter = {
  async submit(hand, ref, prompt) {
    original = hand;
    assert.equal(++calls, 1);
    assert.equal(ref, null);
    assert.equal(
      digest(await readFile(source(0))),
      JSON.parse(await readFile(evidence + "plan.json")).hands.H01.digest,
    );
    assert.match(prompt, /柠檬奶霜/);
    assert.equal(
      prompt,
      JSON.parse(await readFile(archive + "request.json")).prompt,
    );
    return (await readFile(archive + "id.txt", "utf8")).trim();
  },
  async inspect(id) {
    const info = JSON.parse(await readFile(archive + "status.json"));
    assert.equal(id, info.id);
    return { ...info, bytes: await readFile(archive + "raw.img") };
  },
};
const service = await start(root, 0, () => {}, {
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

  const id = await create(0);
  const body = { design_version_id: id, scenario: "live" };
  await call("try-ons", body, 422);
  body.consent = "aihubmix-seedream-5.5-once";
  const ticket = await call("try-ons", body, 202);
  assert.equal((await call("try-ons", body, 202)).job_id, ticket.job_id);
  const capabilities = await call("try-ons/capabilities");
  assert.equal(capabilities.live, true);
  await runner.tick();
  await runner.waitOnline();
  const job = await call("try-ons/" + ticket.job_id);
  console.log(job.config, job.status, job.reason);
  assert.equal(job.status, "succeeded");
  assert.equal(calls, 1);
  const path = job.result_url.split("/api/v1/")[1];
  await other(path, undefined, 404);
  const image = await call(path);
  await writeFile(root + "/H01.png", image);
  const originalPath = root + "/input.png";
  await writeFile(originalPath, original);
  const { input } = await locate({ input: originalPath });
  const before = await raw(original),
    after = await raw(image);
  assert.equal(before.length, after.length);
  const allowed = new Uint8Array(input.width * input.height);
  for (const nail of Object.values(input.nails)) {
    const f = await region(nail, input);
    let changed = 0;
    f.each((x, y, m, i) => {
      allowed[i / 3] = 1;
      if (Math.abs(before[i] - after[i]) > 5) changed++;
    });
    assert.ok(changed > 0, "Expected each nail to change");
  }
  for (let i = 0; i < before.length; i++)
    if (!allowed[Math.floor(i / 3)] && before[i] !== after[i])
      assert.fail("Change outside nail at byte " + i);
  console.log("PASS five nails changed, zero changes outside");
  const prior = await readFile(archive + "H01-before.png").catch((e) => {
    if (e.code !== "ENOENT") throw e;
  });
  await sheet(
    [original, prior, image].filter(Boolean),
    input,
    root + "/comparison-v2.png",
  );
  console.log("PASS one dispatch, protected image", image.length);
  await call("assets/" + h, null, 202);
  await call(path, undefined, 404);
  console.log("PASS photo deletion revokes AI result");
} finally {
  await service.stop();
  await rm(root, { recursive: true, force: true });
}
