import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { start } from "../nail-demo/server.js";
import { frontend } from "./server.mjs";
const dir = await mkdtemp(tmpdir() + "/studio-check-");
const options = { agent: true };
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
const shot = async (p, n) => {
  await p.waitForTimeout(240);
  await p.locator("#toast.on").waitFor({ state: "hidden" });
  await p.waitForTimeout(250);
  await p.screenshot({
    path: "preview/" + n + ".jpg",
    quality: 92,
    fullPage: !["assistant", "06"].includes(n),
  });
};
const ready = async (p) => p.waitForSelector('[data-a="save"]:enabled');
const wait = (p, t) => p.getByText(t, { exact: false }).first().waitFor();
const fill = (p, k, v) => p.fill("[name=" + k + "]", v);
const sent = async () => {
  await m.click("#reply button[type=submit]");
  await m.waitForSelector("dialog", { state: "hidden" });
};
try {
  for (const p of [c, m]) {
    p.setDefaultTimeout(10000);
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
  await shot(c, "01");
  await C("pick:0");
  await C("sample");
  await wait(c, "当前手照有效至");
  await shot(c, "02");
  await C("command");
  await C("preset:试戴柠檬奶霜");
  await ready(c);
  await C("state:none");
  await wait(c, "试算总价");
  await shot(c, "03");
  await C("proof");
  await c.waitForSelector("dialog img");
  await C("close");
  await C("save");
  await C("slot:0");
  await wait(c, "已保存到方案 A");
  await C("edit");
  await C("command");
  await C("preset:换粉色");
  await c.waitForSelector("#fingerChoice");
  await c.selectOption("#fingerChoice", "左手无名指");
  await c.selectOption("#colorChoice", "S07");
  await shot(c, "assistant");
  await C("run");
  await wait(c, "V2");
  await ready(c);
  assert.match(await c.innerText(".wb-checkout"), /已知小计.*¥138/s);
  await C("state:none");
  await wait(c, "试算总价");
  await shot(c, "04");
  await C("save");
  await C("slot:1");
  await wait(c, "已保存到方案 B");
  await C("compare");
  await c.waitForSelector(".plan");
  await c.reload();
  await c.waitForSelector(".plan");
  assert.equal(await c.locator(".diff").count(), 2);
  console.log(
    "PASS agent, upload, assets, clarification, V1/V2, 138, slots and reload",
  );
  await C("command");
  await C("preset:对比方案");
  await c.waitForSelector("dialog", { state: "hidden" });
  await C("toggle:0");
  await C("toggle:1");
  await shot(c, "05");
  await C("wipe");
  await C("close");
  await C("preview");
  await wait(c, "确认匿名询价");
  await C("close");
  await C("command");
  await C("preset:帮我问店家");
  await wait(c, "确认匿名询价");
  await shot(c, "06");
  assert.equal(await count(), 0);
  await C("confirm");
  await wait(c, "等待美甲师答复");
  assert.equal(await count(), 1);
  await M("refresh");
  await wait(m, "回复此款");
  await shot(m, "07");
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
    merchantView.items[1].fingers.find((x) => x.finger === "L4").color_id,
    "S07",
  );
  console.log(
    "PASS compare, anonymous preview, explicit submit, separate merchant context and white list",
  );
  await M("reply:0");
  await fill(m, "amount", "128");
  await fill(m, "minutes", "60");
  await sent();
  await M("reply:1");
  await M("decision:1");
  await fill(m, "note", "S07 暂时缺货，可换成透棕色。");
  await fill(m, "fee", "减 10 元");
  await m.selectOption("[name=rec]", { label: "玫瑰丝绒" });
  await sent();
  await C("refresh");
  await wait(c, "试戴推荐款");
  await shot(c, "08");
  await C("choose:0");
  await wait(c, "已选定");
  await c.reload();
  await wait(c, "已选定");
  await C("recommend:1");
  await ready(c);
  await C("compare");
  await c.waitForSelector(".plan");
  assert.equal(await c.locator(".diff").count(), 2);
  await M("reply:0");
  await M("decision:2");
  await fill(m, "note", "原材料暂缺");
  await sent();
  await C("inbox");
  await wait(c, "无法制作");
  assert.equal(await c.locator('[data-a^="choose:"]').count(), 0);
  await M("reply:1");
  await M("decision:0");
  await fill(m, "amount", "138");
  await fill(m, "minutes", "75");
  await sent();
  await C("refresh");
  await wait(c, "75 分钟");
  await C("choose:1");
  await wait(c, "已选定");
  console.log(
    "PASS 3 decisions, revised replies, invalidation, selection, recommendation and A/B retained",
  );
  await C("merchant");
  await wait(c, "修改回复");
  await C("customer");
  await wait(c, "已选定");
  await C("home");
  await C("pick:1");
  await c.setInputFiles("#file", "public/hand.jpg");
  await c.waitForSelector("#mark");
  for (const [j, [x, y]] of [
    [700, 520],
    [630, 158],
    [510, 68],
    [344, 116],
    [152, 241],
  ].entries()) {
    await C("locate:" + j);
    const z = await c.locator("#mark").boundingBox();
    await c.mouse.click(z.x + (z.width * x) / 800, z.y + (z.height * y) / 800);
  }
  await C("marked");
  await c.waitForSelector("dialog", { state: "hidden" });
  await C("settings");
  await c.selectOption("#mode", "failed");
  await C("close");
  await C("start");
  await C("retry");
  await ready(c);
  await C("edit");
  await C("color:2");
  await wait(c, "V2");
  await ready(c);
  await C("state:required");
  await wait(c, "试算总价");
  assert.match(await c.innerText(".total"), /148/);
  await C("save");
  await C("slot:1");
  await C("replace:1");
  await wait(c, "已保存到方案 B");
  await C("compare");
  await wait(c, "手照不同");
  await C("toggle:0");
  await C("toggle:1");
  await wait(c, "匿名询价 (1)");
  await C("try");
  await C("upload");
  await C("delete");
  await C("remove");
  await c.waitForSelector("dialog", { state: "hidden" });
  await C("inbox");
  await wait(c, "已选定");
  console.log(
    "PASS role switch, manual photo, explicit retry, package, confirmed replacement, single-hand rule and deletion",
  );
  await C("rehearse");
  await C("mock-reset");
  await C("mock-remove:B");
  await C("mock-read");
  await wait(c, "示例答复");
  await C("close");
  await C("compare");
  await C("toggle:0");
  await C("preview");
  await wait(c, "确认匿名询价");
  const tab = await c.context().newPage();
  await tab.goto(root);
  await tab.waitForSelector("article");
  await click(tab, "pick:2");
  await click(tab, "sample");
  await click(tab, "start");
  await ready(tab);
  await C("confirm");
  await wait(c, "重新预览");
  assert.equal(await count(), 1);
  await tab.close();
  console.log("PASS stale preview cannot submit, local rehearsal isolated");
  options.agent = false;
  const manual = await b.newPage({ viewport: { width: 390, height: 844 } });
  manual.setDefaultTimeout(10000);
  await manual.goto(root);
  await manual.waitForSelector("article");
  assert.equal(await manual.locator("[data-a=command]").count(), 0);
  for (const a of [
    "home",
    "pick:0",
    "sample",
    "start",
    "edit",
    "finger:3",
    "color:2",
    "state:none",
    "save",
    "slot:0",
    "compare",
    "toggle:0",
    "preview",
    "confirm",
    "merchant",
  ]) {
    await click(manual, a);
    if (["start", "color:2"].includes(a)) await ready(manual);
    assert.equal(
      await manual.evaluate(() => document.documentElement.scrollWidth),
      390,
      "Mobile width at " + a,
    );
    if (a === "edit") await shot(manual, "mobile");
  }
  await wait(manual, "回复此款");
  assert.equal(await count(), 2);
  console.log("PASS assistant disabled, manual submit and mobile layouts");
  assert.equal(errors.length, 0);
} catch (e) {
  for (const p of [c, m]) console.log((await p.innerText("body")).slice(-550));
  throw e;
} finally {
  await b.close();
  ui.close();
  await service.stop();
  await rm(dir, { recursive: true, force: true });
}
