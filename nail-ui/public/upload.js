// File.type is often guessed from the extension, including for saved WebPs
// named .jpg. Send the detected type; the server still verifies the bytes.
async function photoType(file) {
  const magic = String.fromCharCode(...new Uint8Array(await file.slice(0, 12).arrayBuffer()));
  if (magic.startsWith("\xff\xd8\xff")) return "image/jpeg";
  if (magic.startsWith("\x89PNG\r\n\x1a\n")) return "image/png";
  if (magic.startsWith("RIFF") && magic.slice(8) === "WEBP") return "image/webp";
  if (/^ftyp(heic|heix|mif1)$/.test(magic.slice(4))) return "image/heic";
  throw Error("未能读取图片格式，请选择 JPG、PNG、WebP 或 HEIC 原图。");
}

export async function prepareHand(file, onValidType) {
  if (!file?.size) throw Error("照片是空的，请重新选择。");
  if (file.size > 24 * 1024 * 1024)
    throw Error("照片超过 24 MB，请裁掉多余背景后再试。");
  const type = await photoType(file);
  onValidType?.();
  const source = type === file.type ? file : file.slice(0, file.size, type);
  const heic = type === "image/heic";
  const img = new Image();
  img.src = URL.createObjectURL(source);
  try {
    try {
      await img.decode();
    } catch {
      // Chromium on macOS cannot read HEIC. The loopback service can
      // convert it with the system decoder, without a third-party upload.
      if (heic) return source;
      throw Error("图片无法打开，请检查文件是否损坏，或重新导出为 JPG。");
    }
    const w = img.naturalWidth, h = img.naturalHeight;
    if (Math.min(w, h) < 256)
      throw Error("照片太小，请选择宽和高都至少为 256 像素的原图。");
    if (!heic && source.size <= 8 * 1024 * 1024 && w * h <= 24000000)
      return source;
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 1920 / Math.max(w, h));
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const small = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", .95));
    if (!small || small.size > 8 * 1024 * 1024)
      throw Error("照片无法缩小，请裁掉多余背景后再试。");
    return small;
  } finally {
    URL.revokeObjectURL(img.src);
  }
}
