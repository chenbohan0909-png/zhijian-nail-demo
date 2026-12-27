const removal = {
  none: "无需卸甲",
  required: "需要卸甲",
  unknown: "卸甲待确认",
};
const decisions = { can_make: "可做", adjust: "需调整", cannot_make: "无法做" };
const money = (n) => "¥" + n / 100;
const problem = {
  SLOT_CONFLICT: "方案已更新，请重新打开对比。",
  DIFFERENT_HAND: "两款手照不同，请只选一款。",
  STALE_PREVIEW: "预览已失效，请重新预览。",
  INVALID_REPLY: "回复已更新，请重新查看。",
  DUPLICATE_VERSION: "这个版本已在另一栏。",
  INVALID_INPUT: "请检查必填项和金额。",
  ITEM_LIMIT: "请勾选一至两款。",
};
function el(parent, tag, text, cls) {
  const n = document.createElement(tag);
  if (text != null) n.textContent = text;
  if (cls) n.className = cls;
  parent.append(n);
  return n;
}
function choose(parent, choices) {
  const s = el(parent, "select");
  for (const [key, label] of Object.entries(choices))
    el(s, "option", label).value = key;
  return s;
}
export function setupDesk({ context, edit }) {
  const bar = document.querySelector("#desk"),
    modal = document.querySelector("#consult");
  let turn = 0,
    openComparison,
    openPreview;
  function clear() {
    ++turn;
    modal.close();
    modal.replaceChildren();
    bar.replaceChildren();
  }
  function mount() {
    clear();
    const ticket = turn;
    const { merchant, csrf, works } = context();
    const live = () => ticket === turn;
    const top = el(modal, "div", null, "drow");
    const title = el(top, "h2");
    const content = el(modal, "div");
    const error = el(modal, "p", null, "derr");
    error.role = "alert";
    function button(parent, text, fn, primary = false) {
      const b = el(parent, "button", text, primary ? "dprimary" : "");
      b.type = "button";
      b.onclick = async () => {
        error.textContent = "";
        b.disabled = true;
        try {
          await fn();
        } catch (e) {
          if (live()) {
            error.textContent = e.message;
            error.scrollIntoView({ block: "nearest" });
          }
        } finally {
          b.disabled = false;
        }
      };
      return b;
    }
    button(top, "关闭", () => modal.close());
    function screen(text) {
      title.textContent = text;
      content.replaceChildren();
      error.textContent = "";
      if (!modal.open) modal.showModal();
      modal.scrollTop = 0;
    }
    async function request(path, body, method = "POST") {
      const response = await fetch(
        "/api/v1/" + path,
        body
          ? {
              method,
              headers: {
                "Content-Type": "application/json",
                "X-CSRF-Token": csrf,
                "Idempotency-Key": crypto.randomUUID(),
              },
              body: JSON.stringify(body),
            }
          : {},
      );
      const data = await response.json();
      if (!live()) throw Error("视图已切换");
      if (!response.ok)
        throw Error(problem[data.error.code] || data.error.message);
      return data;
    }
    function checklist(parent, item) {
      el(parent, "h3", item.work + " · " + item.version);
      el(parent, "p", removal[item.requirements.removal_state]);
      for (const side of ["L", "R"]) {
        const group = item.fingers.filter((f) => f.finger.startsWith(side));
        el(
          parent,
          "p",
          (side === "L" ? "左手" : "右手") +
            "　" +
            group.map((f) => f.color_id).join("  "),
        );
      }
      el(
        parent,
        "small",
        "拇指至小指 · " +
          [
            ...new Set(item.fingers.map((f) => f.color_id + " " + f.material)),
          ].join(" / "),
      );
    }
    async function compare() {
      screen("方案对比");
      const { items, differences, comparable } = await request("comparison");
      const { current: v, quote } = context();
      let candidate;
      if (v && quote?.design_version_id === v.design_version_id) {
        const { items: jobs } = await request(
          "try-ons?design_version_id=" + v.design_version_id,
        );
        if (jobs[0]?.result_url && jobs[0].status === "succeeded")
          candidate = {
            version_id: v.design_version_id,
            job_id: jobs[0].job_id,
            estimate_id: quote.estimate_id,
          };
      }
      if (v) {
        const row = el(content, "div", null, "drow dtemp");
        el(
          row,
          "b",
          "临时方案 · " + v.template_snapshot.name + " V" + v.revision,
        );
        if (!candidate) el(row, "small", "本版试算与试戴成功后可保存");
        else
          for (const slot of ["A", "B"]) {
            const old = items.find((i) => i.slot === slot);
            if (
              items.some(
                (i) => i.slot !== slot && i.version_id === candidate.version_id,
              )
            )
              continue;
            if (
              old?.estimate_id === candidate.estimate_id &&
              old.job_id === candidate.job_id
            ) {
              el(row, "small", "已保存至 " + slot);
              continue;
            }
            button(row, (old ? "替换 " : "保存到 ") + slot, async () => {
              if (
                old &&
                !confirm(
                  "确认替换 " +
                    slot +
                    " 的「" +
                    old.name +
                    "」？历史版本与已发询价会保留。",
                )
              )
                return;
              await request(
                "slots/" + slot,
                {
                  ...candidate,
                  confirmed: !!old,
                  expected_revision: old?.revision ?? 0,
                },
                "PUT",
              );
              await compare();
            });
          }
      }
      if (!items.length) {
        el(content, "p", "上传手照、选款并生成联调结果后，在这里保存 A 和 B。");
        return;
      }
      if (!comparable)
        el(
          content,
          "p",
          "手照不同，无法并排对比。可单独询价或使用同一手照重新选款。",
          "derr",
        );
      else if (items.length === 2)
        el(
          content,
          "p",
          "同一手照 · " +
            (differences.length
              ? "色号不同的指位　" + differences.join("、")
              : "十指色号一致") +
            " · 联调结果",
        );
      const grid = el(content, "div", null, comparable ? "dgrid" : "");
      const boxes = [];
      for (const i of items) {
        const card = el(grid, "div", null, "dcard");
        const label = el(card, "label");
        const box = el(label, "input");
        box.type = "checkbox";
        box.checked = comparable || !boxes.length;
        boxes.push([box, i]);
        label.append(" " + i.slot + "　" + i.name + " · V" + i.version_no);
        if (!comparable) {
          button(card, "单独查看", () => {
            clear();
            return edit(i.version_id);
          });
          continue;
        }
        if (i.result_url) {
          const img = el(card, "img");
          img.src = i.result_url;
          img.alt = "试戴联调结果";
        } else el(card, "p", "图片已失效 · 保留制作清单");
        for (const side of ["L", "R"])
          el(
            card,
            "p",
            (side === "L" ? "左" : "右") +
              "　" +
              i.fingers
                .filter((f) => f.finger.startsWith(side))
                .map((f) => f.color_id)
                .join("  "),
          );
        for (const l of i.lines) {
          const row = el(card, "div", null, "drow");
          el(
            row,
            "small",
            l.code === "base"
              ? "基础价"
              : l.code === "color"
                ? l.finger + " 换色"
                : "卸甲",
          );
          el(row, "small", l.included ? "套餐已含" : money(l.cents));
        }
        el(card, "p", removal[i.removal_state]);
        el(
          card,
          "b",
          (i.total_cents == null ? "已知小计 " : "试算总价 ") +
            money(i.total_cents ?? i.known_cents),
        );
        button(card, "回看", () => {
          clear();
          return edit(i.version_id);
        });
      }
      const row = el(content, "div", null, "drow");
      el(row, "small", "勾选 1–2 款，确认前不会发送。");
      button(
        row,
        "预览匿名询价",
        async () => {
          const selected = boxes
            .filter(([b]) => b.checked)
            .map(([, i]) => ({
              version_id: i.version_id,
              estimate_id: i.estimate_id,
            }));
          const p = await request("inquiry-previews", { items: selected });
          showPreview(p);
        },
        true,
      );
    }
    function showPreview(p) {
      screen("商家将看到这些信息");
      el(
        content,
        "p",
        "仅提供所选款式、版本、十指制作清单及卸甲要求。不会发送照片、试戴图、联系方式或预算。",
      );
      const grid = el(content, "div", null, "dgrid");
      for (const item of p.merchant_view)
        checklist(el(grid, "div", null, "dcard"), item);
      const foot = el(content, "div", null, "drow");
      button(foot, "返回修改", compare);
      button(
        foot,
        "确认发送询价",
        async () => {
          const sent = await request("inquiries", {
            preview_id: p.preview_id,
            confirmed: true,
          });
          await detail(sent.inquiry_id);
        },
        true,
      );
    }
    openComparison = compare;
    openPreview = showPreview;
    const base = merchant ? "merchant/inquiries" : "inquiries";
    async function inbox(cursor) {
      screen(merchant ? "匿名询价收件箱" : "我的询价");
      const page = await request(base + (cursor ? "?cursor=" + cursor : ""));
      if (!page.items.length) el(content, "p", "暂无询价记录");
      for (const i of page.items) {
        const row = el(content, "div", null, "drow dcard");
        el(row, "b", "#" + i.public_no.slice(0, 8));
        el(
          row,
          "small",
          new Date(i.created_at).toLocaleString() +
            " · 已回复 " +
            i.replied +
            "/" +
            i.total,
        );
        button(row, "查看详情", () =>
          detail(merchant ? i.public_no : i.inquiry_id),
        );
      }
      if (cursor) button(content, "回首页", () => inbox());
      if (page.cursor) button(content, "下一页", () => inbox(page.cursor));
    }
    const drafts = new Map();
    function form(parent, item, no) {
      const form = el(parent, "form");
      const decision = choose(form, decisions);
      const fields = el(form, "div");
      function input(name, label, type = "text") {
        const l = el(fields, "label", label);
        const f = el(l, "input");
        f.name = name;
        f.type = type;
        f.required = true;
        f.maxLength = 240;
        if (type === "number") {
          f.min = name === "yuan" ? 0 : 1;
          f.step = name === "yuan" ? 0.01 : 1;
        }
      }
      decision.onchange = () => {
        fields.replaceChildren();
        if (decision.value === "can_make") {
          input("yuan", "确认价（元）", "number");
          input("duration_min", "制作时长（分钟）", "number");
        } else if (decision.value === "adjust") {
          input("suggestion", "调整建议");
          input("fee_note", "费用说明");
        } else input("reason", "无法制作的原因");
      };
      decision.onchange();
      const recommendation = choose(form, {
        "": "不推荐其他款式",
        ...Object.fromEntries(works.map((w) => [w.work_id, "推荐 " + w.name])),
      });
      const draft = drafts.get(item.item_id);
      if (draft) {
        decision.value = draft.decision;
        decision.onchange();
        recommendation.value = draft.recommendation;
        for (const input of fields.querySelectorAll("input"))
          input.value = draft.values[input.name] ?? "";
      }
      form.oninput = form.onchange = () =>
        drafts.set(item.item_id, {
          decision: decision.value,
          recommendation: recommendation.value,
          values: Object.fromEntries(new FormData(form)),
        });
      form.onsubmit = (e) => e.preventDefault();
      button(
        form,
        "提交本款回复",
        async () => {
          if (!form.reportValidity()) return;
          const body = {
            decision: decision.value,
            ...Object.fromEntries(new FormData(form)),
          };
          if (body.yuan !== undefined) {
            body.price_cents = Math.round(Number(body.yuan) * 100);
            delete body.yuan;
            body.duration_min = Number(body.duration_min);
          }
          if (recommendation.value)
            body.recommended_work_id = recommendation.value;
          await request("merchant/items/" + item.item_id + "/replies", body);
          drafts.delete(item.item_id);
          await detail(no);
        },
        true,
      );
    }
    function describe(r) {
      return (
        decisions[r.decision] +
        " · " +
        (r.decision === "can_make"
          ? money(r.price_cents) + " / " + r.duration_min + " 分钟"
          : r.decision === "adjust"
            ? r.suggestion + " · " + r.fee_note
            : r.reason)
      );
    }
    async function detail(no) {
      const data = await request(base + "/" + no);
      screen("匿名询价 #" + data.public_no.slice(0, 8));
      const grid = el(content, "div", null, "dgrid");
      for (const item of data.items) {
        const card = el(grid, "div", null, "dcard");
        checklist(card, item);
        const [r, ...prior] = item.replies;
        el(card, "p", r ? describe(r) : "等待美甲师回复", "dreply");
        if (prior.length) {
          const history = el(card, "details");
          el(history, "summary", "历史回复");
          for (const old of prior) el(history, "p", describe(old));
        }
        if (merchant) {
          form(card, item, no);
          continue;
        }
        button(card, "回看原稿", () => {
          clear();
          return edit(item.version_id);
        });
        if (r?.decision === "can_make") {
          if (data.selected_reply_id === r.reply_id)
            el(card, "b", "已选定 · 未下单");
          else
            button(
              card,
              "选定此款",
              async () => {
                await request("inquiries/" + no + "/selection", {
                  reply_id: r.reply_id,
                });
                await detail(no);
              },
              true,
            );
        }
        if (r?.recommended_work_id)
          button(card, "试戴推荐款", async () => {
            const active = await request("assets");
            if (
              !active.items.some((a) => a.hand_asset_id === item.hand_asset_id)
            )
              throw Error("原照已失效，请重新上传。");
            clear();
            return edit(null, {
              work_id: r.recommended_work_id,
              hand_asset_id: item.hand_asset_id,
            });
          });
      }
      const foot = el(content, "div", null, "drow");
      button(foot, "返回询价列表", () => inbox());
      if (!merchant) {
        if (!data.selected_reply_id)
          button(foot, "暂不选择", () => modal.close());
        button(foot, "重新询价", compare);
      }
    }
    if (!merchant) button(bar, "保存与对比 · A / B", compare);
    button(bar, merchant ? "匿名询价收件箱" : "我的询价", () => inbox());
  }
  return {
    mount,
    clear,
    compare: () => openComparison(),
    preview: (p) => openPreview(p),
  };
}
