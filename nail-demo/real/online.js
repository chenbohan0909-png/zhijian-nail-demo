import {fusionInputs,finishFusion,retainCharms} from "./charm-fusion.js";
import * as hubmix from "./provider.js";
import { blendTips } from "./tip-blend.js";
import { referenceInput, fingerPositions } from "./style-guide.js";
import { detectHand, warmTarget } from "./locate.js";
import { readFile, writeFile, rm } from "node:fs/promises";
import { one, demo } from "../db.js";
import { atomicFiles, storeImage } from "../private-images.js";
import { finish } from "./finish.js";
import { atlas, raw } from "./transfer.js";
export const onlinePrefix = "image-live-v1";
// Independent of the style-prompt plan. Explicit B remains available for rollback.
export const compositor = () =>
  ["original", "B"].includes(process.env.NAIL_COMPOSITE) ? "B" : "C";
export const onlineProvider = (options) =>
  options.imageProvider ??
  (process.env.NAIL_LIVE_IMAGES === "1" &&
  (process.env.AIHUBMIX_API_KEY || process.env.NAIL_USE_EXISTING_HUBMIX === "1")
    ? hubmix
    : null);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function legacyColorPrompt(rows) {
  const names = ["拇指", "食指", "中指", "无名指", "小指"];
  if (rows.length !== 5 || rows.some((r, i) => r.finger !== "L" + (i + 1)))
    throw Error("HAND_UNCLEAR");
  const mapping = rows.map(({ color_id, template_snapshot }, i) => {
    const c = template_snapshot.colors.find((c) => c.code === color_id);
    if (!c) throw Error("DESIGN_UNSUPPORTED");
    return names[i] + c.material + c.hex;
  });
  return (
    "编辑唯一输入照片中左手的五枚可见指甲。款式" +
    rows[0].template_snapshot.name +
    "。按解剖指位执行：" +
    mapping.join("，") +
    "。仅涂甲面，彻底去掉旧装饰和旧颜色，做真实自然的光泽与环境反射。严格保持原有甲根宽度、" +
    ((rows[0].template_snapshot.shape || "原甲") === "原甲"
      ? "甲长、轮廓"
      : "甲床与指尖位置") +
    "，禁止延长甲、美白磨皮、改变手部、背景、构图、画幅和文字。只返回编辑后的原构图照片。"
  );
}
// Target a cadence from the *start* of each status read. Slow requests
// already use part of the interval. Never overlap reads or repeat a POST.
export function nextReadMs(elapsed, readTime, failures) {
  if (failures) return Math.min(15000, 2000 * 2 ** (failures - 1));
  const interval = elapsed < 8000 ? 3000 : elapsed < 90000 ? 1800 : 5000;
  return Math.max(500, interval - readTime);
}
async function processImage(db, folder, provider, job, useRef, progress) {
  const valid = async () =>
    one(
      db.sql`SELECT a.object_key,a.session_id FROM assets a JOIN jobs j ON j.hand_id=a.id WHERE j.id=${job.id} AND j.status='running' AND a.deleted_at IS NULL AND a.expires_at>now()`,
    );
  const asset = await valid();
  if (!asset) return;
  const path = folder + "/" + asset.object_key;
  const { rows } =
    await db.sql`SELECT f.finger,f.color_id,d.template_snapshot,d.parent_id FROM design_fingers f JOIN design_versions d ON d.id=f.version_id WHERE f.version_id=${job.version_id} AND visible ORDER BY finger`;

  const input = await detectHand(path);
  if (!input?.nails || Object.keys(input.nails).length !== 5)
    throw Error("HAND_UNCLEAR");
  const fusion=rows[0]?.template_snapshot.fusion ? await fusionInputs(db,folder,job,rows[0],input) : null;
  const plan = fusion || (useRef ? await referenceInput(rows) : null);
  const reference = plan?.reference ?? null;
  const shape = rows[0]?.template_snapshot.shape || "原甲";
  const instruction =
    plan?.instruction ??
    legacyColorPrompt(rows) +
      (shape === "原甲"
        ? ""
        : "用户希望" +
          shape +
          "甲型。在原甲长度内修整五枚甲尖为" +
          shape +
          "轮廓，保留甲根和指腹，不延长手指。");
  const hand = fusion?.hand ?? await readFile(path);
  let id = job.config.split("/")[1];
  if (!id) {
    if (job.config !== onlinePrefix) throw Error("DELIVERY_UNKNOWN");
    if (!(await valid())) return;
    let finalPrompt = instruction;
    if (
      !fusion && reference &&
      !plan.cacheHit &&
      provider === hubmix &&
      process.env.NAIL_PLAN === "v2-auto" &&
      process.env.NAIL_LIVE_VISION === "1"
    ) {
      const { styleNote } = await import("./style-vision.js");
      const note = await styleNote(reference);
      if (!(await valid())) return;
      if (note) finalPrompt = (await referenceInput(rows, note)).instruction;
    }
    if (plan?.cacheHit) finalPrompt += fingerPositions(input, plan.mapping);
    progress("submitting");
    id = await provider.submit(hand, reference, finalPrompt);
    if (typeof id !== "string" || !/^[a-zA-Z0-9_-]{5,128}$/.test(id))
      throw Error("DELIVERY_UNKNOWN");
    await db.sql`UPDATE jobs SET config=${onlinePrefix + "/" + id} WHERE id=${job.id} AND status='running'`;
  }
  const targetPath = folder + "/" + job.provider_ref + ".model";
  const detector = fusion ? null : warmTarget(targetPath);
  try {
    // Only status reads are repeatable. Never resubmit an ambiguous generation.
    const started = performance.now();
    let interrupted = 0, pause = 0;
    progress("accepted");
    while (performance.now() - started < 400000) {
      if (pause) await sleep(pause);
      if (!(await valid())) return;
      const readStart = performance.now();
      let response;
      try {
        response = await provider.inspect(id, () => progress("downloading"));
        interrupted = 0;
      } catch (e) {
        if (e.message === "DELIVERY_UNKNOWN" && ++interrupted <= 5) {
          progress("reconnecting");
          pause = nextReadMs(0, 0, interrupted);
          continue;
        }
        throw e;
      }
      if (
        ["pending", "queued", "in_progress", "processing", "running"].includes(
          response.status,
        )
      ) {
        progress("accepted");
        const now = performance.now();
        pause = nextReadMs(now - started, now - readStart, 0);
        continue;
      }
      if (response.status !== "completed" || !response.bytes)
        throw Error("MODEL_FAILED");
      progress("fitting");
      const config =
        onlinePrefix +
        "/" +
        id +
        "/" +
        (Number.isFinite(response.cost) ? response.cost : "unknown");
      await db.sql`UPDATE jobs SET config=${config} WHERE id=${job.id} AND status='running'`;
      const [mask, result, pathUsed, detail, kept] = fusion ? await finishFusion(fusion,response.bytes) : await composite(
        db,
        folder,
        job,
        hand,
        input,
        rows,
        response.bytes,
        plan,
        targetPath,
        detector,
      );
      await atomicFiles(db, async (t, files) => {
        const active = await one(
          t.sql`SELECT j.id FROM jobs j JOIN assets a ON j.hand_id=a.id WHERE j.id=${job.id} AND j.status='running' AND a.deleted_at IS NULL AND a.expires_at>now() FOR UPDATE`,
        );
        if (!active) return;
        const save = (bytes, kind, source = job.hand_id) =>
          storeImage(
            t,
            folder,
            asset.session_id,
            bytes,
            kind,
            files,
            source,
          );
        const m = await save(mask, "mask"),
          r = await save(result, "result");
        if (fusion && detail) await save(detail, "fusion_detail", r.id);
        const suffix = fusion && kept ? "/" + kept : "";
        await t.sql`UPDATE jobs SET mask_id=${m.id},result_id=${r.id},config=${pathUsed ? config + "/" + pathUsed + suffix : config},status='succeeded',finished_at=now(),lease_until=null WHERE id=${job.id}`;
      });
      return;
    }
    throw Error("DELIVERY_UNKNOWN");
  } finally {
    detector?.close();
  }
}
export function onlineWorker(db, folder, options) {
  const provider = onlineProvider(options);
  let active;
  let currentId, stage;
  async function dispatch() {
    if (active) return;
    const job = await one(
      db.sql`UPDATE jobs SET status='running',lease_until=now()+interval '15 minutes',submitted_at=coalesce(submitted_at,now()),provider_ref=coalesce(provider_ref,gen_random_uuid()) WHERE id=(SELECT id FROM jobs WHERE store_id=${demo} AND scenario='live' AND status='queued' ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *`,
    );
    if (!job) return;
    currentId = job.id;
    stage = "preparing";
    active = (async () => {
      try {
        if (!provider) throw Error("PROVIDER_DISABLED");
        await processImage(db, folder, provider, job, options.references,
          (step) => { stage = step; });
      } catch (e) {
        const reason = [
          "HAND_UNCLEAR",
          "PROVIDER_DISABLED",
          "QUOTA_EXCEEDED",
          "INVALID_INPUT",
          "OUTPUT_INVALID",
          "MODEL_FAILED",
          "DESIGN_UNSUPPORTED",
        ].includes(e.message)
          ? e.message
          : "DELIVERY_UNKNOWN";
        await db.sql`UPDATE jobs SET status=${reason === "DELIVERY_UNKNOWN" ? "uncertain" : "failed"},reason=${reason},lease_until=null,finished_at=now() WHERE id=${job.id} AND status='running'`;
      }
    })()
      .catch(() => console.error("Image task unavailable"))
      .finally(() => {
        active = null;
        currentId = null;
      });
  }
  return { dispatch, wait: () => active, stage: (id) => id === currentId ? stage : undefined };
}
async function composite(db, folder, job, hand, input, rows, bytes, plan, path, detector) {
  await writeFile(path, bytes, { mode: 0o600, flag: "wx" });
  try {
    const output = await detector.detect();
    return await renderDetected(
      db,
      folder,
      job,
      hand,
      input,
      rows,
      bytes,
      plan,
      output,
      detector,
    );
  } finally {
    await rm(path, { force: true });
  }
}

