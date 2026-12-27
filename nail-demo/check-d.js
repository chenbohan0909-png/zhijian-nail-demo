import { start } from "./server.js";
import { one } from "./db.js";
import { mkdtemp, rm, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
import sharp from "sharp";
const root = await mkdtemp(tmpdir() + "/nail-d-");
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
      method: path.startsWith("slots/")
        ? "PUT"
        : body === null
          ? "DELETE"
          : body
            ? "POST"
            : "GET",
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
  const works = (await call("works")).items;
  const make = async (n, hand_asset_id = h) =>
    (await call("designs", { work_id: works[n].work_id, hand_asset_id }, 201))
      .design_version_id;
  const change = async (version, color_id) =>
    (
      await call(
        "designs/" + version + "/colors",
        { finger: "L4", color_id },
        201,
      )
    ).design_version_id;
  const ready = async (version_id) => {
    const design_version_id = version_id;
    const { job_id } = await call("try-ons", { design_version_id }, 202);
    await runner.tick();
    const { estimate_id } = await call(
      "estimates",
      { design_version_id, removal_state: "none" },
      201,
    );
    return { version_id, job_id, estimate_id };
  };
  const a = await ready(await make(0)),
    b = await ready(await change(a.version_id, "S07"));
  const save = (
    slot,
    data,
    expected_revision = 0,
    confirmed = false,
    status = 200,
  ) => call("slots/" + slot, { ...data, expected_revision, confirmed }, status);
  const compare = () => call("comparison");
  const count = async () =>
    (await one(db.sql`select count(*)::int n from inquiries`)).n;
  await save("A", a);
  await save("B", { ...b, estimate_id: a.estimate_id }, 0, false, 404);
  await save("B", b);
  const original = await compare();
  assert.deepEqual(original.differences, ["L4"]);
  assert.deepEqual(
    original.items.map((x) => x.total_cents),
    [12800, 13800],
  );
  const third = await ready(await make(2));
  await save("A", third, 1, false, 409);
  await save("A", third, 0, true, 409);
  assert.deepEqual((await compare()).items, original.items);
  const foreign = await ready(
    await make(1, (await upload(sample)).hand_asset_id),
  );
  await save("B", foreign, 1, true);
  const pair = await compare();
  assert.ok(!pair.comparable && pair.items.every((x) => !x.result_url));
  const item = ({ version_id, estimate_id }) => ({ version_id, estimate_id });
  const preview = (rows = [a, b], status = 201) =>
    call("inquiry-previews", { items: rows.map(item) }, status);
  await preview([a, foreign], 422);
  await save("B", b, 2, true);
  assert.deepEqual((await other("comparison")).items, []);
  assert.equal(await count(), 0);
  console.log(
    "PASS D1: 128/138, L4 diff, cross-version mismatch, replacement guard, stale revision, different hand, isolation",
  );
  await preview([], 422);
  await preview([a, b, third], 422);
  await preview([a, a], 422);
  await call(
    "inquiry-previews",
    { items: [item(a)], requirements: { budget: 500, contact: "hidden" } },
    422,
  );
  const submit = (p, status = 201) =>
    call("inquiries", { preview_id: p.preview_id, confirmed: true }, status);
  const expired = await preview();
  await db.sql`UPDATE inquiry_previews SET expires_at=now()-interval '2 seconds' WHERE id=${expired.preview_id}`;
  await submit(expired, 409);
  const p = await preview();
  await call("inquiries", { preview_id: p.preview_id, confirmed: false }, 422);
  assert.equal(await count(), 0);
  await db.exec(
    "ALTER TABLE inquiry_items ADD CONSTRAINT fail_second CHECK(position=1)",
  );
  await submit(p, 500);
  assert.equal(await count(), 0);
  assert.equal(
    (await one(db.sql`SELECT count(*)::int n FROM inquiry_items`)).n,
    0,
  );
  assert.equal(
    (
      await one(
        db.sql`SELECT used_at FROM inquiry_previews WHERE id=${p.preview_id}`,
      )
    ).used_at,
    null,
  );
  await db.exec("ALTER TABLE inquiry_items DROP CONSTRAINT fail_second");
  console.log(
    "PASS D2: forced second-item failure rolled back inquiry, items and preview consumption",
  );
  const [first, twice] = await Promise.all([submit(p), submit(p)]);
  assert.equal(first.inquiry_id, twice.inquiry_id);
  assert.equal(await count(), 1);
  const path = "inquiries/" + first.inquiry_id;
  await other(path, undefined, 404);
  await other("demo/sessions", { role: "merchant" });
  const inbox = await other("merchant/inquiries");
  const m = await other("merchant/inquiries/" + first.public_no);
  assert.deepEqual(
    m.items.map(({ item_id, replies, ...view }) => view),
    p.merchant_view,
  );
  assert.doesNotMatch(
    JSON.stringify([inbox, m]),
    /asset|hand_id|result_url|contact|budget|session_id|estimate_id|version_id|job_id|inquiry_id|photo|phone|object_key/,
  );
  await other("designs/" + b.version_id, undefined, 403);
  await other(
    "designs/" + b.version_id + "/colors",
    { finger: "L4", color_id: "S02" },
    403,
  );
  await other("assets/" + h, undefined, 403);
  console.log(
    "PASS D2: invalid item counts, forbidden fields, expiry, edit invalidation, no implicit send, concurrent double confirm -> 1, exact merchant whitelist",
  );
  const reply = (i, data, status = 201) =>
    other("merchant/items/" + first.item_ids[i] + "/replies", data, status);
  const ok = { decision: "can_make", price_cents: 13800, duration_min: 75 };
  const no = {
    decision: "cannot_make",
    reason: "缺少材料",
    recommended_work_id: works[2].work_id,
  };
  const adjust = {
    decision: "adjust",
    suggestion: "改用透棕胶",
    fee_note: "无需加价",
  };
  for (const bad of [
    { ...ok, price_cents: null },
    { ...ok, duration_min: 0 },
    { ...adjust, suggestion: "" },
    { ...adjust, fee_note: "" },
    { ...no, price_cents: 1 },
    { ...no, reason: "" },
  ])
    await reply(0, bad, 422);
  const adjusted = await reply(0, adjust);
  const denied = await reply(0, no);
  const yes = await reply(1, ok);
  assert.equal(denied.revision, 2);
  const select = (reply_id, status = 200) =>
    call(path + "/selection", { reply_id }, status);
  await select(adjusted.reply_id, 422);
  await select(denied.reply_id, 422);
  assert.equal((await call(path)).selected_reply_id, null);
  await select(yes.reply_id);
  assert.equal((await call(path)).selected_reply_id, yes.reply_id);
  assert.equal((await call(path)).items[0].replies.length, 2);
  console.log(
    "PASS D3: three reply types, 6 invalid forms rejected, history and selection guards",
  );
  const stale = await preview();
  const newer = await change(b.version_id, "S01");
  await submit(stale, 409);
  assert.equal((await call("designs/" + newer)).revision, 3);
  console.log("PASS D4: V3 after quoted V2, pre-edit preview rejected");
  assert.equal((await call("designs/" + newer)).replies, undefined);
  const detail = await call(path);
  assert.equal(detail.items[1].version_id, b.version_id);
  assert.equal(detail.items[1].replies[0].price_cents, 13800);
  const keep = (await compare()).items;
  await ready(await make(2, detail.items[0].hand_asset_id));
  assert.deepEqual((await compare()).items, keep);
  await reply(1, { ...ok, price_cents: 14500 });
  await select(yes.reply_id, 422);
  assert.equal((await call(path)).selected_reply_id, null);
  const second = await submit(await preview([a]));
  assert.notEqual(second.inquiry_id, first.inquiry_id);
  assert.equal(await count(), 2);
  const page = await other("merchant/inquiries?limit=1");
  assert.equal(
    (await other("merchant/inquiries?limit=1&cursor=" + page.cursor)).items[0]
      .public_no,
    first.public_no,
  );
  await call("assets/" + h, null, 202);
  assert.equal((await call(path)).items[0].fingers.length, 10);
  assert.equal(
    (await one(db.sql`select to_regclass('orders') as name`)).name,
    null,
  );
  console.log(
    "PASS D4: defer, select, no order, new version independent, recommendation preserves A/B, superseded reply blocked, re-inquiry, deletion retains checklist",
  );
  await service.init(true);
  assert.equal(await count(), 0);
} finally {
  await service.stop();
  await rm(root, { recursive: true, force: true });
}
