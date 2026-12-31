import {
  items,
  catalogItem,
  fingerNames,
  sampleFrames,
  project,
  charmLimit,
} from "./charms.js";
const drafts = new Map(),
  scenes = new Map();
const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
export function rememberScene(id, scene) {
  if (scene) scenes.set(id, scene);
}
export function sceneFor(id) {
  return scenes.get(id);
}
export function clearScenes() {
  scenes.clear();
  drafts.clear();
}
export function adornDraft(v) {
  if (!drafts.has(v.id))
    drafts.set(v.id, { layers: [], selected: -1, zoom: false, history: [] });
  return drafts.get(v.id);
}
export function discard(v) {
  drafts.delete(v.id);
}
function piece(c, scene, k) {
  const p = project(scene, c),
    a = p.width / 2;
  return (
    '<g transform="translate(' +
    p.x +
    " " +
    p.y +
    ") rotate(" +
    p.angle +
    ')"' +
    (k == null ? "" : ' data-piece="' + k + '"') +
    '><image width="' +
    p.width +
    '" height="' +
    p.width +
    '" x="' +
    -a +
    '" y="' +
    -a +
    '" href="' +
    catalogItem(c.type).file +
    '"/></g>'
  );
}
export function fixedLayers(v, scene = sampleFrames) {
  return v.charms?.length
    ? `<svg class="fixed-charms" aria-label="贴饰" viewBox="0 0 ${scene.width} ${scene.height}">` +
        v.charms.map((c) => piece(c, scene)).join("") +
        "</svg>"
    : "";
}
export function tools(v, isLive, ic) {
  return `<div class="jewel-panel">
 <div class="row jewel-hint"><b>点击添加，拖动调整位置</b><span class="j-count"></span></div>
 <div class="j-tray">${items.map((item) => `<button type="button" data-piece-add="${item.type}" title="添加${item.name}"><img draggable="false" src="${item.file}" alt=""><span>${item.name}</span></button>`).join("")}</div>
 <div class="j-detail">
 <div class="j-stack" aria-label="饰品图层"></div>
 <div class="j-adjust"><label>大小<input type="range" aria-label="饰品大小" min="16" max="120" data-prop="size"></label>
 <label>旋转<input type="range" aria-label="饰品旋转" min="-180" max="180" data-prop="angle"></label>
 <button type="button" title="撤销上次摆放" aria-label="撤销上次摆放" data-j="undo">${ic("undo-2")}</button>
 <button type="button" title="移除选中饰品" aria-label="移除选中饰品" data-j="delete">${ic("trash-2")}</button></div></div>
 <div class="j-bottom"><div><b class="j-target" aria-live="polite">正在读取甲面</b><small>${isLive ? "多件一起融合，确认后计费一次" : v.config === "local-texture-v1" ? "本机合成，不扣 AI 次数" : "示范手仅本地预览，不扣次数"}</small></div>
 <button type="button" data-a="fuse" class="primary" disabled>${ic("sparkles")}${isLive ? "AI 融合" : v.config === "local-texture-v1" ? "应用贴饰" : "融合预览"}</button></div></div>`;
}
export async function mountEditor(v, { s, api, isLive, toast, ic, icons }) {
  const host = document.querySelector(".atelier"),
    panel = host.querySelector(".jewel-panel"),
    canvas = host.querySelector(".canvas");
  if (!panel || !canvas) return;
  const find = (q) => host.querySelector(q),
    buttons = [...panel.querySelectorAll("[data-piece-add]")];
  const d = adornDraft(v),
    existing = v.charms?.length || 0;
  const target = find(".j-target"),
    save = find("[data-a=fuse]");
  buttons.forEach((b) => (b.disabled = true));
  let scene = (isLive || v.config === "local-texture-v1") ? scenes.get(v.photo) : sampleFrames;
  if (!scene) {
    try {
      const loc = await api("assets/" + v.photo + "/locate", {
        placement: true,
      });
      if (!loc.scene) throw Error();
      scene = loc.scene;
      rememberScene(v.photo, scene);
    } catch {
      target.textContent = "无法读取甲面，请重新上传手照";
      return;
    }
  }
  if (!panel.isConnected) return;
  const stage = document.createElement("div");
  stage.className = "j-stage";
  stage.append(...canvas.childNodes);
  canvas.append(stage);
  stage.insertAdjacentHTML(
    "beforeend",
    `<svg viewBox="0 0 ${scene.width} ${scene.height}" class="j-layers" aria-label="拖动饰品至指甲"></svg>`,
  );
  const svg = find(".j-layers");
  find(".photo").insertAdjacentHTML(
    "beforeend",
    '<button type="button" class="glass j-zoom"></button>',
  );
  const zoom = find(".j-zoom");
  const dropdown = find(".j-stack"),
    size = find("[data-prop=size]"),
    angle = find("[data-prop=angle]");
  const selected = () => d.layers[d.selected];
  function checkpoint() {
    d.history.push(structuredClone({ layers: d.layers, selected: d.selected }));
    if (d.history.length > 30) d.history.shift();
  }
  function draw() {
    svg.innerHTML = d.layers.map((c, k) => piece(c, scene, k)).join("");
  }
  function magnify() {
    stage.style.transform = "none";
    if (!d.zoom || !svg.getScreenCTM()) return;
    const f = scene.frames[s.finger],
      rect = stage.getBoundingClientRect();
    const point = new DOMPoint(f.x, f.y).matrixTransform(svg.getScreenCTM());
    const scale = clamp(
      (0.28 * rect.width) / (f.w * svg.getScreenCTM().a),
      2,
      6,
    );
    const tx = clamp(
      rect.width / 2 - (point.x - rect.left) * scale,
      rect.width * (1 - scale),
      0,
    );
    const ty = clamp(
      rect.height / 2 - (point.y - rect.top) * scale,
      rect.height * (1 - scale),
      0,
    );
    stage.style.transform =
      "translate(" + tx + "px," + ty + "px) scale(" + scale + ")";
  }
  function update() {
    const c = selected(),
      dirty = d.layers.length > 0;
    draw();
    target.textContent = c
      ? fingerNames[c.finger] + " · " + catalogItem(c.type).name
      : "选好手指，再选饰品";
    find(".j-count").textContent =
      existing + d.layers.length + " / " + charmLimit + " 件";
    save.disabled = !dirty;
    buttons.forEach((b) => {
      b.disabled = existing + d.layers.length >= charmLimit;
      b.classList.toggle("chosen", c?.type === b.dataset.pieceAdd);
    });
    for (const b of host.querySelectorAll(
      '[data-a="quote-now"],[data-a="save"],[data-a="compare"]',
    ))
      b.disabled = dirty;
    for (const b of host.querySelectorAll(".digits button")) {
      let yes = b.dataset.a === "finger:" + s.finger;
      b.classList.toggle("picked", yes);
      b.setAttribute("aria-pressed", String(yes));
    }
    find(".j-detail").hidden = !dirty && !d.history.length;
    dropdown.innerHTML = d.layers
      .map(
        (layer, i) =>
          `<button type="button" data-jump="${i}" aria-pressed="${i === d.selected}"><img src="${catalogItem(layer.type).file}" alt="${catalogItem(layer.type).name}">${fingerNames[layer.finger]}${i + 1}</button>`,
      )
      .join("");
    size.disabled = angle.disabled = find("[data-j=delete]").disabled = !c;
    find("[data-j=undo]").disabled = !d.history.length;
    size.value = Math.round((c?.size || 0.5) * 100);
    angle.value = c?.angle || 0;
    zoom.innerHTML =
      ic(d.zoom ? "zoom-out" : "zoom-in") + (d.zoom ? "全手" : "放大甲面");
    icons();
    magnify();
  }
  function add(type, placement) {
    if (existing + d.layers.length >= charmLimit)
      return toast("当前方案最多放 12 件饰品");
    checkpoint();
    const item = catalogItem(type),
      n = d.layers.filter((c) => c.finger === s.finger).length;
    const offsets = [
      [0, 0],
      [0.08, -0.28],
      [-0.1, 0.27],
      [0.26, 0.1],
      [-0.25, -0.1],
    ];
    const [u, v] = offsets[n % offsets.length];
    const layer = {
      type,
      finger: s.finger,
      u: n === 1 && item.size > 0.6 ? 0 : u,
      v: n === 1 && item.size > 0.6 ? -0.23 : v,
      size: item.size,
      angle: 0,
      ...placement,
    };
    s.finger = layer.finger;
    d.selected = d.layers.push(layer) - 1;
    update();
  }
  function point(ev) {
    return new DOMPoint(ev.clientX, ev.clientY).matrixTransform(
      svg.getScreenCTM().inverse(),
    );
  }
  function nearest({ x, y }) {
    if (x < 0 || x > scene.width || y < 0 || y > scene.height) return null;
    let best = Infinity,
      loc = null;
    for (const [finger, f] of scene.frames.entries()) {
      const rad = (f.a * Math.PI) / 180,
        co = Math.cos(rad),
        si = Math.sin(rad);
      const u = ((x - f.x) * co + (y - f.y) * si) / f.w,
        w = ((y - f.y) * co - (x - f.x) * si) / f.h;
      const min =
        isLive && v.shape !== "原甲" && [5, 6, 8].includes(v.i) ? -1.55 : -0.46;
      const distance = Math.hypot(u, w);
      if (Math.abs(u) > 0.73 || w < min - 0.14 || w > 0.65 || distance >= best)
        continue;
      best = distance;
      loc = {
        finger,
        u: +clamp(u, -0.46, 0.46).toFixed(4),
        v: +clamp(w, min, 0.46).toFixed(4),
      };
    }
    return loc;
  }
  function startDrag(e, type) {
    if (!e.isPrimary || e.button !== 0 || document.body.dataset.busy) return;
    if (canvas.classList.contains("before")) return toast("请先返回试戴效果");
    const start = point(e),
      k = e.target.closest("[data-piece]")?.dataset.piece;
    const orig = k != null ? d.layers[+k] : null;
    if (orig) {
      d.selected = +k;
      s.finger = orig.finger;
    }
    if (!type && !selected()) return toast("先选一个饰品，再拖到甲面上");
    const origPoint = orig && project(scene, orig),
      copy = structuredClone(selected());
    let moved = false,
      loc,
      ghost;
    const parent = e.currentTarget;
    parent.setPointerCapture(e.pointerId);
    const move = (ev) => {
      if (
        !moved &&
        Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 4
      )
        return;
      moved = true;
      const p = point(ev);
      if (orig) {
        p.x += origPoint.x - start.x;
        p.y += origPoint.y - start.y;
      }
      loc = nearest(p);
      if (type) {
        if (!ghost) {
          ghost = document.createElement("img");
          ghost.src = catalogItem(type).file;
          ghost.className = "j-ghost";
          document.body.append(ghost);
        }
        ghost.style.left = ev.clientX + "px";
        ghost.style.top = ev.clientY + "px";
        ghost.style.opacity = loc ? 1 : 0.55;
      } else {
        Object.assign(selected(), loc || copy);
        draw();
      }
    };
    const done = (ev) => {
      parent.onpointermove =
        parent.onpointerup =
        parent.onpointercancel =
        parent.onlostpointercapture =
          null;
      ghost?.remove();
      if (copy && !type) Object.assign(selected(), copy);
      if (ev.type !== "pointerup") {
        update();
        return;
      }
      if (type && !moved) return;
      if (type) parent.dataset.suppress = "yes";
      if (type) setTimeout(() => delete parent.dataset.suppress, 300);
      if (!moved && orig) {
        update();
        return;
      }
      if (!moved) loc = nearest(start);
      if (!loc) {
        update();
        return toast("请放在指甲上，可先放大甲面");
      }
      if (type) return add(type, loc);
      checkpoint();
      Object.assign(selected(), loc);
      s.finger = loc.finger;
      update();
    };
    parent.onpointermove = move;
    parent.onpointerup =
      parent.onpointercancel =
      parent.onlostpointercapture =
        done;
  }
  buttons.forEach((b) => {
    b.onpointerdown = (e) => startDrag(e, b.dataset.pieceAdd);
    b.onclick = () => {
      if (b.dataset.suppress) {
        delete b.dataset.suppress;
        return;
      }
      if (canvas.classList.contains("before")) return toast("请先返回试戴效果");
      add(b.dataset.pieceAdd);
    };
  });
  svg.onpointerdown = (e) => startDrag(e);
  dropdown.onclick = (e) => {
    const btn = e.target.closest("[data-jump]");
    if (btn) {
      d.selected = +btn.dataset.jump;
      s.finger = selected().finger;
      update();
    }
  };
  for (const slider of [size, angle]) {
    slider.onpointerdown = () => checkpoint();
    slider.onkeydown = (e) => {
      if (e.key.startsWith("Arrow")) checkpoint();
    };
    slider.oninput = () => {
      if (!selected()) return;
      const k = slider.dataset.prop;
      selected()[k] = +slider.value / (k === "size" ? 100 : 1);
      draw();
    };
  }
  find("[data-j=delete]").onclick = () => {
    if (!selected()) return;
    checkpoint();
    d.layers.splice(d.selected, 1);
    d.selected = d.layers.length - 1;
    if (selected()) s.finger = selected().finger;
    update();
  };
  find("[data-j=undo]").onclick = () => {
    if (d.history.length) {
      Object.assign(d, d.history.pop());
      if (selected()) s.finger = selected().finger;
      update();
    }
  };
  zoom.onclick = () => {
    d.zoom = !d.zoom;
    update();
  };
  const ro = new ResizeObserver(() => {
    if (!stage.isConnected) ro.disconnect();
    else magnify();
  });
  ro.observe(canvas);
  update();
}
