import {mountEditor,tools as jewelPanel,adornDraft,discard,rememberScene,sceneFor,clearScenes,fixedLayers} from "./adorn-editor.js";
import {productionNotes} from "./charms.js";
let decorVersion=null;
import { interpret } from "./composer.js";
import {
  api,
  version,
  uploadAsset,
  works as W,
  names as N,
  codes as C,
  colors,
  materials,
  connect,
  create,
  price,
} from "./data.js";
import { overlays } from "./photo.js";
import { prepareHand } from "./upload.js";
const $ = (q) => document.querySelector(q),
  $$ = (q) => [...document.querySelectorAll(q)];
const ic = (n) => `<i data-lucide="${n}"></i>`,
  btn = (a, t, c = "", attr = "") =>
    `<button data-a="${a}" class="${c}" ${attr}>${t}</button>`,
  original = (i) => N.map((_, j) => C.indexOf(W[i].fingers["L" + (j + 1)])),
  img = (i) => W[i]?.file || "nail" + (i + 1) + ".jpg",
  yen = (n) => "¥" + Number((n / 100).toFixed(2));
const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";");
const stateLabels = {
  unknown: "待确认",
  none: "无需卸甲",
  required: "需要卸甲",
};
const abc = "AB",
  pages = [
    "home",
    "upload",
    "try",
    "edit",
    "compare",
    "inbox",
    "merchant",
    "catalog",
  ];
const storagePrefix = location.port === "4329" ? "refs12" : "studio";
const s = {
  page: "home",
  i: 0,
  photo: null,
  photos: {},
  versions: [],
  slots: [null, null],
  ...JSON.parse(sessionStorage[storagePrefix + "Nav"] || "{}"),
  likes: JSON.parse(sessionStorage[storagePrefix + "Likes"] || "[]"),
  finger: 3,
  selected: [],
  jobMode: "success",
};
let liveEnabled = false,
  scanning = false,
  uploadError = "";
let busy = false,
  hero = 2,
  only = false,
  sort = 0,
  toastTimer,
  jobTimer,
  draft,
  preview,
  focus = 0;
const current = () => s.versions.find((v) => v.id === s.id),
  shop = () => ["merchant", "catalog"].includes(s.page);
