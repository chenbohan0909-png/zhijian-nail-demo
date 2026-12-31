export const names = ["拇指", "食指", "中指", "无名指", "小指"];
export const codes = ["S01", "S02", "S07"];
export const colors = ["#ecc36d", "#995e46", "#ce8594"];
export const materials = ["奶油胶", "透棕胶", "玫瑰猫眼胶"];
export const works = [];
let csrf;
const problems = {
  STALE_PREVIEW: "方案或预览已过期，请重新预览。",
  INVALID_REPLY: "商家已更新回复，请刷新后重新选择。",
  DUPLICATE_VERSION: "同一版本只能保存一次。",
  SLOT_CONFLICT: "方案已变更，请刷新对比页。",
  DIFFERENT_HAND: "手照不同，请单独询价。",
  SESSION_EXPIRED: "会话过期，请刷新。",
  FORBIDDEN: "身份已变化，请刷新。",
  NOT_FOUND: "记录不存在或手照已过期，请刷新。",
  AGENT_DISABLED: "助手暂不可用，请用手动操作。",
  HAND_UNCLEAR: "手照不清晰，请重拍。",
  HEIC_UNAVAILABLE: "这台设备无法读取 HEIC，请导出为 JPG 后再选择。",
  INVALID_UPLOAD: "图片无法读取，请换用清晰的 JPG、PNG 或 WebP。",
  INVALID_INPUT: "请检查输入内容。",
};
export async function api(path, body, method = body ? "POST" : "GET") {
  const upload = body instanceof FormData;
  const headers =
    method === "GET"
      ? {}
      : {
          "X-CSRF-Token": csrf,
          "Idempotency-Key": crypto.randomUUID(),
          ...(!upload ? { "Content-Type": "application/json" } : {}),
        };
  if (location.search === "?merchant") headers["X-Studio-View"] = "merchant";
  const options = {
    method,
    headers,
    body: upload ? body : JSON.stringify(body),
  };
  for (let n = 0; n < 2; n++) {
    const r = await fetch("/api/v1/" + path, options).catch(() => null);
    if (!r || (r.status >= 500 && r.status !== 503)) {
      if (!n) continue;
      throw Error("门店连接异常，请刷新核对状态。");
    }
    const d = await r.json().catch(() => ({}));
    if (!r.ok) {
      const code = d.error?.code;
      throw Object.assign(
        Error(problems[code] || d.error?.message || "操作未完成，请重试"),
        { code, status: r.status },
      );
    }
    return d;
  }
}
export async function connect(requested) {
  const session = await api("demo/bootstrap");
  csrf = session.csrf;
  const role = requested || session.role || "customer";
  if (role !== session.role) await api("demo/sessions", { role });
  let cursor = "",
    rows = [];
  do {
    const page = await api("works" + (cursor ? "?cursor=" + cursor : ""));
    if (page.role !== role) throw Error("身份已更新，请刷新。");
    rows.push(...page.items);
    cursor = page.cursor;
  } while (cursor);
  works.splice(0, works.length, ...rows.map((w, i) => ({ ...w, i })));
  if (!works.length) throw Error("门店暂无作品");
  for (const c of works[0].colors) {
    if (!codes.includes(c.color_id)) codes.push(c.color_id);
    const k = codes.indexOf(c.color_id);
    if (k !== -1) {
      colors[k] = c.hex;
      materials[k] = c.material;
    }
  }
  return role;
}
export function price(v, state) {
  return api("estimates", { design_version_id: v.id, removal_state: state });
}
export function version(d) {
  const id = d.design_version_id || d.version_id;
  return {
    id,
    remote: id,
    photo: d.hand_asset_id,
    asset: d.hand_asset_id,
    series: d.series_id,
    parent: d.parent_id,
    shape: d.template_snapshot?.shape || d.shape || (works.find(w => w.work_id === d.work_id)?.file ? "参考款" : "原甲"),
    charms: d.template_snapshot?.charms || d.charms || [],
    fusion: d.template_snapshot?.fusion,
    rev: d.version_no || d.revision,
    i: works.findIndex((w) => w.work_id === d.work_id),
    c: names.map((_, j) =>
      codes.indexOf(d.fingers.find((f) => f.finger === "L" + (j + 1)).color_id),
    ),
    bill: d.estimates?.[0],
  };
}
export async function create(i, photo, parent, finger, color, shape) {
  if (shape === "参考款") shape = null;
  const v = version(
    parent && shape && color == null
      ? await api("designs/" + parent.id + "/shape", { shape })
      : parent
        ? await api("designs/" + parent.id + "/colors", {
            finger: "L" + (finger + 1),
            color_id: codes[color],
            ...(shape ? {shape} : {}),
          })
        : await api("designs", {
            work_id: works[i].work_id,
            ...(color != null ? { finger: "L" + (finger+1), color_id: codes[color] } : {}),
            ...(shape ? { shape } : {}),
            hand_asset_id: photo,
          }),
  );
  v.bill = await price(v, (works[i].file && parent?.bill?.removal_state) || "unknown");
  return v;
}
export async function uploadAsset(blob, mode) {
  const form = new FormData();
  form.append("kind", "hand");
  if (mode) form.append("mode", mode);
  form.append("file", blob, "hand.jpg");
  return api("assets", form);
}
