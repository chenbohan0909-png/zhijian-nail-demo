// Local presentation instance. Only the disposable check uses a temporary DB.
import { start } from "../nail-demo/server.js";
import { frontend } from "./server.mjs";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, rm, writeFile } from "node:fs/promises";

const folder = fileURLToPath(new URL(".reference-presentation", import.meta.url));
const state = new URL("../.nail/active.json", import.meta.url);
const managed = process.env.NAIL_ISOLATED === "1";
const host = "127.0.0.1";
const url = port => "http://" + host + ":" + port + "/";
const local = createHash("sha256").update(folder).digest("hex").slice(0, 12);

function show(port) {
  const link = url(port) + (process.env.NAIL_OPEN_STUDIO === "1" ? "?studio" : "");
  console.log("美甲演示已就绪  " + link);
  if (!managed || process.env.NAIL_AUTO_OPEN !== "1") return;
  const [command, ...args] = process.platform === "win32"
    ? ["rundll32.exe", "url.dll,FileProtocolHandler", link]
    : [process.platform === "darwin" ? "open" : "xdg-open", link];
  const child = spawn(command, args, {stdio: "ignore", detached: true});
  child.on("error", () => console.log("请在浏览器打开上方地址。"));
  child.unref();
}

async function existing() {
  if (!managed) return false;
  try {
    const entry = JSON.parse(await readFile(state, "utf8"));
    if (entry.local !== local || !Number.isInteger(entry.port) ||
        entry.port < 1024 || entry.port > 65535) return false;
    process.kill(entry.pid, 0);
    const r = await fetch(url(entry.port), {redirect:"error", signal:AbortSignal.timeout(2000)});
    if (r.ok && (await r.text()).includes("指间造物")) {
      show(entry.port);
      return true;
    }
  } catch { /* No active instance of this checkout. */ }
  return false;
}

async function serve() {
  if (await existing()) return;
  const backend = await start(folder, 0, () => {}, { references: true });
  const ui = frontend(backend.origin, managed ? "nail_" + local : "studio_references");
  const listen = port => new Promise((resolve, reject) => {
    const onError = error => { ui.off("listening", onReady); reject(error); };
    const onReady = () => { ui.off("error", onError); resolve(); };
    ui.once("error", onError).once("listening", onReady).listen(port, host);
  });
  let stopping = false;
  async function stop() {
    if (stopping) return;
    stopping = true;
    if (managed) await rm(state, {force: true}).catch(() => {});
    if (ui.listening) await new Promise(resolve => ui.close(resolve));
    await backend.stop();
  }
  try {
    try {
      await listen(4329);
    } catch (e) {
      if (e.code !== "EADDRINUSE" || !managed) throw e;
      await listen(0);
    }
    const port = ui.address().port;
    if (managed) {
      await writeFile(state, JSON.stringify({local, port, pid:process.pid}), {mode:0o600});
      console.log("请保留此窗口，按 Ctrl+C 停止演示。");
    }
    for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, stop);
    show(port);
  } catch (error) {
    await stop();
    throw error;
  }
}
await serve();
