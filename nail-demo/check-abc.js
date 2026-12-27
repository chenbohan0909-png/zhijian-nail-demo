import { mkdtemp, cp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { chromium } from "playwright-core";
import sharp from "sharp";
import assert from "node:assert/strict";
import { open, one, demo } from "./db.js";
import { start } from "./server.js";
const root = await mkdtemp(tmpdir() + "/abc-round-");
let browser, service;
async function migrate(path, versions) {
  const app = await open(path);
  try {
    const db = app.db;
    await db.exec(
      "CREATE TABLE IF NOT EXISTS migrations(version int primary key)",
    );
    for (const v of versions) {
      await db.exec(
        await readFile(new URL("00" + v + ".sql", import.meta.url), "utf8"),
      );
      await db.sql`insert into migrations values(${v})`;
      if (v === 1)
        await db.sql`insert into stores values(${demo},'指间造物',true)`;
    }
    return (
      await db.sql`select version from migrations order by version`
    ).rows.map((x) => x.version);
  } finally {
    await app.close();
  }
}
try {
  const snapshot = root + "/A",
    work = root + "/work";
  assert.deepEqual(await migrate(snapshot, [1]), [1]);
  assert.deepEqual(await migrate(work, [1, 2, 3, 4]), [1, 2, 3, 4]);
  await rm(work, { recursive: true });
  await cp(snapshot, work, { recursive: true });
  assert.deepEqual(await migrate(work, []), [1]);
  assert.deepEqual(await migrate(work, [2, 3]), [1, 2, 3]);
  service = await start(work, 0, () => {});
  assert.equal(
    (await one(service.db.sql`select max(version) v from migrations`)).v,
    8,
  );
  console.log("PASS isolated DB restore 004 -> 001, migration 002/003 -> 008");
  browser = await chromium.launch({ channel: "chrome" });
  const p = await browser.newPage({ viewport: { width: 1360, height: 1080 } });
  p.setDefaultTimeout(18000);
  const click = (s) => p.locator(s).first().click();
  const wait = (selector, text) =>
    p.locator(selector).filter({ hasText: text }).waitFor();
  const bill = (s) => wait("#bill section:last-child", s);
  await p.goto(service.origin);
  await click("#merchant");
  await p.waitForSelector("#merchant[aria-pressed=true]");
  await click("#customer");
  await p.waitForSelector("#customer[aria-pressed=true]");
  await p.waitForSelector("article:nth-child(3)");
  assert.equal(await p.locator("article").count(), 3);
  console.log("PASS A: customer -> merchant -> customer, 3 works");
  await p.locator("#fitting input").setInputFiles({
    name: "fixture.png",
    mimeType: "image/png",
    buffer: await sharp({
      create: { width: 400, height: 500, channels: 3, background: "#dbb697" },
    })
      .png()
      .toBuffer(),
  });
  await p.waitForSelector("#removePhoto");
  await click(".palette");
  await bill("已知小计¥128");
  await click("[data-finger=L4]");
  await click("[data-color=S07]");
  await bill("已知小计¥138");
  await click("[data-state=none]");
  await bill("试算总价¥138");
  console.log("PASS B: V1 128 -> V2 L4 S07 138 -> no removal 138");
  await wait(".attempt p", "手照已就绪");
  await click("#generate");
  await wait(".attempt p", "排队");
  await p.reload();
  await bill("试算总价¥138");
  await wait(".attempt p", "生成完成");
  await p.waitForFunction(
    () => document.querySelector("#fitting figure img")?.naturalWidth > 0,
  );
  const jobs = (
    await service.db
      .sql`select j.status,d.revision,j.hand_id=d.hand_asset_id as bound from jobs j join design_versions d on d.id=j.version_id`
  ).rows;
  assert.deepEqual(jobs, [{ status: "succeeded", revision: 2, bound: true }]);
  await p.screenshot({ path: "ABC-replay.png", fullPage: true });
  await click('[data-rev="1"]');
  await bill("已知小计¥128");
  await click('[data-rev="2"]');
  await bill("试算总价¥138");
  await wait(".attempt p", "生成完成");
  console.log(
    "PASS C: automatic worker, reload, one successful V2 job with same hand, result decoded, V1/V2 recovered",
  );
} finally {
  await browser?.close();
  await service?.stop();
  await rm(root, { recursive: true, force: true });
}
