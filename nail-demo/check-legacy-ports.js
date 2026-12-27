import { chromium } from "playwright-core";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
import { start } from "./server.js";
import { frontend } from "../nail-ui/server.mjs";
process.env.NAIL_LIVE_IMAGES = "0";
process.env.NAIL_LIVE_VISION = "0";
const dir = await mkdtemp(tmpdir() + "/nail-ports-");
const svc = await start(dir, 4317, () => {}, { delay: 50 });
const ui = frontend(svc.origin);
await new Promise((r) => ui.listen(4328, "127.0.0.1", r));
const b = await chromium.launch({ channel: "chrome" });
try {
  const errors = [];
  const ctx = await b.newContext();
  const p = await ctx.newPage();
  p.on("pageerror", (e) => errors.push(e.message));
  const c = (s) => p.locator(s).first().click();
  await p.goto(svc.origin);
  await p.waitForSelector("article:nth-child(3)");
  await c(".actions button");
  await c(".actions button:last-child");
  for (let index = 0; index < 4; index++)
    await p.locator("select[aria-label=排序]").selectOption({ index });
  for (let i = 0; i < 3; i++) await p.locator("article .like").nth(i).click();
  await c(".switch");
  assert.equal(await p.locator("article").count(), 3);
  await c(".switch");
  await c("#open");
  await c("#history button");
  for (let i = 0; i < 3; i++) {
    await p.locator("article .cover").nth(i).click();
    await c("#history button");
  }
  await c("#merchant");
  await p.waitForSelector("#merchant[aria-pressed=true]");
  await c("#open");
  await c("#close");
  for (let i = 0; i < 3; i++) {
    await p.locator("article .palette").nth(i).click();
    assert.equal(await p.locator("#hands button").count(), 10);
    await c("#save");
  }
  await c("#customer");
  await p.waitForSelector("#customer[aria-pressed=true]");
  console.log(
    "PASS 4317 hero, favorites, 4 sort orders, all cards, pricing for 3 templates, ten fingers, roles",
  );
  await p.goto("http://127.0.0.1:4328/?replay");
  const tab = ctx.waitForEvent("page");
  await c('dialog a[href*="4329"]');
  const h = await tab;
  await h.waitForSelector("#h01", { state: "attached" });
  await h.close();
  await c("dialog [data-a=close]");
  await c("[data-a=sample]");
  await c("[data-a=start]");
  await p.waitForSelector("[data-a=save]:enabled");
  assert.deepEqual(errors, []);
  console.log("PASS 4328 -> 4329 H01 link, 4328 -> 4317 proxy and sample");
} finally {
  await b.close();
  ui.close();
  await svc.stop();
  await rm(dir, { recursive: true, force: true });
}