const save = () => {
  if (!shop())
    sessionStorage[storagePrefix + "Nav"] = JSON.stringify({
      page: s.page,
      id: s.id,
      photo: s.photo,
      i: s.i,
    });
  sessionStorage[storagePrefix + "Likes"] = JSON.stringify(s.likes);
};
const icons = () => lucide.createIcons({ attrs: { "stroke-width": 1.7 } });
function toast(msg) {
  $("#toast").textContent = msg;
  $("#toast").classList.add("on");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $("#toast").classList.remove("on"), 2700);
}
function modal(title, content, wide = false) {
  const d = $("dialog");
  d.className = wide ? "wide" : "";
  d.innerHTML =
    `<div class="row"><h2>${title}</h2>${btn("close", ic("x"), "round", 'aria-label="关闭"')}</div>` +
    content;
  if (!d.open) d.showModal();
  d.scrollTop = 0;
  icons();
}
const close = () => $("dialog").close();
function go(page) {
  close();
  uploadError = "";
  s.page = page;
  render();
  scrollTo(0, 0);
}
const logo = `<svg viewBox="0 0 44 44" fill="none" stroke="currentColor" stroke-width="1.35">${[0, 72, 144, 216, 288].map((a) => `<path transform="rotate(${a} 22 22)" d="M22 22C1 -2 43 -2 22 22Z"/>`).join("")}</svg>指间造物`;
function render() {
  clearTimeout(jobTimer);
  const p = s.page,
    m = shop(),
    v = current();
  document.body.dataset.page = p;
  const tabs = m
    ? [
        ["merchant", "询价与报价"],
        ["catalog", "门店作品"],
      ]
    : [
        ["home", "门店款式"],
        ["try", "AI 试戴"],
        ["compare", "方案对比"],
        ["inbox", "我的询价"],
      ];
  $("header").innerHTML =
    `<div class="wrap row">${btn(m ? "merchant" : "home", logo, "brand")}<nav>${tabs.map(([a, t]) => btn(a, t + (a === "compare" && s.slots.some(Boolean) ? "<em>" + s.slots.filter(Boolean).length + "</em>" : ""), a === p || (a === "try" && ["upload", "edit"].includes(p)) ? "active" : "")).join("")}</nav><div class="roles">${btn("customer", "顾客", !m ? "active" : "")}${btn("merchant", "美甲师", m ? "active" : "")}</div></div>`;
  $("main").innerHTML = {
    home: catalog,
    catalog,
    upload,
    try: () => studio(v),
    edit: () => studio(v, true),
    compare,
    inbox: orders,
    merchant: orders,
  }[p]();
  if (p === "try" && $(".styles .active")) {
    const rail = $(".styles"),
      item = $(".styles .active");
    rail.scrollLeft =
      item.offsetLeft -
      rail.firstElementChild.offsetLeft -
      rail.clientWidth / 3;
  }
  if (p === "edit" && v) {
    if ($(".jewel-panel")) {
      mountEditor(v,{s,api,isLive:live(v),toast,ic,icons}).catch(()=>toast("请重新打开贴饰工具"));
    } else if (live(v))
      $(".wb-tip span").textContent = autoTrial ? "点击改色将直接消耗一次体验额度。" : "每次改色均需确认一次付费生成。";
    else if (fast(v))
      $(".wb-tip span").textContent = "本机换色并另存版本，不消耗 AI 次数。";
    else if (s.photos[v.photo]?.verified || replay(v))
      $(".wb-tip span").textContent = W[0].file
        ? "按参考图模拟配色，贴饰与彩绘以原图为准。"
        : "实测回放支持柠檬奶霜原色或仅无名指改 S07。";
    else bindShades();
  }
  $("footer").innerHTML =
    "<span>指间造物　·　单店演示　 /　" +
    (location.port === "4329" ? "独立演示库" : "本机门店") +
    "　·　试戴来源见图中标注</span>" +
    '<div class="flex">' +
    btn("rehearse", ic("flask-conical") + "新功能预演") +
    (m ? "" : btn("settings", ic("settings-2") + "演示设置")) +
    "</div>";
  if (W[0].file) $("footer").innerHTML = "<span>指间造物　·　" + (m ? "美甲师工作台" : "美甲试戴") + "</span><span>" + (m ? "仅展示顾客确认提交的方案" : "试戴效果仅供参考") + "</span>";
  if (!m && enabled && p !== "edit" && !W[0].file)
    $("nav").insertAdjacentHTML(
      "beforeend",
      btn("command", ic("sparkles") + "美甲助手", "assistant-link"),
    );
  if (!enabled || W[0].file) $('[data-a="command"]')?.remove();
  if (["edit", "try"].includes(p) && v && live(v)) $(".compose")?.insertAdjacentHTML("afterend", allowance());
  if (p === "home" && s.versions.length && W[0].file)
    $(".hero+.compose .ideas")?.insertAdjacentHTML(
      "beforeend",
      btn("recent", ic("history") + "试戴记录"),
    );
  if (p === "home" && s.versions.length && !W[0].file)
    $(".title>.flex").insertAdjacentHTML(
      "afterbegin",
      btn("recent", ic("history") + "试戴记录", "outline"),
    );
  save();
  icons();
}
function title(t, sub = "", actions = "") {
  return `<div class="row title"><div><h1>${t}</h1>${sub ? "<p>" + sub + "</p>" : ""}</div><div class="flex">${actions}</div></div>`;
}
let pendingShape = null, pendingColor = null;
function composer(v) {
  if (!W[0]?.file) return "";
  const examples = v
    ? [
        "改成杏仁甲",
        "无名指换粉色",
        v.i === 4 ? "试戴蔷薇微光" : "试戴星夜薄巧",
      ]
    : ["试戴星夜薄巧", "我想要粉白渐变", "试戴珍珠花嫁"];
  return `<section class="compose">${v ? '<label for="wish" class="wish-label">一句话改款 <span>甲型 · 单指颜色 · 款式</span></label>' : ""}<div class="ask">${ic("sparkles")}<input id="wish" aria-label="描述想要的美甲" maxlength="100" placeholder="${v ? "改杏仁甲，无名指换粉色" : "想试什么款？输入款名、图案或甲型"}">${btn("apply-wish", v ? "应用" : "试戴", "send-wish", 'aria-label="应用要求"')}</div><div class="ideas">${examples.map((t) => btn("idea:" + t, t)).join("")}</div><div role="status" id="feedback"></div></section>`;
}
async function wish(text) {
  const { shape, style, finger, color } = interpret(text, W);
  const v = ["edit", "try"].includes(s.page) ? current() : null;
  const tell = (t) => ($("#feedback").textContent = t);
  if (
    v &&
    v.status === "success" &&
    /^(请|帮我)?(问问美甲师|问店家|询价|预览询价|问一下价格)$/.test(text.trim())
  )
    return act("quote-now");
  if (v && v.status !== "success") return tell("请等当前试戴完成后再调整。");
  if (new Set(["拇指","食指","中指","无名指","小指"].filter(n=>text.includes(n))).size>1)
    return tell("每次可调整一根手指的颜色，请先选一指。");
  if (finger >= 0 && !C.includes(color))
    return tell("请补充色名或色号，例如「食指换酒红色」。");
  if (finger < 0 && color && !(style >= 0))
    return tell("想换哪一指？例如「无名指换粉色」。");
  if(v && decorVersion===v.id && adornDraft(v).layers.length)return tell("请先融合或移除正在摆放的饰品。");
  const target = style >= 0 ? style : v ? v.i : hero;
  const base = v && target === v.i ? v.c : original(target);
  const shade = finger >= 0 && C.indexOf(color) !== base[finger] ? C.indexOf(color) : null;
  if (finger >= 0) s.finger = finger;
  if (!v && (style >= 0 || shape || shade != null)) {
    s.i = target;
    pendingShape = shape;
    pendingColor = shade;
    await photos();
    return go("upload");
  }
  if (v && target !== v.i) return generate(target, null, shade, shape || v.shape, fast(v));
  if (v && (shade != null || (shape && shape !== v.shape)))
    return generate(v.i, v, shade, shape !== v.shape ? shape : null);
  if (v && (shape || finger >= 0)) return tell("当前已是这个效果。");
  return tell(
    style === v?.i
      ? "当前已是这款，可继续调整甲型或单指颜色。"
      : "试试输入款名、杏仁甲、方圆甲，或试戴后指定一根手指换色。",
  );
}
document.addEventListener("keydown", (e) => {
  if (e.target.id === "wish" && e.key === "Enter" && !e.isComposing) {
    e.preventDefault();
    $('[data-a="apply-wish"]').click();
  }
});
function catalog() {
  const m = shop(),
    w = W[hero];
  const list = W.filter((w) => m || !only || s.likes.includes(w.i)).sort(
    (a, b) =>
      [
        0,
        a.base_cents - b.base_cents,
        b.base_cents - a.base_cents,
        a.duration_min - b.duration_min,
      ][sort],
  );
  return (
    (m
      ? ""
      : `<section class="hero h${hero}"><img src="${img(hero)}"><div class="kicker">${ic("sparkles")} ${w.recommended ? "店长推荐" : "本季精选"}</div><h1>${w.name}</h1><p>${w.description || ["一抹奶黄，像指尖的暖阳。", "半透茶棕，温润而轻盈。", "细腻猫眼，指尖流转玫瑰光泽。"][hero]}</p>
 ${btn("pick:" + hero, ic("scan-line") + "立即试戴", "primary")}<div class="pager">${btn("slide:" + ((hero + W.length - 1) % W.length), ic("arrow-left"), "round", 'aria-label="上一款"')}${btn("slide:" + ((hero + 1) % W.length), ic("arrow-right"), "round", 'aria-label="下一款"')}</div></section>`) +
    (m ? "" : composer()) +
    title(
      m ? "门店作品" : "全部款式",
      W[0].file ? "共 12 款 · 价格与时长为演示值" : "",
      (m
        ? ""
        : (W[0].file
            ? btn("star-proof", ic("images") + "查看 AI 实测", "soft")
            : "") +
          btn("likes", ic("heart") + "我的收藏", only ? "soft" : "outline")) +
        '<select id="sort">' +
        ["默认排序", "价格从低到高", "价格从高到低", "用时最短"]
          .map(
            (x, i) => `<option ${sort === i ? "selected" : ""}>${x}</option>`,
          )
          .join("") +
        "</select>",
    ) +
    `<div class="grid3">${list.map((w) => `<article><button class="cover" data-a="pick:${w.i}"><img src="${img(w.i)}" alt="${w.name}"></button>${m ? "" : btn("like:" + w.i, ic("heart"), "round like " + (s.likes.includes(w.i) ? "liked" : ""), 'aria-label="收藏款式"')}<div class="row"><h2>${w.name}</h2><b>${yen(w.base_cents)}</b></div><div class="row"><small>${ic("clock")} ${w.duration_min} 分钟 · ${w.craft || materials[w.i]}</small>${btn("pick:" + w.i, (m ? "查看定价" : "试戴此款") + ic("arrow-up-right"), "link")}</div></article>`).join("")}</div>` +
    (!list.length
      ? empty(
          "还没有收藏",
          "点击款式右上角的爱心即可收藏。",
          "likes",
          "查看全部",
        )
      : "")
  );
}
function empty(t, d, a, b) {
  return `<div class="panel empty">${ic("layers")}<h2>${t}</h2><p>${d}</p>${btn(a, b, "primary")}</div>`;
}
function upload() {
  const photo = s.photos[s.photo],
    w = W[s.i];
  const status = scanning
    ? scanning
    : photo?.scanError ||
      (photo?.detected
        ? "已自动识别 5 枚指甲"
        : "上传后自动识别五指，无需标注");
  const local = fastEnabled && w.file && photo?.live &&
    !scanning && !uploadError && !photo.scanError;
  const blocked =
    scanning || uploadError || (photo?.live && (!liveEnabled || !remaining || !!photo.scanError));
  return (
    title(
      "准备手照",
      "请使用未镜像的左手手背照，五指分开，完整露出指甲。",
      btn("home", ic("arrow-left") + "返回选款", "outline"),
    ) +
    `<div class="split"><div><div class="drop panel" id="drop" data-a="file">${photo ? `<img src="${photo.url}" alt="已选手照">${btn("file", ic("refresh-cw") + "更换照片", "float")}` : `<div>${ic("image-plus")}<h2>点击或拖入一张左手照片</h2><p>${w.file ? "JPG、PNG、WebP、HEIC · 最大 24 MB" : "JPG、PNG 或 WebP · 最大 8 MB"}</p>${btn("file", "选择照片", "primary")}</div>`}
      ${scanning ? `<div class="scan-state">${ic("loader-circle")}${scanning}</div>` : ""}
    </div>${uploadError ? `<div class="upload-error" role="alert">${esc(uploadError)}${photo ? " 仍保留上一张照片。" : ""}${btn("file", "重新选择", "link")}</div>` : ""}</div>
 <div class="panel stack"><h2>试戴准备</h2>${summary(w)}${pendingColor != null ? "<small>" + N[s.finger] + " · " + C[pendingColor] + "</small>" : ""}${pendingShape ? "<small>已选甲型 · " + pendingShape + "</small>" : ""}<div class="rule"></div>

 ${
   w.file
     ? `<div class="row verified-choice"><div><h3>${fastEnabled ? "参考图试戴" : "AI 参考图试戴"}</h3><small role="status">${uploadError ? "新照片未上传" : status}</small><p>${!liveEnabled ? "云端 AI 暂不可用" : !remaining ? "AI 体验次数已用完" : "Seedream 5.5 · 按参考图生成彩绘、纹理与饰品"}</p></div>${photo?.scanError ? btn("rescan", "重新识别", "outline") : ""}</div><details><summary>本地测试</summary>${btn("verified", "H01 回放", "link")}</details>`
     : ` <div class="row verified-choice"><div><h3>AI 实时试戴</h3><small>Seedream 5.5 · ${liveEnabled ? "每次生成前确认外发和计费" : "付费服务未开启"}</small></div>${btn("live-photo", "选择左手照", "outline", liveEnabled ? "" : "disabled")}</div>
 <div class="row verified-choice"><div><h3>H01 实测回放</h3><small>${w.file ? "原照匹配后在本机模拟配色" : "原照匹配后读取本机实测结果"}</small></div>${btn("verified", ic("image") + "选择原照", "outline")}</div>
 ${photo && !photo.demo && !photo.live && !photo.verified ? btn("mark", "调整甲面位置", "outline") : ""}
`
 }
 <div class="flex"><img class="sample" src="hand.jpg"><div><h3>示范手 · 免费模拟</h3><p>仅预览配色与简化图案，不调用大模型。</p>${btn("sample", photo?.demo ? "已选示范手 ✓" : "使用示范手", "link")}</div></div>
 ${Object.keys(s.photos).length > 0 ? btn("library", ic("images") + "本次手照 · " + Object.keys(s.photos).length, "outline") : ""}
 <p class="hint">${ic("shield-check")} ${photo?.live ? "云端 AI 会发送手照和款式参考图至 AIHubMix，按次计费。" : photo?.verified ? (W[0].file ? "H01 本机配色模拟，贴饰与彩绘以参考图为准。" : "当前为 H01 回放。支持柠檬奶霜、左手无名指改 S07 和榛果拿铁，画质仍待验证。") : w.file ? "上传只在本机识别，确认付费后才发送手照与参考图。示范手为本地模拟。" : "普通手照标注后模拟配色。"} 本机手照约一小时后失效，门店看不到照片。</p>
 ${local ? btn("fast", ic("zap") + "快速试戴", "primary full") + "<small>本机贴合参考图纹理，保留原甲长度，不外发、不扣 AI 次数。</small>" : ""}
 ${photo?.live ? allowance() : ""}
 ${uploadError || photo?.scanError ? btn("file","重新上传","primary full") : btn(photo ? "start" : "file", photo ? (photo.live ? (scanning ? "正在识别" : "确认 AI 试戴") : "开始试戴 " + ic("sparkles")) : "上传手照", local ? "outline full" : "primary full", blocked ? "disabled" : "")}
 ${photo ? "<small>当前手照有效至 " + time(photo.expires_at) + "</small>" : ""}
 ${photo ? btn("delete", "移除当前手照", "link") : ""}</div></div>`
  );
}
function summary(w) {
  return `<div class="flex">${w.file ? btn("reference:" + w.i, `<img class="thumb" alt="查看${w.name}原图" src="${img(w.i)}">` + ic("expand"), "reference-thumb") : `<img class="thumb" src="${img(w.i)}">`}<div><h3>${w.name}</h3><small>${w.craft || materials[w.i]} · ${w.duration_min} 分钟</small></div><b class="push">${yen(w.base_cents)}</b></div>`;
}
const localConfig = "local-texture-v1";
const fast = v => v?.config === localConfig;
function live(v) {
  return !fast(v) && (v?.config?.startsWith("image-live-") || !!s.photos[v?.photo]?.live);
}
let remaining = 0, photoModes = false, fastEnabled = false;
let autoTrial = false;
async function liveStatus() {
  const info = await api("try-ons/capabilities").catch(() => ({live:false}));
  liveEnabled = info.live;
  fastEnabled = info.fast === true;
  photoModes = info.photo_modes === true;
  remaining = info.remaining ?? 0;
  if (!remaining || !liveEnabled) autoTrial = false;
}
function allowance() {
  if (!liveEnabled || !W[0]?.file) return "";
  return `<div class="trial"><small>${remaining ? "本机剩余 " + remaining + " / 50 次 · " + (autoTrial ? "连续试戴中" : "逐次确认") : "50 次体验额度已用完"}</small>${remaining ? btn("trial", autoTrial ? "恢复逐次确认" : "开启连续试戴","link") : ""}</div>`;
}
function approveLive(i, shape, color) {
  if (!remaining || !liveEnabled) return false;
  if (autoTrial) return true;
  return (
    liveEnabled &&
    window.confirm(
      [W[i].name, shape ? shape + "甲型" : "", color != null ? N[s.finger] + "改为" + materials[color] : ""].filter(Boolean).join(" · ") + "\n" +
      "本次将整张左手照、" +
        (W[i]?.file ? "「" + W[i].name + "」参考图及" : "") +
        "配色要求发给 AIHubMix 的 Seedream 5.5，按平台计费。删除本机照片不会撤回已发请求。确认生成一次？",
    )
  );
}
function replay(v) {
  return (
    fast(v) ||
    v.config?.startsWith("image-live-") ||
    v.config?.startsWith("seedream-") ||
    v.config?.startsWith("local-reference-") ||
    v.config?.startsWith("local-brown-")
  );
}
function charmInfo(v){
 return v.charms?.length?'<div class="j-fee">另加贴饰 × '+v.charms.length+' · 饰品费由美甲师确认</div>':'';
}
function fusionLabel(v) {
  if (!v.preserved) return "AI 融合结果";
  return v.detail ? "已融合 · " + v.preserved + " 件保留原摆放" : "未能对齐 · 保留原摆放";
}
function detailToggle(v) {
  return v.detail
    ? btn("jewel-detail",ic("zoom-in")+"贴饰特写","glass j-detail-toggle",
          'aria-pressed="false" data-detail="'+esc(v.detail)+'"')
    : "";
}
function quickPhoto(v, p, scene) {
  const parent = s.versions.find((x) =>
    x.id === v.parent && x.photo === v.photo && x.result && x.status === "success");
  const base = parent && (v.fusion || parent.shape === v.shape) ? parent : null;
  const shades = v.c.map((k, i) => base?.c[i] === k ? null : k);
  const charms = base
    ? v.fusion ? v.charms.slice(v.fusion.from) : v.charms.filter(c => shades[c.finger] != null)
    : v.charms;
  const paint = overlays(shades, scene.frames, false, -1, W[v.i].craft, "原甲", scene);
  return `<div class="photo verified-photo quick-photo">
    <div class="canvas"><img src="${p.url}" alt="原照">${base ? `<img class="quick-base" src="${base.result}" alt="上一版试戴">` : ""}
    ${paint}${fixedLayers({ charms }, scene)}</div>
    <span class="tag">本地${v.fusion ? "贴饰" : "配色"}预览 · V${v.rev}</span>
    <div class="tools">${btn("original", ic("eye") + "看原图", "glass")}</div></div>`;
}
function photo(v, editable = false, compact = false) {
  const p = s.photos[v.photo];
  if (!validPhoto(v.photo))
    return '<p class="hint">手照已移除或过期，制作清单仍保留。</p>';
  if (!compact && live(v) && ["running","uncertain","failed"].includes(v.status) &&
      v.reason !== "ASSET_DELETED" && sceneFor(v.photo))
    return quickPhoto(v, p, sceneFor(v.photo));
  if (replay(v) && v.result && v.status === "success")
    return `<div class="photo verified-photo"><div class="canvas"><img src="${p.url}" alt="原照"><img src="${v.result}" class="output" alt="试戴结果"></div>${compact?"":detailToggle(v)}<span class="tag">${fast(v) ? "快速试戴 · 本机纹理贴合" : live(v) ? (v.fusion?fusionLabel(v):"Seedream 5.5 实时生成") : v.config?.startsWith("local-brown-") ? "本地取色" : v.config?.startsWith("local-reference-") ? "本机配色模拟" : v.config?.startsWith("seedream-mix") ? "Seedream 缓存 · 本机配色" : "Seedream 实测缓存"} · V${v.rev}</span><div class="tools">${btn("original", ic("eye") + "看原图", "glass")}${btn("zoom:" + v.id, ic("expand"), "round", 'aria-label="放大"')}</div></div>`;
  if (p.verified || (!p.demo && !p.marks))
    return `<div class="photo verified-photo"><div class="canvas"><img src="${p.url}" alt="原照"></div><span class="tag">${v.status === "success" ? "原照 · 仅有色样" : "原始手照"}</span></div>`;
  return `<div class="photo ${compact ? "compact" : ""}"><div class="canvas"><img draggable="false" src="${p.url}">${v.status === "success" ? overlays(v.c, p.marks, editable, editable ? s.finger : -1, W[v.i].craft, v.shape) + fixedLayers(v) : ""}</div>
 <span class="tag">${ic("sparkles")} ${v.status === "success" ? "模拟试戴" : "原始手照"} · V${v.rev}</span>
 ${v.status === "success" ? `<div class="tools">${btn("original", ic("eye") + "看原图", "glass")}${btn("zoom:" + v.id, ic("expand"), "round", 'aria-label="放大"')}</div>` : ""}</div>`;
}
// Historical snapshots may predate the pending charge for added charms.
function waitingFor(...versions) {
  const missing = [];
  if (versions.some(v => v.bill.removal_state === "unknown")) missing.push("卸甲");
  if (versions.some(v => v.charms?.length || v.bill.pending?.includes("charms"))) missing.push("贴饰费");
  return missing.length ? missing.join("、") + "待确认" : "";
}
function total(v) {
  return `<div class="row total"><strong>${waitingFor(v) ? "已知小计" : "试算总价"}</strong><b>${yen(v.bill.known_cents)}</b></div>`;
}
function breakdown(v) {
  const l = v.bill.lines,
    extras = l.filter((x) => x.code === "color"),
    remove = l.find((x) => x.code === "removal");
  return `${charmInfo(v)}<div class="bill"><div class="row">十指基础价<span>${yen(l[0].cents)}</span></div>${extras.length ? extras.map((x) => `<div class="row">左手${N[x.finger[1] - 1]} · ${C[v.c[x.finger[1] - 1]]}<span>${x.included ? "套餐已含" : "+" + yen(x.cents)}</span></div>`).join("") : '<div class="row">单指换色<span>¥0</span></div>'}<div class="row">卸甲费<span>${remove ? (remove.included ? "套餐已含" : yen(remove.cents)) : v.bill.removal_state === "unknown" ? "待确认" : "无需卸甲"}</span></div></div>`;
}
function quote(v) {
  return `<div class="row"><h3>费用明细</h3><small>${v.bill.mock ? "模拟试算" : "门店试算"}</small></div>${breakdown(v)}
 <div class="seg">${Object.keys(stateLabels)
   .map((k) =>
     btn(
       "state:" + k,
       stateLabels[k],
       v.bill.removal_state === k ? "active" : "",
     ),
   )
   .join("")}</div>${total(v)}`;
}
const forward = new Map();
function atelier(v, ok, history, idx) {
  const j = s.finger,
    chosen = v.c[j],
    redo = forward.get(v.id) || history.findLast((x) => x.parent === v.id)?.id;
  const pending = v.status === "running";
  const action = (a, t, name, enabled) =>
    btn(
      a,
      ic(name),
      "wb-tool",
      `title="${t}" aria-label="${t}" ${enabled ? "" : "disabled"}`,
    );
  const selector = [4, 3, 2, 1, 0]
    .map((k) =>
      btn(
        "finger:" + k,
        `<i class="gel gel${v.c[k]}" style="--c:${colors[v.c[k]]}"></i>${N[k]}`,
        k === j ? "picked" : "",
        `aria-pressed="${k === j}"`,
      ),
    )
    .join("");
  const shades = C.map((code, k) =>
    btn(
      "color:" + k,
      `<div class="texture" style="background:linear-gradient(120deg,#0002,transparent 23%,#fff9 31%,transparent 42%,#0002),${colors[k]}">${chosen === k ? "<span>" + ic("check") + "</span>" : ""}</div><strong>${materials[k]}</strong><small><i style="background:${colors[k]}"></i>${code}${k === original(v.i)[j] ? " · 原款" : ""}</small>`,
      chosen === k ? "picked" : "",
      `aria-pressed="${chosen === k}" ${!ok || chosen === k ? "disabled" : ""}`,
    ),
  ).join("");
  const states = Object.entries(stateLabels)
    .map(([k, t]) =>
      btn("state:" + k, t, v.bill.removal_state === k ? "active" : ""),
    )
    .join("");
  const allowed=ok && W[v.i].file && (fast(v)||live(v)||s.photos[v.photo]?.demo);
  const decor=allowed && decorVersion===v.id;
  const simulate = pending && !live(v) && !fast(v);
  const image = simulate ? photo({ ...v, status: "success" }) : photo(v, ok);
  const tabs=allowed?`<div class="j-tabs">${btn('swatches',ic('palette')+'单指换色',decor?'':'active','aria-pressed="'+!decor+'"')}${btn('decorate',ic('gem')+(fast(v)?'贴饰 <em>本机合成</em>':'贴饰 <em>AI 融合</em>'),decor?'active':'','aria-pressed="'+decor+'"')}</div>`:"";
  return `<section class="atelier${decor?" decorating":""}">
 <div class="row wb-top"><div class="flex">${btn("try", ic("arrow-left") + "返回试戴")}<span></span><h1>美甲工作台</h1></div>
 <div class="flex">${action("undo", "撤销", "undo-2", v.parent)}${action("redo:" + redo, "重做", "redo-2", redo)}<span></span>${btn("recent", ic("history") + "版本记录")}</div></div>
 <div class="wb-body">
 <div class="visual">${image}${simulate ? '<div class="applying">' + ic("loader-circle") + (v.fusion ? " 正在融合贴饰" : " 正在更新配色") + "</div>" : ok ? "" : job(v)}</div>
 <div class="wb-rail">
 <div class="row wb-heading"><div><div class="wb-caption">${decor?"自由贴饰":"单指编辑"} · ${v.shape}</div><h2>${W[v.i].name}<em>V${v.rev}</em></h2></div>${W[0].file ? btn("quote-now",ic("message-circle")+"预览询价","link",ok ? "" : "disabled") : btn("command", ic("sparkles") + "指令换色", "soft", ok ? "" : "disabled")}</div>
 ${composer(v)}${tabs}<div class="digits">${selector}</div>
 ${decor?jewelPanel(v,live(v),ic):`<div class="row wb-label"><h3>为${N[j]}选色</h3><small>其他指位保持不变</small></div>
 <div class="shades">${shades}</div>
 <small class="wb-tip">${ic("mouse-pointer-2")} <span>悬停预览，点击换色并另存新版本</span></small>`}
 ${v.charms?.length?`<div class="row j-saved">${charmInfo(v)}${v.fusion&&ok&&!decor?btn("adjust-jewels","调整摆放","link"):""}</div>`:""}<div class="wb-bill"><div class="row"><h3>到店卸甲</h3><div class="seg">${states}</div></div>
 <div class="row wb-checkout"><div>${btn("fees", (waitingFor(v) ? "已知小计" : "试算总价") + ic("chevron-up"), "muted")}<div class="total"><b>${yen(v.bill.known_cents)}</b>${waitingFor(v) ? "<small>" + waitingFor(v) + "</small>" : ""}</div></div>
 ${btn(idx >= 0 ? "compare" : "save", idx >= 0 ? "已存 " + abc[idx] + " · 去对比" : ic("bookmark-plus") + "保存方案", "primary", ok ? "" : "disabled")}</div></div>
 </div></div></section>`;
}
function previewShade(k) {
  const v = current(),
    canvas = $(".atelier .canvas");
  if (
    !canvas ||
    v.status !== "success" ||
    replay(v) ||
    canvas.classList.contains("before") ||
    busy
  )
    return;
  const c = v.c.slice();
  if (k != null) c[s.finger] = k;
  canvas.querySelector(".paint")?.remove();
  canvas.insertAdjacentHTML(
    "beforeend",
    overlays(c, s.photos[v.photo].marks, true, s.finger, W[v.i].craft, v.shape),
  );
  $(".wb-tip span").textContent =
    k == null
      ? "悬停预览，点击换色并另存新版本"
      : "预览中 · " + N[s.finger] + " · " + materials[k] + "　点击应用";
}
function bindShades() {
  for (const button of $$(".shades button:enabled")) {
    const k = Number(button.dataset.a.split(":")[1]);
    button.onpointerenter = (e) => {
      if (e.pointerType === "mouse") previewShade(k);
    };
    button.onpointerleave = () => previewShade(null);
    button.onfocus = () => previewShade(k);
    button.onblur = () => previewShade(null);
  }
}

