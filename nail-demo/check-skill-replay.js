import sharp from "sharp";
import { raw, region } from "./real/transfer.js";
import { detectHand } from "./real/locate.js";
import { digest } from "./real/inputs.js";

import { readFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { start } from "./server.js";
import assert from "node:assert/strict";

const root = await mkdtemp(tmpdir() + "/reference-submit-");
import { writeFile } from "node:fs/promises";

// Replay only. The adapter cannot send network requests.
const fixtures = "../图像模型横评/RunningHub星夜薄巧/";
const names = ["珍珠花嫁", "蔷薇微光", "圣诞礼盒", "初雪渐变"];
const regression = process.argv.includes("--regression");
const fallback = process.argv.includes("--fallback");
const compare = process.argv.includes("--contour") || fallback;
if (fallback) {
  const { registerHooks } = await import("node:module");
  const moduleURL = new URL("./real/contour-fit.js", import.meta.url).href;
  // Simulate an inconclusive local contour. Leave the real B validator and
  // the isolated image service intact. No failure injection in production.
  registerHooks({
    load(url, ctx, next) {
      if (url !== moduleURL) return next(url, ctx);
      return {
        format: "module",
        shortCircuit: true,
        source:
          'export function blendContours(){throw Error("OUTPUT_INVALID")}',
      };
    },
  });
}
assert.ok(!(regression && compare));
if (regression || compare) process.env.NAIL_PLAN = "v2-cached";
const fresh = "../图像模型横评/新版D新手照实测/";
let simulateDisconnect = regression;
const previous = "../图像模型横评/";
const cases = compare
  ? Array.from({ length: fallback ? 4 : 8 }, (_, k) => [
      1 + (k % 4),
      fresh + (1 + (k % 4)) + "-raw.png",
    ])
  : regression
    ? [
        [1, previous + "缓存D验收/1-raw.png"],
        [1, previous + "Skill实测/new1.webp"],
        [3, previous + "缓存D验收/3-raw.png"],
        [4, previous + "缓存D验收/4-raw.png"],
      ]
    : names.map((_, i) => [i + 1, fixtures + "s" + (i + 1) + ".webp"]);
let suppliedHand;
let index = 0,
  count = 0;
// Independent visual checks for the reviewed fixtures. Sample final pixels
// over the input nail beds, not the generated contours used by the repair.
async function checkPlacement(input, style, before, after) {
  const stats = [];
  for (const n of Object.values(input.nails)) {
    const f = await region(n, input);
    let points = 0,
      white = 0,
      black = 0,
      grey = 0,
      red = 0,
      changes = 0;
    f.each((x, y, a, k) => {
      if (a < 0.9) return;
      points++;
      const [r, g, b] = after.subarray(k, k + 3);
      const low = Math.min(r, g, b),
        high = Math.max(r, g, b);
      if (low > 160 && high - low < 32) white++;
      if (high < 80) black++;
      if (high < 150 && high - low < 35) grey++;
      if (r > 1.5 * g && r - g > 48) red++;
      if (
        Math.abs(r - before[k]) +
          Math.abs(g - before[k + 1]) +
          Math.abs(b - before[k + 2]) >
        20
      )
        changes++;
    });
    assert.ok(changes > points * 0.15, "nail was not changed");
    stats.push({
      white: white / points,
      black: black / points,
      grey: grey / points,
      red: red / points,
    });
  }
  assert.equal(stats.length, 5);
  const [thumb, index, middle, ring, pinky] = stats;
  if (style === 3) {
    assert.ok(
      thumb.white > pinky.white * 3 && pinky.black > thumb.black * 3,
      "snowman and ribbon",
    );
    assert.ok(
      index.red > ring.red * 1.5 && ring.white > index.white,
      "apple and candy cane",
    );
    assert.ok(middle.red > 0.12, "stocking");
  }
  if (style === 4)
    assert.ok(
      ring.grey > 0.03 && ring.grey > index.grey * 3,
      "silver relief belongs on the ring finger",
    );
}
const adapter = {
  async submit(hand, ref, prompt) {
    suppliedHand = hand;
    assert.equal(
      digest(ref),
      digest(await readFile(fixtures + "r" + cases[index - 1][0] + ".jpg")),
    );
    assert.ok(prompt.includes(names[cases[index - 1][0] - 1]));
    if (regression) assert.match(prompt, /图1各甲面中心/);
    if (compare) {
      const style = cases[index - 1][0];
      const job = JSON.parse(await readFile(fresh + style + ".json", "utf8"));
      assert.equal(digest(hand), job.inDigest);
      assert.equal(digest(ref), job.refDigest);
      assert.equal(prompt, await readFile(fresh + style + ".txt", "utf8"));
    }
    assert.equal(++count, index);
    return "replay_" + index;
  },
  async inspect(id) {
    assert.equal(id, "replay_" + index);
    if (simulateDisconnect) {
      simulateDisconnect = false;
      throw Error("connection dropped after submit");
    }
    return {
      status: "completed",
      bytes: await readFile(cases[index - 1][1]),
    };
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
  const call = await client();
  const works = (await call("works")).items;
  let hand;
  for (index = 1; index <= cases.length; index++) {
    const style = cases[index - 1][0];
    if (compare)
      process.env.NAIL_COMPOSITE =
        !fallback && index <= 4 ? "original" : "contour";
    const photo = compare
      ? await readFile(fresh + "hand.jpg")
      : await readFile(fixtures + (style === 4 ? "B-FLUX.png" : "01-hand.png"));
    if (index === 1 || (style === 4 && !compare)) {
      const form = new FormData();
      form.append("kind", "hand");
      form.append(
        "file",
        new Blob([photo], { type: compare ? "image/jpeg" : "image/png" }),
        compare ? "hand.jpg" : "hand.png",
      );
      hand = (await call("assets", form, 201)).hand_asset_id;
    }
    const work = works.find((x) => x.name === names[style - 1]);
    const design = await call(
      "designs",
      { work_id: work.work_id, hand_asset_id: hand },
      201,
    );
    const ticket = await call(
      "try-ons",
      {
        design_version_id: design.design_version_id,
        scenario: "live",
        consent: "aihubmix-seedream-5.5-once",
      },
      202,
    );
    await runner.tick();
    await runner.waitOnline();
    if (regression && index === 1) {
      const interrupted = await call("try-ons/" + ticket.job_id);
      assert.equal(interrupted.status, "uncertain");
      assert.equal(interrupted.config, "image-live-v1/replay_1");
      const resume = "try-ons/" + ticket.job_id + "/refresh";
      const other = await client();
      await other(resume, {}, 404);
      for (let k = 0; k < 2; k++)
        assert.equal((await call(resume, {}, 202)).status, "queued");
      await runner.tick();
      await runner.waitOnline();
      assert.equal(count, 1);
      assert.equal((await call("try-ons/capabilities")).remaining, 49);
      console.log(
        "PASS existing task resumed, no extra generation or quota, cross-session blocked",
      );
    }
    const j = await call("try-ons/" + ticket.job_id);
    assert.equal(j.status, "succeeded", work.name + " " + j.reason);
    if (compare)
      assert.equal(
        j.compositor,
        fallback ? "B-fallback" : index <= 4 ? "B" : "C",
      );
    const bytes = await call(j.result_url.split("/api/v1/")[1]);
    const { rows } =
      await db.sql`SELECT m.object_key FROM jobs j JOIN assets m ON m.id=j.mask_id WHERE j.id=${ticket.job_id}`;
    const mask = await raw(service.folder + "/" + rows[0].object_key);
    // Compare to the normalized input sent to the model (upload flattens alpha).
    const before = await raw(suppliedHand),
      after = await raw(bytes);
    assert.equal(before.length, after.length);
    assert.equal(mask.length, after.length);
    let changed = 0;
    for (let i = 0; i < before.length; i++)
      if (before[i] !== after[i]) {
        assert.ok(mask[i], "outside mask");
        changed++;
      }
    assert.ok(changed > 0);
    if (regression) {
      const asset = (
        await db.sql`SELECT object_key FROM assets WHERE id=${hand}`
      ).rows[0];
      const input = await detectHand(service.folder + "/" + asset.object_key);
      await checkPlacement(input, style, before, after);
    }
    if (compare) {
      if (index <= 4) {
        assert.equal(
          digest(after),
          digest(await raw(fresh + style + "-demo.png")),
          "B must reproduce the archived result",
        );
      } else {
        const a = await sharp(cases[index - 1][1])
          .resize(1170, 1556, { fit: "fill" })
          .removeAlpha()
          .toColourspace("srgb")
          .raw()
          .toBuffer();
        await verifySample(style, before, a, after, mask);
        const reviewed = await raw(
          previous + "动态甲缘ABC/C-" + style + ".png",
        );
        assert.equal(
          digest(after),
          digest(reviewed),
          "C differs from reviewed pixels",
        );
        console.log("PASS pixel match to approved C", work.name);
      }
    }
    if (process.env.NAIL_REPLAY_DIR)
      await writeFile(
        process.env.NAIL_REPLAY_DIR +
          (compare
            ? index <= 4
              ? "/B-"
              : "/C-"
            : regression
              ? "/repair-"
              : "/replay-") +
          (compare ? style : index) +
          ".png",
        bytes,
      );
    console.log("PASS replay", j.compositor, work.name, changed);
  }
  if (fallback) {
    assert.equal(count, 4);
    assert.equal((await call("try-ons/capabilities")).remaining, 46);
    console.log(
      "PASS 4 contour failures, 4 archived B outputs, 4 simulated submissions, no retry",
    );
  }
} finally {
  await service.stop();
  await rm(root, { recursive: true, force: true });
}

// Test-only landmarks on the archived 1170×1556 hand, independent of the
// detector. Compare small interior patches rather than isolated pixels.
async function verifySample(style, before, a, c, mask) {
  const b = await raw(fresh + style + "-demo.png");
  const patch = (x, y, r, check) => {
    for (let j = y - r; j <= y + r; j++)
      for (let i = x - r; i <= x + r; i++) check((j * 1170 + i) * 3);
  };
  const at = (x, y, r, arr) => {
    let red = 0,
      n = 0;
    patch(x, y, r, (k) => {
      red += arr[k] > arr[k + 1] * 1.45 && arr[k] - arr[k + 1] > 40 ? 1 : 0;
      n++;
    });
    return red / n;
  };
  const keep = (x, y) => {
    let restored = 0;
    patch(x, y, 4, (k) => {
      assert.equal(mask[k], 255, "tip not covered");
      for (let ch = 0; ch < 3; ch++) {
        assert.equal(c[k + ch], a[k + ch], "tip was modified");
        if (Math.abs(b[k + ch] - a[k + ch]) > 10) restored++;
      }
    });
    assert.ok(restored > 8, "unhelpful test patch");
  };
  if (style === 1) {
    for (const [x, y] of [
      [890, 334],
      [738, 253],
      [564, 278],
      [368, 399],
    ])
      keep(x, y);
  }
  if (style === 2)
    for (const [x, y] of [
      [730, 330],
      [552, 350],
      [352, 473],
    ])
      keep(x, y);
  if (style === 3) {
    assert.ok(
      at(854, 433, 13, c) > at(535, 384, 13, c) + 0.22,
      "apple should be on the index finger",
    );
    assert.ok(
      at(854, 433, 13, b) < at(535, 384, 13, b),
      "fixture should start reversed",
    );
    for (const [x, y] of [
      [350, 495],
      [700, 360],
      [944, 824],
    ])
      patch(x, y, 9, (k) => {
        assert.deepEqual(
          c.subarray(k, k + 3),
          a.subarray(k, k + 3),
          "unrelated ornament changed",
        );
      });
  }
  if (style === 4) {
    let ring = 0;
    patch(571, 690, 56, (k) => {
      if (Math.abs(a[k] - before[k]) > 40) ring++;
      assert.equal(mask[k], 0, "ring area must be protected");
    });
    assert.ok(ring > 40, "fixture should contain synthetic ring");
    patch(534, 386, 8, (k) =>
      assert.deepEqual(
        c.subarray(k, k + 3),
        a.subarray(k, k + 3),
        "silver relief lost",
      ),
    );
  }
  let altered = 0;
  for (let k = 0; k < mask.length; k += 3) if (mask[k]) altered++;
  assert.ok(altered < 1170 * 1556 * 0.2, "excessive edit area");
  console.log(
    "PASS independent detail check",
    style,
    "mask share",
    ((altered / 1170 / 1556) * 100).toFixed(2) + "%",
  );
}
