import { colors } from "./data.js";
const shape = [
  "M662 534 Q683 485 714 472 C734 461 749 471 738 493 Q723 525 689 564 Q658 550 662 534",
  "M599 174 Q607 145 630 122 C650 102 672 117 664 146 Q660 170 644 196 C634 216 588 205 599 174",
  "M476 82 Q485 44 503 26 C520 9 548 21 545 43 Q541 76 526 103 C515 125 467 112 476 82",
  "M313 131 Q320 97 338 79 C355 62 378 74 375 96 Q371 124 357 151 C348 170 305 157 313 131",
  "M129 258 Q133 226 147 210 C160 195 178 209 175 229 L166 271 C161 289 124 283 129 258",
];
const shine = [
  "M680 522 Q690 501 708 488",
  "M613 166 Q618 145 632 132",
  "M491 75 Q498 44 513 35",
  "M327 128 Q333 96 346 87",
  "M139 253 Q142 226 151 220",
];
const angles = [39, 26, 22, 21, 13];
const tones = [
  ["#b77b28", "#ffe8a7", "#f7d16b", "#b78130"],
  ["#542a1b", "#bf8062", "#9a5a40", "#743a27"],
  ["#8d334c", "#fcc6cd", "#d77d95", "#a3425e"],
];
let serial = 0;
export function overlays(
  c,
  marks,
  editable,
  active,
  craft,
  nailShape = "原甲",
  scene,
) {
  const id = "p" + ++serial;
  return (
    `<svg class="paint" viewBox="0 0 ${scene?.width || 800} ${scene?.height || 800}">` +
    c
      .map((k, j) => {
        const m = marks?.[j];
        if ((marks && !m) || k == null) return "";
        const angle = m ? 0 : angles[j],
          t =
            colors.length > 3
              ? [colors[k], colors[k], colors[k], colors[k]]
              : tones[k],
          key = id + j;
        let path = m
          ? "M-28 16 Q-34 -44 0 -44 Q34 -44 28 16 Q28 40 0 40 Q-28 40 -28 16"
          : shape[j];
        const [cx, cy] = m
          ? [0, 0]
          : [
              [701, 516],
              [633, 161],
              [511, 67],
              [345, 114],
              [153, 244],
            ][j];
        const decor = accent(craft, j, k);
        if (scene && m.outline) {
          path = "M" + m.outline.join("L") + "Z";
        } else if (nailShape !== "原甲" && nailShape !== "参考款") {
          const cap = {
            杏仁: "Q-22 -29 0 -45 Q22 -29 26 0",
            椭圆: "C-25 -56 25 -56 26 0",
            方圆: "Q-27 -32 -17 -33 H17 Q27 -32 26 0",
            圆形: "C-26 -48 26 -48 26 0",
            方形: "L-25 -31 H25 L26 0",
          }[nailShape];
          if (cap) {
            const angleRad = (angle * Math.PI) / 180;
            const w = m ? 1 : [1.16, 1.03, 1.04, 0.97, 0.75][j],
              h = m ? 1 : [1.25, 1.12, 1.15, 1.06, 0.91][j];
            const point = (x, y) =>
              [
                cx + w * x * Math.cos(angleRad) - h * y * Math.sin(angleRad),
                cy + w * x * Math.sin(angleRad) + h * y * Math.cos(angleRad),
              ].join(" ");
            path = (
              "M-26 0 " +
              cap.replace("H17", "L17 -33").replace("H25", "L25 -31") +
              " L26 27 Q25 42 0 42 Q-25 42 -26 27 Z"
            ).replace(/(-?\d+) (-?\d+)/g, (_, x, y) => point(+x, +y));
          }
        }
        return `<defs><linearGradient id="fade${key}" x2="0" y2="1"><stop stop-color="white"/><stop offset=".82" stop-color="white" stop-opacity="0"/></linearGradient><linearGradient id="${key}" gradientTransform="rotate(${angle} .5 .5)">${[0, 1, 2, 3].map((n) => `<stop offset="${[0, 0.32, 0.72, 1][n]}" stop-color="${t[n]}"/>`).join("")}</linearGradient>
 <linearGradient id="l${key}" gradientTransform="rotate(${angle} .5 .5)"><stop stop-color="white" stop-opacity="0" offset=".19"/><stop stop-color="white" stop-opacity=".76" offset=".25"/><stop stop-color="white" stop-opacity="0" offset=".32"/><stop stop-color="white" stop-opacity="0" offset=".65"/><stop stop-color="white" stop-opacity=".28" offset=".85"/><stop stop-color="white" stop-opacity="0" offset=".92"/></linearGradient>
 <linearGradient id="r${key}" x2=".7" y2=".8"><stop offset=".28" stop-color="#fff" stop-opacity="0"/><stop offset=".51" stop-color="#ffe3d7" stop-opacity=".86"/><stop offset=".68" stop-color="#fff" stop-opacity="0"/></linearGradient>
 <radialGradient id="s${key}" cx=".45" cy=".43" r=".58"><stop offset=".54" stop-color="#fff" stop-opacity="0"/><stop offset=".86" stop-color="#8a4c33" stop-opacity=".16"/><stop offset="1" stop-color="#6b3329" stop-opacity=".32"/></radialGradient></defs>
 <g ${m ? `transform="translate(${m.x} ${m.y}) rotate(${m.a}) scale(${m.w / 56} ${m.h / 84})"` : ""} ${editable ? `data-a="finger:${j}" style="cursor:pointer"` : ""}>
 <path d="${path}" fill="url(#${key})" opacity=".91" stroke="${t[0]}" stroke-width=".8"/>
 ${craft === "粉白渐变" ? `<path d="${path}" fill="url(#fade${key})"/>` : ""}
 ${decor ? `<clipPath id="cut${key}"><path d="${path}"/></clipPath><g clip-path="url(#cut${key})"><g transform="translate(${cx} ${cy}) rotate(${angle})">${decor}</g></g>` : ""}
 ${k === 2 || craft?.includes("猫眼") || craft === "金属镜面" ? `<path d="${path}" fill="url(#r${key})"/>` : ""}
 <path d="${path}" fill="url(#l${key})" opacity=".38"/>
 <path d="${path}" fill="url(#s${key})"/>
 <path d="${m ? "M-16 2 Q-17 -17 -7 -29" : shine[j]}" fill="none" stroke-width="4" stroke="white" stroke-linecap="round" opacity=".72" style="filter:blur(1px)"/>
 </g>`;
      })
      .join("") +
    "</svg>"
  );
}

