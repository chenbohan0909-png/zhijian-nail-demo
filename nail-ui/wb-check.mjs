import { chromium } from "playwright-core";
import assert from "node:assert/strict";
const b = await chromium.launch({ channel: "chrome" });
try {
  const p = await b.newPage({ viewport: { width: 1366, height: 900 } });
  p.on("pageerror", console.error);
  p.setDefaultTimeout(18000);
  await p.goto("http://127.0.0.1:4328/?studio");
  const act = (a) => p.locator('[data-a="' + a + '"]').last();
  const snap = async (n) => {
    await p.evaluate(() => scrollTo(0, 0));
    await p.waitForTimeout(330);
    await p.screenshot({ path: "preview/" + n + ".jpg", quality: 93 });
  };
  await p.waitForSelector('[data-a="save"]:enabled');
  await act("color:2").hover();
  assert.match(await p.innerText(".wb-tip"), /预览中/);
  await act("color:2").click();
  await p.waitForSelector('.wb-heading em:text("V2")');
  await p.waitForSelector('[data-a="save"]:enabled');
  await act("state:none").click();
  await snap("workbench");
  await act("fees").click();
  assert.match(await p.innerText("dialog"), /138/);
  await act("close").click();
  await act("undo").click();
  await p.waitForSelector('.wb-heading em:text("V1")');
  assert.match(await p.innerText(".total"), /128/);
  await act(
    "redo:" +
      (await p
        .locator('[data-a^="redo:"]')
        .getAttribute("data-a")
        .then((x) => x.slice(5))),
  ).click();
  await p.waitForSelector('.wb-heading em:text("V2")');
  assert.match(await p.innerText(".total"), /138/);
  await p.setViewportSize({ width: 1280, height: 740 });
  await snap("laptop");
  await p.setViewportSize({ width: 390, height: 844 });
  await snap("wb-mobile");
} finally {
  await b.close();
}
