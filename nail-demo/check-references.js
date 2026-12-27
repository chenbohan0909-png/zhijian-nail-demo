import { chromium } from "playwright-core";
import { styles } from "./references.js";
import { start } from "./server.js";
import { frontend } from "../nail-ui/server.mjs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
const extended = process.argv.includes("--edits");
process.env.NAIL_LIVE_IMAGES = "0";
const dir = await mkdtemp(tmpdir() + "/ref-test-");
const backend = await start(dir, 0, () => {}, { references: true, delay: 50 });
const ui = frontend(backend.origin);
await new Promise((r) => ui.listen(0, "127.0.0.1", r));
const b = await chromium.launch({ channel: "chrome" });
try {
  const p = await b.newPage({ viewport: { width: 390, height: 844 } });
  p.setDefaultTimeout(12000);
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("response", (r) => {
    if (r.status() >= 400) errors.push(r.status() + r.url());
  });
  const click = async (a) => {
    await p
      .locator('[data-a="' + a + '"]:visible')
      .last()
      .click();
    await p.waitForFunction(() => !document.body.dataset.busy);
  };
  await p.goto("http://127.0.0.1:" + ui.address().port);
  await click("pick:0");
  await click("reference:0");
  await p.locator("dialog img").evaluate((e) => e.decode());
  await click("close");
  await click("sample");
  for (const [i, s] of styles.entries()) {
    await click(i ? "style:" + i : "start");
    await p.waitForSelector("[data-a=save]:enabled");
    assert.equal(await p.locator(".controls h3").first().innerText(), s.name);
    assert.ok(
      (await p.innerText(".total:visible")).includes("¥" + s.price / 100),
    );
    assert.equal(await p.locator(".paint g[data-a], .paint > g").count(), 5);
    assert.equal(
      await p.evaluate(() => document.documentElement.scrollWidth),
      390,
    );
    if (extended) {
      const finger = i % 5;
      await click("edit");
      await click("finger:" + finger);
      const color = s.fingers["L" + (finger + 1)] === "S07" ? 3 : 2;
      await click("color:" + color);
      await p.waitForSelector("[data-a=save]:enabled");
      assert.equal(
        await p
          .locator('[data-a="color:' + color + '"]:visible')
          .last()
          .getAttribute("aria-pressed"),
        "true",
      );
      assert.equal(await p.locator("[stroke-dasharray]").count(), 0);
      const shape = ["方圆", "杏仁", "原甲", "圆形", "椭圆", "方形"][i % 6];
      await p.fill("#wish", "请改成" + shape);
      await click("apply-wish");
      await p.waitForSelector("[data-a=save]:enabled");
      assert.equal(await p.locator("dialog[open]").count(), 0);
      assert.ok((await p.innerText(".wb-caption")).includes(shape));
      await click("undo");
      await p.waitForSelector("[data-a=save]:enabled");
      await click(
        await p
          .locator('[data-a^="redo:"]:visible')
          .first()
          .getAttribute("data-a"),
      );
      await p.waitForSelector("[data-a=save]:enabled");
      assert.ok((await p.innerText(".wb-caption")).includes(shape));
      await click("try");
      await click("state:none");
      await click("quote-now");
      if (i >= 2) {
        await click("quote-slot:" + (i % 2));
        await click("quote-replace:" + (i % 2));
      }
      await p.getByText("确认匿名询价").first().waitFor();
      await click("close");
      console.log(
        "PASS",
        s.name,
        "单指",
        finger + 1,
        shape,
        "撤销 重做 匿名预览",
      );
    } else console.log("PASS", s.name);
  }
  await click("edit");
  assert.equal(await p.locator(".shades button").count(), 12);
  await click("color:11");
  await p.waitForSelector("[data-a=save]:enabled");
  await click("merchant");
  await click("catalog");
  assert.equal(await p.locator("article").count(), 12);
  await click("pick:11");
  assert.ok((await p.innerText("dialog")).includes(styles[11].name));
  assert.deepEqual(errors, []);
  console.log("PASS merchant and shade selection");
} finally {
  await b.close();
  ui.close();
  await backend.stop();
  await rm(dir, { recursive: true, force: true });
}
