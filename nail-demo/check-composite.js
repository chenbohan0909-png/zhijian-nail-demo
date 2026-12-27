// No paid provider. Only the four matching original fixtures test visual replay.
// All remaining responses stand in for the model, to test handling and isolation.
import { client } from "./check-session.js";
import { styles } from "./references.js";
import { raw, region } from "./real/transfer.js";
import { detectHand } from "./real/locate.js";
import { digest } from "./real/inputs.js";
import { start } from "./server.js";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
delete process.env.NAIL_COMPOSITE;
process.env.NAIL_PLAN = "v2-cached";
process.env.NAIL_LIVE_VISION = "0";
process.env.NAIL_LIVE_IMAGES = "0";
const folder = "../图像模型横评/新版D新手照实测/";
const fixed = new Map(
  ["珍珠花嫁", "蔷薇微光", "圣诞礼盒", "初雪渐变"].map((name, i) => [
    name,
    i + 1,
  ]),
);
let current,
  expected,
  fixture,
  submitted = 0,
  attempt = 0;
const provider = {
  async submit(hand, ref, prompt) {
    assert.equal(digest(ref), expected);
    assert.ok(prompt.includes(current.name));
    return "local_" + ++submitted;
  },
  async inspect(id) {
    assert.equal(id, "local_" + attempt);
    return {
      status: "completed",
      bytes: await readFile(folder + fixture + "-raw.png"),
    };
  },
};
const root = await mkdtemp(tmpdir() + "/matrix-");
const service = await start(root, 0, () => {}, {
  references: true,
  manual: true,
  delay: 0,
  imageProvider: provider,
});
const { runner, db } = service;
try {
  const call = await client(service);
  const caps = await call("try-ons/capabilities");
  assert.equal(caps.compositor, "C");
  assert.equal(caps.fallback, "B");
  const form = new FormData();
  form.append("kind", "hand");
  form.append(
    "file",
    new Blob([await readFile(folder + "hand.jpg")], { type: "image/jpeg" }),
    "hand.jpg",
  );
  const h = (await call("assets", form, 201)).hand_asset_id;
  assert.equal((await call("assets/" + h + "/locate", {})).count, 5);
  const path =
    service.folder +
    "/" +
    (await db.sql`SELECT object_key FROM assets WHERE id=${h}`).rows[0]
      .object_key;
  const input = await detectHand(path);
  const original = await raw(path);
  const fingers = await Promise.all(
    Object.values(input.nails).map((n) => region(n, input)),
  );
  const works = (await call("works")).items;
  async function run(design, kind, id, prev = original, target = null) {
    fixture = id;
    attempt++;
    const body = {
      design_version_id: design.design_version_id,
      scenario: "live",
      consent: "aihubmix-seedream-5.5-once",
    };
    const job = (await call("try-ons", body, 202)).job_id;
    assert.equal((await call("try-ons", body, 202)).job_id, job);
    await runner.tick();
    await runner.waitOnline();
    const j = await call("try-ons/" + job);
    assert.equal(
      j.status,
      "succeeded",
      current.name + " " + kind + " " + j.reason,
    );
    assert.equal(j.compositor, "C");
    assert.equal(submitted, attempt);
    const pic = await raw(await call(j.result_url.split("/api/v1/")[1]));
    const rows =
      await db.sql`SELECT a.object_key FROM jobs j JOIN assets a ON j.mask_id=a.id WHERE j.id=${job}`;
    const mask = await raw(service.folder + "/" + rows.rows[0].object_key);
    assert.equal(pic.length, prev.length);
    assert.equal(mask.length, pic.length);
    let changed = 0;
    for (let i = 0; i < pic.length; i++)
      if (pic[i] !== prev[i]) {
        assert.ok(mask[i], "escaped mask");
        changed++;
      }
    assert.ok(changed);
    if (target !== null)
      for (const [i, f] of fingers.entries()) {
        let changes = 0;
        f.each((x, y, a, k) => {
          if (
            a > 0.1 &&
            (prev[k] !== pic[k] ||
              prev[k + 1] !== pic[k + 1] ||
              prev[k + 2] !== pic[k + 2])
          )
            changes++;
        });
        assert.equal(changes > 0, target === i, "neighbour change " + i);
      }
    console.log(
      "PASS",
      current.name,
      kind,
      j.compositor,
      kind === "原款" && fixed.has(current.name) ? "历史回图" : "模拟回图",
      changed,
    );
    return pic;
  }
  for (const [n, style] of styles.entries()) {
    current = style;
    expected = digest(await readFile("../nail-ui/public/" + style.file));
    const work = works.find((w) => w.name === style.name);
    const v = await call(
      "designs",
      { work_id: work.work_id, hand_asset_id: h },
      201,
    );
    const id = fixed.get(style.name) || 2;
    const out = await run(v, "原款", id);
    const target = n % 5,
      finger = "L" + (target + 1);
    const version = await call(
      "designs/" + v.design_version_id + "/colors",
      { finger, color_id: style.fingers[finger] === "S07" ? "S03" : "S07" },
      201,
    );
    await run(version, "单指" + finger, id === 2 ? 3 : 2, out, target);
    const shape = ["方圆", "圆形", "杏仁", "椭圆", "方形"][n % 5];
    const revised = await call(
      "designs/" + version.design_version_id + "/shape",
      { shape },
      201,
    );
    await run(revised, shape, 2);
  }
  assert.equal(submitted, 36);
  assert.equal((await call("try-ons/capabilities")).remaining, 14);
  console.log(
    "PASS 36 isolated jobs, 12 references, all saved outputs readable, unchanged outside masks, single-finger edits protected other four nail beds, repeated clicks deduplicated",
  );
} finally {
  await service.stop();
  await rm(root, { recursive: true, force: true });
}
