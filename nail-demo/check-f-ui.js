import { source, root as evidence } from "./real/inputs.js";
import { start } from "./server.js";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import sharp from "sharp";
const root = await mkdtemp(tmpdir() + "/c-ui-");
const service = await start(root, 0, () => {}, { manual: true, delay: 1000 });
const { runner, db } = service;
let browser;
try {
  browser = await chromium.launch({ channel: "chrome" });
  const page = await browser.newPage({
    viewport: { width: 1360, height: 1080 },
  });
  page.setDefaultTimeout(12000);
  page.on("pageerror", (e) => console.error(e.message));
  const click = (s) => page.locator(s).first().click();
  const wait = (text) =>
    page.locator(".attempt p").filter({ hasText: text }).waitFor();
  const image = async () =>
    page.locator("#fitting figure img").getAttribute("src");
  const jobs = async () =>
    (await db.sql`SELECT * FROM jobs ORDER BY created_at`).rows;
  const finish = async (id) => {
    await db.sql`update jobs set submitted_at=now()-interval '8 seconds' where id=${id}`;
    await runner.tick();
  };
  await page.goto(service.origin);
  await page.locator("#fitting input").setInputFiles(source(0));
  await page.waitForSelector("#removePhoto");
  await click(".palette");
  for (const step of [1, 2]) {
    if (step === 2) await click("[data-color=S07]");
    await wait("手照已就绪");
    await page.selectOption("#fitting select", "verified");
    await click("#generate");
    await wait("排队");
    await runner.tick();
    await finish((await jobs()).at(-1).id);
    await wait("生成完成");
    await page
      .locator("figure img")
      .first()
      .evaluate((el) => el.decode());
    assert.match(await page.innerText("#fitting figcaption"), /Seedream/);
    assert.ok((await image()).endsWith((await jobs()).at(-1).result_id));
    await page.screenshot({
      path: evidence + "v9/V" + step + ".png",
      fullPage: true,
    });
  }
  const [a, b] = await jobs();
  assert.equal(a.hand_id, b.hand_id);
  console.log("PASS Chrome F H01 V1 V2", a.config, b.config);
} finally {
  await browser?.close();
  await service.stop();
  await rm(root, { recursive: true, force: true });
}
