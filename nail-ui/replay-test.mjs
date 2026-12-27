import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { start } from "../nail-demo/server.js";
import { source } from "../nail-demo/real/inputs.js";
import { frontend } from "./server.mjs";
const dir = await mkdtemp(tmpdir() + "/studio-replay-");
const service = await start(dir, 0, () => {}, { delay: 100 });
const ui = frontend(service.origin);
await new Promise((r) => ui.listen(0, "127.0.0.1", r));
const root = "http://127.0.0.1:" + ui.address().port;
const b = await chromium.launch({ channel: "chrome" });
const p = await b.newPage();
p.setDefaultTimeout(20000);
const click = async (a) => {
  await p
    .locator('[data-a="' + a + '"]:visible')
    .last()
    .click();
  await p.waitForFunction(() => !document.body.dataset.busy);
};
const check = async (t) => {
  await p.waitForSelector("[data-a=save]:enabled");
  await p.waitForFunction(
    () => document.querySelector("img.output")?.naturalWidth > 0,
  );
  assert.match(await p.innerText(".tag"), t);
  const result = await p.locator("img.output").getAttribute("src");
  const row = (await service.db.sql`SELECT config FROM jobs WHERE result_id=${result.split("/").at(-1)}`).rows[0];
  assert.match(row.config, t.test("Seedream") ? /^seedream-5\.5-locked-v9\// : /^local-brown-v4$/);
  console.log("PASS image decoded", row.config.split("/")[0]);
};
try {
  await p.goto(root);
  await click("pick:0");
  await click("verified");
  await p.setInputFiles("#h01", source(0));
  await click("send-h01");
  await click("start");
  await check(/Seedream/);
  await click("original");
  assert.equal(await p.locator("img.output:visible").count(), 0);
  await click("original");
  await click("save");
  await click("slot:0");
  await click("edit");
  await click("color:2");
  await check(/Seedream/);
  await click("save");
  await click("slot:1");
  await click("compare");
  await p.reload();
  await p.waitForSelector(".plan");
  assert.equal(await p.locator(".output").count(), 2);
  await click("wipe");
  await p.waitForSelector(".split-image");
  await click("close");
  await click("try");
  await click("style:1");
  await check(/本地取色/);
  console.log(
    "PASS H01 sample upload, Seedream original and L4, restored pair, slider and local brown",
  );
} catch (e) {
  console.log((await p.innerText("body")).slice(-500));
  throw e;
} finally {
  await b.close();
  ui.close();
  await service.stop();
  await rm(dir, { recursive: true, force: true });
}
