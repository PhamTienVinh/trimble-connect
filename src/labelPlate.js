import { inkFor } from "./labelBadge.js";

const aspects = [1, 1.5, 2, 3, 4, 6, 8, 12, 16];
const images = new Map();
let measure;

export function plateColor(ink) {
  return inkFor(ink) === "#ffffff" ? "#ffffff" : "#101820";
}

// Trimble sets the native markup font. Reserve a little space around each
// line, then reuse the same plain texture across captions of similar shape.
export function nativeTextBounds(caption, wrapWidth = 275) {
  measure ||= document.createElement("canvas").getContext("2d");
  measure.font = '24px Arial, sans-serif';
  const lines = [];
  for (let line of caption.split("\n")) {
    while (measure.measureText(line).width > wrapWidth) {
      const chars = Array.from(line);
      let low = 1, high = chars.length;
      while (low < high) {
        const mid = Math.ceil((low + high) / 2);
        if (measure.measureText(chars.slice(0, mid).join("")).width <= wrapWidth) low = mid;
        else high = mid - 1;
      }
      const fit = chars.slice(0, low).join("");
      const end = Math.max(fit.lastIndexOf(" "), fit.lastIndexOf(":"), fit.lastIndexOf("/"));
      const split = end > fit.length / 2 ? end + 1 : fit.length;
      lines.push(line.slice(0, split).trimEnd());
      line = line.slice(split).trimStart();
    }
    lines.push(line);
  }
  const measured = Math.max(32, ...lines.map(line => measure.measureText(line).width));
  const height = 29 * lines.length + 10;
  const width = Math.ceil(measured) + 24;
  const ratio = width / height;
  const aspect = aspects.reduce((best, next) =>
    Math.abs(Math.log(next / ratio)) < Math.abs(Math.log(best / ratio)) ? next : best);
  const side = Math.ceil(Math.max(width, height * aspect));
  return { caption: lines.join("\n"), width: side, height: side / aspect, top: -side / aspect / 2, side, aspect };
}

export function plateImage(aspect, color, direction) {
  const key = aspect + color + direction;
  if (images.has(key)) return images.get(key);
  // PointIcon URLs are resolved by the host, across the extension iframe.
  // A stable absolute URL lets the host reuse the same texture for many names.
  const tone = color === "#ffffff" ? "paper" : "ink";
  const path = new URL("./label-plates/" + tone + "-" + aspect + "-" + direction + ".png?v=2", document.baseURI).href;
  images.set(key, path);
  return path;
}
