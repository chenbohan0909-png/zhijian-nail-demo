import { chromium } from "playwright-core";
import { frontend } from "../nail-ui/server.mjs";
import { start } from "./server.js";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
import sharp from "sharp";
process.env.NAIL_LIVE_IMAGES = "0";
process.env.NAIL_LIVE_VISION = "0";
process.env.NAIL_PLAN = "v2-cached";
const root = await mkdtemp(tmpdir() + "/fusion-ui-");
const sample = "../图像模型横评/新版D新手照实测/";
let calls = 0,
  guide;
const provider = {
  async submit(hand, reference, prompt) {
    assert.ok(reference);
    if (calls) {
      assert.match(prompt, /局部写实融合/);
      guide = hand;
    }
    return "offline_" + ++calls;
  },
  async inspect(id) {
    return {
      status: "completed",
      bytes:
        id === "offline_1"
          ? await readFile(sample + "2-raw.png")
          : await sharp(guide).modulate({ brightness: 0.96 }).png().toBuffer(),
    };
  },
};
const service = await start(root, 0, () => {}, {
  references: true,
  delay: 40,
  imageProvider: provider,
});
const ui = frontend(service.origin);
await new Promise((r) => ui.listen(0, "127.0.0.1", r));
const browser = await chromium.launch({ channel: "chrome" }),
  base = "http://127.0.0.1:" + ui.address().port;
const p = await (
  await browser.newContext({
    viewport: { width: 1366, height: 960 },
    hasTouch: true,
  })
).newPage();
const errors = [];
p.on("pageerror", (e) => errors.push(e.message));
p.on("response", (r) => {
  if (r.status() >= 400) errors.push(r.status() + " " + r.url());
});
p.setDefaultTimeout(70000);
const act = (a) => p.locator('[data-a="' + a + '"]:visible').last();
const click = async (a) => {
  await act(a).click();
  await p.waitForFunction(() => !document.body.dataset.busy);
};
const ready = () => p.waitForSelector("[data-a=save]:enabled");
const shot = async (name) => {
  if (process.env.FUSION_TEST_DIR)
    await p.screenshot({
      path: process.env.FUSION_TEST_DIR + "/" + name + ".jpg",
      fullPage: true,
    });
};
try {
  await p.goto(base);
  await click("pick:2");
  await p.setInputFiles("#file", sample + "hand.jpg");
  await p.getByText("已自动识别 5 枚指甲").waitFor();
  p.once("dialog", (d) => d.accept());
  await click("start");
  await ready();
  await click("edit");
  await click("decorate");
  await p.locator("[data-piece-add=pearl]").tap();
  const pt = await p.locator(".j-layers image").boundingBox();
  const src = await p.locator('[data-piece-add="A02-3"]').boundingBox();
  await p.mouse.move(src.x + src.width / 2, src.y + src.height / 2);
  await p.mouse.down();
  await p.mouse.move(pt.x + pt.width / 2 - 4, pt.y + pt.height / 2 + 8, {
    steps: 14,
  });
  await p.mouse.up();
  assert.equal(await p.locator(".j-layers image").count(), 2);
  await p.click(".j-zoom");
  await shot("live-placement");
  await p.click(".j-zoom");
  let question = "";
  p.once("dialog", (d) => {
    question = d.message();
    return d.dismiss();
  });
  await click("fuse");
  assert.match(question, /AI 融合/);
  assert.equal(calls, 1);
  assert.equal(await p.locator(".j-layers image").count(), 2);
  console.log("PASS cancel kept both layers, no submission");
  await p.setViewportSize({ width: 390, height: 844 });
  await shot("live-mobile");
  p.once("dialog", (d) => d.accept());
  await click("fuse");
  await ready();
  await p.locator("img.output").evaluate((e) => e.decode());
  assert.equal(calls, 2);
  assert.match(await p.innerText(".tag"), /AI 融合/);
  await shot("live-result");
  await click("jewel-detail");
  await p.locator("img.j-closeup").evaluate((e) => e.decode());
  assert.ok(await p.locator("img.output").isHidden());
  await shot("live-detail");
  await click("jewel-detail");
  assert.ok(await p.locator("img.output").isVisible());
  await p.reload();
  await ready();
  assert.match(await p.innerText(".tag"), /AI 融合/);
  await p.setViewportSize({ width: 1366, height: 960 });
  await click("jewel-detail");
  await p.locator("img.j-closeup").evaluate((e) => e.decode());
  await click("jewel-detail");
  await click("decorate");
  assert.ok((await act("jewel-detail").count()) === 0);
  await p.click(".j-zoom");
  await p.getByRole("button", { name: "全手", exact: true }).waitFor();
  await click("swatches");
  assert.equal(calls, 2);
  await p.setViewportSize({ width: 390, height: 844 });
  await click("state:none");
  await click("quote-now");
  await p
    .getByText(/追加贴饰/)
    .first()
    .waitFor();
  assert.match(await p.innerText("dialog"), /珠光蝴蝶结/);
  await click("confirm");
  await p.getByText("等待美甲师答复").first().waitFor();
  const m = await p.context().newPage();
  await m.goto(base + "/?merchant");
  await m.getByText("发送报价").first().waitFor();
  assert.match(await m.innerText("body"), /白珍珠/);
  const no = (await service.db.sql`SELECT public_no FROM inquiries`).rows[0]
    .public_no;
  const view = await m.evaluate(
    async (n) =>
      (
        await fetch("/api/v1/merchant/inquiries/" + n, {
          headers: { "X-Studio-View": "merchant" },
        })
      ).json(),
    no,
  );
  assert.doesNotMatch(
    JSON.stringify(view),
    /hand_asset|result_url|detail_url|version_id|\.png|\.jpg/,
  );
  assert.equal(view.items[0].requirements.charms.length, 2);
  await shot("live-inbox");
  assert.deepEqual(errors, []);
  console.log(
    "PASS upload, placement, touch, palette drag, model adapter, reload, quote, anonymous merchant instructions",
  );
} catch (e) {
  console.log(errors, (await p.innerText("body")).slice(-420));
  await shot("failure");
  throw e;
} finally {
  await browser.close();
  ui.close();
  await service.stop();
  await rm(root, { recursive: true, force: true });
}
