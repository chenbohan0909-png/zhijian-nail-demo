import { start } from "./server.js";
import { mkdtemp, rm, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { setTimeout as wait } from "node:timers/promises";
import sharp from "sharp";
import assert from "node:assert/strict";
const root = await mkdtemp(tmpdir() + "/c-auto-");
let app = await start(root, 0, () => {});
try {
  const initial = await fetch(app.origin + "/api/v1/demo/bootstrap");
  const headers = {
    cookie: initial.headers.get("set-cookie").split(";")[0],
    "X-CSRF-Token": (await initial.json()).csrf,
  };
  async function call(path, body) {
    const form = body instanceof FormData;
    const r = await fetch(app.origin + "/api/v1/" + path, {
      headers: {
        ...headers,
        origin: app.origin,
        "Idempotency-Key": crypto.randomUUID(),
        ...(form ? {} : { "Content-Type": "application/json" }),
      },
      method: body === null ? "DELETE" : body ? "POST" : "GET",
      body: form ? body : body ? JSON.stringify(body) : undefined,
    });
    assert.ok(r.ok, path);
    return r.json();
  }
  await call("demo/sessions", { role: "customer" });
  const f = new FormData();
  f.append("kind", "hand");
  f.append(
    "file",
    new Blob(
      [
        await sharp({
          create: { width: 300, height: 400, channels: 3, background: "#eee" },
        })
          .png()
          .toBuffer(),
      ],
      { type: "image/png" },
    ),
    "test.png",
  );
  const { hand_asset_id } = await call("assets", f);
  const { design_version_id } = await call("designs", {
    hand_asset_id,
    work_id: (await call("works")).items[0].work_id,
  });
  const { job_id } = await call("try-ons", { design_version_id });
  await app.stop();
  app = await start(root, 0, () => {});
  let job;
  for (let i = 0; i < 30; i++) {
    job = await call("try-ons/" + job_id);
    if (job.status === "succeeded") break;
    await wait(300);
  }
  assert.equal(job.status, "succeeded");
  assert.equal(
    (await call("try-ons?design_version_id=" + design_version_id)).items.length,
    1,
  );
  await call("assets/" + hand_asset_id, null);
  for (let i = 0; i < 25 && (await readdir(app.folder)).length; i++)
    await wait(200);
  assert.deepEqual(await readdir(app.folder), []);
  console.log(
    "PASS C2 automatic worker: restart, one persisted task succeeded, automatic file sweep",
  );
} finally {
  await app.stop();
  await rm(root, { recursive: true, force: true });
}
