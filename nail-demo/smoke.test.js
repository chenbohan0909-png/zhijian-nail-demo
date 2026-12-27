import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { chromium } from "playwright-core";
import { start } from "./server.js";
import { demo, one } from "./db.js";
import examples from "./examples.json" with { type: "json" };

const root = await mkdtemp(tmpdir() + "/nails-");
const logs = [];
const service = await start(root, 0, (line) => logs.push(line));
const { db, origin, init, worker, put, folder } = service;
const base = origin + "/api/v1/";
const get = (path, headers = {}) => fetch(base + path, { headers });
async function client() {
  const response = await get("demo/bootstrap");
  const cookie = response.headers.get("set-cookie");
  for (const flag of ["Secure", "HttpOnly", "SameSite=Strict"])
    assert.ok(cookie.includes(flag));
  const { csrf } = await response.json();
  const headers = {
    cookie: cookie.split(";")[0],
    origin,
    "x-csrf-token": csrf,
    "content-type": "application/json",
  };
  const post = (
    role,
    key = crypto.randomUUID(),
    path = "demo/sessions",
    extra = {},
  ) =>
    fetch(base + path, {
      method: "POST",
      headers: { ...headers, "idempotency-key": key, ...extra },
      body: JSON.stringify({ role }),
    });
  return { headers, post, read: (path) => get(path, headers) };
}
const user = await client();
const { post, read } = user;
const count = async () =>
  one(
    db.sql`select (select count(*)::int from stores) stores,(select count(*)::int from works) works`,
  );
test.after(async () => {
  await service.stop();
  await rm(root, { recursive: true });
});
test("A1 empty boot, repeat migration and worker", async () => {
  await init();
  assert.deepEqual(await count(), { stores: 1, works: 3 });
  await db.sql`insert into jobs(store_id,kind) values(${demo},'probe')`;
  assert.equal((await worker()).status, "succeeded");
  assert.equal(await worker(), undefined);
});
test("A3 session, origin and CSRF", async () => {
  assert.equal((await get("works")).status, 401);
  for (const extra of [
    { origin: "https://example.org" },
    { "x-csrf-token": "" },
  ])
    assert.equal(
      (await post("customer", "test", undefined, extra)).status,
      403,
    );
});
test("A3 concurrent replay and conflict", async () => {
  const [a, b] = await Promise.all(
    [1, 2].map(async () => (await post("customer", "secret-key")).json()),
  );
  assert.equal(a.role, "customer");
  assert.notEqual(a.trace_id, b.trace_id);
  assert.deepEqual({ ...a, trace_id: b.trace_id }, b);
  assert.equal((await one(db.sql`select count(*)::int n from requests`)).n, 1);
  const r = await post("merchant", "secret-key");
  assert.equal(r.status, 409);
  assert.deepEqual((await r.json()).error, examples.error.error);
});
test("A2 store isolation, pagination, catalog and prices", async () => {
  const other = await one(
    db.sql`insert into stores(name) values('隔离店') returning id`,
  );
  const w = await one(
    db.sql`insert into works(store_id,name,position,template_json) values(${other.id},'隐藏',1,'{}') returning id`,
  );
  await db.sql`insert into price_rules values(${w.id},1,999,1,'{}')`;
  const data = await (await read("works?store_id=" + other.id)).json();
  assert.deepEqual(
    data.items.map((i) => i.base_cents),
    [12800, 14800, 16800],
  );
  assert.ok(data.items[2].recommended);
  for (const item of data.items) {
    assert.equal(Object.keys(item.fingers).length, 10);
    assert.ok(
      item.cover.startsWith("data:image/svg+xml") &&
        item.duration_min &&
        item.colors.every((c) => c.material),
    );
  }
  assert.equal(
    data.items[0].colors.find((c) => c.color_id === "S07").delta_cents,
    1000,
  );
  assert.equal((await read("works?cursor=" + w.id)).status, 404);
  const page = await (await read("works?limit=1")).json();
  assert.equal(
    (await (await read("works?cursor=" + page.cursor)).json()).items.length,
    2,
  );
});
test("A2 real private file, independent visitor, role change and restore", async () => {
  const s = await one(db.sql`select id from sessions where role='customer'`);
  const asset = await put(s.id, Buffer.from("photo-canary"));
  const path = "assets/" + asset.id;
  assert.equal(await (await read(path)).text(), "photo-canary");
  const other = await client();
  await other.post("customer", "secret-key");
  assert.equal((await other.read(path)).status, 404);
  assert.equal(
    (await post("customer", "k", "merchant/items/123/replies")).status,
    403,
  );
  await post("merchant");
  assert.equal((await read(path)).status, 403);
  await post("customer");
  assert.equal((await read(path)).status, 200);
});
test("A2 Chrome: fresh GET on each switch", async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(4000);
    const roles = [];
    page.on("response", async (r) => {
      if (r.url() === base + "works") roles.push((await r.json()).role);
    });
    await page.goto(origin);
    for (const [step, role] of ["customer", "merchant", "customer"].entries()) {
      if (step > 0) await page.click("#" + role);
      await page.waitForSelector("#" + role + "[aria-pressed=true]");
      await page.waitForSelector("article:nth-child(3)");
      assert.equal(await page.locator("article").count(), 3);
    }
    assert.deepEqual(roles, ["customer", "merchant", "customer"]);
    if (process.env.CAPTURE) await page.screenshot({ path: "catalog.png" });
  } finally {
    await browser.close();
  }
});
test("A3 sanitized trace and future contract fixtures", async () => {
  const r = await fetch(base + "works?secret=secret-key", {
    headers: { ...user.headers, authorization: "Bearer secret-key" },
  });
  const trace = (await r.json()).trace_id;
  assert.ok(logs.some((l) => JSON.parse(l).trace_id === trace));
  for (const line of logs)
    assert.deepEqual(Object.keys(JSON.parse(line)), [
      "trace_id",
      "method",
      "route",
      "status",
    ]);
  for (const value of [
    "photo-canary",
    "secret-key",
    ...Object.values(user.headers).slice(0, 1),
    user.headers["x-csrf-token"],
  ])
    assert.ok(!logs.join("").includes(value));
  assert.equal(
    examples.estimate.lines.reduce((n, l) => n + l.cents, 0),
    examples.estimate.known_cents,
  );
  assert.equal(examples.estimate.total_cents, null);
  assert.ok(examples.accepted.status_url.endsWith(examples.accepted.job_id));
});
test("A1 demo reset retains second store, clears sessions and objects", async () => {
  assert.equal((await stat(folder)).mode & 0o777, 0o700);
  await init(true);
  assert.deepEqual(await count(), { stores: 2, works: 4 });
  assert.equal(
    (await one(db.sql`select name from works where store_id<>${demo}`)).name,
    "隐藏",
  );
  assert.equal((await read("works")).status, 401);
  assert.equal((await one(db.sql`select count(*)::int n from assets`)).n, 0);
  assert.deepEqual(
    await (await import("node:fs/promises")).readdir(folder),
    [],
  );
});
