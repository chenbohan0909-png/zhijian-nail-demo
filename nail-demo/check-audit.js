import { chromium } from "playwright-core";
import { start } from "./server.js";
import { frontend } from "../nail-ui/server.mjs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
const root = await mkdtemp(tmpdir() + "/audit-nail-");
const block = async () => {
  throw Error("unexpected dispatch");
};
const s = await start(root, 0, () => {}, {
  references: true,
  delay: 40,
  imageProvider: { submit: block, inspect: block },
});
const ui = frontend(s.origin);
await new Promise((r) => ui.listen(0, "127.0.0.1", r));
const url = "http://127.0.0.1:" + ui.address().port + "/";
const b = await chromium.launch({ channel: "chrome" });
const ctx = await b.newContext({ viewport: { width: 1380, height: 930 } });
let errors = [];
ctx.on("page", (p) => {
  p.on("pageerror", (e) => errors.push(e.message));
  p.setDefaultTimeout(20000);
});
await ctx.route(/\/api\/v1\/(merchant\/)?inquiries$/, (r) =>
  r.continue(
    r.request().method() === "GET"
      ? { url: r.request().url() + "?limit=1" }
      : {},
  ),
);
await ctx.route("**/api/v1/try-ons", (r) => {
  if (
    r.request().method() === "POST" &&
    r.request().postDataJSON().scenario === "live"
  ) {
    errors.push("unexpected live");
    return r.abort();
  }
  return r.continue();
});
let p = await ctx.newPage();
const obj = (a) => p.locator('[data-a="' + a + '"]:visible').last();
const C = async (a) => {
  await obj(a).click();
  await p.waitForFunction(() => !document.body.dataset.busy);
};
const ready = () => p.waitForSelector("[data-a=save]:enabled");
const look = async (s) => assert.match(await p.innerText("body"), s);
try {
  await p.goto(url);
  await p.waitForSelector("article");
  const ideas = await p
    .locator('[data-a^="idea:"]')
    .evaluateAll((els) => els.map((e) => e.dataset.a));
  assert.equal(ideas.length, 3);
  for (const a of ideas) {
    await C(a);
    await C("home");
  }
  for (let i = 0; i < 12; i++) {
    await C("like:" + i);
    await C("pick:" + i);
    await C("reference:" + i);
    await p.locator("dialog img").evaluate((e) => e.decode());
    await C("close");
    await C("home");
  }
  await C("likes");
  assert.equal(await p.locator("article").count(), 12);
  await C("likes");
  console.log("PASS 12 customer cards, likes, reference modals, ideas");
  await C("pick:0");
  await C("sample");
  await C("start");
  await ready();
  await C("state:none");
  await C("save");
  await C("slot:0");
  await C("edit");
  await C("decorate");
  for (let i = 0; i < 8; i++) {
    let btn = p.locator("[data-piece-add]").nth(i);
    await btn.click();
    await p.locator("[data-j=delete]").click();
  }
  await p.locator("[data-piece-add=pearl]").click();
  await C("fuse");
  await ready();
  await C("state:none");
  await look(/贴饰费待确认/);
  await C("fees");
  assert.match(await p.innerText("dialog"), /已知小计/);
  assert.match(await p.innerText("dialog"), /无需卸甲/);
  await C("close");
  await C("save");
  await C("slot:1");
  await C("compare");
  await look(/贴饰费待确认，暂不比较总价/);
  await C("toggle:1");
  await C("preview");
  await C("confirm");
  await C("compare");
  await C("toggle:0");
  await C("preview");
  await C("confirm");
  await C("more");
  assert.equal(await p.locator('[data-a^="order:"]').count(), 2);
  await C(await p.locator('[data-a^="order:"]').last().getAttribute("data-a"));
  await p.locator("summary").first().click();
  await look(/追加贴饰/);
  console.log("PASS eight charms, subtotal, AB, two inquiries, cursor, detail");
  await C("compare");
  await C("revise:0");
  await C("finger:3");
  await C("color:2");
  await ready();
  await C("save");
  await C("slot:0");
  await C("replace:0");
  await C("close");
  const original = p;
  p = await ctx.newPage();
  await p.goto(url + "?studio");
  await p.waitForSelector(".wb-checkout [data-a=compare]:enabled");
  assert.equal(
    await p.locator(".trial").count(),
    0,
    "sample turned into live in independent tab",
  );
  await C("try");
  await C("upload");
  await look(/已选示范手/);
  console.log("PASS replacement, demo hand remains free across tabs");
  await p.goto(url + "?merchant");
  await C("more");
  await C(await p.locator('[data-a^="order:"]').last().getAttribute("data-a"));
  await C("catalog");
  for (let i = 0; i < 12; i++) {
    await C("pick:" + i);
    await look(/门店定价/);
    await C("close");
  }
  await C("customer");
  console.log("PASS merchant pagination, details, pricing for all 12 works");
  p = original;
  await C("try");
  await C("upload");
  const next = p.waitForEvent("filechooser");
  await C("file");
  await (await next).setFiles("../nail-ui/public/hand.jpg");
  await p.getByText("已自动识别 5 枚指甲").waitFor({ timeout: 70000 });
  p.once("dialog", async (d) => d.dismiss());
  await C("trial");
  await look(/逐次确认/);
  p.once("dialog", async (d) => d.accept());
  await C("trial");
  await look(/连续试戴中/);
  await C("trial");
  await look(/逐次确认/);
  await C("delete");
  await C("remove");
  assert.deepEqual(errors, []);
  console.log("PASS opt-in, cancel, disable, remove, zero live dispatch");
} finally {
  await b.close();
  ui.close();
  await s.stop();
  await rm(root, { recursive: true, force: true });
}
