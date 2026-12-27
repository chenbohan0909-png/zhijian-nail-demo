// Developer integration check. Runs only against a disposable database.
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { open } from "./db.js";
import { start } from "./server.js";
import assert from "node:assert/strict";
const root = await mkdtemp(tmpdir() + "/nail-b1-");
let service;
try {
  const legacy = await open(root);
  try {
    await legacy.db.exec(
      await readFile(new URL("001.sql", import.meta.url), "utf8"),
    );
    await legacy.db.exec(
      "CREATE TABLE migrations(version int primary key); INSERT INTO migrations VALUES(1)",
    );
  } finally {
    await legacy.close();
  }
  service = await start(root, 0, () => {});
  const { origin } = service;
  const headers = { origin, "Content-Type": "application/json" };
  async function request(
    path,
    body,
    expected = 200,
    key = crypto.randomUUID(),
  ) {
    const response = await fetch(origin + "/api/v1/" + path, {
      headers: { ...headers, "Idempotency-Key": key },
      method: body ? "POST" : "GET",
      body: JSON.stringify(body),
    });
    if (response.headers.has("set-cookie"))
      headers.cookie = response.headers.get("set-cookie").split(";")[0];
    const result = await response.json();
    if (
      response.status !==
      (expected === 200 && body && path !== "demo/sessions" ? 201 : expected)
    )
      throw Error(path + " " + JSON.stringify(result.error));
    console.log(response.status, path.replace(/[0-9a-f-]{36}/g, ":id"));
    return result;
  }
  headers["X-CSRF-Token"] = (await request("demo/bootstrap")).csrf;
  await request("demo/sessions", { role: "customer" });
  const [work] = (await request("works")).items;
  const first = await request("designs", {
    work_id: work.work_id,
    hand_asset_id: "H1",
  });
  const second = await request(
    "designs/" + first.design_version_id + "/colors",
    { finger: "L4", color_id: "S07" },
  );
  const path = "designs/" + first.design_version_id;
  const positions = [
    "L1",
    "L2",
    "L3",
    "L4",
    "L5",
    "R1",
    "R2",
    "R3",
    "R4",
    "R5",
  ];
  for (const version of [first, second]) {
    assert.deepEqual(
      version.fingers.map((f) => f.finger),
      positions,
    );
    assert.ok(
      version.fingers
        .slice(5)
        .every((f) => !f.visible && f.source === "template"),
    );
  }
  assert.equal(second.parent_id, first.design_version_id);
  assert.equal(second.fingers[3].color_id, "S07");
  assert.equal(first.fingers[3].color_id, "S01");
  assert.deepEqual(
    second.fingers.filter((f) => f.finger !== "L4"),
    first.fingers.filter((f) => f.finger !== "L4"),
  );
  assert.deepEqual((await request(path)).fingers, first.fingers);
  for (const [finger, color_id, code] of [
    ["L4", "S99", "INVALID_COLOR"],
    ["R4", "S07", "INVALID_FINGER"],
    ["L6", "S07", "INVALID_FINGER"],
    ["L4", "S01", "COLOR_UNCHANGED"],
  ]) {
    assert.equal(
      (await request(path + "/colors", { finger, color_id }, 422)).error.code,
      code,
    );
  }
  assert.equal((await request("designs")).items.length, 2);
  await request("demo/sessions", { role: "merchant" });
  await request(path, undefined, 403);
  await request("demo/sessions", { role: "customer" });
  console.log(
    "PASS B1: ten positions, L4 only, source, immutable V1, validation, role",
  );

  const quote = (v, removal_state, key) =>
    request(
      "estimates",
      { design_version_id: v.design_version_id, removal_state },
      201,
      key,
    );
  assert.equal((await quote(first, "unknown")).known_cents, 12800);
  const unknown = await quote(second, "unknown", "replay");
  assert.equal(unknown.known_cents, 13800);
  assert.equal(unknown.total_cents, null);
  assert.deepEqual(unknown.pending, ["removal"]);
  assert.deepEqual(
    unknown.lines.map((l) => l.cents),
    [12800, 1000],
  );
  assert.equal(
    (await quote(second, "unknown", "replay")).estimate_id,
    unknown.estimate_id,
  );
  await request(
    "estimates",
    { design_version_id: second.design_version_id, removal_state: "none" },
    409,
    "replay",
  );
  assert.equal((await quote(second, "none")).total_cents, 13800);
  assert.equal((await quote(second, "required")).total_cents, 15800);
  const bundle = await request("designs", {
    work_id: (await request("works")).items[1].work_id,
    hand_asset_id: "H1",
  });
  const changed = await request(
    "designs/" + bundle.design_version_id + "/colors",
    { finger: "L4", color_id: "S07" },
  );
  const covered = await quote(changed, "required");
  assert.deepEqual(
    covered.lines.map((l) => l.cents),
    [14800, 0, 0],
  );
  console.log(
    "PASS B2: 12800 + 1000 = 13800, null / 13800 / 15800, bundle 14800, replay",
  );
  await service.db
    .sql`INSERT INTO price_rules SELECT work_id,2,18800,duration_min,delta_json,removal_json FROM price_rules WHERE work_id=${work.work_id}`;
  const fresh = await request("designs", {
    work_id: work.work_id,
    hand_asset_id: "H1",
  });
  assert.equal((await quote(fresh, "none")).total_cents, 18800);
  const history = (await request("designs/" + second.design_version_id))
    .estimates;
  assert.equal(history.length, 3);
  const { trace_id, ...snapshot } = unknown;
  assert.deepEqual(history.at(-1), snapshot);
  assert.equal((await quote(first, "none")).total_cents, 12800);
  console.log("PASS B3: rule 2 new 18800, rule 1 retained 12800, E2 unchanged");
  await service.init(true);
} finally {
  if (service) await service.stop();
  await rm(root, { recursive: true, force: true });
}