function studio(v, edit = false) {
  if (!v) return upload();
  const ok = v.status === "success",
    w = W[v.i],
    j = s.finger,
    idx = s.slots.findIndex(
      (x) => x?.id === v.id && x.bill.removal_state === v.bill.removal_state,
    );
  if (v.status === "running")
    jobTimer = setTimeout(() => finish(v), Math.max(0, v.until - Date.now()));
  // Reloading or opening a version in a second tab loses in-memory geometry.
  // Only query the local detector. Never send another generation request.
  if (live(v) && validPhoto(v.photo) && !sceneFor(v.photo) &&
      ["running", "uncertain", "failed"].includes(v.status) && !v.loadingScene &&
      !s.photos[v.photo].scanError && v.reason !== "ASSET_DELETED") {
    v.loadingScene = true;
    const ticket = epoch;
    api("assets/" + v.photo + "/locate", { placement: true }).then(({ scene }) => {
      if (!scene || epoch !== ticket || !validPhoto(v.photo)) return;
      rememberScene(v.photo, scene);
      if (current() === v && ["try","edit"].includes(s.page) && v.status !== "success")
        render();
    }).catch(() => {}).finally(() => { v.loadingScene = false; });
  }
  const history = s.versions.filter((x) => x.series === v.series);
  if (edit) return atelier(v, ok, history, idx);
  return (
    title(
      fast(v) ? "快速试戴" : "AI 试戴",
      "",
      btn("home", ic("arrow-left") + "门店款式", "outline") +
        btn("upload", ic("camera") + "更换手照", "outline"),
    ) +
    `<div class="split"><div><div class="visual">${photo(v, edit && ok)}${ok ? "" : job(v)}</div>
 <div class="row under"><div class="flex history">${history.map((x) => btn("version:" + x.id, "V" + x.rev + (x.rev === 1 ? " 原款" : ""), x === v ? "soft" : "")).join("")}</div>${v.result && !replay(v) ? btn("proof", ic("palette") + "任务色样", "link") : ""}${btn("recent", ic("history") + "全部记录", "link")}</div></div>
 <section class="panel controls">${summary(w)}${composer(v)}<div class="row"><h3>切换款式</h3><small>${v.shape} · V${v.rev}</small></div><div class="styles">${W.map((x) => btn("style:" + x.i, `<img src="${img(x.i)}">${x.name}`, x.i === v.i ? "active" : "")).join("")}</div>
 <div class="rule"></div>${quote(v)}
 <div class="flex actionbar">${edit ? "" : btn("edit", ic("sliders-horizontal") + (w.file?"工作台 · 换色与贴饰":"编辑甲型与配色"), "outline", ok ? "" : "disabled")}${btn(idx >= 0 ? "compare" : "save", idx >= 0 ? "已存 " + abc[idx] + " · 去对比" : ic("bookmark-plus") + "保存方案", "primary grow", ok ? "" : "disabled")}</div>
 ${w.file ? btn("quote-now", ic("message-circle") + "保存并预览询价", "link quote-now", ok ? "" : "disabled") : ""}
 </section></div>`
  );
}
let role,
  enabled = false,
  listing = [],
  detail = null,
  cursor,
  clarify,
  epoch = 0;
