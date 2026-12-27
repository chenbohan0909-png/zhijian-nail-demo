import { chromium } from "playwright-core";
import { source } from "./real/inputs.js";
import assert from "node:assert/strict";
const browser = await chromium.launch({ channel: "chrome" });
try {
  const p = await browser.newPage({ viewport: { width: 390, height: 844 } });
  p.setDefaultTimeout(70000);
  let jobs = 0;
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  await p.route("**/api/v1/try-ons", (route) => {
    jobs++;
    return route.abort();
  });
  const click = async (a) => {
    await p
      .locator('[data-a="' + a + '"]:visible')
      .last()
      .click();
    await p.waitForFunction(() => !document.body.dataset.busy);
  };
  await p.goto("http://127.0.0.1:4329/");
  await p.locator("article").first().waitFor();
  await click("star-proof");
  await p.locator(".star-proof img").last().evaluate(el=>el.decode());
  await click("close");
  await click("pick:9");
  assert.ok((await p.innerText("body")).includes("Seedream 5.5"));
  const chooser = p.waitForEvent("filechooser");
  await click("file");
  await (await chooser).setFiles(process.argv[2] || source(0));
  await p.getByText("已自动识别 5 枚指甲").waitFor();
  assert.equal(await p.locator("#mark").count(), 0);
  assert.equal(
    await p.evaluate(() => document.documentElement.scrollWidth),
    390,
  );
  let message = "";
  p.once("dialog", (d) => {
    message = d.message();
    return d.dismiss();
  });
  await click("start");
  assert.match(message, /圣诞礼盒/);
  assert.match(message, /计费/);
  assert.equal(jobs, 0);
  assert.deepEqual(errors, []);
  console.log(
    "PASS 4329 mobile picker, auto-detection, reference consent, cancellation, zero POST",
  );
  await click("delete");
  await click("remove");
} finally {
  await browser.close();
}
