import { chromium } from "playwright-core";
import { pathToFileURL } from "node:url";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
const folder = "../阶段二验收/";
const b = await chromium.launch({ channel: "chrome" });
try {
  const p = await b.newPage({ viewport: { width: 1400, height: 970 } });
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("request", (q) => {
    if (q.url().startsWith("http")) errors.push("external request");
  });
  p.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text().slice(0, 150));
  });
  await p.goto(pathToFileURL(folder + "验收工作台.html").href);
  p.setDefaultTimeout(7000);
  await p.evaluate(() =>
    Promise.all(
      [...document.images].filter((im) => im.src).map((i) => i.decode()),
    ),
  );
  assert.equal(await p.locator("#tabs button").count(), 12);
  assert.equal(await p.locator("#gallery img").count(), 8);

  for (let i = 0; i < 12; i++) {
    await p.locator("#tabs button").nth(i).click();
    await p.evaluate(() =>
      Promise.all(
        ["hand", "reference"].map((k) => document.getElementById(k).decode()),
      ),
    );
    assert.ok(
      (await p.innerText("#heading")).includes(
        "P" + String(i + 1).padStart(2, "0"),
      ),
    );
  }
  await p.locator("#tabs button").nth(0).click();
  await p.click("#hand");
  await p.click("#two");
  assert.equal(
    await p.evaluate(() => document.querySelector("#full").width),
    1000,
  );
  await p.click("#close");
  await p.setInputFiles("#pic", folder + "手照/H01.jpg");
  await p.locator("#out img").waitFor();
  for (let i = 0; i < 6; i++)
    await p.selectOption("#v" + i, i === 5 ? "无" : "4");
  assert.match(await p.innerText("#grade"), /80 分 · 合格/);
  for (let i = 0; i < 5; i++)
    await p.selectOption("#v" + i, i === 0 ? "3" : "5");
  assert.match(await p.innerText("#grade"), /88 分 · 待补证据/);
  await p.fill("#v10", "仅测试评分控件");
  assert.match(await p.innerText("#grade"), /88 分 · 不合格/);
  await p.selectOption("#v0", "5");
  assert.match(await p.innerText("#grade"), /100 分 · 目标档/);
  await p.selectOption("#v5", "R2");
  assert.match(await p.innerText("#grade"), /100 分 · 不合格/);
  await p.click("#next");
  assert.equal(await p.inputValue("#v0"), "");
  let [download] = await Promise.all([
    p.waitForEvent("download"),
    p.click("#export"),
  ]);
  const csv = await readFile(await download.path(), "utf8");
  assert.equal(csv.split("\r\n").length, 13);
  assert.ok(csv.includes("仅测试评分控件"));
  await p.setViewportSize({ width: 390, height: 844 });
  assert.equal(
    await p.evaluate(() => document.documentElement.scrollWidth),
    390,
  );

  assert.deepEqual(errors, []);
  console.log(
    "PASS 12 paired references, 8 hand photos, zoom, local file import, scoring 80/88/100, veto, isolation, 12-row CSV export, mobile width, no network",
  );
} finally {
  await b.close();
}