const metadata = () => JSON.parse(sessionStorage.studioMarks || "{}");
function noteError(err) {
  const text = err.message || "操作未完成，请刷新";
  if ([401, 403].includes(err.status)) {
    close();
    clearTimeout(jobTimer);
    $("header").replaceChildren();
    $("footer").replaceChildren();
    $("main").innerHTML = empty("请重新进入", esc(text), "reload", "刷新页面");
    icons();
    return;
  }
  if ($("dialog").open) {
    $("dialog .alert")?.remove();
    $("dialog").insertAdjacentHTML(
      "afterbegin",
      '<p class="alert">' + esc(text) + "</p>",
    );
    $("dialog").scrollTop = 0;
  } else toast(text);
}
function validPhoto(id) {
  return !!s.photos[id] && Date.parse(s.photos[id].expires_at) > Date.now();
}
async function photos() {
  const bank = metadata(),
    list = await api("assets");
  s.photos = Object.fromEntries(
    list.items.map((x) => {
      const id = x.hand_asset_id;
      return [
        id,
        {
          ...x,
          ...(x.photo_mode ? { [x.photo_mode]: true }
            : W[0]?.file && !bank[id] ? { live: true } : {}),
          ...bank[id],
          url: "/api/v1/assets/" + id,
        },
      ];
    }),
  );
  sessionStorage.studioMarks = JSON.stringify(
    Object.fromEntries(Object.entries(bank).filter(([id]) => s.photos[id])),
  );
  if (!validPhoto(s.photo)) s.photo = Object.keys(s.photos)[0] || null;
}
async function savePhoto(blob, meta) {
  const mode = meta.demo ? "demo" : meta.verified ? "verified" : meta.live ? "live" : "manual";
  const photo = await uploadAsset(blob, photoModes ? mode : undefined);
  uploadError = "";
  s.photo = photo.hand_asset_id;
  sessionStorage.studioMarks = JSON.stringify({
    ...metadata(),
    [s.photo]: meta,
  });
  await photos();
}
async function sample() {
  uploadError = "";
  const existing = Object.keys(s.photos).find(
    (id) => s.photos[id].demo && validPhoto(id),
  );
  if (existing) s.photo = existing;
  else await savePhoto(await (await fetch("hand.jpg")).blob(), { demo: true });
}
function jobState(v, j) {
  if (!j) {
    v.status = "missing";
    return;
  }
  if (j.hand_asset_id !== v.asset || j.design_version_id !== v.id)
    throw Error("任务与方案不一致");
  v.job = j.job_id;
  v.result = j.result_url;
  v.detail = j.detail_url;
  v.preserved = j.preserved_layers;
  if(v.fusion && j.status==="succeeded" && v.parent && v.status==="running")discard({id:v.parent});
  v.reason = j.reason;
  v.config = j.config;
  v.stage = j.stage || (j.status === "queued" ? "queued" :
    j.config?.startsWith("image-live-v1/") ? "accepted" : "submitting");
  v.readErrors = 0;
  v.created = Date.parse(j.created_at) || v.started;
  v.status =
    {
      succeeded: j.result_url ? "success" : "expired",
      failed: "failed",
      uncertain: "uncertain",
    }[j.status] || "running";
  const liveInterval = document.hidden ? 4000 :
    ["downloading", "fitting"].includes(v.stage) ? 350 : 900;
  v.until = Date.now() + (fast(v) ? 180 : live(v) ? liveInterval : 720);
}
async function readVersion(id) {
  const [data, jobs] = await Promise.all([
    api("designs/" + id),
    api("try-ons?design_version_id=" + id),
  ]);
  const v = version(data);
  if (!v.bill) v.bill = await price(v, "unknown");
  jobState(v, jobs.items[0]);
  v.started = Date.now();
  if (!validPhoto(v.photo)) v.status = "expired";
  else if (live(v) || fast(v)) s.photos[v.photo].live = true;
  else if (replay(v)) s.photos[v.photo].verified = true;
  const old = s.versions.find((x) => x.id === id);
  if (old) Object.assign(old, v);
  else s.versions.push(v);
  return old || v;
}
async function historyData() {
  const { items } = await api("designs");
  s.versions = items.reverse().map((x) => ({
    id: x.design_version_id,
    rev: x.revision,
    series: x.series_id,
    parent: x.parent_id,
    i: W.findIndex((w) => w.work_id === x.work_id),
  }));
  if (!current()) s.id = s.versions.at(-1)?.id;
  if (s.id) {
    const v = await readVersion(s.id);
    if (!fast(v) && !live(v) && replay(v) && s.photos[v.photo])
      s.photos[v.photo].verified = true;
  }
}
async function slots() {
  const pair = await api("comparison");
  const old = s.slots;
  s.slots = [null, null];
  for (const r of pair.items) {
    const v = version(r);
    Object.assign(v, {
      bill: r,
      job: r.job_id,
      revision: r.revision,
      result: r.result_url,
      status: validPhoto(v.photo) ? "success" : "expired",
    });
    if (r.result_url) {
      const job = await api("try-ons/" + r.job_id);
      if (job.design_version_id !== v.id) throw Error("方案与任务不匹配");
      v.config = job.config;
      v.detail = job.detail_url;
      v.preserved = job.preserved_layers;
    }
    s.slots[abc.indexOf(r.slot)] = v;
  }
  s.selected = s.selected.filter(
    (i) => s.slots[i] && s.slots[i].revision === old[i]?.revision,
  );
  s.comparable = pair.comparable;
  s.differences = pair.differences;
}
async function boot(requested) {
  clearScenes();decorVersion=null;
  clearTimeout(jobTimer);
  epoch++;
  close();
  enabled = false;
  forward.clear();
  listing = [];
  detail = null;
  preview = draft = clarify = null;
  $("header").replaceChildren();
  $("footer").replaceChildren();
  $("main").innerHTML =
    '<div class="empty">' + ic("loader-circle") + "正在连接门店…</div>";
  icons();
  s.photos = {};
  s.versions = [];
  s.slots = [null, null];
  s.selected = [];
  s.no = null;
  try {
    role = await connect(requested);
    if (role === "merchant" && location.port === "4329" && location.search !== "?merchant")
      role = await connect("customer");
    document.body.classList.toggle("references", Boolean(W[0].file));
    hero = Math.max(
      0,
      W.findIndex((w) => w.recommended),
    );
    if (role === "merchant") {
      s.page = "merchant";
      s.id = null;
      s.photo = null;
      await inbox();
    } else {
      if (requested)
        Object.assign(
          s,
          JSON.parse(sessionStorage[storagePrefix + "Nav"] || "{}"),
        );
      autoTrial = false;
      await liveStatus();
      enabled = (await api("tasks/config").catch(() => ({ enabled: false })))
        .enabled;
      await photos();
      await historyData();
      await slots();
      if (requested) {
        await inbox();
        s.page = listing.length ? "inbox" : "home";
      }
      if (shop()) s.page = "home";
      if (s.page === "inbox" && !requested) await inbox();
      if (location.search === "?star" && W[0].file) {
        history.replaceState(null, "", "/");
        s.page = "home";
        render();
        await act("star-proof");
        return;
      }
      if (location.search === "?replay") {
        s.page = "upload";
        s.i = 0;
        history.replaceState(null, "", "/");
        render();
        await act("verified");
        return;
      }
      if (location.search === "?studio") {
        history.replaceState(null, "", "/");
        if (!current() || current().status === "expired") {
          s.page = "upload";
          s.finger = 3;
          await sample();
          await generate(0);
        }
        s.page = "edit";
      }
      if (["edit", "try"].includes(s.page)) {
        if (!current() || current().status === "expired") s.page = "upload";
        else {
          s.photo = current().photo;
          s.i = current().i;
        }
      }
    }
    render();
  } catch (err) {
    $("main").innerHTML = empty(
      "门店暂时不可用",
      esc(err.message),
      "reload",
      "重新连接",
    );
    icons();
  }
}
async function openVersion(id, page = "try") {
  const v = await readVersion(id);
  if (v.status === "expired") {
    s.i = v.i;
    go("upload");
    toast("手照已过期，请重新选照");
    return;
  }
  restore(v, page);
}
function canRefresh(v) {
  return v.job && v.config?.startsWith("image-live-v1/") && v.status === "uncertain";
}
function progressText(v) {
  if (fast(v)) return v.fusion ? "正在本机合成贴饰" : "正在贴合五指纹理";
  return ({
    queued: "等待前一个任务完成",
    preparing: "正在准备手照与款式",
    submitting: "正在提交，等待平台确认",
    accepted: "平台已接收，等待 AI 图片",
    downloading: "正在下载 AI 图片",
    fitting: v.fusion ? "正在融合贴饰" : "正在贴合五指甲面",
    reconnecting: "连接中断，正在查询原任务",
  })[v.stage] || "正在准备试戴";
}
function elapsed(v) {
  return Math.max(0, Math.floor((Date.now() - (v.created || v.started)) / 1000)) + " 秒";
}
function job(v) {
  const pending = v.status === "running",
    blocked = ["PROVIDER_DISABLED", "QUOTA_EXCEEDED"].includes(v.reason);
  const messages = {
    DELIVERY_UNKNOWN: v.config === "image-live-v1"
      ? "手照已上传到本机，但没有收到平台任务号。可能已计费，请先核对平台记录，不会自动重发。"
      : canRefresh(v)
        ? "查询中断，已保存任务号。可以继续查询原任务，不会重复生成。"
        : "仅查询当前任务，不会重新提交。",
    MODEL_FAILED: "模型未完成生成，请核对平台记录后再决定是否重试。",
    OUTPUT_INVALID:
      "结果未通过甲面定位检查，可能已计费。请核对后再决定是否重试。",
    F_UNAVAILABLE: "当前服务尚未启用实测回放，请打开独立演示环境。",
    DESIGN_UNSUPPORTED: "本轮没有该配色的实测结果，请返回原款。",
    HAND_UNCLEAR:
      v.config === "verified-v1"
        ? "照片不匹配，请重新选用 H01 原照。"
        : "请重新拍摄，确保五指清晰可见。",
    PROVIDER_DISABLED: "服务暂不可用，已暂停提交。",
    QUOTA_EXCEEDED: "本次额度已用完，已暂停提交。",
    ASSET_DELETED: "手照已移除，请重新上传。",
  };
  const action =
    v.reason === "F_UNAVAILABLE"
      ? '<a href="http://127.0.0.1:4329/?replay" target="_blank" rel="noopener">进入 H01 独立演示</a>'
      : pending
        ? btn("home", "稍后查看", "outline")
        : blocked ||
            v.reason === "HAND_UNCLEAR" ||
            v.status === "expired" ||
            v.config === "verified-v1"
          ? btn("upload", "返回手照", "outline")
          : v.status === "uncertain"
            ? v.reason === "DELIVERY_UNKNOWN" && v.config === "image-live-v1"
              ? btn("home", "返回首页", "outline")
              : btn("check", canRefresh(v) ? "继续查询原任务" : "查询结果", "outline")
            : btn("retry", v.job ? "重新尝试" : "开始试戴", "primary");
  if (fast(v) && pending)
    return `<div class="live-status">${ic("loader-circle")}<div><strong role="status">${progressText(v)}</strong><time>${elapsed(v)}</time><small>本机处理，不消耗 AI 次数</small></div>${action}</div>`;
  if (live(v) && (pending || v.status === "uncertain" || v.status === "failed")) {
    const title = pending ? progressText(v) : v.status === "uncertain" ? "结果待核对" : "AI 试戴未完成";
    const note = pending ? "完成后自动替换，可在试戴记录中查看" :
      messages[v.reason] || "暂时无法获取结果，请查询原任务。";
    return `<div class="live-status">${ic(pending ? "loader-circle" : "circle-alert")}
      <div><strong role="status">${title}</strong>${pending ? `<time>${elapsed(v)}</time>` : ""}
      <small>${note}</small></div>${action}</div>`;
  }
  return `<div class="veil"><div>${ic(pending ? "loader-circle" : "scan-line")}<h2>${pending ? (s.photos[v.photo]?.verified ? "正在读取实测结果" : "正在模拟试戴") : v.status === "uncertain" ? "结果待核对" : v.status === "missing" ? "尚未试戴" : "未完成试戴"}</h2><p>${messages[v.reason] || (pending ? "正在匹配五指配色，稍后可以回来查看。" : v.status === "uncertain" ? "仅查询任务，不会重复提交。" : "保留原有方案和价格。")}</p>${action}</div></div>`;
}
async function finish(v) {
  const ticket = epoch;
  try {
    if (v.task) await api("tasks/" + v.task);
    const j = v.job
      ? await api("try-ons/" + v.job)
      : (await api("try-ons?design_version_id=" + v.id)).items[0];
    if (ticket !== epoch || current() !== v) return;
    if (!j) {
      v.status = "uncertain";
    } else jobState(v, j);
    if (
      v.status === "running" &&
      Date.now() - v.started > (live(v) ? 900000 : 30000)
    )
      v.status = "uncertain";
  } catch (e) {
    if (ticket !== epoch || current() !== v) return;
    if ((live(v) || fast(v)) && v.job && !e.status && (v.readErrors || 0) < 3) {
      v.readErrors = (v.readErrors || 0) + 1;
      v.stage = "reconnecting";
      v.until = Date.now() + 1000 * v.readErrors;
    } else v.status = "uncertain";
  }
  if (ticket !== epoch || current() !== v || !["try", "edit"].includes(s.page)) return;
  // An unchanged pending view should not reload multi-megabyte private images.
  const status = $(".live-status strong");
  if (v.status === "running" && status && $(".live-status time")) {
    if (status.textContent !== progressText(v)) status.textContent = progressText(v);
    $(".live-status time").textContent = elapsed(v);
    clearTimeout(jobTimer);
    jobTimer = setTimeout(() => finish(v), Math.max(0, v.until - Date.now()));
  } else render();
}
async function schedule(v) {
  if (!validPhoto(v.photo)) throw Error("手照已过期，请更换手照");
  v.started = Date.now();
  v.created = v.started;
  v.stage = "preparing";
  v.reason = null;
  v.readErrors = 0;
  v.task = null;
  try {
    const j = await api("try-ons", {
      design_version_id: v.id,
      ...(live(v) ? { consent: "aihubmix-seedream-5.5-once" } : {}),
      scenario: fast(v) ? "fast" : live(v)
        ? "live"
        : s.photos[v.photo]?.verified
          ? "verified"
          : s.jobMode,
      retry_of: v.job,
    });
    v.job = j.job_id;
    v.status = "running";
    v.until = Date.now() + (fast(v) ? 180 : 850);
  } catch (e) {
    v.status = "uncertain";
    v.job = null;
    if (live(v) && e.status === 429) {
      v.status = "failed";
      v.reason = "QUOTA_EXCEEDED";
    } else if (live(v) && e.status === 503) {
      v.status = "failed";
      v.reason = "PROVIDER_DISABLED";
    } else if (e.status === 422 && s.photos[v.photo]?.verified) {
      v.status = "failed";
      v.reason = "F_UNAVAILABLE";
      v.config = "verified-v1";
    } else noteError(e);
  }
  if (live(v)) await liveStatus();
  s.jobMode = "success";
}
async function generate(i, parent, color, shape, local = fast(parent)) {
  if (!validPhoto(parent?.photo || s.photo)) {
    s.i = i;
    go("upload");
    return toast("请先准备有效手照");
  }
  const chosenPhoto = s.photos[parent?.photo || s.photo];
  // Another tab shares the asset but has no in-memory detection result.
  if (W[i].file && chosenPhoto?.live && !chosenPhoto.detected && !chosenPhoto.scanError)
    await scanPhoto(parent?.photo || s.photo);
  if (chosenPhoto?.scanError) {
    go("upload");
    return toast(chosenPhoto.scanError);
  }
  if (local && !fastEnabled) return toast("快速试戴暂不可用，请刷新重试");
  if (!local && chosenPhoto?.live && liveEnabled && !remaining) return toast("50 次体验额度已用完");
  if (!local && chosenPhoto?.live && !approveLive(i, shape || parent?.shape, color))
    return toast(liveEnabled ? "已取消生成" : "实时服务未开启");
  if (!W[i].file && s.photos[parent?.photo || s.photo]?.verified) {
    const c = parent ? [...parent.c] : original(i);
    if (parent && color != null) c[s.finger] = color;
    if (!["00000", "00020", "11111"].includes(c.join(""))) {
      return modal(
        "当前配色暂无实测图",
        "<p>本轮 H01 仅支持柠檬奶霜、无名指换 S07 和榛果拿铁。可以切换示范手预览这款，保留已存方案。</p>" +
          btn("alternate:" + i, "改用示范手试戴原款", "primary"),
      );
    }
  }
  const v = await create(
    i,
    parent?.photo || s.photo,
    parent,
    s.finger,
    color,
    shape,
  );
  if (local) v.config = localConfig;
  pendingShape = pendingColor = null;
  if (parent) forward.set(parent.id, v.id);
  s.versions.push(v);
  await schedule(v);
  restore(v, parent && (color != null || !shape || s.page === "edit") ? "edit" : "try");
}

