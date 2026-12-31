import { spawn } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
export const model = "doubao-seedream-5-5";
export async function hub(input) {
  const proc = spawn(
    "python3",
    [fileURLToPath(new URL("hubmix.py", import.meta.url))],
    { stdio: ["pipe", "pipe", "ignore"], timeout: 130000 },
  );
  const chunks = [];
  proc.stdout.on("data", (part) => chunks.push(part));
  proc.stdin.on("error", () => {});
  const done = once(proc, "close");
  proc.stdin.end(JSON.stringify(input));
  let out;
  try {
    const [code] = await done;
    if (code !== 0) throw Error();
    out = JSON.parse(Buffer.concat(chunks).toString());
  } catch {
    throw Error("DELIVERY_UNKNOWN");
  }
  if (out.error) throw Object.assign(Error(out.error), { http: out.http });
  return out;
}
// Compress only the copies sent to the model. Both sides of a fusion crop
// must use the same scale; the local compositor always uses the original.
export async function transportImages(hand, reference) {
  return Promise.all(
    [hand, reference].filter(Boolean).map(async (img) => {
      const jpeg = await sharp(img)
        .autoOrient()
        .resize(1536, 1536, { fit: "inside", withoutEnlargement: true })
        .jpeg({ quality: 90, mozjpeg: true })
        .toBuffer();
      return "data:image/jpeg;base64," + jpeg.toString("base64");
    }),
  );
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
  const images = await transportImages(hand, reference);
  const { id } = await hub({ images, size, prompt });
  if (!id) throw Error("DELIVERY_UNKNOWN");
  return id;
}
export async function inspect(id, onDownload) {
  // Never persist or expose the temporary download URL in a job or log.
  const { download, ...record } = await hub({ id });
  if (!download) return record;
  onDownload?.();
  const { image } = await hub({ download });
  const bytes = Buffer.from(image, "base64");
  const meta = await sharp(bytes, { limitInputPixels: 24000000 }).metadata();
  if (!["png", "jpeg", "webp"].includes(meta.format))
    throw Error("OUTPUT_INVALID");
  return { ...record, bytes };
}
