export const skillVersion = "nail-tryon@1.0.0";
import { detail } from "./styles.mjs";

const fingers = ["拇指", "食指", "中指", "无名指", "小指"];
const shapes = new Set(["原甲", "圆形", "杏仁", "椭圆", "方形", "方圆"]);
const extended = new Set(["珍珠花嫁", "香槟镜面", "初雪渐变"]);
export function planTryOn(rows, craft) {
  if (rows.length !== 5 || rows.some((r, i) => r.finger !== "L" + (i + 1)))
    throw Error("HAND_UNCLEAR");
  const s = rows[0].template_snapshot;
  if (
    !Object.hasOwn(detail, s.name) ||
    !s.original ||
    (s.shape != null && !shapes.has(s.shape))
  )
    throw Error("DESIGN_UNSUPPORTED");
  const changes = [],
    mapping = rows.map((r, i) => {
      const c = s.colors.find((x) => x.code === r.color_id);
      if (!c || !s.original[r.finger]) throw Error("DESIGN_UNSUPPORTED");
      const changed = r.color_id !== s.original[r.finger];
      const item = fingers[i] + c.material + c.hex;
      if (changed) changes.push(item);
      return {
        finger: r.finger,
        label: fingers[i],
        color: c.code,
        changed,
        item,
      };
    });
  const preserve = s.shape === "原甲";
  const lengthen = !preserve && extended.has(s.name);
  const shape = preserve
    ? "用户选择原甲，保留原甲长度和轮廓。"
    : (s.shape
        ? "用户指定五指改为" + s.shape + "甲型，覆盖参考甲尖形状。"
        : "按图2还原甲型。") +
      (lengthen
        ? "五指逐枚按参考长宽比制作延长甲片，沿各自指轴延伸，甲根宽度不变，延长部分自然收窄。图边空间不足时只缩短甲片，不移动手。"
        : "在可见甲床上贴合参考轮廓，保持甲根与指腹位置。");
  const instruction = [
    "仅编辑图1的五枚指甲，图2只提供美甲款式。按解剖指位识别拇指到小指，不按画面左右排列。忽略图2的手势、背景、文字、首饰和水印。",
    "先在同一次编辑中虚拟卸甲，逐指清除旧色、图案和饰品，包括拇指。再铺新底色并复刻图2的纹理、彩绘、饰品大小、数量、朝向和位置。",
    s.name + "，" + craft + "。" + detail[s.name],
    shape,
    "逐指底色索引（未改色时以图2实际材质为准）：" +
      mapping.map((x) => x.item).join("，") +
      "。",
    changes.length
      ? "以下用户改色优先于原款描述：" +
        changes.join("，") +
        "。只替换指定底色，保留原款图案及其他指位。"
      : "",
    "贴紧甲缘，反光顺应甲面弧度和图1光源，立体饰品有接触阴影。复核五指无漏换、串指、溢色。保留图1的手指长度、皮肤纹理、戒指、姿势、背景和构图，仅输出一张原画幅照片。",
  ].join("");
  return {
    instruction,
    mapping,
    lengthen,
    preserve,
    shape: s.shape ?? "参考款",
  };
}