// Local-coordinate accents are clipped to the simulated nail, including manually marked nails.
function accent(craft, j, k) {
  const dots = (points, ink) =>
    points
      .map(
        ([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${ink}"/>`,
      )
      .join("");
  const sparkle =
    '<path d="M0 -10L2 -2L9 0L2 2L0 10L-2 2L-9 0L-2 -2Z" fill="white"/>';
  switch (craft) {
    case "双色跳色":
    case "琥珀晕染":
      return dots(
        [
          [-10, -17, 2],
          [8, -12, 1.6],
          [-3, 2, 1],
          [13, 9, 1.5],
          [-9, 16, 1.4],
        ],
        k === 0 || k === 3 ? "#572918" : "#ffddad",
      );
    case "星星彩绘":
      if (j !== 1 && j !== 3) return "";
      return `<path fill="${k === 3 ? "#2e161f" : "#fffaf3"}" d="M0 -19L5 -6L18 -5L8 4L11 17L0 10L-11 17L-8 4L-18 -5L-5 -6Z"/>`;
    case "粉色镶钻":
      return (
        dots(
          [
            [-13, -20, 3],
            [-7, -23, 2],
            [0, -25, 4],
            [8, -23, 2],
            [14, -20, 3],
          ],
          "#fffaf5",
        ) +
        '<g transform="translate(0 -25)">' +
        sparkle +
        "</g>"
      );
    case "立体花饰":
      return j % 2
        ? sparkle
        : Array.from(
            { length: 5 },
            (_, i) =>
              `<ellipse rx="5" ry="10" cy="-9" transform="rotate(${72 * i})" fill="#fff" stroke="#d2b787"/>`,
          ).join("") + dots([[0, 0, 4]], "#d9aa55");
    case "节日彩绘":
      return (
        `<path d="M-24 -4H24M0 -35V30" stroke="${k === 3 ? "#b0182c" : "#fff"}" stroke-width="5"/>` +
        sparkle
      );
    case "卡通彩绘":
      return (
        dots(
          [
            [-9, -4, 3],
            [9, -4, 3],
          ],
          "#48252a",
        ) +
        '<path d="M-6 4Q0 13 6 4" fill="none" stroke="#48252a" stroke-width="2"/>'
      );
    case "金箔贝母":
      return (
        '<path fill="#f7d381" d="M-14 7L-8 -12L1 -9Z M7 12L13 5L17 15Z"/>' +
        sparkle
      );
    default:
      return "";
  }
}