async function renderDetected(
  db,
  folder,
  job,
  hand,
  input,
  rows,
  bytes,
  plan,
  output,
  detector,
) {
  const useRef = !!plan;
  let base = hand,
    only = null;
  const parent = rows[0].parent_id;
  if (parent) {
    const previous = await one(
      db.sql`SELECT a.object_key FROM jobs j JOIN assets a ON a.id=j.result_id WHERE j.version_id=${parent} AND j.hand_id=${job.hand_id} AND j.scenario='live' AND j.status='succeeded' AND a.deleted_at IS NULL AND a.expires_at>now() ORDER BY j.created_at DESC LIMIT 1`,
    );
    const parentShape = await one(
      db.sql`SELECT template_snapshot->>'shape' as shape FROM design_versions WHERE id=${parent}`,
    );
    if (
      previous &&
      (parentShape?.shape ?? null) === (rows[0].template_snapshot.shape ?? null)
    ) {
      const changed =
        await db.sql`SELECT f.finger FROM design_fingers f JOIN design_fingers p ON p.finger=f.finger AND p.version_id=${parent} WHERE f.version_id=${job.version_id} AND f.visible AND f.color_id<>p.color_id`;
      if (changed.rows.length !== 1) throw Error("DESIGN_UNSUPPORTED");
      only = changed.rows[0].finger.slice(1);
      base = await readFile(folder + "/" + previous.object_key);
    }
  }
  // Only unchanged originals can receive automatic ornament swaps.
  const style =
    plan?.cacheHit &&
    !parent &&
    plan.shape === "参考款" &&
    plan.mapping.every((x) => !x.changed)
      ? rows[0].template_snapshot.name
      : null;
  let extra, angles;
  const tips = (contours) =>
    blendTips(
      base,
      input,
      bytes,
      output,
      only,
      plan.lengthen,
      () => (extra ??= detector.detect("extensions")),
      style,
      contours,
      () => (angles ??= detector.detect("angles")),
    );
  const baseline = () =>
    plan &&
    !plan.preserve &&
    (plan.lengthen ||
      plan.shape !== "参考款" ||
      rows[0].template_snapshot.name === "圣诞礼盒")
      ? tips(false)
      : projectPlate(base, input, bytes, output, only, rows, useRef);
  if (!plan) return baseline();
  return retainCharms(await selectComposite(plan, () => tips(true), baseline),input,rows,only);
}

