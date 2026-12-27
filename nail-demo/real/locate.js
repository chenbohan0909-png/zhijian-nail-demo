import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { homedir } from "node:os";
export async function locate(files, target = false) {
  const base = fileURLToPath(new URL("./", import.meta.url));
  const python =
    process.env.NAIL_PYTHON ||
    homedir() +
      "/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/bin/python3";
  const args = target ? ["target.py", files] : ["locate.py"];
  if (target === "extensions") args.push("--extensions");
  const p = spawn(python, args, {
    cwd: base + "models",
    timeout: 55000,
    env: {
      ...process.env,
      PYTHONPATH: base + "runtime",
      MPLCONFIGDIR: base + ".cache",
    },
    stdio: ["pipe", "pipe", "pipe"],
  });
  const chunks = [],
    errors = [];
  p.stdout.on("data", (b) => chunks.push(b));
  p.stderr.on("data", (b) => errors.push(b));
  p.stdin.end(target ? undefined : JSON.stringify(files));
  await new Promise((ok, bad) => {
    p.once("error", bad);
    p.once("close", (code) =>
      code ? bad(Error(Buffer.concat(errors).toString().slice(-320))) : ok(),
    );
  });
  return JSON.parse(Buffer.concat(chunks).toString());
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
