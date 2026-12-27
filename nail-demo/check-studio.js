import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { start } from "./server.js";
const root = await mkdtemp(tmpdir() + "/studio-");
const service = await start(root, 0, () => {});
let browser;
try {
  browser = await chromium.launch({ channel: "chrome" });
  const page = await browser.newPage({
    viewport: { width: 1280, height: 850 },
  });
  page.setDefaultTimeout(15000);
  page.on("pageerror", (err) => console.error(err.message));
  const bill = async (text) =>
    page
      .locator("#bill section:last-child")
      .filter({ hasText: text })
      .waitFor();
  const click = (s) => page.locator(s).first().click();
  await page.goto(service.origin, { waitUntil: "domcontentloaded" });
  await click(".palette");
  await bill("已知小计¥128");
  assert.equal(await page.locator("[data-finger]").count(), 5);
  await click("[data-finger=L4]");
  await click("[data-color=S07]");
  await bill("已知小计¥138");
  await page.screenshot({ path: "studio.png", fullPage: true });
  await click("[data-state=none]");
  await bill("试算总价¥138");
  console.log("PASS B3 Chrome: V1 128 -> L4 S07 V2 138 pending -> total 138");
  await page.reload();
  await bill("试算总价¥138");
  await click('[data-rev="1"]');
  await bill("已知小计¥128");
  await click('[data-rev="2"]');
  await bill("试算总价¥138");
  console.log("PASS B3 Chrome: reload, V1 and V2 restored");
  let release, ready, done;
  const hold = new Promise((r) => (release = r)),
    started = new Promise((r) => (ready = r)),
    finished = new Promise((r) => (done = r));
  await page.route("**/api/v1/estimates", async (route) => {
    const response = await route.fetch();
    if (route.request().postDataJSON().removal_state === "required") {
      ready();
      await hold;
      await route.fulfill({ response });
      done();
    } else await route.fulfill({ response });
  });
  await click("[data-state=required]");
  await started;
  await click("[data-state=unknown]");
  await bill("已知小计¥138");
  release();
  await finished;
  await page.waitForLoadState("networkidle");
  assert.match(await page.innerText("#bill"), /已知小计/);
  assert.ok(!(await page.innerText("#bill")).includes("158"));
  console.log(
    "PASS B3 Chrome: delayed 158 response cannot overwrite 138 pending",
  );
  await page.unroute("**/api/v1/estimates");
  const slow = new Promise((r) => (release = r)),
    sent = new Promise((r) => (ready = r)),
    returned = new Promise((r) => (done = r));
  await page.route("**/api/v1/estimates", async (route) => {
    const response = await route.fetch();
    ready();
    await slow;
    await route.fulfill({ response });
    done();
  });
  await click("[data-state=required]");
  await sent;
  await click('[data-rev="1"]');
  await bill("已知小计¥128");
  release();
  await returned;
  await page.waitForLoadState("networkidle");
  assert.ok((await page.innerText("#bill")).includes("128"));
  console.log("PASS B3 Chrome: delayed V2 response ignored on V1");
  await click('[data-rev="2"]');
  await bill("试算总价¥158");
  await click("#merchant");
  await page.waitForSelector("article");
  assert.equal(await page.locator("#bill").count(), 0);
  await click("#customer");
  await bill("试算总价¥158");
  console.log("PASS B3 Chrome: role isolation, customer recovery");
} finally {
  await browser?.close();
  await service.stop();
  await rm(root, { recursive: true, force: true });
}
