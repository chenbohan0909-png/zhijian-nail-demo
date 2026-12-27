import { start } from "./server.js";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import sharp from "sharp";
const root = await mkdtemp(tmpdir() + "/d-ui-");
const off = process.env.NAIL_AGENT === "0";
const app = await start(root, 0, () => {}, { delay: 100 });
let browser;
try {
  browser = await chromium.launch({ channel: "chrome" });
  const p = await browser.newPage({
    viewport: { width: 1380, height: 1040 },
    ...(off
      ? { recordVideo: { dir: root, size: { width: 1104, height: 832 } } }
      : {}),
  });
  let taskRequests = 0;
  p.on("request", (r) => {
    if (r.url().endsWith("/tasks") && r.method() === "POST") taskRequests++;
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
  const generate = async () => {
    await wait(".attempt p", "手照已就绪");
    await click("#generate");
    await wait(".attempt p", "生成完成");
  };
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
  if (off) assert.equal(await p.locator("#nail-assistant").isVisible(), false);
  await click(".palette");
  await generate();
  await compare();
  await button("保存到 A");
  await wait("#consult", "已保存至 A");
  await button("关闭", modal);
  await click("[data-color=S07]");
  await click("[data-state=none]");
  await wait("#bill", "试算总价¥138");
  await generate();
  await compare();
  await button("保存到 B");
  await wait("#consult", "已保存至 B");
  await wait("#consult", "色号不同的指位");
  await p.waitForFunction(() =>
    [...document.querySelectorAll("#consult img")].every((i) => i.naturalWidth),
  );
  await shot("D-comparison.png");
  const slots = async () =>
    (await app.db.sql`select * from saved_slots order by slot`).rows;
  const pair = await slots();
  assert.equal(pair.length, 2);
  await button("预览匿名询价");
  await wait("#consult", "商家将看到");
  await shot("D-preview.png");
  await button("确认发送询价");
  await wait("#consult", "等待美甲师回复");
  await button("暂不选择");
  console.log(
    "PASS D1/D2 Chrome: saved two versions, comparison, preview, explicit anonymous submission",
  );
  await click("#merchant");
  await button("匿名询价收件箱");
  await button("查看详情");
  const forms = modal.locator("form");
  const first = forms.nth(0),
    second = forms.nth(1);
  await second.locator("[name=yuan]").fill("138");
  await first.locator("select").first().selectOption("adjust");
  await first.locator("[name=suggestion]").fill("建议换为透棕胶");
  await first.locator("[name=fee_note]").fill("无需加价");
  await button("提交本款回复", first);
  await wait("#consult .dreply", "需调整");
  assert.equal(await second.locator("[name=yuan]").inputValue(), "138");
  await first.locator("select").first().selectOption("cannot_make");
  await first.locator("[name=reason]").fill("原色缺货，建议试戴玫瑰丝绒");
  await first.locator("select").last().selectOption({ index: 3 });
  await button("提交本款回复", first);
  await wait("#consult .dreply", "无法做");
  await second.locator("[name=yuan]").fill("138");
  await second.locator("[name=duration_min]").fill("75");
  await button("提交本款回复", second);
  await wait("#consult .dreply", "75 分钟");
  await shot("D-merchant.png");
  await button("关闭", modal);
  await click("#customer");
  await wait("#bill", "试算总价¥138");
  await button("我的询价");
  await button("查看详情");
  await wait("#consult .dreply", "75 分钟");
  assert.equal(await modal.getByText("选定此款").count(), 1);
  await button("选定此款");
  await wait("#consult", "已选定");
  await shot("D-selected.png");
  console.log(
    "PASS D3/D4 Chrome: merchant cannot_make + can_make, customer sees one eligible reply, selected without order",
  );
  await button("试戴推荐款");
  await wait("#title", "玫瑰丝绒");
  await generate();
  await compare();
  await wait("#consult", "临时方案");
  p.once("dialog", (d) => d.dismiss());
  await button("替换 A");
  await button("关闭", modal);
  assert.deepEqual(await slots(), pair);
  await button("我的询价");
  await button("查看详情");
  await button("重新询价");
  await wait("#consult", "预览匿名询价");
  await modal.locator("input[type=checkbox]").last().uncheck();
  await button("预览匿名询价");
  await button("确认发送询价");
  await wait("#consult", "等待美甲师回复");
  assert.equal((await app.db.sql`select id from inquiries`).rows.length, 2);
  console.log(
    "PASS D4 Chrome: recommended work rendered, replacement cancelled, both slots intact, re-inquired one item",
  );
  if (off) {
    assert.equal(taskRequests, 0);
    const recording = p.video();
    await p.close();
    await recording.saveAs("E-manual.webm");
    console.log(
      "PASS E2 Agent OFF: complete manual D1-D4, zero POST /tasks, E-manual.webm",
    );
  }
} finally {
  await browser?.close();
  await app.stop();
  await rm(root, { recursive: true, force: true });
}
