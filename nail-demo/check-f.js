import { source, root as evidence, digest } from "./real/inputs.js";
import { readFile } from "node:fs/promises";
import { start } from "./server.js";
import { one } from "./db.js";
import { mkdtemp, rm, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
import sharp from "sharp";
const root = await mkdtemp(tmpdir() + "/nail-c-");
const service = await start(root, 0, () => {}, { manual: true, delay: 0 });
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
  const run = async (id, key) => {
    const j = (
      await call(
        "try-ons",
        { design_version_id: id, scenario: "verified" },
        202,
      )
    ).job_id;
    await runner.tick();
    const data = await call("try-ons/" + j);
    console.log(data.status, data.reason, data.config);
    if (key === "HAND_UNCLEAR" || key === "DESIGN_UNSUPPORTED") {
      assert.equal(data.reason, key);
      assert.ok(!data.result_url);
      return;
    }
    assert.equal(data.status, "succeeded");
    assert.equal(data.hand_asset_id, h);
    const path = data.result_url.split("/api/v1/")[1];
    await other(path, undefined, 404);
    const file = await call(path);
    if (key)
      assert.equal(
        digest(file),
        digest(await readFile(evidence + "v9/" + key + ".png")),
      );
    else
      assert.equal(
        digest(file),
        digest(await readFile(evidence + "v4/C01.png")),
      );
  };
  const first = await create(0);
  await run(first, "H01");
  await run(
    (
      await call(
        "designs/" + first + "/colors",
        { finger: "L4", color_id: "S07" },
        201,
      )
    ).design_version_id,
    "L4",
  );
  await run(await create(1));
  await run(await create(2), "DESIGN_UNSUPPORTED");
  await run(
    await create(0, (await upload(await readFile(source(1)))).hand_asset_id),
    "HAND_UNCLEAR",
  );
} finally {
  await service.stop();
  await rm(root, { recursive: true, force: true });
}
