// No imports from node_modules until this checkout has its own dependencies.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, delimiter, basename } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as wait } from "node:timers/promises";

const root = fileURLToPath(new URL("../", import.meta.url));
process.chdir(root);
const platform = process.platform + "-" + process.arch;
const win = process.platform === "win32";
const local = join(root, ".nail");
const downloads = join(local, "downloads");
const manifest = name => JSON.parse(readFileSync("scripts/" + name + ".json", "utf8"));
const python = manifest("python")[platform];
const wheels = manifest("wheels.lock").filter(w => !w.platforms || w.platforms.includes(platform));
const models = manifest("models");
const digest = value => createHash("sha256").update(value).digest("hex");
const release = digest(JSON.stringify({ platform, python, wheels })).slice(0, 12);
const environment = join(local, "py-" + release);
const interpreter = dir => join(dir, "python", win ? "python.exe" : "bin/python3");
const check = process.argv.includes("--check");
const bin = dirname(process.execPath);
const npm = join(bin, win ? "" : "../lib", "node_modules/npm/bin/npm-cli.js");
Object.assign(process.env, {
  PATH: bin + delimiter + process.env.PATH,
  NAIL_PYTHON: interpreter(environment), NAIL_ISOLATED: "1",
  NAIL_LIVE_IMAGES: "0", NAIL_LIVE_VISION: "0", NAIL_USE_EXISTING_HUBMIX: "0",
  NAIL_PLAN: "v2-cached", NODE_ENV: "development",
  MPLCONFIGDIR: join(local, "matplotlib"), PIP_CONFIG_FILE: win ? "NUL" : "/dev/null",
});
delete process.env.AIHUBMIX_API_KEY;
delete process.env.PYTHONHOME;
delete process.env.PYTHONPATH;
delete process.env.NAIL_AGENT;

function run(command, args, cwd = root) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, stdio: "inherit", windowsHide: true });
    child.once("error", reject);
    child.once("exit", code => code === 0 ? resolve() :
      reject(Error(basename(command) + " 退出，状态码 " + code)));
  });
}
async function valid(path, record) {
  if ((await stat(path).catch(() => null))?.size !== record.size) return false;
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex") === record.sha256;
}
const fileFor = record => record.name
  ? join(root, "nail-demo/real/models", record.name)
  : join(downloads, basename(new URL(record.url).pathname));
