import { raw } from "./real/transfer.js";
import { readFile } from "node:fs/promises";
import { source, root as evidence } from "./real/inputs.js";
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { start } from "./server.js";
import { frontend } from "../nail-ui/server.mjs";
const dir = await mkdtemp(tmpdir() + "/studio-check-");
const simulated = process.argv.includes("--local-image-provider");
let dispatches = 0;
const options = {
  references: process.argv.includes("--references"),
  agent: true,
  imageProvider: simulated
    ? {
        async submit(hand, ref, prompt) {
          if (options.references) {
            assert.deepEqual(
              ref,
              await readFile("../nail-ui/public/ref-38183c02.jpg"),
            );
            assert.match(prompt, /图2/);
            assert.match(
              prompt,
              dispatches === 0 ? /柠檬焦糖/ : /无名指蔷薇粉/,
            );
          } else {
            assert.equal(ref, null);
            assert.match(
              prompt,
              dispatches === 0 ? /柠檬奶霜/ : /无名指玫瑰猫眼胶/,
            );
          }
          return "test_" + ++dispatches;
        },
        async inspect(id) {
          const name = id === "test_1" ? "H01" : "L4";
          return {
            status: "completed",
            bytes: await readFile(
              evidence + "seedream/" + name + "-output.img",
            ),
          };
        },
      }
    : undefined,
};
const service = await start(dir, 0, () => {}, options);
const ui = frontend(service.origin);
await new Promise((r) => ui.listen(0, "127.0.0.1", r));
const root = "http://127.0.0.1:" + ui.address().port;
const b = await chromium.launch({ channel: "chrome" });
const view = { viewport: { width: 1366, height: 900 } };
const c = await (await b.newContext(view)).newPage(),
  m = await (await b.newContext(view)).newPage(),
  errors = [];
const count = async () =>
  (await service.db.sql`select id from inquiries`).rows.length;
const loc = (p, a) => p.locator('[data-a="' + a + '"]:visible').last();
const click = async (p, a) => {
  await loc(p, a).click();
  await p.waitForFunction(() => !document.body.dataset.busy);
};
const C = (a) => click(c, a),
  M = (a) => click(m, a);
