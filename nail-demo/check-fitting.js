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
  const upload = async (n) =>
    page.locator("#fitting input").setInputFiles({
      name: "sample.png",
      mimeType: "image/png",
      buffer: await sharp({
        create: { width: n, height: n, channels: 3, background: "#dcaf9c" },
      })
        .png()
        .toBuffer(),
    });
  await page.goto(service.origin);
  await upload(480);
  await page.waitForSelector("#removePhoto");
  await upload(100);
  await page.getByText(/原照已保留/).waitFor();
  await click(".palette");
  await wait("手照已就绪");
  await page.selectOption("#fitting select", "slow");
  await click("#generate");
  await wait("排队");
  await runner.tick();
  await wait("正在生成");
  await click("[data-color=S07]");
  await wait("手照已就绪");
  await click("#generate");
  await wait("排队");
  await runner.tick();
  const [j1, j2] = await jobs();
  assert.equal(j1.hand_id, j2.hand_id);
  assert.notEqual(j1.version_id, j2.version_id);
  await page.reload();
  await wait("正在生成");
  await finish(j2.id);
  await wait("生成完成");
  const url = await image();
  assert.ok(url.endsWith((await jobs())[1].result_id));
  await finish(j1.id);
  await page.waitForTimeout(1100);
  assert.equal(await image(), url);
  assert.match(await page.innerText("#title"), /V2/);
  const completed = await jobs();
  assert.equal(completed.length, 2);
  assert.ok(completed[0].finished_at > completed[1].finished_at);
  console.log(
    "PASS C3 Chrome: queued/running, refresh resumes, J2 before J1, V2 result retained, 2 dispatches",
  );
  await page.screenshot({ path: "fitting.png", fullPage: true });
  await page.selectOption("#fitting select", "failed");
  await click("#generate");
  await wait("排队");
  await runner.tick();
  await finish((await jobs()).at(-1).id);
  await wait("生成失败");
  assert.equal(await image(), url);
  assert.equal((await jobs()).at(-1).result_id, null);
  await click("#generate");
  await wait("排队");
  await runner.tick();
  await finish((await jobs()).at(-1).id);
  await wait("生成完成");
  assert.notEqual(await image(), url);
  console.log(
    "PASS C3 Chrome: failed output null, previous image retained, explicit retry succeeded",
  );
  page.once("dialog", (d) => d.accept());
  await click("#removePhoto");
  await page.getByText(/此版本未绑定/).waitFor();
  assert.match(await page.innerText("#title"), /V2/);
  assert.equal(await page.locator("#fitting figure:visible").count(), 0);
  console.log(
    "PASS C1 Chrome: retake preserved original, delete retained V2 without image",
  );
} finally {
  await browser?.close();
  await service.stop();
  await rm(root, { recursive: true, force: true });
}
