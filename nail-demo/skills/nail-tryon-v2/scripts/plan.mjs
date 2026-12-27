import { planTryOn as base } from "../../nail-tryon/scripts/plan.mjs";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

export const skillVersion = "nail-tryon@2.2.0";
const load = (name) =>
  JSON.parse(readFileSync(new URL("../references/" + name, import.meta.url), "utf8"));
const library = load("library.json");
// The single original D fixture is only needed to replay the earlier experiment.
const historical = load("vision.json");
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");

export function cachedStyle(reference, name) {
  const entry = library[digest(reference)];
  if (!entry || entry.name !== name) return null;
  if (![entry.shape, entry.root, entry.surface, entry.tip].every(
    (x) => typeof x === "string" && x.trim().length > 0,
  )) return null;
  return entry;
}

export function describe(entry) {
  return [
    "【甲根】" + entry.root + "。",
    "【甲面】" + entry.surface + "。",
    "【甲尖】" + entry.tip + "。",
  ].join("");
}

export function planTryOn(rows, craft, reference, vision = true, autoNote = "") {
  const plan = base(rows, craft);
  const name = rows[0].template_snapshot.name;
  // An explicit shape replaces the reference geometry, never the ornament map.
  const cached = vision === true ? cachedStyle(reference, name) : null;
  const replay = vision === "replay";
  const note = cached ? describe(cached) : replay ? historical[digest(reference)] : autoNote;
  if (replay && !note) throw Error("VISION_NOTE_MISSING");
  const edits = plan.mapping.filter((x) => x.changed).map((x) => x.item);
  const shape = plan.preserve
    ? "保留原甲长度和轮廓"
    : plan.shape === "参考款"
      ? cached
        ? cached.shape + "，按参考长宽比例自然贴合"
        : "按参考甲型和长宽比例自然贴合"
      : "改为" + plan.shape + "甲型";
  const instruction = [
    "仅编辑图1的五枚指甲，清除旧甲颜色和饰品。按图2",
    cached ? "《" + name + "》" : "",
    "逐指复刻配色、材质、图案及饰品位置和大小。",
    shape + "，甲根贴合，不溢到皮肤。",
    note,
    edits.length ? "仅以下底色覆盖参考，保留图案：" + edits.join("、") + "。" : "",
    "保持图1原手、肤色、姿势、戒指、背景和构图，输出一张真实照片。",
  ].join("");
  return { ...plan, instruction, cacheHit: Boolean(cached) };
}