const ready = async (p) => p.waitForSelector('[data-a="save"]:enabled');
const wait = (p, t) => p.getByText(t, { exact: false }).first().waitFor();
const fill = (p, k, v) => p.fill("[name=" + k + "]", v);
const sent = async () => {
  await m.click("#reply button[type=submit]");
  await m.waitForSelector("dialog", { state: "hidden" });
};
try {
  for (const p of [c, m]) {
    p.setDefaultTimeout(45000);
    p.on("pageerror", (e) => {
      console.error(e);
      errors.push(e.message);
    });
    p.on("response", (r) => {
      if (r.status() >= 400 && r.status() !== 409) {
        errors.push(r.status() + r.url());
        console.log(errors.at(-1));
      }
    });
    await p.goto(root);
    await p.waitForSelector("article");
  }
  await M("merchant");
  await wait(m, "暂无咨询");

  await C("pick:0");
  if (simulated) {
    if (options.references) {
      await c.setInputFiles("#file", source(0));
      await wait(c, "已自动识别 5 枚指甲");
      assert.equal(await c.locator("#mark").count(), 0);
    } else {
      await C("live-photo");
      await c.setInputFiles("#live-photo", source(0));
      await C("save-live");
    }
    c.once("dialog", (dialog) => dialog.dismiss());
    await C("start");
    assert.equal((await service.db.sql`select id from jobs`).rows.length, 0);
    if(options.references) {
      c.once("dialog", (dialog) => dialog.accept());
      await C("trial");
      await wait(c, "连续试戴中");
    } else c.on("dialog", (dialog) => dialog.accept());
  } else {
    if (options.references) await c.locator("details summary").click();
    await C("verified");
    await c.setInputFiles("#h01", source(0));
    await C("send-h01");
  }
  for (const [action, price] of [
    ["start", 128],
    ["color:2", 138],
  ]) {
    if (price === 138) await C("edit");
    await C(action);
    await ready(c);
    await c.waitForFunction(
      () => document.querySelector("img.output")?.naturalWidth > 0,
    );
    assert.match(await c.innerText(".tag"), /Seedream/);
    await C("state:none");
    await wait(c, "试算总价");
    assert.ok((await c.innerText(".total:visible")).includes("¥" + price));
    console.log("PASS H01", price);
  }
  const jobs = (
    await service.db
      .sql`select hand_id,config,status from jobs where kind='tryon'`
  ).rows;
  assert.equal(jobs.length, 2);
  assert.equal(new Set(jobs.map((j) => j.hand_id)).size, 1);
  assert.ok(
    jobs.every(
      (j) =>
        j.status === "succeeded" &&
        j.config.startsWith(simulated ? "image-live-v1/" : "seedream-"),
    ),
  );
  if (simulated) {
    assert.equal(dispatches, 2);
    if(options.references) {
      await wait(c,"剩余 48");
      await C("trial");
      await wait(c,"逐次确认");
      console.log("PASS trial mode 50 -> 48, restore single consent");
    }
    const { rows } = await service.db
      .sql`SELECT r.object_key AS result, m.object_key AS mask
      FROM jobs j JOIN assets r ON r.id=j.result_id JOIN assets m ON m.id=j.mask_id
      WHERE j.kind='tryon' ORDER BY j.created_at`;
    const [first, second, mask] = await Promise.all(
      [rows[0].result, rows[1].result, rows[1].mask].map((k) =>
        raw(service.folder + "/" + k),
      ),
    );
    assert.equal(first.length, second.length);
    assert.equal(first.length, mask.length);
    let changes = 0;
    for (let i = 0; i < first.length; i++) {
      if (first[i] === second[i]) continue;
      assert.ok(mask[i], "Changed pixel outside recolor mask");
      changes++;
    }
    assert.ok(changes > 0);
    console.log("PASS recolor isolated to edit mask");
  }
  await C("save");
  await C("slot:0");
  await C("compare");
  await c.waitForSelector(".plan");
  await C("toggle:0");
  await C("preview");
  await wait(c, "确认匿名询价");
  assert.equal(await count(), 0);
  await C("confirm");
  await wait(c, "等待美甲师答复");
  assert.equal(await count(), 1);
  await M("refresh");
  await wait(m, options.references ? "发送报价" : "回复此款");

  const no = (await service.db.sql`select public_no from inquiries`).rows[0]
    .public_no;
  const merchantView = await m.evaluate(
    async (no) => (await fetch("/api/v1/merchant/inquiries/" + no)).json(),
    no,
  );
  assert.doesNotMatch(
    JSON.stringify(merchantView),
    /hand_asset|result_url|budget|phone|contact|version_id/,
  );
  assert.equal(
    merchantView.items[0].fingers.find((x) => x.finger === "L4").color_id,
    "S07",
  );
  console.log(
    "PASS compare, anonymous preview, explicit submit, separate merchant context and white list",
  );
  await M("reply:0");
  if(options.references) await M("decision:0");
  await fill(m, "amount", "138");
  await fill(m, "minutes", "75");
  await sent();

  await C("refresh");
  await wait(c, "75 分钟");
  await C("choose:0");
  await wait(c, "已选定");
  await c.reload();
  await wait(c, "已选定");
  assert.equal(await count(), 1);
  assert.deepEqual(errors, []);
  console.log("PASS selected after reload, 138 / 75 min, one inquiry", no);
} catch (e) {
  for (const p of [c, m]) console.log((await p.innerText("body")).slice(-550));
  throw e;
} finally {
  await b.close();
  ui.close();
  await service.stop();
  await rm(dir, { recursive: true, force: true });
}
