import { styles } from "./references.js";
import { raw, region } from "./real/transfer.js";
import { refined } from "./real/finish.js";
import { chromium } from "playwright-core";
import { source, root, digest } from "./real/inputs.js";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
const info = JSON.parse(await readFile(root + "v9/verified.json"));
const browser = await chromium.launch({ channel: "chrome" });
try {
  const p = await browser.newPage({ viewport: { width: 390, height: 844 } });
  p.setDefaultTimeout(60000);
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("response", (r) => {
    if (r.status() >= 400) errors.push(r.status() + r.url());
  });
  const click = async (a) => {
    await p
      .locator('[data-a="' + a + '"]:visible')
      .last()
      .click();
    await p.waitForFunction(() => !document.body.dataset.busy);
  };
  await p.goto("http://127.0.0.1:4329/");
  await p.waitForSelector("article");
  assert.equal(await p.locator("article").count(), styles.length);
  for (const [i, style] of styles.entries()) {
    const cover = p.locator("article .cover img").nth(i);
    assert.equal(await cover.getAttribute("alt"), style.name);
    assert.equal(await cover.getAttribute("src"), style.file);
    await cover.evaluate((el) => el.decode());
    await p.locator(".pager button").last().click();
  }
  console.log("PASS all 12 covers");
  await p.screenshot({ path: "/tmp/refs-mobile.png" });
  await p.setViewportSize({ width: 1366, height: 900 });
  await p.screenshot({ path: "/tmp/refs-desktop.png", fullPage: true });
  await p.setViewportSize({ width: 390, height: 844 });
  await p.goto("http://127.0.0.1:4329/?replay");
  const h = (await refined()).H01;
  let previous;
  await p.setInputFiles("#h01", source(0));
  await click("send-h01");
  for (const name of ["H01", "L4"]) {
    if (name === "L4") await click("edit");
    await click(name === "H01" ? "start" : "color:2");
    await p.waitForSelector("[data-a=save]:enabled");
    await p.waitForFunction(
      () => document.querySelector("img.output")?.naturalWidth > 0,
    );
    const img = await p.locator("img.output").getAttribute("src");
    const response = await p.request.get(new URL(img, p.url()).href);
    const output = await raw(await response.body());
    const locked = await readFile(root + "v9/" + name + ".png");
    assert.equal(digest(locked), info[name].result);
    const reference = await raw(locked);
    for (const id of [2, 4]) {
      const f = await region(h.nails[id], h);
      f.each((x, y, m, i) => assert.equal(output[i], reference[i]));
    }
    if (previous) {
      const allowed = new Set();
      (await region(h.nails[4], h)).each((x, y, m, i) => allowed.add(i));
      assert.notDeepEqual(output, previous);
      for (let i = 0; i < output.length; i++)
        if (output[i] !== previous[i]) assert.ok(allowed.has(i - (i % 3)));
    }
    previous = output;
    console.log(
      "PASS",
      name,
      "v9",
      await p.evaluate(() => [
        document.documentElement.scrollWidth,
        innerWidth,
      ]),
    );
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
