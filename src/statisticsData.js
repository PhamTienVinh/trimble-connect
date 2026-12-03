import { objectKey } from "./objectCatalog.js";

export const QUANTITIES = [
  { label: "Thể tích", unit: "m³", gross: "grossVolume", net: "netVolume", digits: 6 },
  { label: "Diện tích", unit: "m²", gross: "grossArea", net: "netArea", digits: 4 },
  { label: "Khối lượng", unit: "kg", gross: "grossWeight", net: "netWeight", digits: 2 },
];
const fields = QUANTITIES.flatMap(({ gross, net }) => [gross, net]);
const common = { grossVolume: "volume", netVolume: "volume", grossArea: "area", grossWeight: "weight", netWeight: "weight" };
const normalize = (value) => String(value ?? "").toLocaleLowerCase("vi").normalize("NFD")
  .replace(/\p{M}/gu, "").replace(/đ/g, "d");

export function toStatisticsObject(obj) {
  const row = { ...obj };
  if (obj.isAssemblyContainer || obj.isAssemblyAggregate) {
    for (const field of [...fields, "volume", "weight", "area"]) row[field] = 0;
  } else {
    for (const field of fields) row[field] = obj[field] || obj[common[field]] || 0;
  }
  return row;
}

export function quantityTotals(rows) {
  const totals = Object.fromEntries(fields.map((field) => [field, 0]));
  for (const row of rows) {
    for (const field of fields) totals[field] += row[field] || 0;
  }
  return totals;
}

function groupInfo(obj, groupBy, getContainer) {
  if (groupBy === "assemblyContainer") {
    const parent = obj.isAssemblyContainer ? obj : getContainer(obj);
    return parent ? {
      key: objectKey(parent),
      title: [...new Set([parent.assemblyPos, parent.assemblyName || parent.name].filter(Boolean))].join(" · ") || "Assembly #" + parent.id,
      subtitle: [obj.modelName || parent.modelId, parent.assemblyPosCode].filter(Boolean).join(" · "),
      containerKey: objectKey(parent),
    } : { key: "outside-assembly", title: "Ngoài Assembly" };
  }
  const value = (groupBy === "objectType" ? obj.type || obj.ifcClass : obj[groupBy]) || "Chưa xác định";
  return { key: value, title: value };
}

export function buildStatistics(objects, groupBy, query, getContainer) {
  const terms = (normalize(query).match(/"[^"]*"|[^\s"]+/g) || [])
    .map((term) => term.replace(/^"|"$/g, "").trim()).filter(Boolean);
  const groupsByKey = new Map();
  const rows = [];
  const groupByObject = new Map();
  let missing = 0;
  for (const obj of objects) {
    const info = groupInfo(obj, groupBy, getContainer);
    if (terms.length) {
      const text = normalize([
        info.title, info.subtitle, obj.name, obj.profile, obj.modelName, obj.ifcClass,
        obj.assemblyName, obj.assemblyPos, obj.assemblyPosCode, obj.partPos, obj.id,
      ].join(" "));
      if (!terms.every((term) => text.includes(term))) continue;
    }
    const row = toStatisticsObject(obj);
    if (!row.isAssemblyContainer && !fields.some((field) => row[field])) missing++;
    if (!groupsByKey.has(info.key)) groupsByKey.set(info.key, { ...info, rows: [] });
    const group = groupsByKey.get(info.key);
    group.rows.push(row);
    rows.push(row);
    groupByObject.set(objectKey(row), group);
  }
  const groups = [...groupsByKey.values()];
  for (const group of groups) group.totals = quantityTotals(group.rows);
  groups.sort((a, b) => Number(a.key === "outside-assembly") - Number(b.key === "outside-assembly") ||
    String(a.title).localeCompare(String(b.title), "vi", { numeric: true }));
  return { rows, groups, groupByObject, totals: quantityTotals(rows), missing };
}
