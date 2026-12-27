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
  const sample = await sharp({
    create: { width: 480, height: 320, channels: 3, background: "#cfa18c" },
  })
    .withMetadata({ orientation: 6 })
    .withExifMerge({
      IFD3: { GPSLatitudeRef: "N", GPSLatitude: "40/1 0/1 0/1" },
    })
    .jpeg()
    .toBuffer();
  assert.ok((await sharp(sample).metadata()).exif);
  const h = (await upload(sample, 201, "h")).hand_asset_id;
  assert.equal((await upload(sample, 201, "h")).hand_asset_id, h);
  const file = "assets/" + h;
  const meta = await sharp(await call(file)).metadata();
  assert.deepEqual(
    [meta.width, meta.height, meta.exif, meta.orientation],
    [320, 480, undefined, undefined],
  );
  await upload(Buffer.from("fake"), 422);
  await upload(Buffer.alloc(8388609), 422);
  const small = await sharp(sample).resize(128).jpeg().toBuffer();
  assert.equal((await upload(small, 422)).error.code, "HAND_UNCLEAR");
  await call(file);
  await other(file, undefined, 404);
  const works = (await call("works")).items;
  const create = async (i) =>
    await call("designs", { work_id: works[i].work_id, hand_asset_id: h }, 201);
  const v = await create(0),
    v1 = v.design_version_id;
  assert.equal((await create(1)).hand_asset_id, h);
  const v2 = (
    await call(
      "designs/" + v1 + "/colors",
      { finger: "L4", color_id: "S07" },
      201,
    )
  ).design_version_id;
  console.log(
    "PASS C1: EXIF orientation 6 -> 320x480, EXIF stripped, spoof/8MiB+/retake rejected, H1 still readable and reused",
  );
  const submit = async (id, scenario = "success", retry_of) =>
    (await call("try-ons", { design_version_id: id, scenario, retry_of }, 202))
      .job_id;
  const job = (id) => call("try-ons/" + id);
  const [j1, duplicate] = await Promise.all([submit(v1), submit(v1)]);
  assert.equal(j1, duplicate);
  await runner.tick();
  const success = await job(j1);
  assert.equal(success.status, "succeeded");
  await call(success.result_url.split("/api/v1/")[1]);
  await other("try-ons/" + j1, undefined, 404);
  const record = await one(db.sql`select * from jobs where id=${j1}`);
  assert.ok(
    record.provider_ref &&
      record.mask_id &&
      record.result_id &&
      record.trace_id,
  );
  assert.equal(
    (
      await one(
        db.sql`select count(*)::int n from jobs where version_id=${v1} and submitted_at is not null`,
      )
    ).n,
    1,
  );
  let prior = j1;
  for (const [mode, reason] of Object.entries({
    retake: "HAND_UNCLEAR",
    failed: "SAMPLE_ERROR",
    uncertain: "DELIVERY_UNKNOWN",
  })) {
    prior = await submit(v1, mode, prior);
    await runner.tick();
    const result = await job(prior);
    assert.equal(result.status, mode === "uncertain" ? "uncertain" : "failed");
    assert.equal(result.reason, reason);
    assert.equal(result.result_url, null);
    assert.equal(await submit(v1), prior);
    await call(file);
  }
  for (const [scenario, reason, status] of [
    ["permission", "PROVIDER_DISABLED", 503],
    ["quota", "QUOTA_EXCEEDED", 429],
  ]) {
    const design_version_id = (await create(0)).design_version_id;
    const retry_of = await submit(design_version_id, scenario);
    await runner.tick();
    assert.equal((await job(retry_of)).reason, reason);
    await call("try-ons", { design_version_id, retry_of }, status);
    assert.equal(await submit(design_version_id), retry_of);
  }
  const before = await one(
    db.sql`select provider_ref from jobs where id=${prior}`,
  );
  assert.equal(await submit(v1, "success", prior), prior);
  await runner.tick();
  assert.deepEqual(
    await one(db.sql`select provider_ref from jobs where id=${prior}`),
    before,
  );
  const late = await submit(v2);
  await db.sql`update jobs set status='running',lease_until=now()-interval '1 second',submitted_at=now() where id=${late}`;
  await runner.tick();
  assert.equal((await job(late)).status, "uncertain");
  console.log(
    "PASS C2: one dispatch, mask/result, failures, quota/permission stop, uncertain no resend, expired sent lease",
  );
  await call(file, null, 202);
  for (const id of [h, record.mask_id, record.result_id])
    await call("assets/" + id, undefined, 404);
  assert.equal((await job(j1)).result_url, null);
  assert.deepEqual((await call("designs/" + v1)).fingers, v.fingers);
  await runner.tick();
  assert.deepEqual(await readdir(service.folder), []);
  console.log(
    "PASS C1: original/mask/result immediately denied, disk empty after sweep, ten-finger record preserved",
  );
  await service.init(true);
} finally {
  await service.stop();
  await rm(root, { recursive: true, force: true });
}
