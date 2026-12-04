import { objectKey } from "./objectCatalog.js";
import { objectMass } from "./massQuantities.js";

export const QUANTITIES = [
  { key: "length", label: "Chiều dài", unit: "m", digits: 6 },
  { key: "weight", label: "Khối lượng", unit: "kg", gross: "grossWeight", net: "netWeight", digits: 6 },
  { key: "area", label: "Diện tích", unit: "m²", gross: "grossArea", net: "netArea", digits: 6 },
  { key: "volume", label: "Thể tích", unit: "m³", gross: "grossVolume", net: "netVolume", digits: 9 },
];
const fields = QUANTITIES.flatMap(({ key, gross, net }) => gross ? [key, gross, net] : [key]);
const normalize = (value) => String(value ?? "").toLocaleLowerCase("vi").normalize("NFD")
  .replace(/\p{M}/gu, "").replace(/đ/g, "d");

export function toStatisticsObject(obj) {
  const row = { ...obj, ...objectMass(obj) };
  for (const { key, gross, net } of QUANTITIES) {
    row[key] = row[net] || row[key] || row[gross] || 0;
  }
  return row;
}

export function quantityTotals(rows, contributions) {
  const totals = Object.fromEntries(fields.map((field) => [field, 0]));
  for (const row of rows) {
    const quantity = contributions?.get(objectKey(row)) ?? row;
    for (const field of fields) totals[field] += quantity[field] || 0;
  }
  return totals;
}

export function assemblyContributions(rows, getChildren, childrenByParent) {
  const contributions = new Map();
  const aggregates = rows.filter((row) => row.isAssemblyContainer || row.isAssemblyAggregate);
  if (!aggregates.length) return contributions;
  const rowsByKey = getChildren ? new Map(rows.map((row) => [objectKey(row), row])) : null;
  for (const row of aggregates) {
    const key = objectKey(row);
    const children = getChildren
      ? getChildren(row.modelId, row.id).map((child) => rowsByKey.get(objectKey(child))).filter(Boolean)
      : childrenByParent?.get(key) || [];
    const covered = quantityTotals(children.filter((child) => objectKey(child) !== key));
    contributions.set(key, Object.fromEntries(fields.map((field) => [field, covered[field] > 0 ? 0 : row[field]])));
  }
  return contributions;
}

function groupInfo(obj, groupBy, parent) {
  if (groupBy === "assemblyContainer") {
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

export function buildStatistics(objects, groupBy, query, getContainer, getChildren) {
  const terms = (normalize(query).match(/"[^"]*"|[^\s"]+/g) || [])
    .map((term) => term.replace(/^"|"$/g, "").trim()).filter(Boolean);
  const groupsByKey = new Map();
  const rows = [];
  const groupByObject = new Map();
  const childrenByParent = new Map();
  const coverage = Object.fromEntries(QUANTITIES.map(({ key }) => [key, 0]));
  for (const obj of objects) {
    const parent = obj.isAssemblyContainer ? obj : getContainer(obj);
    const info = groupInfo(obj, groupBy, parent);
    if (terms.length) {
      const text = normalize([
        info.title, info.subtitle, obj.name, obj.profile, obj.modelName, obj.ifcClass,
        obj.assemblyName, obj.assemblyPos, obj.assemblyPosCode, obj.partPos, obj.id,
      ].join(" "));
      if (!terms.every((term) => text.includes(term))) continue;
    }
    const row = toStatisticsObject(obj);
    if (!row.isAssemblyContainer) {
      for (const { key } of QUANTITIES) if (!row[key]) coverage[key]++;
    }
    if (!groupsByKey.has(info.key)) groupsByKey.set(info.key, { ...info, rows: [] });
    const group = groupsByKey.get(info.key);
    group.rows.push(row);
    rows.push(row);
    const key = objectKey(row);
    groupByObject.set(key, group);
    if (!getChildren && parent && objectKey(parent) !== key) {
      const parentKey = objectKey(parent);
      if (!childrenByParent.has(parentKey)) childrenByParent.set(parentKey, []);
      childrenByParent.get(parentKey).push(row);
    }
  }
  const contributions = assemblyContributions(rows, getChildren, childrenByParent);
  const groups = [...groupsByKey.values()];
  for (const group of groups) group.totals = quantityTotals(group.rows, contributions);
  groups.sort((a, b) => Number(a.key === "outside-assembly") - Number(b.key === "outside-assembly") ||
    String(a.title).localeCompare(String(b.title), "vi", { numeric: true }));
  return { rows, groups, groupByObject, totals: quantityTotals(rows, contributions), contributions, coverage };
}
