import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
export const model = "doubao-seedream-5-5";
export async function hub(input) {
  const proc = spawn(
    "python3",
    [fileURLToPath(new URL("hubmix.py", import.meta.url))],
    { stdio: ["pipe", "pipe", "ignore"] },
  );
  let raw = "";
  proc.stdin.on("error", () => {});
  proc.stdin.end(JSON.stringify(input));
  for await (const chunk of proc.stdout) raw += chunk;
  const out = JSON.parse(raw);
  if (out.error) throw Object.assign(Error(out.error), { http: out.http });
  return out;
}
export async function submit(hand, reference, prompt) {
  const { width, height } = await sharp(hand).metadata();
  const ratio = width / height;
  const size =
    ratio > 1.5
      ? "1360x768"
      : ratio > 1.15
        ? "1184x896"
        : ratio > 0.85
          ? "1024x1024"
          : ratio > 0.65
            ? "896x1184"
            : "768x1360";
  const images = await Promise.all(
    [hand, reference]
      .filter(Boolean)
      .map(
        async (img) =>
          "data:image/jpeg;base64," +
          (
            await sharp(img).autoOrient().jpeg({ quality: 96 }).toBuffer()
          ).toString("base64"),
      ),
  );
  const { id } = await hub({ images, size, prompt });
  if (!id) throw Error("DELIVERY_UNKNOWN");
  return id;
}
export async function inspect(id) {
  const { image, ...record } = await hub({ id });
  if (!image) return record;
  const bytes = Buffer.from(image, "base64");
  const meta = await sharp(bytes, { limitInputPixels: 24000000 }).metadata();
  if (!["png", "jpeg", "webp"].includes(meta.format))
    throw Error("OUTPUT_INVALID");
  return { ...record, bytes };
}
