import { styles } from "../references.js";
import { readFile } from "node:fs/promises";
import * as legacy from "../skills/nail-tryon/scripts/plan.mjs";
import * as current from "../skills/nail-tryon-v2/scripts/plan.mjs";

const mode = () => process.env.NAIL_PLAN || "v2-cached";
export const skillVersion = () =>
  mode() === "v1" ? legacy.skillVersion : current.skillVersion;

export async function referenceInput(rows, note = "") {
  const style = styles.find((s) => s.name === rows[0]?.template_snapshot?.name);
  if (!style) throw Error("DESIGN_UNSUPPORTED");
  const reference = await readFile(
    new URL("../../nail-ui/public/" + style.file, import.meta.url),
  );
  const variant = mode();
  if (variant === "v1")
    return { reference, ...legacy.planTryOn(rows, style.craft) };
  const vision = variant === "v2-replay" ? "replay" : variant !== "v2";
  const plan = current.planTryOn(
    rows,
    style.craft,
    reference,
    vision,
    variant === "v2-auto" ? note : "",
  );
  return { reference, ...plan };
}

// Match the labelled nail beds on the normalized input, irrespective of mirroring.
export function fingerPositions(input, mapping) {
  const labels = mapping.map(({ label, finger }) => {
    const [l, t, r, b] = input.nails[finger.slice(1)].bounds;
    const x = Math.round((50 * (l + r)) / input.width);
    const y = Math.round((50 * (t + b)) / input.height);
    return label + "（" + x + "，" + y + "）";
  });
  return (
    "图1各甲面中心按图宽和图高百分比定位，横坐标从左起，纵坐标从顶起：" +
    labels.join("、") +
    "。按这些指位分配图案，不在画面标注坐标。"
  );
}
