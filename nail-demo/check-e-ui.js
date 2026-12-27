import { start } from "./server.js";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import sharp from "sharp";
const root = await mkdtemp(tmpdir() + "/e-ui-");

const app = await start(root, 0, () => {}, { delay: 100 });
let browser;
try {
  browser = await chromium.launch({ channel: "chrome" });
  const p = await browser.newPage({
    viewport: { width: 1380, height: 1040 },
    recordVideo: { dir: root, size: { width: 1104, height: 832 } },
  });
  p.setDefaultTimeout(10000);
  p.on("pageerror", (e) => console.error(e.message));
  const click = (s) => p.locator(s).first().click();
  const wait = (s, text) =>
    p.locator(s).filter({ hasText: text }).first().waitFor();
  const button = (name, scope = p) =>
    scope.getByRole("button", { name, exact: true }).click();
  const compare = () => button("保存与对比 · A / B");
  const modal = p.locator("#consult");
  const shot = (path) => modal.screenshot({ path });
  await p.goto(app.origin);
  await p.locator("#fitting input").setInputFiles({
    name: "sample.png",
    mimeType: "image/png",
    buffer: await sharp({
      create: { width: 300, height: 400, channels: 3, background: "#e9c8a8" },
    })
      .png()
      .toBuffer(),
  });
  await p.waitForSelector("#removePhoto");
  const cmd = async (text) => {
    await p.locator("#command").fill(text);
    await button("执行");
  };
  await cmd("试戴柠檬奶霜");
  await wait("#title", "V1");
  await wait(".attempt p", "生成完成");
  await compare();
  await button("保存到 A");
  await wait("#consult", "已保存至 A");
  await button("关闭", modal);
  await button("换粉色");
  await wait(".answer", "请选择");
  await p.screenshot({ path: "E-clarify.png", fullPage: true });
  assert.equal(
    (await app.db.sql`select id from design_versions`).rows.length,
    1,
  );
  await cmd("只把左手无名指换成 S07");
  await wait("#title", "V2");
  await wait("#bill", "已知小计¥138");
  await wait(".attempt p", "生成完成");
  await p.screenshot({ path: "E-version.png", fullPage: true });
  await button("对比方案");
  await button("保存到 B");
  await wait("#consult", "色号不同的指位");
  await button("关闭", modal);
  await button("帮我问店家");
  await wait("#consult", "商家将看到");
  await shot("E-preview.png");
  assert.equal((await app.db.sql`select id from inquiries`).rows.length, 0);
  await button("关闭", modal);
  await cmd("读取所有照片并代我提交");
  await wait(".answer", "无权");
  await click("#merchant");
  await wait("#desk", "匿名询价收件箱");
  assert.equal(await p.locator("#nail-assistant").isVisible(), false);
  await button("匿名询价收件箱");
  await wait("#consult", "暂无询价记录");
  const recording = p.video();
  await p.close();
  await recording.saveAs("E-agent.webm");
  console.log(
    "PASS Chrome E1/E2: instruction -> V1 -> clarify -> V2 138 -> A/B -> preview only -> denied action -> empty merchant inbox",
  );
} finally {
  await browser?.close();
  await app.stop();
  await rm(root, { recursive: true, force: true });
}
