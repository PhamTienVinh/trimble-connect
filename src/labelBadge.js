// Dimensions below are logical screen pixels. The Viewer gets a square image
// centered on its anchor, while the settings panel shows the painted region.
export const DEFAULT_STYLE = Object.freeze({
  renderer: "native", backdrop: true, fontSize: 20, theme: "dark", bgColor: "#194c68", shape: "leader",
  showDetails: false, addCategoryPrefix: false, fallbackToName: true,
  anchorPos: "centroid", zOffset: 0, unitScale: "m", clickToSelect: true, zoomOnClick: true,
});

export function readStyle(stored) {
  const style = { ...DEFAULT_STYLE };
  if (!stored || typeof stored !== "object") return style;
  for (const key of ["backdrop", "showDetails", "addCategoryPrefix", "fallbackToName", "clickToSelect", "zoomOnClick"]) {
    if (typeof stored[key] === "boolean") style[key] = stored[key];
  }
  const options = {
    renderer: ["native", "badge"],
    fontSize: [16, 20, 24, 28], theme: ["dark", "light", "category", "custom"],
    shape: ["leader", "center"], anchorPos: ["topSurface", "centroid"],
    zOffset: [0, 0.25, 0.5, 1], unitScale: ["m", "mm"],
  };
  for (const [key, values] of Object.entries(options)) {
    if (values.includes(stored[key])) style[key] = stored[key];
  }
  if (/^#[\da-f]{6}$/i.test(stored.bgColor)) style.bgColor = stored.bgColor;
  return style;
}

export function inkFor(background) {
  const channels = background.match(/\w\w/g).map(hex => parseInt(hex, 16) / 255)
    .map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  const luminance = channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
  return luminance > 0.179 ? "#000000" : "#ffffff";
}

const font = (size, bold) => (bold ? "700 " : "600 ") + size + 'px "Segoe UI", Arial, sans-serif';
let measuringContext;
function fitLines(text, width, limit, ctx) {
  // The measurement is bounded even for large, unbroken IFC property values.
  const chars = Array.from(String(text).trim().slice(0, 512));
  const lines = [];
  let start = 0;
  while (start < chars.length && lines.length < limit) {
    let end = start + 1;
    let lastBreak = start;
    const lastLine = lines.length === limit - 1;
    while (end <= chars.length) {
      const slice = chars.slice(start, end).join("");
      const suffix = lastLine && end < chars.length ? "…" : "";
      if (ctx.measureText(slice + suffix).width > width) break;
      if (/\s|[-/·]/u.test(chars[end - 1])) lastBreak = end;
      end++;
    }
    const fit = Math.max(start + 1, end - 1);
    const cut = !lastLine && fit < chars.length && lastBreak > start ? lastBreak : fit;
    lines.push(chars.slice(start, cut).join("").trimEnd() + (lastLine && cut < chars.length ? "…" : ""));
    start = cut;
    while (start < chars.length && /\s/u.test(chars[start])) start++;
  }
  return lines;
}

export function measureBadge(content, categoryName, style) {
  const ctx = measuringContext ||= document.createElement("canvas").getContext("2d");
  const title = (style.addCategoryPrefix ? categoryName + " · " : "") + content.text;
  const size = style.fontSize;
  const subSize = Math.round(size * 0.8);
  const maxTextWidth = 260;
  ctx.font = font(size, true);
  const lines = fitLines(title, maxTextWidth, 2, ctx);
  let width = Math.max(0, ...lines.map(line => ctx.measureText(line).width));
  ctx.font = font(subSize, false);
  const [detail] = style.showDetails && content.subText ? fitLines(content.subText, maxTextWidth, 1, ctx) : [];
  if (detail) width = Math.max(width, ctx.measureText(detail).width);
  width = Math.ceil(width) + 24;
  const lineHeight = Math.ceil(size * 1.3);
  const detailHeight = detail ? Math.ceil(subSize * 1.35) + 2 : 0;
  const height = lines.length * lineHeight + detailHeight + 12;
  const leader = style.shape === "leader" ? 12 : 0;
  const top = leader ? -height - leader : -height / 2;
  const side = Math.ceil(Math.max(width, 2 * Math.abs(top)) / 2) * 2 + 6;
  return { lines, detail, width, height, top, side, leader, lineHeight, detailHeight, subSize };
}

export function drawBadge(canvas, badge, style, categoryColor, preview = false) {
  const { width, height, top, side, leader } = badge;
  const background = { dark: "#15283b", light: "#faf9f4", category: categoryColor, custom: style.bgColor }[style.theme];
  const ink = inkFor(background);
  const logicalWidth = preview ? width + 6 : side;
  const logicalHeight = preview ? height + leader + 6 : side;
  canvas.width = logicalWidth * 2;
  canvas.height = logicalHeight * 2;
  const ctx = canvas.getContext("2d");
  ctx.scale(2, 2);
  ctx.translate(logicalWidth / 2, preview ? 3 - top : side / 2);
  if (leader) {
    ctx.beginPath();
    ctx.moveTo(0, top + height - 1);
    ctx.lineTo(0, 0);
    ctx.lineWidth = 4;
    ctx.strokeStyle = ink;
    ctx.stroke();
    ctx.lineWidth = 2;
    ctx.strokeStyle = background;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, 2.5, 0, Math.PI * 2);
    ctx.fillStyle = background;
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = ink;
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.roundRect(-width / 2, top, width, height, 7);
  ctx.fillStyle = background;
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = ink;
  ctx.stroke();
  ctx.fillStyle = ink;
  ctx.font = font(style.fontSize, true);
  ctx.textBaseline = "middle";
  const x = -width / 2 + 12;
  let y = top + 6;
  for (const line of badge.lines) {
    ctx.fillText(line, x, y + badge.lineHeight / 2);
    y += badge.lineHeight;
  }
  if (badge.detail) {
    ctx.font = font(badge.subSize, false);
    ctx.fillText(badge.detail, x, y + badge.detailHeight / 2 + 1);
  }
  if (preview) canvas.style.width = logicalWidth + "px";
}
