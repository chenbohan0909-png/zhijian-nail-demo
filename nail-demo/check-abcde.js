import { start } from "./server.js";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import sharp from "sharp";
const dir = await mkdtemp(tmpdir() + "/nail-abcde-");
const app = await start(dir, 0, () => {});
const rows = async (q) => (await q).rows;
const count = async () =>
  (await rows(app.db.sql`select id from inquiries`)).length;
const slots = () => rows(app.db.sql`select * from saved_slots order by slot`);
let browser;
try {
  browser = await chromium.launch({ channel: "chrome" });
  const view = { viewport: { width: 1360, height: 1040 } };
  const customer = await browser.newPage({
    ...view,
    recordVideo: { dir, size: { width: 1088, height: 832 } },
  });
  const shop = await browser.newPage(view);
  const errors = [];
  for (const p of [customer, shop]) {
    p.setDefaultTimeout(20000);
    p.on("pageerror", (e) => errors.push(e.message));
    p.on("response", (r) => {
      if (r.status() >= 500)
        errors.push(r.status() + " " + r.url().split("?")[0]);
    });
    await p.goto(app.origin);
    await p.waitForSelector("article:nth-child(3)");
  }
  const btn = (root, name) =>
    root.getByRole("button", { name, exact: true }).click();
  const wait = (page, s, text) =>
    page.locator(s).filter({ hasText: text }).first().waitFor();
  const c = (name) => btn(customer, name),
    m = (name) => btn(shop, name);
  const dialog = customer.locator("#consult"),
    inbox = shop.locator("#consult");
  await m("美甲师");
  await m("匿名询价收件箱");
  await wait(shop, "#consult", "暂无询价记录");
  await btn(inbox, "关闭");
  assert.equal(
    (
      await rows(
        app.db.sql`select distinct id from sessions where role is not null`,
      )
    ).length,
    2,
  );
  console.log(
    "PASS A: independent customer and merchant browser contexts, empty inbox, 3 works",
  );
  await customer.locator("#fitting input").setInputFiles({
    name: "test.png",
    mimeType: "image/png",
    buffer: await sharp({
      create: { width: 400, height: 500, channels: 3, background: "#e8bda9" },
    })
      .png()
      .toBuffer(),
  });
  await customer.waitForSelector("#removePhoto");
  await c("试戴柠檬奶霜");
  await wait(customer, "#bill", "已知小计¥128");
  await wait(customer, ".attempt p", "生成完成");
  await c("保存与对比 · A / B");
  await c("保存到 A");
  await wait(customer, "#consult", "已保存至 A");
  await btn(dialog, "关闭");
  await c("换粉色");
  await wait(customer, ".answer", "请选择");
  assert.equal(
    (await rows(app.db.sql`select id from design_versions`)).length,
    1,
  );
  await c("左手无名指换 S07");
  await wait(customer, "#bill", "已知小计¥138");
  await customer.reload();
  await wait(customer, ".attempt p", "生成完成");
  await c("无需卸甲");
  await wait(customer, "#bill", "试算总价¥138");
  await c("对比方案");
  await c("保存到 B");
  await wait(customer, "#consult", "色号不同的指位");
  await customer.waitForFunction(
    () =>
      document.querySelectorAll("#consult img").length === 2 &&
      [...document.querySelectorAll("#consult img")].every(
        (i) => i.naturalWidth,
      ),
  );
  const pair = await slots();
  const jobs = await rows(
    app.db.sql`select status,version_id,hand_id from jobs where kind='tryon'`,
  );
  assert.equal(jobs.length, 2);
  assert.equal(new Set(jobs.map((j) => j.hand_id)).size, 1);
  assert.ok(
    pair.every((i) =>
      jobs.some(
        (j) => j.status === "succeeded" && j.version_id === i.version_id,
      ),
    ),
  );
  assert.equal(await count(), 0);
  await dialog.screenshot({ path: "ABCDE-compare.png" });
  console.log(
    "PASS B/C/E: one hand, V1 128, clarification without write, L4 S07 V2 138, refresh, exactly two successful jobs, A/B saved",
  );
  await btn(dialog, "关闭");
  const previewResponse = customer.waitForResponse(
    (r) => r.url().endsWith("/tasks") && r.request().method() === "POST",
  );
  await c("帮我问店家");
  await wait(customer, "#consult", "商家将看到");
  const preview = (await (await previewResponse).json()).preview;
  assert.equal(await count(), 0);
  await c("确认发送询价");
  await wait(customer, "#consult", "等待美甲师回复");
  await c("暂不选择");
  assert.equal(await count(), 1);
  await m("匿名询价收件箱");
  const merchantResponse = shop.waitForResponse((r) =>
    r.url().includes("/merchant/inquiries/"),
  );
  await m("查看详情");
  const detail = await (await merchantResponse).json();
  assert.deepEqual(
    detail.items.map(({ item_id, replies, ...view }) => view),
    preview.merchant_view,
  );
  assert.doesNotMatch(
    JSON.stringify(detail),
    /asset|result_url|contact|phone|session_id|budget|job_id|estimate_id|version_id/,
  );
  const forms = inbox.locator("form"),
    a = forms.nth(0),
    b = forms.nth(1);
  await a.locator("select").first().selectOption("cannot_make");
  await a.locator("[name=reason]").fill("原款材料缺货");
  await a.locator("select").last().selectOption({ index: 3 });
  await btn(a, "提交本款回复");
  await wait(shop, ".dreply", "无法做");
  await b.locator("[name=yuan]").fill("138");
  await b.locator("[name=duration_min]").fill("75");
  await btn(b, "提交本款回复");
  await wait(shop, ".dreply", "75 分钟");
  await inbox.screenshot({ path: "ABCDE-merchant.png" });
  console.log(
    "PASS D/E: assistant preview 0 -> manual confirmation 1, merchant checklist equals preview, no private fields, two separate replies",
  );
  await c("我的询价");
  await c("查看详情");
  await wait(customer, ".dreply", "75 分钟");
  assert.equal(await dialog.getByText("选定此款").count(), 1);
  await c("选定此款");
  await wait(customer, "#consult", "已选定");
  await customer.reload();
  await wait(customer, "#bill", "试算总价¥138");
  await c("我的询价");
  await c("查看详情");
  await wait(customer, "#consult", "已选定");
  await dialog.screenshot({ path: "ABCDE-selected.png" });
  await c("试戴推荐款");
  await wait(customer, "#title", "玫瑰丝绒");
  await wait(customer, ".attempt p", "手照已就绪");
  await c("开始试戴");
  await wait(customer, ".attempt p", "生成完成");
  assert.deepEqual(await slots(), pair);
  assert.equal(await count(), 1);
  assert.equal(
    (
      await rows(
        app.db.sql`select distinct hand_id from jobs where kind='tryon'`,
      )
    ).length,
    1,
  );
  const selected = await rows(
    app.db
      .sql`select r.price_cents,r.duration_min,i.version_id from inquiries q join replies r on r.id=q.selected_reply_id join inquiry_items i on i.id=r.item_id`,
  );
  assert.deepEqual(selected, [
    { price_cents: 13800, duration_min: 75, version_id: pair[1].version_id },
  ]);
  assert.deepEqual(errors, []);
  console.log(
    "PASS A-E: V2 selected 138 yuan / 75 min persists on reload; recommendation rendered on same hand, slots unchanged, 1 inquiry, 0 page/5xx errors",
  );
  const video = customer.video();
  await customer.close();
  await video.saveAs("ABCDE-customer.webm");
} finally {
  await browser?.close();
  await app.stop();
  await rm(dir, { recursive: true, force: true });
}