function restore(v, page) {
  s.photo = v.photo;
  s.id = v.id;
  s.i = v.i;
  go(page);
}
const formatVersion = (v) => W[v.i].name + " · V" + v.rev;
function compare() {
  const [a, b] = s.slots;
  if (!a && !b)
    return (
      title("方案对比") +
      empty(
        "先保存你的第一款",
        "试戴后保存到 A 或 B，再回来比较效果与价格。",
        "home",
        "挑选款式",
      )
    );
  const both = a && b,
    matched =
      both &&
      s.comparable &&
      validPhoto(a.photo) &&
      validPhoto(b.photo) &&
      !!(
        s.photos[a.photo].demo ||
        s.photos[a.photo].marks ||
        (replay(a) && replay(b))
      );
  const diff = matched
    ? N.filter((_, i) => s.differences.includes("L" + (i + 1)))
    : [];
  const delta = matched ? b.bill.known_cents - a.bill.known_cents : 0;
  return (
    title(
      "方案对比",
      matched
        ? (diff.length
            ? "左手" + diff.join("、") + "配色不同"
            : "左手配色相同") +
            (a.charms?.length||b.charms?.length ? "　·　贴饰 "+(a.charms?.length||0)+" / "+(b.charms?.length||0)+" 件" : "") +
            (a.shape !== b.shape ? "　·　" + a.shape + " / " + b.shape : "") +
            "　·　" +
            (waitingFor(a, b)
              ? waitingFor(a, b) + "，暂不比较总价"
              : delta
                ? "方案 B 比 A " +
                  (delta > 0 ? "贵" : "便宜") +
                  yen(Math.abs(delta))
                : "两款总价相同")
        : "保存两款同一手照的设计，即可并排比较。",
      (matched
        ? btn("wipe", ic("columns-2") + "滑动对比", "outline")
        : btn("home", ic("plus") + "再试一款", "outline")) +
        btn(
          "preview",
          "匿名询价 (" + s.selected.length + ") " + ic("arrow-right"),
          "primary",
          s.selected.length ? "" : "disabled",
        ),
    ) +
    (both && !matched
      ? '<p class="hint">手照不同或已失效，无法并排显示。不同手照请单独询价。</p>'
      : "") +
    `<div class="pair">${s.slots
      .map((v, i) =>
        !v
          ? empty(
              "方案 " + abc[i],
              "可从已存款式进入工作台，换一指颜色另存。",
              "home",
              "继续选款",
            )
          : `<section class="panel plan">
 <div class="row"><div class="flex"><strong class="letter">${abc[i]}</strong><h2>${W[v.i].name}</h2><small>${v.shape} · V${v.rev}</small></div>${btn("toggle:" + i, s.selected.includes(i) ? ic("check-circle-2") + "已勾选" : "○ 勾选询价", s.selected.includes(i) ? "soft" : "outline")}</div>
 ${both && !matched ? "" : photo(v, false, true)}
 <div class="row chips">${N.map((n, j) => `<span class="${diff.includes(n) ? "diff" : ""}"><i style="--c:${colors[v.c[j]]}"></i>${n} ${C[v.c[j]]}</span>`).join("")}</div>
 ${breakdown(v)}${total(v)}<div class="row">${btn("slot-info:" + i, ic("list") + "制作清单", "muted")}${btn("revise:" + i, ic("pencil-line") + "修改方案", "link")}</div></section>`,
      )
      .join("")}</div>`
  );
}
function slotPicker(quick = false) {
  const v = current();
  modal(
    "保存方案",
    `<p>${formatVersion(v)} · ${yen(v.bill.known_cents)}${waitingFor(v) ? "（" + waitingFor(v) + "）" : ""}</p><div class="stack">${s.slots.map((x, i) => btn((quick ? "quote-slot:" : "slot:") + i, `<strong class="letter">${abc[i]}</strong>${x ? formatVersion(x) : "空位"}<span class="push">${x ? "替换" : "存入"} →</span>`, "outline full", (x?.id === v.id && x.bill.removal_state === v.bill.removal_state) || s.slots[1 - i]?.id === v.id ? "disabled" : "")).join("")}</div><p>保存不会通知门店。已提交的报价仍保留在对应版本。</p>`,
  );
}
async function store(i, quick = false) {
  const v = current(),
    old = s.slots[i];
  await api(
    "slots/" + abc[i],
    {
      version_id: v.id,
      estimate_id: v.bill.estimate_id,
      job_id: v.job,
      expected_revision: old?.revision || 0,
      ...(old ? { confirmed: true } : {}),
    },
    "PUT",
  );
  await slots();
  close();
  render();
  if (quick) {
    s.selected = [i];
    return inquiry();
  }
  modal(
    "已保存到方案 " + abc[i],
    `<p>可以继续调整配色，或前往对比页勾选要询价的方案。</p><div class="flex">${btn("edit", "继续改色", "outline")}${btn("compare", "查看方案 " + ic("arrow-right"), "primary")}</div>`,
  );
}
const decisions = ["可以制作", "需要调整", "无法制作"],
  types = ["can_make", "adjust", "cannot_make"];
const short = (no) => no.slice(0, 8).toUpperCase();
function additions(x){
 return x.requirements?.charms?.length?`<div class="j-list"><b>追加贴饰 · 费用待确认</b>${x.requirements.charms.map(c=>'<div>'+esc(c)+'</div>').join('')}</div>`:'';
}
function manifest(x, i) {
  const line = (side) =>
    N.map((n, j) => {
      const f = x.fingers.find((y) => y.finger === side + (j + 1)),
        k = C.indexOf(f.color_id);
      return `<div title="${esc(f.material)}"><i class="gel gel${k}" style="--c:${colors[k]}"></i><small>${n}</small><strong>${esc(f.color_id)}</strong></div>`;
    }).join("");
  return `<div class="line"><div class="row"><h3>${i + 1}. ${esc(x.work)} · ${esc(x.version)}${x.requirements.shape ? " · " + esc(x.requirements.shape) : ""}</h3><span class="pill">${stateLabels[x.requirements.removal_state] === "待确认" ? "卸甲待确认" : stateLabels[x.requirements.removal_state]}</span></div>
 ${additions(x)}${["L", "R"].map((side, k) => `<div class="ten"><small>${k ? "右手" : "左手"}</small>${line(side)}</div>`).join("")}</div>`;
}
async function inquiry(data) {
  if (!data) {
    const items = [...s.selected].sort().map((i) => ({
      version_id: s.slots[i].id,
      estimate_id: s.slots[i].bill.estimate_id,
    }));
    preview = await api("inquiry-previews", { items });
  } else preview = data;
  modal(
    "确认匿名询价",
    `<p class="hint">${ic("shield-check")} 门店仅收到下方清单。不会发送手照、试戴图、预算或联系方式。</p>
 ${preview.merchant_view.map(manifest).join("")}
 <div class="row sendrow"><small>预览有效至 ${time(preview.expires_at)}</small><div class="flex">${btn("close", "返回修改", "outline")}${btn("confirm", "确认发送询价", "primary")}</div></div>`,
    true,
  );
}
const time = (t) =>
  new Date(t).toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
  });
