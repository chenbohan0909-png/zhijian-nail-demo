import { raw } from "./real/transfer.js";
import { digest } from "./real/inputs.js";

import { readFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { start } from "./server.js";
import assert from "node:assert/strict";

const root = await mkdtemp(tmpdir() + "/reference-submit-");
import { writeFile } from "node:fs/promises";

// Replay only. The adapter cannot send network requests.
const fixtures = "../图像模型横评/RunningHub星夜薄巧/";
const out="../图像模型横评/Skill2/";
const name = "蔷薇微光";
const mode=process.env.NAIL_PLAN==='v2'?'C':'D';
assert.ok(['v2','v2-vision'].includes(process.env.NAIL_PLAN));
// Reproduce the archived, single-style D prompt rather than the new catalogue.
if (mode === "D") process.env.NAIL_PLAN = "v2-replay";
let suppliedHand;
const index = 2;
let count = 0;
const adapter = {
  async submit(hand, ref, prompt) {
    suppliedHand = hand;
    if(process.argv.includes("--capture")){
      await writeFile(out+index+"a.png",hand);
      await writeFile(out+index+"b.jpg",ref);
      await writeFile(out+mode+".txt",prompt);
    }else assert.equal(prompt,await readFile(out+mode+".txt","utf8"));
    assert.equal(
      digest(ref),
      digest(await readFile(fixtures + "r" + index + ".jpg")),
    );

    assert.equal(++count, 1);
    return "replay_" + index;
  },
  async inspect() {
    return {
      status: "completed",
      bytes: await readFile(process.argv.includes("--capture")?fixtures+"s"+index+".webp":out+mode+".webp"),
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
  {
    const photo = await readFile(
      fixtures + "01-hand.png",
    );
    {
      const form = new FormData();
      form.append("kind", "hand");
      form.append("file", new Blob([photo], { type: "image/png" }), "hand.png");
      hand = (await call("assets", form, 201)).hand_asset_id;
    }
    const work = works.find((x) => x.name === name);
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
    const j = await call("try-ons/" + ticket.job_id);
    assert.equal(j.status, "succeeded", j.reason);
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
    await writeFile(out+mode+(process.argv.includes("--capture")?"-control":"")+".png",bytes);
    if (process.env.NAIL_REPLAY_DIR)
      await writeFile(
        process.env.NAIL_REPLAY_DIR + "/replay-" + index + ".png",
        bytes,
      );
    console.log("PASS replay", work.name, changed);
  }
} finally {
  await service.stop();
  await rm(root, { recursive: true, force: true });
}
