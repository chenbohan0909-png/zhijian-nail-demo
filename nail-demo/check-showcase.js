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
const options = { references: true, agent: true, delay: 40 };
const service = await start(dir, 0, () => {}, options);
const ui = frontend(service.origin);
await new Promise((r) => ui.listen(0, "127.0.0.1", r));
const root = "http://127.0.0.1:" + ui.address().port;
const b = await chromium.launch({ channel: "chrome" });
const view = { viewport: { width: 1366, height: 900 } };
const c = await (await b.newContext(view)).newPage(),
  m = await c.context().newPage(),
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
    await p.goto(p === m ? root + "/?merchant" : root);
    if (p === c) await p.waitForSelector("article");
  }
  await wait(m, "暂无咨询");

  const shot = async (p, id) => {
    await p.evaluate(() => document.fonts.ready);
    await p.screenshot({ path: "../nail-ui/preview/" + id + ".png" });
    assert.ok(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
      id,
    );
  };
  const ask = async (text) => {
    await c.fill("#wish", text);
    await C("apply-wish");
  };
  await shot(c, "01-home");
  await C("star-proof");
  await C("close");
  await ask("我想试试星夜薄巧");
  await C("sample");
  await C("start");
  await ready(c);
  await shot(c, "02-studio");
  await ask("请把甲型换成杏仁甲，无名指换成浅粉色");
  await ready(c);
  assert.ok((await c.innerText("body")).includes("杏仁"));
  assert.equal(await c.locator("dialog[open]").count(),0);
  assert.match(await c.locator(".shades .picked").innerText(), /蔷薇粉/);
  await C("undo");
  await ready(c);
  await C("try");
  await ask("请把甲型换成杏仁甲");
  await ready(c);
  assert.ok((await c.innerText("body")).includes("杏仁"));
  await C("edit");
  await ask("帮我把无名指换成粉色");
  await ready(c);
  assert.equal(await c.locator("[stroke-dasharray]").count(), 0);
  await shot(c, "03-edit");
  await c.setViewportSize({ width: 390, height: 844 });
  await shot(c, "04-mobile");
  await c.setViewportSize(view.viewport);
  await C("undo");
  await ready(c);
  await loc(
    c,
    await c.locator('[data-a^="redo:"]').getAttribute("data-a"),
  ).click();
  await ready(c);
  await C("try");
  await C("state:none");
  await C("quote-now");
  await wait(c,"确认匿名询价");
  assert.equal(await count(),0);
  await C("close");
  await C("edit");
  await ask("改成方圆甲");
  await ready(c);
  await C("state:none");
  console.log("PASS assistant, shape, color, undo, redo, mobile");
  await C("save");
  await C("slot:1");
  await C("compare");
  await c.waitForSelector(".plan");
  await shot(c, "05-compare");
  await C("wipe");
  await C("close");
  await C("toggle:0");await C("toggle:1");
  await C("preview");
  await wait(c, "确认匿名询价");
  assert.equal(await count(), 0);
  await C("confirm");
  await wait(c, "等待美甲师答复");
  assert.equal(await count(), 1);
  await M("refresh");
  await wait(m, "发送报价");

  await shot(m, "06-merchant");
  await m.setViewportSize({ width: 390, height: 844 });
  await shot(m, "07-merchant-mobile");
  await m.setViewportSize(view.viewport);
  const no = (await service.db.sql`select public_no from inquiries`).rows[0]
    .public_no;
  const merchantView = await m.evaluate(
    async (no) => (await fetch("/api/v1/merchant/inquiries/" + no, {headers:{"X-Studio-View":"merchant"}})).json(),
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
    "PASS compare, anonymous preview, explicit submit, separate merchant session in same browser and white list",
  );
  assert.equal(merchantView.items[0].requirements.shape, "方圆");
  await fill(m, "price", "138");
  await fill(m, "duration", "75");
  assert.equal(await m.locator("dialog[open]").count(), 0);
  await m.click(".fast-quote button[type=submit]");
  await m.waitForSelector(".answer");

  await C("refresh");
  await wait(c, "75 分钟");
  await C("choose:0");
  await wait(c, "已选定");
  await c.reload();
  await wait(c, "已选定");
  assert.equal(await count(), 1);
  assert.deepEqual(errors, []);
  await shot(c, "08-confirmed");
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
