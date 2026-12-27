import { chromium } from "playwright-core";
import { frontend } from "../nail-ui/server.mjs";
import { start } from "./server.js";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
process.env.NAIL_LIVE_IMAGES = "0";
process.env.NAIL_LIVE_VISION = "0";
const root = await mkdtemp(tmpdir() + "/test-jewels-"),
  service = await start(root, 0, () => {}, { references: true, delay: 30 });
const ui = frontend(service.origin);
await new Promise((r) => ui.listen(0, "127.0.0.1", r));
const b = await chromium.launch({ channel: "chrome" }),
  dest = "http://127.0.0.1:" + ui.address().port;
let p;
try {
  for (const mobile of [false, true]) {
    p = await b.newPage({
      viewport: mobile
        ? { width: 390, height: 844 }
        : { width: 1440, height: 950 },
      hasTouch: mobile,
    });
    p.setDefaultTimeout(12000);
    const errors = [];
    p.on("pageerror", (e) => {
      errors.push(e.message);
      console.log("error", e.message);
    });
    p.on("response", (r) => {
      if (r.status() >= 400) console.log(r.status(), r.url());
    });
    const loc = (a) => p.locator('[data-a="' + a + '"]:visible').last();
    const click = async (a) => {
      await loc(a).click();
      await p.waitForFunction(() => !document.body.dataset.busy);
    };
    const ready = () => p.waitForSelector("[data-a=save]:enabled");
    const shot = async (t) => {
      if (process.env.FUSION_TEST_DIR)
        await p.screenshot({
          path:
            process.env.FUSION_TEST_DIR +
            "/" +
            (mobile ? "m" : "d") +
            t +
            ".jpg",
          fullPage: true,
        });
      assert.ok(
        await p.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
    };
    await p.goto(dest + "/?studio");
    await ready();
    await shot("0");
    await click("decorate");
    await p.locator('[data-piece-add="pearl"]').click();
    await p.locator('[data-piece-add="A02-3"]').click();
    await p.waitForTimeout(250);
    await p.click('[data-jump="0"]');
    assert.equal(await p.getAttribute('[data-jump="0"]', "aria-pressed"), "true");
    await p.click('[data-jump="1"]');
    assert.equal(await p.getAttribute('[data-jump="1"]', "aria-pressed"), "true");
    await shot("1");
    assert.equal(await p.locator(".j-layers image").count(), 2);
    await p.click(".j-zoom");
    await shot("2");
    await p.click(".j-zoom");
    await p.click("[data-j=delete]");
    await p.click("[data-j=undo]");
    assert.equal(await p.locator(".j-layers image").count(), 2);
    const svg = await p.locator(".j-layers").boundingBox();
    const from = await p.locator(".j-layers image").last().boundingBox();
    await p.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await p.mouse.down();
    await p.mouse.move(svg.x + svg.width * 0.79, svg.y + svg.height * 0.2, {
      steps: 8,
    });
    await p.mouse.up();
    assert.match(await p.innerText(".j-target"), /食指/);
    await p.locator("[data-prop=size]").press("ArrowDown");
    await p.locator("[data-prop=angle]").press("ArrowRight");
    await click("fuse");
    await ready();
    await shot("3");
    assert.equal(await p.locator(".fixed-charms image").count(), 2);
    await click("undo");
    await ready();
    assert.equal(await p.locator(".fixed-charms image").count(), 0);
    await click(
      "redo:" +
        (await p
          .locator('[data-a^="redo:"]')
          .evaluate((x) => x.dataset.a.split(":")[1])),
    );
    await ready();
    await click("adjust-jewels");
    await p.waitForSelector(".j-layers image");
    assert.equal(await p.locator(".j-layers image").count(), 2);
    await click(
      await p.locator('[data-a^="redo:"]').evaluate((x) => x.dataset.a),
    );
    await ready();
    await click("state:none");
    await click("quote-now");
    await p
      .getByText(/追加贴饰/)
      .first()
      .waitFor();
    assert.match(await p.innerText("dialog"), /白珍珠/);
    await click("close");
    await click("compare");
    assert.equal(await p.locator(".fixed-charms image").count(), 2);
    await click("slot-info:0");
    assert.match(await p.innerText("dialog"), /白珍珠/);
    await click("close");
    assert.deepEqual(errors, []);
    console.log("PASS", mobile ? "mobile" : "desktop");
    await p.close();
  }
} catch (e) {
  console.log((await p.innerText("body")).slice(-430));
  throw e;
} finally {
  await b.close();
  ui.close();
  await service.stop();
  await rm(root, { recursive: true, force: true });
}
