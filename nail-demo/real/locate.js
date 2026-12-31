import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { homedir } from "node:os";
import { createInterface } from "node:readline";

function startDetector(args, timeout = 55000) {
  const base = fileURLToPath(new URL("./", import.meta.url));
  const python =
    process.env.NAIL_PYTHON ||
    homedir() +
      "/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/bin/python3";
  // The standalone launcher must not import a developer's old runtime or
  // packages from the host account. Keep local detector module imports.
  const isolated = process.env.NAIL_ISOLATED === "1";
  return spawn(python, isolated ? ["-E", "-s", "-B", ...args] : args, {
    cwd: base + "models",
    timeout,
    env: {
      ...process.env,
      // MediaPipe imports plotting utilities, but this detector never plots.
      // On macOS keep the optional system_profiler font scan out of startup.
      ...(isolated && process.platform === "darwin" ? { PATH: "/usr/bin:/bin" } : {}),
      MPLBACKEND: "Agg",
      PYTHONPATH: isolated ? "" : base + "runtime",
      MPLCONFIGDIR: process.env.MPLCONFIGDIR || base + ".cache",
    },
    stdio: ["pipe", "pipe", "pipe"],
  });
}

// locate.py initializes both models before reading stdin. Keep at most one
// empty process ready during browser resizing. It takes exactly one input
// and exits, so no image or landmarks are shared between uploads.
let standby;
function takeStandby() {
  if (!standby) return;
  const { child, timer } = standby;
  clearTimeout(timer);
  standby = undefined;
  if (!child.killed && child.exitCode === null && child.stdin.writable) return child;
}
export function stopStandby() {
  takeStandby()?.kill();
}
export function warmHand() {
  if (standby) return;
  const child = startDetector(["locate.py"], 70000);
  const timer = setTimeout(stopStandby, 15000);
  standby = { child, timer };
  const clear = () => {
    clearTimeout(timer);
    if (standby?.child === child) standby = undefined;
  };
  child.once("error", clear);
  child.once("close", clear);
}

export async function locate(files, target = false) {
  const args = target ? ["target.py", files] : ["locate.py"];
  if (target === "extensions") args.push("--extensions");
  if (target === "angles") args.push("--angles");
  const p = (!target && files.input ? takeStandby() : null) ??
    startDetector(args, process.env.NAIL_FIRST_CHECK === "1" ? 180000 : 55000);
  p.stdin.on("error", () => {});
  const chunks = [],
    errors = [];
  p.stdout.on("data", (b) => chunks.push(b));
  p.stderr.on("data", (b) => errors.push(b));
  p.stdin.end(target ? undefined : JSON.stringify(files));
  await new Promise((ok, bad) => {
    p.once("error", bad);
    p.once("close", (code, signal) =>
      code === 0 ? ok() : bad(Error(signal ? "Detector stopped: " + signal :
        Buffer.concat(errors).toString().slice(-480) || "Detector unavailable")),
    );
  });
  return JSON.parse(Buffer.concat(chunks).toString());
}

// One child per accepted image task. All requests are sequential and operate
// on that task's private output. Never repeat a provider request on failure.
export function warmTarget(path) {
  const child = startDetector(["target.py", "--worker", path], 580000);
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  const replies = lines[Symbol.asyncIterator]();
  const close = () => {
    lines.close();
    if (child.exitCode === null && !child.killed) child.kill();
  };
  child.stderr.resume();
  child.on("error", close);
  child.stdin.on("error", close);
  return {
    close,
    async detect(view = "normal") {
      const timer = setTimeout(close, 55000);
      try {
        if (!child.stdin.writable) throw Error("Detector closed");
        child.stdin.write(view + "\n");
        const { value, done } = await replies.next();
        if (done) throw Error("No detection");
        return JSON.parse(value);
      } catch {
        // A failed warm-up can fall back to the existing single-use CLI.
        close();
        return locate(path, view === "normal" ? true : view);
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

// Only geometry is cached. The immutable, per-asset path is never supplied by the client.
const recent = new Map();
export function forgetHand(path) {
  recent.delete(path);
}
export async function detectHand(path) {
  if (recent.has(path)) return recent.get(path);
  if (recent.size >= 12) recent.delete(recent.keys().next().value);
  const pending = locate({ input: path }).then(({ input }) => {
    if (
      !input?.nails ||
      ![1, 2, 3, 4, 5].every((k) => input.nails[k]?.poly?.length >= 3)
    )
      throw Error("HAND_UNCLEAR");
    return input;
  });
  recent.set(path, pending);
  const remove = () => {
    if (recent.get(path) === pending) recent.delete(path);
  };
  setTimeout(remove, 300000).unref();
  try {
    return await pending;
  } catch (e) {
    remove();
    throw e;
  }
}
