const $ = (s) => document.querySelector(s);
let generation = 0,
  timer;
export function clearPanel() {
  generation++;
  clearTimeout(timer);
  $("#fitting").replaceChildren();
  $("#fitting").hidden = true;
}
const reasons = {
  HAND_UNCLEAR: "请重拍清晰左手照，原照已保留",
  PROVIDER_DISABLED: "服务权限不足，已停止",
  QUOTA_EXCEEDED: "额度不足，已停止",
  SAMPLE_ERROR: "生成失败，可重新试戴",
  OUTPUT_INVALID: "结果异常，可重试",
  ASSET_DELETED: "手照已删除或过期",
};
export async function fitting(v, { api, post, csrf, edit, goCatalog }) {
  clearPanel();
  const turn = generation;
  const valid = () => turn === generation;
  const panel = $("#fitting");
  panel.hidden = false;
  panel.innerHTML = `<div class="photo"><img hidden alt="本次左手原照"><div><h3>左手照片</h3><small></small></div></div>
 <div class="controls"><button id="upload">上传手照</button><input hidden type="file" accept="image/png,image/jpeg,image/webp"><button hidden id="removePhoto">删除手照</button></div>
 <div class="attempt" hidden><div><h3>试戴联调 · V${v?.revision || 1}</h3><p role="status"></p><small>默认显示配色示意。实测仅支持 H01 柠檬奶霜、L4 改 S07 或榛果拿铁。复用本轮素材，不外发、不扣费。</small></div>
 <div class="controls"><select aria-label="联调场景"><option value="success">正常生成</option><option value="verified">H01 实测 · 本地复用</option><option value="slow">延迟返回</option><option value="failed">生成失败</option><option value="retake">提示重拍</option><option value="uncertain">送达后超时</option><option value="quota">额度不足</option><option value="permission">权限不足</option></select><button id="generate" disabled>开始试戴</button></div>
 <figure hidden><img alt="试戴联调结果"><figcaption></figcaption></figure></div><div id="feedback" role="status"></div>`;
  const find = (s) => panel.querySelector(s),
    feedback = find("#feedback"),
    input = find("input"),
    remove = find("#removePhoto"),
    photo = find(".photo img"),
    hint = find(".photo small"),
    upload = find("#upload");
  const headers = () => ({
    "X-CSRF-Token": csrf,
    "Idempotency-Key": crypto.randomUUID(),
  });
  try {
    const { items } = await api("assets");
    if (!valid()) return;
    const hand = v
      ? items.find((a) => a.hand_asset_id === v.hand_asset_id)
      : items[0];
    const id = hand?.hand_asset_id;
    hint.textContent =
      "请上传左手照 · JPG、PNG、WebP，最大 8 MB · 本机保存 1 小时";
    if (v)
      hint.textContent =
        "此版本未绑定有效手照。上传后从原款新建 V1，历史记录保留。";
    if (hand) {
      photo.src = "/api/v1/assets/" + id;
      photo.hidden = remove.hidden = false;
      hint.textContent = v
        ? "已绑定本系列 · 换照将从原款新建 V1"
        : "选款自动复用这张照片 · 本机保存 1 小时";
      upload.textContent = "换张照片";
      remove.onclick = async () => {
        if (!confirm("删除这张手照及关联样例？制作清单和费用仍可回看。"))
          return;
        try {
          await api("assets/" + id, { method: "DELETE", headers: headers() });
          if (valid()) v ? edit(v.design_version_id) : goCatalog();
        } catch (e) {
          feedback.textContent = e.message;
        }
      };
    }
    upload.onclick = () => input.click();
    input.onchange = async () => {
      const file = input.files[0];
      if (!file) return;
      const form = new FormData();
      form.append("kind", "hand");
      form.append("file", file);
      upload.disabled = true;
      feedback.textContent = "正在检查照片…";
      try {
        const response = await fetch("/api/v1/assets", {
          method: "POST",
          headers: headers(),
          body: form,
        });
        const data = await response.json();
        if (!response.ok)
          throw Error(
            data.error.code === "HAND_UNCLEAR"
              ? "请重拍，照片短边至少 256 像素。"
              : "请检查格式或大小，最大 8 MB。",
          );
        if (valid())
          v
            ? edit(null, {
                work_id: v.work_id,
                hand_asset_id: data.hand_asset_id,
              })
            : goCatalog();
      } catch (e) {
        feedback.textContent = e.message + (hand ? " 原照已保留。" : "");
      } finally {
        input.value = "";
        upload.disabled = false;
      }
    };
    if (!hand || !v) return;
    const attempt = find(".attempt"),
      status = find("p"),
      button = find("#generate"),
      scenario = find("select"),
      figure = find("figure");
    attempt.hidden = false;
    let latest,
      tries = 0;
    const version = v.design_version_id;
    function failed() {
      status.textContent = "暂时无法查询，请稍后查看。";
      button.disabled = false;
      button.textContent = "重新查询";
      button.onclick = () => refresh();
    }
    function display(job) {
      if (
        !valid() ||
        job.design_version_id !== version ||
        job.hand_asset_id !== id
      )
        return;
      latest = job;
      const pending = ["queued", "running"].includes(job.status);
      const blocked =
        job.status === "uncertain" ||
        ["PROVIDER_DISABLED", "QUOTA_EXCEEDED", "ASSET_DELETED"].includes(
          job.reason,
        );
      button.disabled = pending || blocked;
      scenario.disabled = pending || blocked;
      button.textContent =
        job.status === "succeeded"
          ? "重新生成"
          : job.status === "failed"
            ? "重试"
            : "开始试戴";
      button.onclick = submit;
      status.textContent = {
        queued: "排队中…",
        running: "正在生成试戴图…",
        uncertain: "待核对 · 已送达，不会重复提交",
        succeeded: "生成完成",
        failed:
          job.config === "verified-v1" && job.reason === "HAND_UNCLEAR"
            ? "照片不匹配，请选用 H01 原照。"
            : job.reason === "DESIGN_UNSUPPORTED"
              ? "本轮未验证该配色，请选择已支持的方案。"
              : reasons[job.reason] || "生成失败",
      }[job.status];
      if (job.result_url) preview(job);
      if (!figure.hidden)
        find("figcaption").textContent = job.result_url
          ? job.config?.startsWith("seedream-")
            ? "Seedream 5.5 实测缓存 · 局部贴合 · 画质待改进"
            : job.config?.startsWith("local-brown-")
              ? "本地参考图取色 · 画质待改进"
              : "本版配色样例"
          : "上次结果 · 本次尚未生成新图";
      if (pending) {
        if (++tries > 18) {
          failed();
          return;
        }
        timer = setTimeout(
          async () => {
            try {
              display(await api("try-ons/" + job.job_id));
            } catch {
              if (valid()) failed();
            }
          },
          Math.min(5000, 500 * tries),
        );
      }
    }
    function preview(job) {
      if (
        job.design_version_id !== version ||
        job.hand_asset_id !== id ||
        !job.result_url
      )
        return;
      figure.hidden = false;
      const image = find("figure img");
      image.onerror = () => {
        figure.hidden = true;
        feedback.textContent = "图片不可用，请刷新。";
      };
      image.src = job.result_url;
    }
    async function refresh() {
      button.disabled = true;
      tries = 0;
      try {
        const { items } = await api("try-ons?design_version_id=" + version);
        if (!valid()) return;
        const previous = items.find((j) => j.result_url);
        if (previous) preview(previous);
        if (items.length) display(items[0]);
        else {
          button.disabled = false;
          button.onclick = submit;
          button.textContent = "开始试戴";
          status.textContent = "手照已就绪";
        }
      } catch {
        if (valid()) failed();
      }
    }
    async function submit() {
      button.disabled = true;
      scenario.disabled = true;
      tries = 0;
      status.textContent = "提交中…";
      try {
        const sent = await post("try-ons", {
          design_version_id: version,
          scenario: scenario.value,
          retry_of: latest?.job_id,
        });
        scenario.value = "success";
        if (valid()) display({ ...sent, hand_asset_id: id });
      } catch {
        if (valid()) failed();
      }
    }
    await refresh();
  } catch (e) {
    feedback.textContent = e.message;
  }
}
