// Isolated, offline end-to-end test. Times include polling, PNG decode and paint.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";
import sharp from "sharp";
import { start } from "./server.js";
import { frontend } from "../nail-ui/server.mjs";
import { demo, one } from "./db.js";
import { styles } from "./references.js";
import { detectHand } from "./real/locate.js";
import { raw, region } from "./real/transfer.js";

process.env.NAIL_LIVE_IMAGES = "0";
process.env.NAIL_LIVE_VISION = "0";
const root = await mkdtemp(join(tmpdir(), "nail-fast-"));
const service = await start(root, 0, () => {}, { references: true });
const { db, folder } = service;
const ui = frontend(service.origin);
await new Promise(resolve => ui.listen(0, "127.0.0.1", resolve));
const browser = await chromium.launch({ channel: "chrome" });
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
page.setDefaultTimeout(12000);
const errors = [], sent = [], times = [];
page.on("pageerror", e => errors.push(e.message));
page.on("response", r => {
  if (r.status() >= 400) errors.push(r.status() + " " + new URL(r.url()).pathname);
});
page.on("dialog", async d => { errors.push(d.message()); await d.dismiss(); });
page.on("request", r => {
  if (r.method() === "POST" && r.url().endsWith("/try-ons")) sent.push(r.postDataJSON());
});
const action = a => page.locator('button[data-a="' + a + '"]:visible').last();
const click = async a => {
  await action(a).click();
  await page.waitForFunction(() => !document.body.dataset.busy);
};
const ready = async () => {
  await page.waitForSelector("[data-a=save]:enabled");
  assert.match(await page.innerText(".photo .tag"), /快速试戴/);
  await page.locator(".canvas img.output").evaluate(async img => {
    await img.decode();
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
};
const run = async a => {
  const start = performance.now();
  await click(a);
  await ready();
  const ms = Math.round(performance.now() - start);
  assert.ok(ms < 10000, a + " " + ms);
  times.push(ms);
  return ms;
};
const last = async () => one(db.sql`SELECT j.scenario, j.status, j.reason,
    h.object_key AS hand,m.object_key AS mask,r.object_key AS result
    FROM jobs j JOIN assets h ON h.id=j.hand_id
    LEFT JOIN assets m ON m.id=j.mask_id LEFT JOIN assets r ON r.id=j.result_id
    ORDER BY j.created_at DESC LIMIT 1`);
const path = key => join(folder, key);
try {
  await db.sql`UPDATE stores SET live_remaining=0 WHERE id=${demo}`;
  const origin = "http://127.0.0.1:" + ui.address().port;
  await page.goto(origin);
  await click("pick:2");
  const startTime = performance.now();
  await page.setInputFiles("#file", "../nail-ui/public/hand.jpg");
  await page.getByText("已自动识别 5 枚指甲").waitFor();
  const scan = Math.round(performance.now() - startTime);
  assert.equal(await action("start").isDisabled(), true);
  await run("fast");
  console.log("upload+scan", scan, "ms, first ready", Math.round(performance.now() - startTime), "ms");
  const first = await last();
  const geometry = await detectHand(path(first.hand));
  const hand = await raw(path(first.hand));
  const regions = await Promise.all(Object.values(geometry.nails).map(n => region(n, geometry)));
  const check = async (original, expected) => {
    const job = await last();
    assert.equal(job.scenario, "fast");
    assert.equal(job.status, "succeeded");
    const result = await raw(path(job.result));
    const mask = await sharp(path(job.mask)).extractChannel(0).raw().toBuffer();
    assert.equal(mask.length * 3, hand.length);
    assert.equal(result.length, hand.length);
    for (let i = 0; i < mask.length; i++) {
      if (!mask[i] && (result[3*i] !== hand[3*i] || result[3*i+1] !== hand[3*i+1] ||
          result[3*i+2] !== hand[3*i+2])) assert.fail("pixel outside mask");
    }
    const changed = regions.map(r => {
      let count = 0;
      r.each((x, y, alpha, i) => {
        if ([0,1,2].some(k => original[i+k] !== result[i+k])) count++;
      });
      return count > 10;
    });
    assert.deepEqual(changed, expected);
    return result;
  };
  const all = [true, true, true, true, true];
  let prev = await check(hand, all);
  for (let i = 0; i < styles.length; i++) {
    if (i === 2) continue;
    await run("style:" + i);
    prev = await check(hand, all);
  }
  console.log("12 styles ms", times.join(","));
  await page.reload();
  await ready();
  await click("recent");
  assert.equal(await page.locator("dialog .history-item").filter({hasText:"快速试戴"}).count(), styles.length);
  await click("close");
  await click("edit");
  await click("state:none");
  await click("save");
  await click("slot:0");
  await click("compare");
  await click("revise:0");
  await click("finger:3");
  await run("color:1");
  prev = await check(prev, [false, false, false, true, false]);
  await run("idea:改成杏仁甲");
  await check(prev, all);
  await click("decorate");
  await page.locator("[data-piece-add=pearl]").click();
  await run("fuse");
  await click("save");
  await click("slot:1");
  await click("compare");
  assert.equal(await page.locator(".pair img.output").count(), 2);
  await click("wipe");
  await page.locator(".wipe input").press("ArrowRight");
  await click("close");
  await click("toggle:0");
  await click("toggle:1");
  await click("preview");
  await click("confirm");
  await page.getByText("等待美甲师答复").first().waitFor();
  const merchant = await browser.newPage();
  await merchant.goto(origin + "/?merchant");
  await merchant.click('[data-a="number"]');
  await merchant.click('[data-a="close"]');
  await merchant.click('[data-a="reply:1"]');
  await merchant.click('[data-a="decision:1"]');
  await merchant.fill("[name=note]", "建议试戴浅色款");
  await merchant.fill("[name=fee]", "到店确认");
  await merchant.selectOption("[name=rec]", {index:3});
  await merchant.click("#reply button[type=submit]");
  await merchant.getByText("建议试戴浅色款").first().waitFor();
  await click("refresh");
  await run("recommend:1");
  assert.equal(sent.length, styles.length + 4);
  assert.ok(sent.every(x => x.scenario === "fast" && !("consent" in x)));
  assert.equal((await one(db.sql`SELECT live_remaining FROM stores WHERE id=${demo}`)).live_remaining, 0);
  await click("compare");
  await click("revise:0");
  await click("try");
  await click("upload");
  await click("delete");
  await click("remove");
  assert.equal((await one(db.sql`SELECT count(*)::int AS n FROM assets WHERE deleted_at IS NULL`)).n, 0);
  assert.deepEqual(errors, []);
  console.log("PASS five nails, background, reload, single finger, shape, pearl, A/B, quote, recommendation, removal, zero quota", times.slice(-4));
} catch(e) {
  const job = await last();
  console.error("state", job?.scenario, job?.status, job?.reason, errors.slice(-2), (await page.locator("body").innerText()).slice(-185));
  throw e;
} finally {
  await browser.close();
  ui.close();
  await service.stop();
  await rm(root, { recursive: true, force: true });
}
