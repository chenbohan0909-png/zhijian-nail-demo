import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

export const root = fileURLToPath(new URL("evidence/", import.meta.url));
export const assets = [
  "68372a7f0e27981c6ab7ae0d31d11155",
  "3f4c31d1d0ef8adf63932e5972c9d684",
  "4cd7bccddc1e69301e20d5f349613a86",
  "65ba1015963915d9253408b1a5c1a790",
  "38183c0221b26c8a142d3d3e82d0599c",
];
export const source = (i) =>
  fileURLToPath(
    new URL(
      "../../第一阶段测试素材/" +
        (i === 4 ? "02_美甲款式参考图" : "01_本人手部照片") +
        "/" +
        assets[i] +
        ".jpg",
      import.meta.url,
    ),
  );
export const digest = (b) => createHash("sha256").update(b).digest("hex");
