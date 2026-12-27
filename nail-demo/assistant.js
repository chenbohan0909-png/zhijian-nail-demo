// Same request format for direct and delegated rendering.
export function setupAssistant({ api, post, edit, desk }) {
  const root = document.querySelector("#nail-assistant");
  let turn = 0;
  function clear() {
    ++turn;
    root.replaceChildren();
    root.hidden = true;
  }
  async function mount(v) {
    clear();
    const here = turn;
    try {
      const { enabled } = await api("tasks/config");
      if (!enabled || here !== turn) return;
    } catch {
      return;
    }
    root.innerHTML = `<form><label for="command">美甲助手</label><input id="command" maxlength="120" autocomplete="off" required placeholder="试试输入：左手无名指换 S07"><button>执行</button></form><div class="quick"></div><div class="answer" role="status"></div>`;
    root.hidden = false;
    const form = root.querySelector("form"),
      input = root.querySelector("input"),
      answer = root.querySelector(".answer");
    const quick = root.querySelector(".quick");
    const presets = v
      ? ["左手无名指换 S07", "换粉色", "对比方案", "帮我问店家"]
      : ["试戴柠檬奶霜", "试戴榛果拿铁", "对比方案", "帮我问店家"];
    for (const text of presets) {
      const button = document.createElement("button");
      button.textContent = text;
      button.onclick = () => {
        input.value = text;
        form.requestSubmit();
      };
      quick.append(button);
    }
    let clarification;
    form.onsubmit = async (e) => {
      e.preventDefault();
      if (!input.value.trim() || input.disabled) return;
      const controls = root.querySelectorAll("input,button");
      controls.forEach((c) => (c.disabled = true));
      answer.textContent = "正在核对款式和权限…";
      try {
        const data = await post("tasks", {
          instruction: input.value,
          design_version_id: v?.design_version_id,
          clarification_id: clarification,
        });
        if (here !== turn) return;
        clarification =
          data.status === "needs_input" && !data.manual
            ? data.task_id
            : undefined;
        input.value = "";
        answer.textContent = data.message || "";
        if (data.choices && !data.manual)
          answer.textContent +=
            " 可选指位 " +
            data.choices.fingers.join("、") +
            "，色号 " +
            data.choices.colors.join("、") +
            "。";
        if (data.action === "compare") await desk.compare();
        if (data.action === "preview") desk.preview(data.preview);
        if (data.design_version_id) {
          await edit(data.design_version_id);
          if (data.message && here + 2 === turn)
            root.querySelector(".answer")?.replaceChildren(data.message);
        }
      } catch {
        if (here === turn)
          answer.textContent = "助手暂时不可用，请使用手动控件继续。";
      } finally {
        controls.forEach((c) => (c.disabled = false));
      }
    };
  }
  return { mount, clear };
}
