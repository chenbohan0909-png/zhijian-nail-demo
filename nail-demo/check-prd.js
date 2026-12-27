import { source } from "./real/inputs.js";
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { start } from "./server.js";
import { frontend } from "../nail-ui/server.mjs";
const dir = await mkdtemp(tmpdir() + "/studio-check-");
const replay = process.argv.includes("--replay");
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
  await C("like:0");
  await C("likes");
  assert.equal(await c.locator("article").count(),1);
  await C("likes");
  await C("like:0");
  for (const index of [1,2,3,0]) {
    await c.selectOption("#sort",{index});
    const rows = await c.locator("article").allInnerTexts();
    const vals = rows.map(t=>Number((index===3 ? /(\d+) 分钟/ : /¥(\d+)/).exec(t)[1]));
    if(index) assert.deepEqual(vals, [...vals].sort((a,b)=>index===2?b-a:a-b));
  }
  console.log("PASS likes and four sort orders");
  await C("pick:0");
  if(replay){
    await c.locator("details summary").click();
    await C("verified");
    await c.setInputFiles("#h01",source(0));
    await C("send-h01");
  } else await C("sample");
  await C("start");
  await ready(c);
  if(replay) await c.locator("img.output").evaluate(el=>el.decode());
  await C("original"); assert.equal(await c.locator(".canvas.before").count(),1); await C("original");
  await c.locator('[data-a^="zoom:"]').first().click(); await C("close");
  await C("recent"); await C("close");
  await C("state:required");
  await C("state:unknown");
  await wait(c,"已知小计");
  await C("state:none"); await C("save"); await C("slot:0");
  await C("compare"); await C("slot-info:0"); await C("close");
  await C("revise:0"); await C("fees"); await C("close");
  await ask("换成粉色"); await wait(c,"想换哪一指");
  await ask("无名指换粉色"); await ready(c);
  await wait(c,"试算总价");
  if(replay) await c.locator("img.output").evaluate(el=>el.decode());
  await C("save"); await C("slot:1");
  await C("compare"); await wait(c,"贵¥10");
  if(replay) await c.locator(".pair img.output").first().evaluate(el=>el.decode());
  await C("wipe"); await c.locator(".wipe input").press("ArrowRight"); await C("close");
  await C("toggle:0"); await C("toggle:1"); await C("preview");
  assert.equal(await count(),0);
  await C("confirm"); await wait(c,"等待美甲师答复");
  console.log("PASS original, zoom, history, removal states, fees, A/B, revise, slider, both submitted");
  await M("refresh"); await M("number"); await M("close");
  const checklist = m.locator("details").filter({hasText:"查看十指制作清单"}).first();
  await checklist.locator("summary").click();
  assert.equal(await checklist.locator(".ten").count(), 2);
  await checklist.locator("summary").click();
  await M("reference:0"); await M("close");
  const quote = async (price,minutes,note) => {
    const form=m.locator(".fast-quote").first();
    await form.locator("[name=price]").fill(price);
    await form.locator("[name=duration]").fill(minutes);
    await form.locator("[name=preference]").fill(note);
    await form.locator("button").click();
    await m.waitForFunction(()=>!document.body.dataset.busy);
    await wait(m,note);
  };
  await quote("128","60","原款更适合短甲");
  await quote("138","75","粉色更适合这次搭配");
  await C("refresh"); await wait(c,"粉色更适合这次搭配");
  if(replay) await shot(c,"11-prd-quotes");
  assert.equal(await c.locator(".preference").count(),1);
  await C("choose:1"); await wait(c,"已选定");
  await M("reply:1"); await M("decision:1");
  await fill(m,"note","粉色缺货，建议改成裸杏"); await fill(m,"fee","减少十元");
  await m.selectOption("[name=rec]",{index:3}); await sent(); await wait(m,"粉色缺货");
  await C("refresh"); await wait(c,"粉色缺货");
  for (const page of [m,c]) {
    const old = page.locator("details").filter({hasText:"历史回复"}).first();
    await old.locator("summary").click();
    assert.match(await old.innerText(),/138/);
    await old.locator("summary").click();
  }
  console.log("PASS both history disclosures retain superseded quote; merchant ten fingers");
  assert.equal(await c.locator(".preference").count(),0);
  assert.equal(await c.getByText("已选定",{exact:false}).count(),0);
  assert.equal((await service.db.sql`select selected_reply_id from inquiries`).rows[0].selected_reply_id,null);
  await C("recommend:1"); await ready(c);
  await C("quote-now"); await C("quote-slot:1"); await C("close");
  await C("compare"); assert.equal(await c.locator(".plan").count(),2);
  await wait(c,"贵¥10");
  await M("reply:0"); await M("decision:2"); await fill(m,"note","材料不足"); await sent(); await wait(m,"材料不足");
  await C("inbox"); await wait(c,"材料不足");
  assert.equal(await c.locator('[data-a^="choose:"]').count(),0);
  await C("leave"); await C("inbox"); await C("compare");
  await C("revise:0");
  await ask("改为方圆甲"); await ready(c);
  await C("quote-now"); await C("quote-slot:0"); await C("quote-replace:0");
  await wait(c,"确认匿名询价"); await C("close");
  await C("inbox"); await wait(c,"材料不足");
  console.log("PASS replacement continues to preview, previous inquiry retained", (await service.db.sql`select public_no from inquiries`).rows[0].public_no.slice(0,8));
  assert.equal(await count(),1);assert.deepEqual(errors,[]);
  console.log("PASS two quotes, single preference, selection revoked on revision, substitute, recommendation, A/B retained, refusal, leave");
} catch (e) {
  for (const p of [c, m]) console.log((await p.innerText("body")).slice(-550));
  throw e;
} finally {
  await b.close();
  ui.close();
  await service.stop();
  await rm(dir, { recursive: true, force: true });
}
