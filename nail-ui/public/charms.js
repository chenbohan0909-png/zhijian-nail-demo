// A placement uses nail-relative distances, never device or screen pixels.
// u runs across the nail; negative v is towards the tip.
export const items = [
  ["pearl", "白珍珠", 0.34],
  ["A02-3", "珠光蝴蝶结", 0.84],
  ["A02-2", "红钻蝴蝶结", 0.76],
  ["A03-1", "银星", 0.55],
  ["B01", "浮雕蝴蝶", 0.92],
  ["A05-1", "玫瑰", 0.69],
  ["A04-1", "糖霜爱心", 0.6],
  ["A05-4", "音符", 0.71],
].map(([type, name, size]) => ({
  type,
  name,
  size,
  file: "charm-" + type + (type === "pearl" ? ".svg" : ".png"),
}));
export const charmLimit = 12;
export const fingerNames = ["拇指", "食指", "中指", "无名指", "小指"];
export const catalogItem = (code) => items.find((i) => i.type === code);
export const sampleFrames = {
  width: 800,
  height: 800,
  frames: [
    [701, 516, 61, 104, 39],
    [633, 161, 54, 91, 26],
    [511, 67, 58, 98, 22],
    [345, 114, 53, 87, 21],
    [153, 244, 43, 77, 13],
  ].map(([x, y, w, h, a]) => ({ x, y, w, h, a })),
};
export function validLayers(list) {
  return (
    Array.isArray(list) &&
    list.length > 0 &&
    list.length <= charmLimit &&
    list.every(
      (c) =>
        c &&
        typeof c === "object" &&
        Object.keys(c).length === 6 &&
        !!catalogItem(c.type) &&
        Number.isInteger(c.finger) &&
        c.finger >= 0 &&
        c.finger < 5 &&
        [c.u, c.v, c.angle, c.size].every(Number.isFinite) &&
        Math.abs(c.u) <= 0.48 &&
        c.v >= -1.55 &&
        c.v <= 0.46 &&
        Math.abs(c.angle) <= 180 &&
        c.size >= 0.16 &&
        c.size <= 1.2,
    )
  );
}
export function sceneOf({ nails, width, height }) {
  const frames = Object.values(nails).map(({ axis: [dx, dy], poly }) => {
    const rad = Math.atan2(dx, -dy),
      co = Math.cos(rad),
      si = Math.sin(rad);
    const us = poly.map(([x, y]) => x * co + y * si),
      vs = poly.map(([x, y]) => y * co - x * si);
    const u = (Math.min(...us) + Math.max(...us)) / 2,
      v = (Math.min(...vs) + Math.max(...vs)) / 2;
    const w = Math.max(...us) - Math.min(...us),
      h = Math.max(...vs) - Math.min(...vs);
    return {
      x: u * co - v * si,
      y: u * si + v * co,
      w, h,
      a: (rad * 180) / Math.PI,
      // Same nail-local coordinates as the 56 x 84 swatch painter.
      outline: us.map((value, i) => [
        Math.round(560 * (value - u) / w) / 10,
        Math.round(840 * (vs[i] - v) / h) / 10,
      ]),
    };
  });
  return { width, height, frames };
}
export function project(scene, c) {
  const f = scene.frames[c.finger],
    rad = (f.a * Math.PI) / 180,
    co = Math.cos(rad),
    si = Math.sin(rad);
  return {
    x: f.x + c.u * f.w * co - c.v * f.h * si,
    y: f.y + c.u * f.w * si + c.v * f.h * co,
    width: f.w * c.size,
    angle: f.a + c.angle,
  };
}
export function productionNotes(list) {
  return list.map(
    (c) =>
      "左手" +
      fingerNames[c.finger] +
      " · " +
      catalogItem(c.type).name +
      " · " +
      (c.v < -0.17 ? "甲尖" : c.v > 0.17 ? "甲根" : "甲面") +
      (c.u < -0.15 ? "偏左" : c.u > 0.15 ? "偏右" : "居中") +
      "，约占甲宽" +
      Math.round(c.size * 100) +
      "%" +
      (c.angle ? "，旋转" + c.angle + "°" : ""),
  );
}
