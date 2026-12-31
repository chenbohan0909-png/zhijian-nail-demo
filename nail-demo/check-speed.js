// Offline only. Chrome and the local hand detector must be installed.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";
import sharp from "sharp";
import { frontend } from "../nail-ui/server.mjs";
import { start } from "./server.js";
import { nextReadMs } from "./real/online.js";
import { transportImages } from "./real/provider.js";
import { blendTips } from "./real/tip-blend.js";

process.env.NAIL_LIVE_IMAGES = "0";
process.env.NAIL_LIVE_VISION = "0";
const root = await mkdtemp(join(tmpdir(), "nail-speed-"));
const sample = "../nail-ui/public/hand.jpg";
const photo = await readFile(sample);
const ref = await readFile("../nail-ui/public/ref-925c7976.jpg");
const encoded = await transportImages(photo, ref);
const old = await Promise.all([photo, ref].map(async b =>
  (await sharp(b).jpeg({ quality: 96 }).toBuffer()).toString("base64").length));
const bytes = encoded.reduce((n, data) => n + data.split(",")[1].length, 0);
assert.ok(bytes < old[0] + old[1]);
console.log("PASS payload bytes", old[0] + old[1], "->", bytes);
assert.equal(nextReadMs(17000, 300, 0), 1500);
assert.equal(nextReadMs(17000, 4000, 0), 500);
assert.equal(nextReadMs(46000, 300, 0), 1500);
assert.equal(nextReadMs(95000, 300, 0), 4700);
assert.ok(nextReadMs(0, 0, 3) > nextReadMs(0, 0, 1));

// Four distinct detections plus a duplicate must never pass the new view.
// A real fifth detection can complete the same job without another submit.
const nails = {};
for (let i = 1; i <= 5; i++) {
  const x = 180 * i;
  nails[i] = { axis: [0,-1], score: .9, bounds: [x, 320, x+54, 410],
    poly: [[x,320],[x+54,320],[x+54,410],[x,410]] };
}
const { width, height } = await sharp(photo).metadata();
const input = { width, height, nails };
const view = candidates => ({ width, height, candidates, alternate: [] });
const plates = Object.values(nails);
const recover = (last) => blendTips(photo, input, photo, view(plates.slice(0,4)),
  null, true, async () => view([]), null, true, async () => view([last]));
await assert.rejects(recover(nails[4]), /OUTPUT_INVALID/);
await assert.rejects(recover({ ...nails[5], score: .1 }), /OUTPUT_INVALID/);
const [mask] = await recover(nails[5]);
assert.equal((await sharp(mask).metadata()).width, width);
console.log("PASS rotated-view recovery requires five distinct, confident nail beds");

let submits = 0, reads = 0, release;
const pause = new Promise(resolve => { release = resolve; });
const service = await start(root, 0, () => {}, {
  references: true,
  imageProvider: {
    async submit() { return "offline_" + ++submits; },
    async inspect(id, downloading) {
      assert.equal(id, "offline_1");
      if (++reads === 1) throw Error("DELIVERY_UNKNOWN");
      downloading();
      await pause;
      return { status: "failed" };
    },
  },
});
const ui = frontend(service.origin);
await new Promise(resolve => ui.listen(0, "127.0.0.1", resolve));
const browser = await chromium.launch({ channel: "chrome" });
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
const errors = [];
let loads = 0, paid = 0;
page.on("pageerror", e => errors.push(e.message));
page.on("request", r => {
  if (r.method() === "GET" && r.url().includes("/api/v1/assets/")) loads++;
  if (r.method() === "POST" && r.url().endsWith("/try-ons") && r.postDataJSON().scenario === "live") paid++;
});
const action = a => page.locator('button[data-a="' + a + '"]:visible').last();
const idle = () => page.waitForFunction(() => !document.body.dataset.busy);
const click = async a => { await action(a).click(); await idle(); };
const verify = async file => {
  const warm = page.waitForResponse(r => r.url().endsWith("/try-ons/prepare"));
  const scanned = page.waitForResponse(r => r.url().endsWith("/locate"));
  const chooser = page.waitForEvent("filechooser");
  await page.locator("#drop").click({ position: { x: 24, y: 24 } });
  await (await chooser).setFiles(file);
  assert.equal((await warm).status(), 200);
  const res = await scanned;
  assert.equal(res.status(), 200);
  assert.equal((await res.json()).scene.frames.length, 5);
  await idle();
  await page.getByText("已自动识别 5 枚指甲").waitFor();
  assert.ok(await action("start").isEnabled());
  assert.equal(paid, 0);
};
page.setDefaultTimeout(70000);
try {
  await page.goto("http://127.0.0.1:" + ui.address().port);
  await click("pick:2");
  await page.setInputFiles("#file", { name: "bad.jpg", mimeType: "image/jpeg", buffer: Buffer.from("bad") });
  await page.locator(".upload-error").waitFor();
  assert.equal(await action("start").count(), 0);
  console.log("PASS unreadable photo stays actionable");
  await verify({ name: "mislabeled.png", mimeType: "image/png", buffer: photo });
  console.log("PASS JPEG with a PNG filename");
  if (process.platform === "darwin") {
    const path = join(root, "phone.heic");
    execFileSync("/usr/bin/sips", ["-s", "format", "heic", sample, "--out", path]);
    await verify(path);
    console.log("PASS macOS HEIC, picker and five-nail scan");
  }
  const large = await sharp(photo).resize(5000, 5000).jpeg({ quality: 100, chromaSubsampling: "4:4:4" }).toBuffer();
  assert.ok(large.length > 8 * 1024 * 1024 && large.length < 24 * 1024 * 1024);
  const selected = performance.now();
  await verify({ name: "large.jpg", mimeType: "image/jpeg", buffer: large });
  const recognized = performance.now();
  await click("fast");
  await page.waitForSelector("[data-a=save]:enabled", {timeout: 10000});
  await page.locator(".canvas img.output").evaluate(img => img.decode());
  assert.equal(paid, 0);
  assert.equal(submits, 0);
  console.log("PASS 25 MP photo", large.length, "bytes, local total ms", Math.round(performance.now() - selected),
    "after scan ms", Math.round(performance.now() - recognized));
  await click("upload");
  let startTime;
  page.once("dialog", async dialog => {
    startTime = performance.now();
    await dialog.accept();
  });
  await click("start");
  const quick = page.locator(".quick-photo");
  await quick.locator("img").evaluate(img => img.decode());
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  const ms = Math.round(performance.now() - startTime);
  assert.equal(await quick.locator(".paint > g").count(), 5);
  assert.equal(await action("save").isEnabled(), false);
  assert.equal(await action("quote-now").isEnabled(), false);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const first = loads;
  console.log("PASS preview after confirmation (ms)", ms);
  await page.getByText("正在下载 AI 图片").waitFor();
  assert.equal(loads, first);
  await click("original");
  assert.equal(await quick.locator(".paint").isVisible(), false);
  await page.reload();
  await quick.waitFor();
  assert.equal(await quick.locator(".paint > g").count(), 5);
  release();
  await page.getByText("AI 试戴未完成").waitFor();
  assert.equal(await quick.isVisible(), true);
  assert.equal(await action("save").isEnabled(), false);
  assert.equal(submits, 1);
  assert.equal(paid, 1);
  assert.equal(reads, 2);
  assert.deepEqual(errors, []);
  console.log("PASS no image reload on poll, interrupted read, reload, failed result kept separate, one submit");
} finally {
  release();
  await browser.close();
  ui.close();
  await service.stop();
  await rm(root, { recursive: true, force: true });
}
