// Parse a small vocabulary against the actual store catalog. Never execute raw user input.
export function interpret(raw, works) {
  const t = raw.normalize("NFKC").replace(/\s+/g, "").toUpperCase();
  if (!t || /不要|取消|别改|不换|不想|询价|提交|发送|删除|价格|付费/.test(t))
    return {};
  const shaped = t.match(
    /方圆|椭圆|杏仁|圆形|方形|圆甲|方甲|原甲|自然甲|恢复原状|圆润一点|圆一点|方一点|尖一点|尖甲/,
  );
  const shape = shaped
    ? {
        自然甲: "原甲",
        恢复原状: "原甲",
        圆甲: "圆形",
        方甲: "方形",
        圆润一点: "圆形",
        圆一点: "圆形",
        方一点: "方形",
        尖一点: "杏仁",
        尖甲: "杏仁",
      }[shaped[0]] || shaped[0]
    : null;
  const aliases = [
    /柠檬|焦糖/,
    /奶杏|琥珀晕染/,
    /蔷薇|粉钻|镶钻/,
    /深海|蓝橙/,
    /星夜|薄巧|星星|五角星/,
    /花嫁|珍珠花|白花/,
    /初雪|粉白渐变|雪花/,
    /流金|贝母|金箔/,
    /香槟|镜面/,
    /圣诞|礼盒/,
    /蓝调|蓝色猫眼|夜幕/,
    /糖果|卡通|动物/,
  ];
  const finger = t.includes("小拇指")
    ? 4
    : ["拇指", "食指", "中指", "无名指", "小指"].findIndex(
        (n) => t.includes(n) || (n === "小指" && t.includes("小拇指")),
      );
  const exact = works.findIndex((w) => t.includes(w.name));
  const style =
    exact >= 0
      ? exact
      : finger < 0
        ? works.findIndex((_, i) => aliases[i]?.test(t))
        : -1;
  const colors = [
    [/裸杏|裸粉|裸色/, "S04"],
    [/粉色|粉红|蔷薇粉|淡粉|浅粉|奶粉|樱花粉|粉$/, "S07"],
    [/酒红|樱桃/, "S08"],
    [/天蓝|浅蓝|雾蓝/, "S11"],
    [/蓝/, "S05"],
    [/棕|咖啡/, "S02"],
    [/白/, "S03"],
    [/黄/, "S01"],
    [/红/, "S09"],
    [/绿/, "S10"],
    [/香槟/, "S12"],
    [/金/, "S06"],
  ];
  const color =
    t.match(/S\d{2}/)?.[0] || colors.find(([re]) => re.test(exact >= 0 ? t.replace(works[exact].name, "") : t))?.[1];
  return { shape, style, finger, color };
}
