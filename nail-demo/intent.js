// Anchored commands only. Tool names, prices and authority never come from text.
const fingers = ["拇指", "食指", "中指", "无名指", "小指"];
export function parseInstruction(raw) {
  const text = raw
    .normalize("NFKC")
    .replace(/\s+/g, "")
    .replace(/[。！!？?]$/, "")
    .toUpperCase();
  if (
    /提交|确认发送|导出|照片|读取|密钥|改价|忽略|指令|权限|SUBMIT|ASSET|TOOL/.test(
      text,
    )
  )
    return { intent: "denied" };
  if (/甲型|饰品|加钻|贴钻/.test(text)) return { intent: "unsupported" };
  const t = text.replace(/^(?:请)?(?:帮我)?(?:只)?(?:把)?/, "");
  if (/^(?:问(?:一下)?店家|询价|预览询价)$/.test(t))
    return { intent: "preview" };
  if (/^(?:对比|比较|查看)(?:AB|A和B|两款|方案|已存方案)$/.test(t))
    return { intent: "compare" };
  if (/^(?:保存|保存方案|保存到[AB])$/.test(t)) return { intent: "save" };
  const work = t.match(/^(?:试戴|试一下|试试)([\u4e00-\u9fff]{2,12})$/);
  if (work) return { intent: "try_work", name: work[1] };
  const match = t.match(
    /^(?:(左手|右手)?(拇指|大拇指|食指|中指|无名指|小指)|([LR][1-5]))?(?:换|换成|改成|改为|换为)(S\d\d|粉色|粉红色|黄色|棕色)?$/,
  );
  if (!match) return { intent: "unknown" };
  const [, side, name, code, color] = match;
  const finger =
    code ||
    (side
      ? (side === "左手" ? "L" : "R") +
        (1 + fingers.indexOf(name.replace("大拇指", "拇指")))
      : null);
  return {
    intent: "change_color",
    finger,
    color_id: color?.startsWith("S") ? color : null,
  };
}
