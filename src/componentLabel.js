import { icon } from "./panelIcons.js";

const ifcTypes = {
  ifcbeam: ["Dầm", "beam"],
  ifccolumn: ["Cột", "column"],
  ifcmember: ["Thanh kết cấu", "beam"],
  ifcplate: ["Bản mã", "layers"],
  ifcslab: ["Sàn", "layers"],
  ifcwall: ["Tường", "layers"],
  ifcelementassembly: ["Assembly", "layers"],
  ifcmechanicalfastener: ["Liên kết", "box"],
};

const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (char) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);

export function renderComponentLabel(obj, fullName, { marker = true, detail = "" } = {}) {
  const split = fullName.match(/^(.+):([0-9]{4,})$/);
  const title = split?.[1] || fullName;
  const reference = "#" + (split?.[2] || obj.id);
  const ifcClass = obj.ifcClass || (obj.isAssemblyContainer ? "IfcElementAssembly" : "");
  const [kind, symbol] = ifcTypes[ifcClass.toLowerCase()] || [ifcClass, "box"];
  const mark = obj.partPos || obj.revitMark;
  const metadata = [mark && "#" + mark !== reference && mark, detail || obj.modelName].filter(Boolean).join(" · ");
  const source = obj.sourceApp === "Tekla" || obj.sourceApp === "Revit" ? obj.sourceApp : "";

  return (marker ? '<span class="component-mark">' + icon(symbol) + '</span>' : "") +
    '<span class="component-lines"><span class="tree-item-name" title="' + escapeHtml(fullName) + '">' + escapeHtml(title) + '</span>' +
    '<span class="component-meta">' +
    (kind ? '<span class="component-kind" title="' + escapeHtml(ifcClass) + '">' + escapeHtml(kind) + '</span>' : "") +
    (source ? '<span class="component-source">' + source + '</span>' : "") +
    (metadata ? '<span class="component-model" title="' + escapeHtml(metadata) + '">' + escapeHtml(metadata) + '</span>' : "") +
    '</span></span><span class="component-reference" title="ID ' + escapeHtml(reference.slice(1)) + '">' + escapeHtml(reference) + '</span>';
}
