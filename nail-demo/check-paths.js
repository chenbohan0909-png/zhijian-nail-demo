import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { start } from "./server.js";
import { frontend } from "../nail-ui/server.mjs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { source } from "./real/inputs.js";
process.env.NAIL_LIVE_IMAGES = "0";
process.env.NAIL_LIVE_VISION = "0";
const root = await mkdtemp(tmpdir() + "/extra-nail-");
const service = await start(root, 0, () => {}, { delay: 70 });
const server = frontend(service.origin);
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const b = await chromium.launch({ channel: "chrome" });
const errors = [];
async function scenario(name, fn) {
  const ctx = await b.newContext({ viewport: { width: 1366, height: 955 } });
  const p = await ctx.newPage();
  p.setDefaultTimeout(12000);
  p.on("pageerror", (e) => errors.push(e.message));
  await ctx.route("**/api/v1/try-ons", async (r) => {
    if (
      r.request().method() === "POST" &&
      r.request().postDataJSON().scenario === "live"
    ) {
      errors.push("unexpected live dispatch");
      return r.abort();
    }
    await r.continue();
  });
  const loc = (a) => p.locator('[data-a="' + a + '"]:visible').last();
  const click = async (a) => {
    await loc(a).click();
    await p.waitForFunction(() => !document.body.dataset.busy);
  };
  const ready = () => p.waitForSelector("[data-a=save]:enabled");
  const first = async (prefix) =>
    click(
      await p
        .locator('[data-a^="' + prefix + ':"]:visible')
        .first()
        .getAttribute("data-a"),
    );
  try {
    await fn(p, click, ready, first, loc);
    console.log("PASS", name);
  } catch (e) {
    errors.push(name + " " + e.message.slice(0, 270));
    console.log(
      "FAIL",
      name,
      e.message.slice(0, 180),
      await p.locator("[data-a]:visible").evaluateAll((els) =>
        els
          .map((e) => e.dataset.a.split(":")[0])
          .filter((x, i, a) => a.indexOf(x) === i)
          .join(","),
      ),
    );
  } finally {
    await ctx.close();
  }
}
const ui = "http://127.0.0.1:" + server.address().port + "/";
try {
  await scenario("reconnect & demo", async (p, c, ready, first) => {
    await p.route(
      "**/demo/bootstrap",
      (r) => r.fulfill({ status: 503, json: {} }),
      { times: 1 },
    );
    await p.goto(ui);
    await c("reload");
    await c("rehearse");
    await p.selectOption("#pref", { index: 0 });
    await p.selectOption("#preferred", "A");
    await p.fill("#reason", "确认色号");
    await c("mock-reset");
    await c("mock-read");
    assert.match(await p.innerText("dialog"), /确认色号/);
    await c("close");
    await c("rehearse");
    await c("mock-remove:A");
    await c("mock-remove:B");
    await c("close");
    await c("command");
    await first("preset");
    if (await p.locator("dialog[open]").count()) await c("close");
    await c("command");
    await p.fill("#cmd", "帮我问店家");
    await c("run");
  });
  await scenario("mark and edit", async (p, c, ready, first) => {
    await p.goto(ui);
    await c("pick:0");
    const chooser = p.waitForEvent("filechooser");
    await c("file");
    await (await chooser).setFiles("../nail-ui/public/hand.jpg");
    for (let i = 0; i < 5; i++) {
      await c("locate:" + i);
      await p.locator("#mark").click({ position: { x: 80 + 55 * i, y: 155 } });
      for (const key of ["w", "h", "a"])
        await p.locator("[data-key=" + key + "]").press("ArrowRight");
    }
    await c("marked");
    await c("mark");
    await c("marked");
    await c("library");
    await first("use");
    await c("start");
    await ready();
    await c("proof");
    await c("close");
    await first("version");
    await c("style:1");
    await ready();
    await c("upload");
    await c("delete");
    await c("remove");
  });
  await scenario("failure modes", async (p, c, ready) => {
    await p.goto(ui);
    await c("pick:0");
    await c("sample");
    for (const mode of [
      "failed",
      "retake",
      "quota",
      "permission",
      "uncertain",
      "slow",
      "success",
    ]) {
      await c("settings");
      await p.selectOption("#mode", mode);
      await c("close");
      await c("start");
      if (["success", "slow"].includes(mode)) await ready();
      else {
        await p.waitForSelector('.veil h2:not(:has-text("正在"))');
        console.log(mode, await p.innerText(".veil h2"));
        if (mode === "failed") {
          await c("retry");
          await ready();
        }
        if (mode === "uncertain") await c("check");
      }
      await c("upload");
    }
  });
  await scenario("alternate", async (p, c, ready) => {
    await p.goto(ui + "?replay");
    await p.setInputFiles("#h01", source(0));
    await c("send-h01");
    await c("start");
    await ready();
    await c("style:2");
    await c("alternate:2");
    await ready();
  });
} finally {
  await b.close();
  server.close();
  await service.stop();
  await rm(root, { recursive: true, force: true });
}
assert.deepEqual(errors, []);