async function acquire(record) {
  const path = fileFor(record);
  if (await valid(path, record)) return;
  const part = path + ".part";
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      if (record.size > 5000000)
        console.log("下载", basename(path).split("-cp")[0], Math.ceil(record.size / 1e6) + " MB");
      await run(win ? "curl.exe" : "curl", [
        "-q", "--proto", "=https", "--proto-redir", "=https", "--connect-timeout", "30",
        "--max-time", "1200", "--speed-time", "90", "--speed-limit", "512",
        "-fsSL", "--output", part, record.url,
      ]);
      if (!await valid(part, record)) throw Error("长度或 SHA-256 不匹配");
      // Never destroy a pre-existing custom model when repairing the installation.
      if (record.name && existsSync(path))
        await rename(path, join(local, record.name + ".previous-" + Date.now()));
      await rename(part, path);
      return;
    } catch (e) {
      await rm(part, { force: true });
      if (attempt === 4) throw Error(basename(path) + " 准备失败，请检查网络和磁盘。 " + e.message);
      await wait(attempt * 1300);
    }
  }
}
async function prepareRuntime() {
  const ready = existsSync(interpreter(environment)) && existsSync(join(environment, ".ok"));
  const queue = ready ? [...models] : [...models, python, ...wheels];
  const total = queue.length;
  let done = 0;
  async function worker() {
    while (queue.length) {
      await acquire(queue.shift());
      if (++done % 5 === 0 && !ready) console.log("已校验 " + done + "/" + total + " 个组件");
    }
  }
  await finishAll(Array.from({length: 5}, worker));
  if (ready) return;
  const stage = await mkdtemp(join(local, "install-"));
  try {
    console.log("正在安装独立 Python 和图像识别组件…");
    await run(win ? "tar.exe" : "tar", ["-xzf", fileFor(python), "-C", stage]);
    // All wheels are selected for this ABI and hash-verified before pip sees them.
    await run(interpreter(stage), ["-I", "-m", "pip", "--isolated", "install", "-q",
      "--disable-pip-version-check", "--no-index", "--no-deps", "--no-compile",
      "--no-cache-dir", ...wheels.map(fileFor)]);
    await writeFile(join(stage, ".ok"), release);
    if (existsSync(environment)) await rename(environment, environment + ".old-" + Date.now());
    await rename(stage, environment);
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}
async function finishAll(tasks) {
  const results = await Promise.allSettled(tasks);
  const failed = results.find(row => row.status === "rejected");
  if (failed) throw failed.reason;
}
async function preparePackages(name) {
  const folder = join(root, name);
  const lock = readFileSync(join(folder, "package-lock.json"));
  const stamp = join(folder, "node_modules", ".nail-ready");
  const signature = digest(Buffer.concat([lock, readFileSync(join(folder, "package.json")),
    Buffer.from(platform + process.version)]));
  const pkg = JSON.parse(readFileSync(join(folder, "package.json")));
  if (existsSync(stamp) && readFileSync(stamp, "utf8") === signature &&
      Object.keys(pkg.dependencies).every(dep => existsSync(join(folder, "node_modules", dep, "package.json"))))
    return;
  console.log("安装", name, "依赖…");
  await run(process.execPath, [npm, "ci", "--include=optional", "--include=dev", "--ignore-scripts",
    "--no-fund", "--no-audit", "--cache", join(local, "npm-cache"), "--prefer-offline",
    "--fetch-retries=4", "--fetch-retry-mintimeout=1500"], folder);
  await writeFile(stamp, signature);
}
async function prepare() {
  if (!python || !wheels.length) throw Error("当前平台暂未支持 " + platform);
  await mkdir(downloads, {recursive:true});
  const lock = join(local, "install.lock");
  try {
    await writeFile(lock, String(process.pid), { flag: "wx" });
  } catch (err) {
    if (err.code !== "EEXIST") throw err;
    const pid = Number(readFileSync(lock, "utf8"));
    if (Number.isSafeInteger(pid) && pid > 0) {
      try { process.kill(pid, 0); } catch (e) {
        if (e.code !== "ESRCH") throw e;
        await rm(lock, { force: true });
        return prepare();
      }
    }
    throw Error("另一个安装窗口正在准备环境，请等待该窗口完成。");
  }
  try {
    console.log("指间造物 · 本机快速试戴  " + platform + "\n首次启动需联网，已下载的组件会自动复用。");
    await finishAll([prepareRuntime(), preparePackages("nail-demo"), preparePackages("nail-ui")]);
    const marker = join(environment, ".verified");
    const signature = digest(JSON.stringify(models) + readFileSync("scripts/verify.mjs", "utf8"));
    if (check || !existsSync(marker) || readFileSync(marker, "utf8") !== signature) {
      console.log("使用仓库示范手检查五指识别与实际出图…");
      try {
        await run(process.execPath, [join(root, "scripts/verify.mjs")]);
      } catch (e) {
        await rm(join(environment, ".ok"), {force:true});
        for (const name of ["nail-demo", "nail-ui"])
          await rm(join(root, name, "node_modules/.nail-ready"), {force:true});
        throw Error("快速试戴自检失败，请查看上方错误后重试。 " + e.message);
      }
      await writeFile(marker, signature);
    }
  } finally {
    await rm(lock, { force: true });
  }
}
try {
  await prepare();
  if (!check) {
    process.env.NAIL_AUTO_OPEN = process.argv.includes("--no-open") ? "0" : "1";
    process.env.NAIL_OPEN_STUDIO = process.argv.includes("--studio") ? "1" : "0";
    await import("../nail-ui/isolated.mjs");
  }
} catch (e) {
  console.error("启动未完成。", e.message);
  process.exitCode = 1;
}
