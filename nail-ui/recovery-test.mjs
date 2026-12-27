import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { start } from "../nail-demo/server.js";
import { frontend } from "./server.mjs";

process.env.NAIL_PLAN = "v2-cached";
process.env.NAIL_LIVE_IMAGES = "0";
process.env.NAIL_LIVE_VISION = "0";
const dir = await mkdtemp(tmpdir() + "/nail-recovery-");
let submitted = 0,
  inspected = 0;
const imageProvider = {
  async submit(hand, ref, prompt) {
    assert.match(prompt, /珍珠花嫁/);
    assert.match(prompt, /图1各甲面中心/);
    if (++submitted === 1) throw Error("DELIVERY_UNKNOWN");
    assert.equal(submitted, 2);
    return "known_job";
  },
  async inspect(id) {
    assert.equal(id, "known_job");
    if (++inspected === 1) throw Error("simulated lost connection");
    return {
      status: "completed",
      bytes: await readFile("../图像模型横评/缓存D验收/1-raw.png"),
    };
  },
};
const service = await start(dir, 0, () => {}, {
  references: true,
  imageProvider,
  delay: 0,
});
const ui = frontend(service.origin);
await new Promise((r) => ui.listen(0, "127.0.0.1", r));
const root = "http://127.0.0.1:" + ui.address().port;
const browser = await chromium.launch({ channel: "chrome" });
const errors = [];
try {
  for (const known of [false, true]) {
    const p = await browser.newPage({
      viewport: known
        ? { width: 390, height: 844 }
        : { width: 1366, height: 900 },
    });
    p.setDefaultTimeout(45000);
    p.on("dialog", (d) => d.accept());
    p.on("pageerror", (e) => errors.push(e.message));
    const click = async (a) => {
      await p
        .locator('[data-a="' + a + '"]:visible')
        .last()
        .click();
      await p.waitForFunction(() => !document.body.dataset.busy);
    };
    try {
      await p.goto(root);
      await click("pick:5");
      await p.setInputFiles(
        "#file",
        "../图像模型横评/RunningHub星夜薄巧/01-hand.png",
      );
      await p.getByText("已自动识别 5 枚指甲").first().waitFor();
      await click("start");
      if (!known) {
        await p
          .getByText(/没有收到平台任务号/)
          .first()
          .waitFor();
        assert.equal(
          await p.locator(".veil [data-a=retry],.veil [data-a=check]").count(),
          0,
        );
        assert.equal(submitted, 1);
        console.log("PASS desktop missing ID never resubmits");
      } else {
        await p.getByText("继续查询原任务").first().waitFor();
        await click("check");
        await p.waitForFunction(
          () => document.querySelector("img.output")?.naturalWidth > 0,
        );
        assert.equal(submitted, 2);
        assert.equal(inspected, 2);
        assert.equal(
          (await service.db.sql`SELECT live_remaining FROM stores`).rows[0]
            .live_remaining,
          48,
        );
        console.log(
          "PASS mobile resumes saved ID and displays long nails with one quota reservation",
        );
      }
    } catch (e) {
      console.log((await p.innerText("body")).slice(-450), errors);
      throw e;
    } finally {
      await p.close();
    }
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  await new Promise((r) => ui.close(r));
  await service.stop();
  await rm(dir, { recursive: true, force: true });
}
