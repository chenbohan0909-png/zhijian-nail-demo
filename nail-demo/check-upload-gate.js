// Real local UI, no submissions. Always intercept the generation endpoint.
import { chromium } from "playwright-core";
import { readdir } from "node:fs/promises";
import assert from "node:assert/strict";
const folder = "../阶段二验收/手照/";
const browser = await chromium.launch({ channel: "chrome" });
try {
  const p = await browser.newPage({ viewport: { width: 390, height: 844 } });
  p.setDefaultTimeout(65000);
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  let jobs = 0;
  await p.route("**/api/v1/try-ons", (r) => {
    jobs++;
    return r.abort();
  });
  const button = (a) => p.locator('[data-a="' + a + '"]:visible').last();
  const click = async (a) => {
    await button(a).click();
    await p.waitForFunction(() => !document.body.dataset.busy);
  };
  await p.goto("http://127.0.0.1:4329/");
  await click("pick:4");
  for (const file of (await readdir(folder))
    .filter((x) => /^([XH]\d+)\.(jpg|png)$/.test(x))
    .sort()) {
    const rejected = file.startsWith("X");
    const loaded = p.waitForResponse((r) => r.url().endsWith("/locate"));
    await p.setInputFiles("#file", folder + file);
    assert.equal((await loaded).status(), rejected ? 422 : 200);
    await p
      .getByText(rejected ? /未识别到完整五指/ : /已自动识别 5 枚指甲/)
      .first()
      .waitFor();
    await p.waitForFunction(() => !document.body.dataset.busy);
    assert.equal(await p.locator("#mark").count(), 0);
    if (rejected)
      assert.equal(
        await p.locator('[data-a="start"]:visible:enabled').count(),
        0,
      );
    else {
      assert.equal(await button("start").isEnabled(), true);
      let message = "";
      p.once("dialog", (d) => {
        message = d.message();
        return d.dismiss();
      });
      await click("start");
      assert.match(message, /星夜薄巧/);
      assert.match(message, /计费/);
    }
    await click("delete");
    await click("remove");
    assert.equal(jobs, 0);
    assert.deepEqual(errors, []);
    console.log(
      "PASS",
      file,
      rejected ? "retake, generation blocked" : "5 nails, consent cancelled",
      "removed, 0 submissions",
    );
  }
} finally {
  await browser.close();
}
