import { chromium } from "playwright-core";
import assert from "node:assert/strict";
const url = "http://127.0.0.1:4329/";
const b = await chromium.launch({ channel: "chrome" });
const errors = [];
try {
  const ctx = await b.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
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
  const p = await ctx.newPage();
  p.setDefaultTimeout(65000);
  p.on("pageerror", (e) => errors.push(e.message));
  const c = async (a) => {
    await p
      .locator('[data-a="' + a + '"]:visible')
      .last()
      .click();
    await p.waitForFunction(() => !document.body.dataset.busy);
  };
  const caps = p.waitForResponse((r) => r.url().endsWith("/capabilities"));
  await p.goto(url);
  const info = await (await caps).json();
  assert.equal(info.photo_modes, true);
  assert.equal(info.live, true);
  console.log("4329 migration 008; before", info.remaining);
  await p.waitForSelector("article");
  assert.equal(await p.locator("article").count(), 12);
  await p.getByLabel("下一款").first().click();
  await p.getByLabel("上一款").first().click();
  await c("pick:1");
  const next = p.waitForEvent("filechooser");
  await c("file");
  await (await next).setFiles("../nail-ui/public/hand.jpg");
  await p.getByText("已自动识别 5 枚指甲").waitFor();
  p.once("dialog", (d) => d.dismiss());
  await c("trial");
  assert.match(await p.innerText(".trial"), /逐次确认/);
  p.once("dialog", (d) => d.accept());
  await c("trial");
  assert.match(await p.innerText(".trial"), /连续试戴中/);
  await c("trial");
  assert.match(await p.innerText(".trial"), /逐次确认/);
  await c("delete");
  await c("remove");
  const after = await (
    await ctx.request.get(url + "api/v1/try-ons/capabilities")
  ).json();
  assert.equal(info.remaining, after.remaining);
  console.log(
    "PASS cancel, opt in, opt out, zero live dispatch, after",
    after.remaining,
  );
  await p.goto(url + "?studio");
  await p.waitForSelector("[data-a=save]:enabled");
  await p.waitForFunction(
    () =>
      document.images.length &&
      Array.from(document.images).every((e) => e.complete && e.naturalWidth),
  );
  assert.ok(
    await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  );
  const c2 = await ctx.newPage();
  await c2.goto(url + "?studio");
  await c2.waitForSelector("[data-a=save]:enabled");
  assert.equal(await c2.locator(".trial").count(), 0);
  await c2.goto(url + "?star");
  await c2
    .locator(".star-proof img")
    .last()
    .evaluate((e) => e.decode());
  await c2.goto(url + "?replay");
  await c2.waitForSelector("#h01", { state: "attached" });
  await c2.goto(url + "?merchant");
  await c2.getByText("顾客询价", { exact: true }).waitFor();
  await c2.locator("[data-a=catalog]:visible").first().click();
  await c2.waitForSelector("article");
  assert.equal(await c2.locator("article").count(), 12);
  assert.deepEqual(errors, []);
  console.log(
    "PASS mobile, cross tab demo hand, studio, star, replay, merchant",
  );
} finally {
  await b.close();
}