// Both fitters consume the very same image. A rejected output must also
// pass the independent B checks. No fallback for a network/billing error.
export async function selectComposite(plan, contour, original) {
  if (plan.preserve || compositor() === "B")
    return [...(await original()), plan.preserve ? "B-lock" : "B"];
  try {
    return [...(await contour()), "C"];
  } catch (error) {
    if (error.message !== "OUTPUT_INVALID" || error.unsafe) throw error;
    return [...(await original()), "B-fallback"];
  }
}

async function projectPlate(base, input, bytes, output, only, rows, useRef) {
  const used = new Set();
  output.nails = {};
  for (const [finger, n] of Object.entries(input.nails)) {
    const match = (group) =>
      group.filter(
        (c) =>
          c.score >= 0.45 &&
          c.bounds.every((value, i) => {
            const span = n.bounds[(i % 2) + 2] - n.bounds[i % 2];
            return (
              Math.abs(
                value *
                  (i % 2
                    ? input.height / output.height
                    : input.width / output.width) -
                  n.bounds[i],
              ) <
              span * 0.5
            );
          }),
      );
    const matches = match(output.candidates);
    if (!matches.length) matches.push(...match(output.alternate || []));
    if (matches.length !== 1 || used.has(matches[0]))
      throw Error("OUTPUT_INVALID");
    used.add(matches[0]);
    output.nails[finger] = { ...matches[0], axis: n.axis };
  }
  const colors = await atlas(bytes, output);
  // A star can dominate the centre sample. Compare the two background rings instead.
  if (
    useRef &&
    rows[0].template_snapshot.name === "星夜薄巧" &&
    rows[1].color_id === "S03" &&
    rows[3].color_id === "S08"
  ) {
    const pixels = await raw(bytes);
    function rimLight(f) {
      const values = [];
      f.each((x, y, m, i) => {
        const [u, v] = f.uv(x, y);
        const radius = Math.hypot(u / f.w, v / f.h);
        if (m > 0.98 && radius > 0.3 && radius < 0.42)
          values.push(pixels[i + 1]);
      });
      return values.sort((a, b) => a - b)[values.length >> 1];
    }
    if (rimLight(colors[2]) < 100 && rimLight(colors[4]) > 165)
      [colors[2], colors[4]] = [colors[4], colors[2]];
  }
  return finish(
    base,
    input,
    colors,
    (k) => (!only || k === only ? k : null),
    true,
    {
      matchLight: true,
      detailed: !!useRef,
      shape: rows[0].template_snapshot.shape,
    },
  );
}