const base = () => (role === "merchant" ? "merchant/inquiries" : "inquiries");
async function inbox(more = false) {
  const page = await api(base() + (more && cursor ? "?cursor=" + cursor : ""));
  listing = more ? listing.concat(page.items) : page.items;
  cursor = page.cursor;
  const item = listing.find((o) => o.public_no === s.no) || listing[0];
  if (item) await readOrder(item.public_no);
  else detail = null;
}
async function readOrder(no) {
  const item = listing.find((x) => x.public_no === no);
  const data = await api(base() + "/" + (item.inquiry_id || item.public_no));
  detail = { ...data, id: item.inquiry_id };
  s.no = no;
}
const workIndex = (id) => W.findIndex((w) => w.work_id === id);
function answer(r, i, old = false) {
  const d = types.indexOf(r.decision),
    k = workIndex(r.recommended_work_id);
  return `<div class="answer a${d}"><div class="row"><strong>${decisions[d]} · 第 ${r.revision} 次回复</strong>${d === 0 ? `<b>${yen(r.price_cents)} · ${r.duration_min} 分钟</b>` : ""}</div>
 ${r.preference_note ? `<p class="preference">${ic("heart")} 美甲师推荐 · ${esc(r.preference_note)}</p>` : ""}
 ${d === 1 ? "<p>" + esc(r.suggestion) + " · " + esc(r.fee_note) + "</p>" : d === 2 ? "<p>" + esc(r.reason) + "</p>" : ""}
 ${k >= 0 ? `<div class="flex recommendation"><img class="thumb" src="${img(k)}"><strong>另荐 · ${esc(W[k].name)}</strong>${shop() || old ? "" : btn("recommend:" + i, "试戴推荐款", "outline push")}</div>` : ""}</div>`;
}
function orders() {
  const m = shop(),
    o = detail;
  const head = title(
    m ? "顾客询价" : "我的询价",
    m
      ? "核对顾客要求，填写价格和时长后发送报价。"
      : "报价跟随提交时的版本。选定后不会创建订单。",
    btn("refresh", ic("refresh-cw") + "刷新", "outline") +
      (m ? "" : btn("compare", ic("plus") + "重新询价", "primary")),
  );
  if (!o && m && W[0]?.file)
    return head + `<section class="panel merchant-welcome">
      <div class="welcome-pics" aria-hidden="true">${[1,4,5].map(k=>`<img src="${img(k)}" alt="">`).join("")}</div>
      <div><h2>暂无咨询</h2><p>顾客提交方案后，点右上角「刷新」查看款式和改色要求。</p>
        <ol><li>查看顾客方案</li><li>填写价格与用时</li><li>发送报价</li></ol>
        ${btn("catalog","查看门店款式"+ic("arrow-right"),"outline")}
      </div>
    </section>`;
  if (!o)
    return (
      head +
      empty(
        "暂无咨询",
        m
          ? "顾客发送询价后，你会在这里看到款式、甲型和改色要求。"
          : "在方案对比中勾选款式，预览后发送给美甲师。",
        m ? "customer" : "compare",
        m ? "切换至顾客" : "查看方案",
      )
    );
  return (
    head +
    `<div class="inquiries ${m && W[0].file ? "merchant-inbox" : ""}"><div class="stack queue">${m && W[0].file ? '<h3>询价列表</h3>' : ""}${listing.map((x) => btn("order:" + x.public_no, `<div class="row full"><strong>#${short(x.public_no)}</strong><span class="pill">${x.total === x.replied ? "已回复" : "待回复"}</span></div><small>${new Date(x.created_at).toLocaleDateString()}　${time(x.created_at)} · ${x.replied}/${x.total} 款</small>`, x.public_no === o.public_no ? "selected" : "")).join("")}${cursor ? btn("more", "加载更多", "link") : ""}</div>
 <section class="thread"><div class="row"><h2>${m && W[0].file ? "顾客要求" : "咨询"} #${short(o.public_no)}</h2>${btn("number", ic("hash") + "完整编号", "muted")}</div>
 ${o.items
   .map((x, i) => {
     const r = x.replies[0],
       w = W.find((y) => y.name === x.work),
       chosen = r && o.selected_reply_id === r.reply_id;
     return `<article class="panel response">
 ${
   m
     ? `<div class="order-summary">${w ? btn("reference:" + w.i, `<img src="${img(w.i)}" alt="${esc(x.work)}">` + ic("expand"), "order-pic", 'aria-label="放大款式图"') : ""}<div><small>方案 ${abc[i]}　·　${esc(x.version)}</small><h2>${esc(x.work)}</h2><p>甲型　${esc(x.requirements.shape || (W[0]?.file ? "参考款" : "原甲"))}　·　${stateLabels[x.requirements.removal_state]}</p><strong>${
         x.fingers
           .filter((f) => f.source === "custom")
           .map((f) => (f.finger[0] === "L" ? "左手" : "右手") + N[f.finger[1] - 1] + "改为" + esc(f.material))
           .join("，") || (x.requirements?.charms?.length?"原款配色，另加贴饰":"按原款制作")
       }</strong>${additions(x)}</div></div><details><summary>查看十指制作清单</summary>${manifest(x, i)}</details>`
     : `<div class="flex">${w ? '<img class="thumb" src="' + img(w.i) + '">' : ""}<div><h2>${esc(x.work)} · ${esc(x.version)}</h2><small>${stateLabels[x.requirements.removal_state]} · ${
         x.fingers
           .filter((f) => f.source !== "template" && f.finger.startsWith("L"))
           .map((f) => N[f.finger[1] - 1] + " " + esc(f.color_id))
           .join(" ") || "原款配色"
       }${x.requirements?.charms?.length ? " · 贴饰 × " + x.requirements.charms.length + (r ? "" : " · 费用待确认") : ""}</small></div>${validPhoto(x.hand_asset_id) ? btn("version:" + x.version_id, "查看试戴", "link push") : '<small class="push">手照已失效</small>'}</div><details><summary>十指制作清单</summary>${manifest(x, i)}</details>`
 }
 ${r ? answer(r, i) : m ? "" : '<p class="awaiting">' + ic("clock") + " 等待美甲师答复</p>"}
 ${
   x.replies.length > 1
     ? "<details><summary>历史回复 · " +
       (x.replies.length - 1) +
       "</summary>" +
       x.replies
         .slice(1)
         .map((h) => answer(h, i, true))
         .join("") +
       "</details>"
     : ""
 }
 ${m && !r && w?.file ? `<form class="fast-quote" data-item="${i}">
   <div class="row"><h3>给顾客报价</h3><small>门店原价 ${yen(w.base_cents)} · ${w.duration_min} 分钟</small></div>
   <div class="quote-fields">
    <label>最终报价（元）<input type="number" name="price" min="0" max="999999" step="0.01" required placeholder="含附加费用"></label>
    <label>预计用时（分钟）<input type="number" name="duration" min="1" max="1440" required placeholder="填入时长"></label>
    <button type="submit" class="primary">${ic("send")}发送报价</button>
   </div>
   ${o.items.length > 1 ? '<label>推荐这款的理由（选填）<input name="preference" maxlength="240" placeholder="填入理由即推荐此款，最多推荐一款"></label>' : ""}
   </form>` : ""}
 <div class="flex end">${m ? btn("reply:" + i, r ? "修改回复" : w?.file ? "建议调整、推荐其他款或婉拒" + ic("chevron-right") : "回复此款", r ? "outline" : w?.file ? "link" : "primary") : r?.decision === "can_make" ? btn("choose:" + i, chosen ? "已选定 ✓" : "选择该方案", chosen ? "soft" : "primary", chosen ? "disabled" : "") : ""}</div></article>`;
   })
   .join(
     "",
   )}${m ? "" : btn("leave", o.selected_reply_id ? "返回选款" : "暂不选择", "link")}</section></div>`
  );
}
document.addEventListener("submit", async (event) => {
  const form = event.target;
  if (!form.matches(".fast-quote")) return;
  event.preventDefault();
  if (busy || !shop()) return;
  const x = detail.items[Number(form.dataset.item)];
  const submit = form.querySelector("button");
  busy = submit.disabled = true;
  document.body.dataset.busy = "1";
  try {
    await api("merchant/items/" + x.item_id + "/replies", {
      decision: types[0],
      price_cents: Math.round(form.elements.price.valueAsNumber * 100),
      duration_min: form.elements.duration.valueAsNumber,
      ...(form.elements.preference?.value.trim() ? {preference_note:form.elements.preference.value.trim()} : {})
    });
    await inbox();
    render();
    toast("报价已发送");
  } catch (err) {
    noteError(err);
  } finally {
    busy = submit.disabled = false;
    delete document.body.dataset.busy;
  }
});
function reply(i, d) {
  focus = i;
  const x = detail.items[i],
    r = x.replies[0];
  d ??= r ? types.indexOf(r.decision) : W[0].file ? 1 : 0;
  modal(
    r ? "修改回复" : "回复顾客",
    `<p>${esc(x.work)} · ${esc(x.version)} · ${esc(x.requirements.shape || (W[0]?.file ? "参考款" : "原甲"))}　${r ? "保存后旧回复失效，历史记录保留。" : ""}</p><div class="seg">${decisions.map((t, j) => btn("decision:" + j, t, j === d ? "active" : "")).join("")}</div>
 <form id="reply">${
   d === 0
     ? `<div class="flex"><label>确认价（元）<input type="number" min="0" max="999999" step=".01" required name="amount" value="${r?.price_cents != null ? r.price_cents / 100 : ""}"></label><label>时长（分钟）<input type="number" min="1" max="1440" required name="minutes" value="${r?.duration_min || ""}"></label></div>`
     : `<label>${d === 1 ? "调整建议" : "无法制作的原因"}<textarea maxlength="240" name="note" required>${esc((d === 1 ? r?.suggestion : r?.reason) || "")}</textarea></label>${d === 1 ? `<label>费用说明<input name="fee" maxlength="240" required value="${esc(r?.fee_note || "")}" placeholder="例如，替代色无需加价"></label>` : ""}`
 }
 ${d === 0 && detail.items.length > 1 ? `<label>推荐这款的理由（选填）<input name="preference" maxlength="240" value="${esc(r?.preference_note || "")}" placeholder="填入理由即推荐此款，最多推荐一款"></label>` : ""}
 <label>推荐店内款式（可选）<select name="rec"><option value="">不推荐其他款式</option>${W.map((w) => `<option value="${w.work_id}" ${r?.recommended_work_id === w.work_id ? "selected" : ""}>${esc(w.name)}</option>`).join("")}</select></label>
 <button class="primary full" type="submit">发送回复</button></form>`,
  );
  $("#reply").onsubmit = async (e) => {
    e.preventDefault();
    const form = e.target,
      b = form.querySelector("button[type=submit]");
    if (b.disabled) return;
    const a = Object.fromEntries(new FormData(form));
    if (d && (!a.note.trim() || (d === 1 && !a.fee.trim())))
      return noteError(Error("请完整填写回复。"));
    const body = {
      decision: types[d],
      ...(d === 0
        ? {
            price_cents: Math.round(Number(a.amount) * 100),
            duration_min: Number(a.minutes),
          }
        : d === 1
          ? { suggestion: a.note.trim(), fee_note: a.fee.trim() }
          : { reason: a.note.trim() }),
    };
    if (d === 0 && a.preference?.trim()) body.preference_note = a.preference.trim();
    if (a.rec) body.recommended_work_id = a.rec;
    b.disabled = true;
    busy = true;
    try {
      await api("merchant/items/" + x.item_id + "/replies", body);
      close();
      await inbox();
      render();
      toast("回复已发送");
    } catch (err) {
      noteError(err);
      b.disabled = false;
    } finally {
      busy = false;
    }
  };
}

async function scanPhoto(id) {
  const meta = { live: true, detected: false, scanError: "" };
  try {
    const result = await api("assets/" + id + "/locate", {placement:true});
    if (result.count !== 5) throw Error();
    rememberScene(id, result.scene);
    meta.detected = true;
  } catch (e) {
    meta.scanError = e.code === "HAND_UNCLEAR"
      ? "照片已上传，未识别到完整五指。请只拍一只左手，五指分开，露出全部甲面。"
      : "照片已上传，本机识别服务暂不可用，请重新识别或检查本机模型。";
  }
  Object.assign(s.photos[id], meta);
  sessionStorage.studioMarks = JSON.stringify({ ...metadata(), [id]: meta });
}
async function loadFile(f) {
  if (!f) return;
  if (busy || scanning) return toast("上一项操作尚未完成，请稍后重试。");
  if (!$("#drop")) return toast("请在准备手照页面选择照片。");
  if (W[0]?.file) {
    uploadError = "";
    scanning = "正在本机处理照片…";
    busy = true;
    document.body.dataset.busy = "1";
    render();
    try {
      const file = await prepareHand(f, () => {
        // No photo data. A missed warm-up simply uses normal detection.
        if (fastEnabled) api("try-ons/prepare", {}).catch(() => {});
      });
      await savePhoto(file, { live: true });
      scanning = "照片已上传，正在识别五指…";
      render();
      await scanPhoto(s.photo);
    } catch (e) {
      uploadError = e.status === 413 ? "照片过大，请裁掉多余背景。" :
        e.code === "INVALID_INPUT" ? "照片无法读取，请换一张清晰的原图。" :
        e.message || "照片上传失败，请重试。";
    } finally {
      scanning = busy = false;
      delete document.body.dataset.busy;
      render();
    }
    return;
  }
  try {
    if (
      !["image/jpeg", "image/png", "image/webp"].includes(f.type) ||
      f.size > 8388608
    )
      throw Error();
    const bitmap = await createImageBitmap(f);
    if (
      Math.min(bitmap.width, bitmap.height) < 256 ||
      bitmap.width * bitmap.height > 24000000
    )
      throw Error();
    const c = document.createElement("canvas");
    c.width = c.height = 1050;
    const ctx = c.getContext("2d"),
      k = 1050 / Math.max(bitmap.width, bitmap.height);
    ctx.fillStyle = "#f6ede6";
    ctx.fillRect(0, 0, 1050, 1050);
    ctx.drawImage(
      bitmap,
      (1050 - k * bitmap.width) / 2,
      (1050 - k * bitmap.height) / 2,
      k * bitmap.width,
      k * bitmap.height,
    );
    bitmap.close();
    if (s.page !== "upload") return;
    draft = {
      url: c.toDataURL("image/jpeg", 0.86),
      marks: Array(5).fill(null),
    };
    focus = 0;
    mark();
  } catch {
    toast("请换用清晰的 JPG、PNG 或 WebP，至少 256 像素，最大 8 MB");
  }
}
$("dialog").addEventListener("close", () => {
  if (!$("dialog").open) {
    $("dialog").replaceChildren();
    draft = null;
    preview = null;
  }
});
function mark() {
  const m = draft.marks[focus];
  modal(
    "标注左手甲面",
    `<p>选择指位，再点照片上的指甲中心。拖动调整位置，逐个完成五指。</p>
 <div class="markgrid"><div id="mark" class="canvas"><img draggable="false" src="${draft.url}"></div><div class="stack"><div class="flex wrapline">${N.map((n, j) => btn("locate:" + j, n + (draft.marks[j] ? " ✓" : ""), focus === j ? "soft" : "outline")).join("")}</div>
 ${[
   ["w", "宽度", 6, 180],
   ["h", "长度", 8, 220],
   ["a", "角度", -180, 180],
 ]
   .map(
     ([k, label, min, max]) =>
       `<label>${label}<input data-key="${k}" type="range" min="${min}" max="${max}" value="${m?.[k] ?? { w: 45, h: 61, a: 0 }[k]}"></label>`,
   )
   .join("")}
 ${btn("marked", draft.id ? "保存标注" : "确认并上传", "primary full", draft.marks.every(Boolean) ? "" : "disabled")}</div></div>`,
    true,
  );
  const el = $("#mark");
  function update() {
    el.querySelector("svg")?.remove();
    el.insertAdjacentHTML(
      "beforeend",
      overlays(original(s.i), draft.marks, false, focus, W[s.i].craft),
    );
    $('[data-a="marked"]').disabled = !draft.marks.every(Boolean);
  }
  function place(e) {
    const rect = el.getBoundingClientRect();
    const pos = (n) => Math.min(800, Math.max(0, (n / rect.width) * 800));
    draft.marks[focus] = {
      x: pos(e.clientX - rect.left),
      y: pos(e.clientY - rect.top),
    };
    for (const f of $$("[data-key]"))
      draft.marks[focus][f.dataset.key] = +f.value;
    update();
  }
  el.onpointerdown = (e) => {
    el.setPointerCapture(e.pointerId);
    place(e);
  };
  el.onpointermove = (e) => {
    if (el.hasPointerCapture(e.pointerId)) place(e);
  };
  for (const f of $$("[data-key]"))
    f.oninput = () => {
      if (draft.marks[focus]) {
        draft.marks[focus][f.dataset.key] = +f.value;
        update();
      }
    };
  update();
}
$("#file").onchange = (e) => {
  loadFile(e.target.files[0]);
  e.target.value = "";
};
document.ondragover = (e) => e.preventDefault();
document.ondrop = (e) => {
  e.preventDefault();
  if ($("dialog").open || shop()) return;
  const f = e.dataTransfer.files[0];
  if (!f) return toast("请从本机拖入图片文件，或点击选择照片。");
  if (!$("#drop")) return toast("请先选择一款美甲，再到准备手照页面拖入照片。");
  loadFile(f);
};
document.onchange = (e) => {
  if (scanning) return;
  if (e.target.id === "sort") {
    sort = e.target.selectedIndex;
    render();
  }
  if (e.target.id === "mode") {
    s.jobMode = e.target.value;
    save();
  }
};
// The 0.5 API has no mutations for these four controls. Keep examples separate.
function rehearsal() {
  const rows = [
    { slot: "A", title: W[0].name + " · V1", price: 128 },
    { slot: "B", title: W[2].name + " · V1", price: 168 },
  ];
  let chosen = "A",
    preferred = "B",
    reason = "粉色的光泽更适合这次配色。",
    preference = "接受相近色替代";
  function show() {
    modal(
      "新功能预演",
      `<p class="hint">仅使用示例数据，关闭即重置。不会改动你的方案或发送询价。</p>
 ${rows.map((x) => `<div class="row mock-plan"><img class="thumb" src="${img(x.slot === "A" ? 0 : 2)}"><div><h3>${x.slot} · ${x.title}</h3><small>${chosen === x.slot ? "已选定 · " : ""}¥${x.price}</small></div>${btn("mock-remove:" + x.slot, "移除", "muted push")}</div>`).join("")}
 ${
   rows.length
     ? `<label>顾客制作偏好<select id="pref">${["优先保留原款色号", "接受相近色替代"].map((t) => `<option ${t === preference ? "selected" : ""}>${t}</option>`).join("")}</select></label>
 <label>美甲师从已提交方案中推荐<select id="preferred">${rows.map((x) => `<option value="${x.slot}" ${x.slot === preferred ? "selected" : ""}>${x.title}</option>`).join("")}</select></label>
 <label>推荐理由<input id="reason" maxlength="100" value="${esc(reason)}"></label>
 <div class="row">${chosen ? btn("mock-reset", "撤销选定", "outline") : "<small>暂未选定</small>"}${btn("mock-read", "查看示例答复", "primary")}</div>`
     : "<p>方案已移除</p>"
 }`,
    );
    for (const el of $$('dialog [data-a^="mock-"]'))
      el.onclick = (e) => {
        e.stopPropagation();
        preference = $("#pref").value;
        preferred = $("#preferred").value;
        reason = $("#reason").value;
        const [a, slot] = el.dataset.a.split(":");
        if (a === "mock-remove") {
          rows.splice(
            rows.findIndex((x) => x.slot === slot),
            1,
          );
          if (chosen === slot) chosen = null;
        }
        if (a === "mock-reset") chosen = null;
        if (a === "mock-read")
          return modal(
            "示例答复",
            `<p>模拟数据 · ${esc(preference)}</p><div class="answer"><h3>推荐方案 ${preferred}</h3><p>${esc(reason)}</p></div>${btn("close", "完成预演", "primary full")}`,
          );
        show();
      };
  }
  show();
}

function cmd() {
  clarify = null;
  const context = current() && ["edit", "try"].includes(s.page);
  const presets = [
    context ? "左手无名指换 S07" : "试戴" + W[0].name,
    context ? "换粉色" : "试戴" + W[1].name,
    "对比方案",
    "帮我问店家",
  ];
  modal(
    "美甲助手",
    `<div class="helper">
 <p>试戴使用最近上传的有效手照。询价指令只预览已保存方案，发送前由你确认。</p>
 <div class="quick">${presets.map((t) => btn("preset:" + t, ic("sparkles") + t, "outline")).join("")}</div>
 <label>告诉我你想试什么<input id="cmd" maxlength="120" placeholder="${presets[0]}" value="${context ? presets[0] : ""}"></label>
 <div id="answer" role="status"></div>
 <div class="row">${btn("upload", "管理手照", "link")}${btn("run", "执行指令 " + ic("arrow-up-right"), "primary")}</div></div>`,
  );
  $("#cmd").onkeydown = (e) => {
    if (e.key === "Enter") $('[data-a="run"]').click();
  };
}
async function run() {
  const instruction = $("#cmd").value.trim();
  if (!instruction) return $("#cmd").focus();
  $("#answer").textContent = "正在核对款式和版本…";
  if (
    (Object.values(s.photos).some((p) => p.live) &&
      /试|换|改/.test(instruction)) ||
    (s.photos[current()?.photo]?.verified && /换|改/.test(instruction)) ||
    (Object.values(s.photos)[0]?.verified && instruction.includes("试"))
  ) {
    $("#answer").textContent =
      "实时试戴和 H01 回放请手动选择款式或色卡。助手目前只返回模拟色样。";
    return;
  }
  const task = await api("tasks", {
    instruction,
    design_version_id: current()?.id,
    clarification_id: clarify || undefined,
  });
  const t = await api("tasks/" + task.task_id);
  clarify = t.status === "needs_input" && !t.manual ? t.task_id : null;
  if (t.action === "compare") {
    await slots();
    go("compare");
    if (t.message) toast(t.message);
    return;
  }
  if (t.action === "preview") return inquiry(t.preview);
  if (t.design_version_id) {
    const v = await readVersion(t.design_version_id);
    v.task = t.task_id;
    const j = N.findIndex((n) => instruction.includes(n));
    if (j >= 0) s.finger = j;
    restore(v, t.intent === "change_color" ? "edit" : "try");
    return;
  }
  if (!$("#answer")) return;
  $("#cmd").value = "";
  $("#answer").innerHTML =
    '<p class="hint">' + esc(t.message || "请使用手动操作继续。") + "</p>";
  if (t.choices && !t.manual) {
    $("#answer").insertAdjacentHTML(
      "beforeend",
      `<div class="flex clarify"><select aria-label="选择指位" id="fingerChoice"><option value="">选择指位</option>${t.choices.fingers.map((f) => `<option value="左手${N[f[1] - 1]}">左手${N[f[1] - 1]}</option>`).join("")}</select><select aria-label="选择颜色" id="colorChoice"><option value="">选择颜色</option>${t.choices.colors.map((c) => `<option value="${c}">${c} · ${materials[C.indexOf(c)]}</option>`).join("")}</select></div>`,
    );
    const fill = () => {
      if ($("#fingerChoice").value && $("#colorChoice").value)
        $("#cmd").value =
          $("#fingerChoice").value + "换 " + $("#colorChoice").value;
    };
    $("#fingerChoice").onchange = $("#colorChoice").onchange = fill;
  }
}

function approveFusion(v){
  return liveEnabled && remaining && window.confirm("AI 融合 · "+W[v.i].name+"\n本次把已贴饰的局部图与贴饰前的同一区域发送给 AIHubMix 的 Seedream 5.5，多件一起生成，按平台计费一次。保留原版本，确认融合？");
}
async function fuse(v){
  if(!v||v.status!=="success"||decorVersion!==v.id||!validPhoto(v.photo))return;
  const d=adornDraft(v);
  if(!d.layers.length)return;
  if(live(v)&&!approveFusion(v))return toast(!liveEnabled?"实时服务未开启":remaining?"已取消，保留当前摆放":"体验次数已用完");
  const payload={charms:structuredClone(d.layers)};
  const item=version(await api("designs/"+v.id+"/charms",payload));
  if (fast(v)) item.config = localConfig;
  item.bill=await price(item,v.bill.removal_state);
  s.versions.push(item);forward.set(v.id,item.id);
  await schedule(item);
  decorVersion=null;
  restore(item,"edit");
}
async function act(a, arg, el) {
  const i = +arg,
    v = current();
  if(a==='adjust-jewels' && v.fusion && v.parent && v.status==="success"){
    const draft=adornDraft({id:v.parent});
    draft.layers=structuredClone(v.charms.slice(v.fusion.from));draft.selected=draft.layers.length-1;
    draft.history=[];s.finger=draft.layers.at(-1)?.finger??3;decorVersion=v.parent;
    forward.set(v.parent,v.id);
    return openVersion(v.parent,"edit");
  }
  if(a==='decorate'){
    decorVersion=v.id;
    render();
    if(matchMedia('(max-width:800px)').matches)$('.atelier .visual')?.scrollIntoView({block:"start"});
    return;
  }
  if(a==='swatches'){
    if(decorVersion===v.id && adornDraft(v).layers.length)return toast('请先融合或移除正在摆放的饰品');
    decorVersion=null;return render();
  }
  if(a==='fuse')return fuse(v);
  if(decorVersion&&v?.id===decorVersion && adornDraft(v).layers.length &&
      ['save','quote-now','apply-wish','idea'].includes(a))return toast('请先融合或移除正在摆放的饰品');
  if (a === "close") return close();
  if (a === "reload") return location.reload();
  if (a === "customer" && location.search === "?merchant") return location.assign("/");
  if (a === "merchant" && !shop() && W[0]?.file && location.port === "4329") return location.assign("/?merchant");
  if (a === "customer") return shop() ? boot("customer") : go("home");
  if (a === "merchant" && !shop()) return boot("merchant");
  if (a === "merchant" || a === "inbox") {
    await inbox();
    return go(a);
  }
  if (a === "compare") {
    await slots();
    return go("compare");
  }
  if (a === "upload") { pendingShape = pendingColor = null; await photos(); }
  if (a === "try" && (!v || !validPhoto(v.photo))) {
    await photos();
    return go("upload");
  }
  if ((a === "try" || a === "edit") && v) return restore(v, a);
  if (pages.includes(a)) return go(a);
  switch (a) {
    case "trial":
      if (autoTrial) autoTrial = false;
      else if (remaining && window.confirm("仅在本页开启连续试戴？每次实时生成会将手照和款式参考图发送至 AIHubMix，演示账户按次付费。本机剩余 " + remaining + " 次，切换照片也适用。请确认已取得照片本人同意。刷新或关闭本页后恢复逐次确认。")) autoTrial = true;
      break;
    case "star-proof":
      return modal(
        "星夜薄巧 · AI 实测",
        `<div class="star-proof"><img src="ref-bfd67d35.jpg" alt="款式参考图"><img src="star-result.jpg" alt="示范手实测结果"></div><p>左侧是款式参考图，右侧是 Seedream 5.5 实际生成并贴合后的效果。查看本次样例不计费。</p>${btn("pick:4", "用我的手试戴", "primary full")}`,
        true,
      );
    case "idea":
      $("#wish").value = arg;
      return wish(arg);
    case "apply-wish":
      return wish($("#wish").value);
    case "likes":
      only = !only;
      break;
    case "like":
      s.likes = s.likes.includes(i)
        ? s.likes.filter((j) => j !== i)
        : [...s.likes, i];
      break;
    case "reference":
      return modal(
        W[i].name,
        `<img style="width:100%;height:auto;max-height:65vh;object-fit:contain" src="${img(i)}" alt="${W[i].name}"><p>${W[i].description}</p>`,
      );
    case "slide":
      hero = i;
      break;
    case "pick":
      pendingShape = pendingColor = null;
      if (shop())
        return modal(
          "门店定价",
          summary(W[i]) +
            "<p>" +
            W[i].colors
              .map(
                (c) =>
                  esc(c.material) +
                  " " +
                  c.color_id +
                  " +" +
                  yen(c.delta_cents),
              )
              .join("　") +
            "</p><p>卸甲 · " +
            (W[i].removal_json.included
              ? "套餐已含"
              : yen(W[i].removal_json.cents)) +
            "</p>",
        );
      s.i = i;
      await photos();
      return go("upload");
    case "live-photo":
      return modal(
        "AI 实时试戴",
        `<p>选择清晰、未镜像的左手手背照片，五指自然分开。请裁掉敏感背景。先存到本机，开始试戴时再确认外发。</p><input id="live-photo" type="file" accept="image/jpeg,image/png,image/webp">${btn("save-live", "使用这张照片", "primary full")}`,
      );
    case "save-live": {
      const file = $("#live-photo").files[0];
      if (!file || file.size > 8388608)
        throw Error("请选择不超过 8 MB 的左手照片");
      await savePhoto(file, { live: true });
      close();
      break;
    }
    case "verified": {
      modal(
        "H01 实测回放",
        `<p>${location.port === "4328" ? '<a href="http://127.0.0.1:4329/?replay" target="_blank" rel="noopener">在独立演示库打开 H01 回放 ↗</a><br>' : ""}请选择项目内 H01 左手原照（文件名以 68372 开头）。仅上传到本机服务进行匹配，使用已验证素材和本机配色，不会外发或产生生成费用。</p><input type="file" id="h01" accept="image/jpeg,image/png"><p>${W[0].file ? "支持全部款式配色模拟，饰品以参考图为准" : "适用款式 · 柠檬奶霜、榛果拿铁"}</p>${btn("send-h01", "上传并使用原照", "primary full")}`,
      );
      return;
    }
    case "send-h01": {
      const f = $("#h01").files[0];
      if (!f || f.size > 8388608) throw Error("请选择不超过 8 MB 的 H01 原照");
      await savePhoto(f, { verified: true });
      if (!W[s.i].file && s.i === 2) s.i = 0;
      close();
      break;
    }
    case "file":
      return $("#file").click();
    case "rescan":
      uploadError = "";
      scanning = "正在重新识别五指…";
      render();
      try { await scanPhoto(s.photo); }
      finally { scanning = false; render(); }
      return;
    case "library":
      return modal(
        "本次手照",
        '<div class="stack">' +
          Object.entries(s.photos)
            .map(([id, p], j) =>
              btn(
                "use:" + id,
                '<img class="thumb" src="' +
                  p.url +
                  '">' +
                  (p.demo
                    ? "示范手"
                    : p.live
                      ? "实时试戴"
                      : p.verified
                        ? "H01 实测"
                        : "手照 " + (j + 1)) +
                  " · " +
                  time(p.expires_at) +
                  " 到期",
                "outline full",
              ),
            )
            .join("") +
          "</div>",
      );
    case "use":
      uploadError = "";
      s.photo = arg;
      close();
      break;
    case "sample":
      await sample();
      break;
    case "mark":
      draft = {
        ...s.photos[s.photo],
        id: s.photo,
        marks: structuredClone(s.photos[s.photo].marks || Array(5).fill(null)),
      };
      focus = 0;
      return mark();
    case "locate":
      focus = i;
      return mark();
    case "marked": {
      if (!draft.marks.every(Boolean)) return;
      if (draft.id) {
        s.photos[draft.id].marks = draft.marks;
        sessionStorage.studioMarks = JSON.stringify({
          ...metadata(),
          [draft.id]: { marks: draft.marks },
        });
      } else {
        const blob = await (await fetch(draft.url)).blob();
        await savePhoto(blob, { marks: draft.marks });
      }
      close();
      draft = null;
      break;
    }
    case "delete":
      return modal(
        "移除当前手照？",
        "<p>该手照和关联试戴图将失效，已存方案及历史询价的制作清单保留。</p>" +
          btn("remove", "确认移除", "primary"),
      );
    case "remove":
      uploadError = "";
      await api("assets/" + s.photo, undefined, "DELETE");
      clearScenes();decorVersion=null;
      if (current()?.photo === s.photo) s.id = null;
      await photos();
      await slots();
      close();
      break;
    case "alternate":
      await sample();
      return generate(i);
    case "fast":
      return generate(s.i, null, pendingColor, pendingShape, true);
    case "start":
      return generate(s.i, null, pendingColor, pendingShape);
    case "style":
      if (v?.status === "running") return toast("请等当前试戴完成");
      if (v?.i === i && v.status === "success" && !v.parent)
        return toast("已经是这款了");
      return generate(i, null, null, v?.shape, fast(v));
    case "fees":
      return modal(
        "费用明细",
        "<p>" +
          formatVersion(v) +
          " · " +
          (v.bill.mock ? "模拟试算" : "门店试算") +
          "</p>" +
          breakdown(v) +
          total(v),
      );
    case "undo":
      if(v.fusion && v.status!=="success")decorVersion=v.parent;
      else decorVersion=null;
      forward.set(v.parent, v.id);
      return openVersion(v.parent, "edit");
    case "redo":
      decorVersion=null;
      return openVersion(arg, "edit");
    case "finger":
      if(decorVersion===v.id) {
        const draft=adornDraft(v);
        draft.selected=draft.layers.findLastIndex(c=>c.finger===i);
      }
      s.finger = i;
      break;
    case "color":
      return generate(v.i, v, i);
    case "command":
      return cmd();
    case "preset":
      $("#cmd").value = arg;
      return run();
    case "run":
      return run();
    case "proof":
      return modal(
        "任务色样",
        '<p>后端测试适配器输出 · 五指配色参考，非真实试戴结果。</p><img src="' +
          v.result +
          '">',
      );
    case "retry":
      if (live(v) && !(v.fusion?approveFusion(v):approveLive(v.i))) return toast("未提交实时任务");
      await schedule(v);
      break;
    case "check":
      if (canRefresh(v)) {
        try {
          await api("try-ons/" + v.job + "/refresh", {});
        } catch {
          toast("暂时无法继续查询，未重新提交");
          return;
        }
        if (current() !== v) return;
      }
      v.status = "running";
      v.started = Date.now();
      await finish(v);
      if (v.status === "uncertain") toast("仍待核对，未重新提交");
      return;
    case "jewel-detail": {
      const canvas = el.closest(".photo").querySelector(".canvas");
      const previous = canvas.querySelector(".j-closeup");
      const reset = () => {
        canvas.querySelector(".j-closeup")?.remove();
        canvas.classList.remove("show-closeup");
        el.setAttribute("aria-pressed", "false");
        el.innerHTML = ic("zoom-in") + "贴饰特写";
        icons();
      };
      if (previous) return reset();
      const detail = new Image();
      detail.className = "j-closeup";
      detail.alt = "本次融合的贴饰特写";
      detail.onerror = () => {
        if (!detail.isConnected) return;
        reset();
        toast("特写无法加载，已返回全手");
      };
      detail.src = el.dataset.detail;
      canvas.append(detail);
      canvas.classList.add("show-closeup");
      el.setAttribute("aria-pressed", "true");
      el.innerHTML = ic("zoom-out") + "返回全手";
      icons();
      return;
    }
    case "original": {
      const canvas = el.closest(".photo").querySelector(".canvas");
      canvas.classList.toggle("before");
      el.closest(".photo").querySelector(".tag").hidden =
        canvas.classList.contains("before");
      el.innerHTML =
        ic("eye") + (canvas.classList.contains("before") ? "看试戴" : "看原图");
      icons();
      return;
    }
    case "zoom": {
      const x = [...s.slots, ...s.versions].find(
        (z) => z?.id === arg && z?.bill,
      );
      modal(formatVersion(x), photo(x), true);
      return;
    }
    case "state":
      v.bill = await price(v, arg);
      break;
    case "recent": {
      const { items } = await api("designs");
      const states = { queued: "排队中", running: "生成中", succeeded: "已完成",
        failed: "未完成", uncertain: "待核对" };
      return modal(
        "试戴记录",
        '<div class="stack">' +
          items.map(item => {
              const x = s.versions.find(v => v.id === item.design_version_id) ||
                { id: item.design_version_id, rev: item.revision, i: W.findIndex(w => w.work_id === item.work_id) };
              return btn(
                "version:" + x.id,
                formatVersion(x) +
                  (item.tryon_mode === "fast" ? " · 快速试戴" : item.tryon_mode === "live" ? " · 云端 AI" : "") +
                  (item.live_status ? " · " + time(item.created_at) + " · " + states[item.live_status] : "") +
                  (x.bill ? " · " + yen(x.bill.known_cents) : ""),
                "outline history-item",
              );
            })
            .join("") +
          "</div>",
      );
    }
    case "version":
      return openVersion(arg, s.page === "edit" ? "edit" : "try");
    case "quote-now": {
      await slots();
      let idx = s.slots.findIndex(
        (x) => x?.id === v.id && x.bill.removal_state === v.bill.removal_state,
      );
      if (idx !== -1) {
        s.selected = [idx];
        return inquiry();
      }
      idx = s.slots.findIndex((x) => !x);
      if (idx === -1) {
        slotPicker(true);
        return;
      }
      return store(idx, true);
    }
    case "save":
      await slots();
      return slotPicker();
    case "quote-slot":
    case "slot":
      return s.slots[i]
        ? modal(
            "替换方案 " + abc[i] + "？",
            "<p>「" +
              formatVersion(s.slots[i]) +
              '」将被当前方案替换。历史版本和已提交的询价仍保留。</p><div class="flex">' +
              btn("close", "取消", "outline") +
              btn((a === "quote-slot" ? "quote-replace:" : "replace:") + i, a === "quote-slot" ? "替换并预览询价" : "确认替换", "primary") +
              "</div>",
          )
        : store(i, a === "quote-slot");
    case "quote-replace":
      return store(i, true);
    case "replace":
      return store(i);
    case "revise":
      return openVersion(s.slots[i].id, "edit");
    case "slot-info": {
      const r = s.slots[i].bill;
      return modal(
        "方案 " + abc[i],
        manifest(
          {
            work: r.name,
            version: "V" + r.version_no,
            fingers: r.fingers,
            requirements: { removal_state: r.removal_state, shape: r.shape, charms:r.charms?.length?productionNotes(r.charms):undefined },
          },
          i,
        ) + btn("home", "另选款式替换", "outline"),
        true,
      );
    }
    case "toggle":
      if (!s.comparable && !s.selected.includes(i)) s.selected = [];
      s.selected = s.selected.includes(i)
        ? s.selected.filter((k) => k !== i)
        : [...s.selected, i];
      break;
    case "wipe": {
      const [a, b] = s.slots;
      if (replay(a) && replay(b)) {
        modal(
          "滑动对比",
          `<div class="wipe verified-photo"><div class="canvas"><img src="${a.result}"><img src="${b.result}" class="split-image"></div><div class="divider">↔</div><input aria-label="滑动对比" type="range" value="50"></div>`,
          true,
        );
        $(".wipe input").oninput = (e) =>
          $(".wipe").style.setProperty("--cut", e.target.value + "%");
        return;
      }
      modal(
        "滑动对比",
        `<div class="wipe"><div class="canvas"><img src="${s.photos[a.photo].url}">${overlays(a.c, s.photos[a.photo].marks, false, -1, W[a.i].craft, a.shape)}<div class="j-side-a">${fixedLayers(a)}</div>${overlays(b.c, s.photos[b.photo].marks, false, -1, W[b.i].craft, b.shape)}<div class="j-side-b">${fixedLayers(b)}</div></div><div class="divider">↔</div><input aria-label="滑动对比" type="range" value="50"></div><div class="row"><span>A · ${formatVersion(a)}</span><span>B · ${formatVersion(b)}</span></div>`,
        true,
      );
      $(".wipe input").oninput = (e) =>
        $(".wipe").style.setProperty("--cut", e.target.value + "%");
      return;
    }
    case "preview":
      return inquiry();
    case "confirm": {
      if (!preview || Date.parse(preview.expires_at) <= Date.now()) {
        close();
        return toast("预览过期，请重新确认");
      }
      let r;
      try {
        r = await api("inquiries", {
          preview_id: preview.preview_id,
          confirmed: true,
        });
      } catch (e) {
        if (e.code === "STALE_PREVIEW") {
          preview = null;
          close();
          await slots();
          go("compare");
          toast(e.message);
          return;
        }
        throw e;
      }
      preview = null;
      close();
      s.no = r.public_no;
      s.selected = [];
      await inbox();
      go("inbox");
      return toast("已发送 · #" + short(r.public_no));
    }
    case "order":
      await readOrder(arg);
      break;
    case "refresh":
      clearTimeout(toastTimer);
      $("#toast").classList.remove("on");
      $("#toast").textContent = "";
      await inbox();
      break;
    case "more":
      await inbox(true);
      break;
    case "number":
      return modal("公开咨询编号", "<p>" + detail.public_no + "</p>");
    case "reply":
      return reply(i);
    case "decision":
      return reply(focus, i);
    case "choose":
      try {
        await api("inquiries/" + detail.id + "/selection", {
          reply_id: detail.items[i].replies[0].reply_id,
        });
        toast("已选定，未创建订单");
      } catch (e) {
        if (e.code !== "INVALID_REPLY") throw e;
        toast("商家已更新报价，请重新查看");
      }
      await readOrder(s.no);
      break;
    case "leave":
      return go("home");
    case "recommend": {
      const x = detail.items[i];
      s.i = workIndex(x.replies[0].recommended_work_id);
      if (!validPhoto(x.hand_asset_id)) {
        go("upload");
        return toast("原照已失效，请补充手照");
      }
      s.photo = x.hand_asset_id;
      // A recommendation follows the mode of the quoted design, even when
      // the same hand has been used for both cloud and local try-ons.
      if (s.photos[s.photo]?.live && W[s.i].file) {
        const original = await readVersion(x.version_id);
        return generate(s.i, null, null, null, fast(original));
      }
      return generate(s.i);
    }
    case "rehearse":
      return rehearsal();
    case "settings":
      return modal(
        "演示设置",
        `<p>已连接本机门店。普通试戴使用标注模拟配色。H01 回放读取本机结果，不使用下方模拟场景。</p><label>下一次手动试戴<select id="mode">${["success", "slow", "failed", "retake", "quota", "permission", "uncertain"].map((x, j) => `<option value="${x}" ${s.jobMode === x ? "selected" : ""}>${["正常完成", "慢速生成", "任务失败", "需重拍", "额度不足", "权限不足", "待核对"][j]}</option>`).join("")}</select></label>${btn("close", "完成", "primary")}`,
      );
  }
  render();
}
document.onclick = async (e) => {
  const el = e.target.closest("[data-a]");
  if (!el || busy || el.disabled) return;
  const [a, arg] = el.dataset.a.split(":");
  busy = true;
  document.body.dataset.busy = "1";
  const hold = setTimeout(() => {
    document.body.classList.add("waiting");
  }, 250);
  try {
    await act(a, arg, el);
  } catch (error) {
    if (error.code === "SLOT_CONFLICT") {
      close();
      await slots();
      go("compare");
    }
    noteError(error);
  } finally {
    busy = false;
    delete document.body.dataset.busy;
    clearTimeout(hold);
    document.body.classList.remove("waiting");
  }
};
boot(location.search === "?merchant" ? "merchant" : undefined);
