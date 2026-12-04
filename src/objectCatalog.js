export const objectKey = (obj) => `${obj.modelId}:${obj.id}`;

const normalized = (value) => String(value).normalize("NFKC").trim().toLocaleLowerCase("vi");
export const normalizeSearchText = (value) => normalized(value).normalize("NFD")
  .replace(/\p{M}/gu, "").replace(/đ/g, "d");
const hasValue = (value) => value !== undefined && value !== null &&
  (typeof value !== "string" || value.trim() !== "") && value !== "(Không xác định)";

export const FILTER_GROUPS = [
  ["Assembly và Tekla", [
    ["assemblyName", "Assembly Name"], ["assemblyPos", "Assembly Pos / Mark"], ["assemblyPosCode", "Assembly Position Code"],
    ["assemblyInstanceId", "Assembly Instance"], ["partPos", "Part Pos / Mark"], ["partRole", "Vai trò trong cụm"],
    ["phase", "Phase"], ["hierarchyLevel", "Hierarchy Level"], ["boltType", "Loại bu-lông"],
    ["boltSize", "Cỡ bu-lông"], ["boltGrade", "Cấp bu-lông"], ["boltStandard", "Tiêu chuẩn bu-lông"],
    ["assemblyWeight", "Khối lượng cụm (kg)", true],
  ]],
  ["Revit", [
    ["revitCategory", "Category"], ["revitFamily", "Family"], ["revitType", "Type"],
    ["revitFamilyAndType", "Family and Type"], ["revitMark", "Mark"], ["revitTypeMark", "Type Mark"], ["revitLevel", "Level"],
    ["revitPhase", "Phase Created"], ["revitWorkset", "Workset"],
    ["classification", "Assembly Code / Classification"], ["classificationName", "Assembly Description"],
  ]],
  ["Định danh và cấu kiện", [
    ["id", "Runtime ID", true], ["modelName", "Model"], ["sourceApp", "Phần mềm nguồn"],
    ["name", "Tên"], ["ifcClass", "IFC Class"], ["type", "Object Type"], ["ifcType", "IFC Type"],
    ["profile", "Tiết diện"], ["material", "Vật liệu"], ["referenceName", "Reference Name"],
    ["tag", "Tag"], ["level", "Tầng"], ["group", "Nhóm"], ["description", "Mô tả"],
    ["metadataStatus", "Trạng thái thuộc tính"],
  ]],
  ["Định lượng", [
    ["length", "Chiều dài (m)", true], ["lengthSource", "Nguồn chiều dài"],
    ["weight", "Khối lượng (kg)", true], ["area", "Diện tích (m²)", true], ["volume", "Thể tích (m³)", true],
    ["netWeight", "Khối lượng net (kg)", true], ["grossWeight", "Khối lượng gross (kg)", true],
    ["netVolume", "Thể tích net (m³)", true], ["grossVolume", "Thể tích gross (m³)", true],
    ["netArea", "Diện tích net (m²)", true], ["grossArea", "Diện tích gross (m²)", true],
    ["areaBasis", "Cơ sở diện tích"], ["weightSource", "Nguồn khối lượng"],
  ]],
];

export const rawFieldKey = (group, name) => JSON.stringify([group, name]);

export function mergePropertySets(primary = [], fallback = []) {
  if (!primary.length) return fallback;
  if (!fallback.length) return primary;
  const seen = new Map();
  for (const set of primary) {
    if (!seen.has(set.name)) seen.set(set.name, new Set());
    for (const property of set.properties || []) seen.get(set.name).add(property.name);
  }
  const extra = [];
  for (const set of fallback) {
    const names = seen.get(set.name);
    if (!names) {
      extra.push(set);
      continue;
    }
    const properties = (set.properties || []).filter((property) => !names.has(property.name));
    if (properties.length) extra.push({ ...set, properties });
  }
  return extra.length ? [...primary, ...extra] : primary;
}

export function* propertyEntries(obj) {
  for (const set of obj.propertySets || []) {
    for (const property of set.properties || []) {
      if (property?.name) yield [set.name || "Thuộc tính chung", property];
    }
  }
}

export function readField(obj, key) {
  if (!key.startsWith("[")) {
    const value = obj[key];
    // The existing normalized quantity fields use zero for a missing measurement.
    return hasValue(value) && (value !== 0 || key === "id") ? [value] : [];
  }
  const [group, name] = JSON.parse(key);
  const values = [];
  for (const [set, property] of propertyEntries(obj)) {
    if (set === group && property.name === name && hasValue(property.value)) values.push(property.value);
  }
  return values;
}

export function buildFieldCatalog(objects) {
  const groups = FILTER_GROUPS.map(([label, fields]) => [label, [...fields]]);
  const rawGroups = new Map();
  for (const obj of objects) {
    for (const [group, property] of propertyEntries(obj)) {
      if (!rawGroups.has(group)) rawGroups.set(group, new Map());
      const fields = rawGroups.get(group);
      const key = rawFieldKey(group, property.name);
      const numeric = typeof property.value === "number";
      const existing = fields.get(key);
      if (!existing) fields.set(key, [key, property.name, numeric]);
      else existing[2] ||= numeric;
    }
  }
  for (const [group, fields] of [...rawGroups].sort(([a], [b]) => a.localeCompare(b))) {
    groups.push([group, [...fields.values()].sort((a, b) => a[1].localeCompare(b[1]))]);
  }
  return groups;
}

function toNumber(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : NaN;
  if (typeof value !== "string" || !/^[+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+)$/.test(value.trim())) return NaN;
  return Number(value.trim().replace(",", "."));
}

export function matchesFilters(obj, filters) {
  return filters.every(({ field, operator, value, numeric }) => {
    const values = readField(obj, field);
    if (operator === "missing") return values.length === 0;
    if (operator === "exists") return values.length > 0;
    const query = normalized(value);
    return values.some((candidate) => {
      if (operator === "contains") return normalized(candidate).includes(query);
      if (operator === "eq") {
        if (numeric && Number.isFinite(toNumber(value))) return toNumber(candidate) === toNumber(value);
        return normalized(candidate) === query;
      }
      if (operator === "gte") return toNumber(candidate) >= toNumber(value);
      return toNumber(candidate) <= toNumber(value);
    });
  });
}

const searchFields = [...new Set([
  ...FILTER_GROUPS.flatMap(([, fields]) => fields.map(([key]) => key)),
  "assembly", "assemblyDisplayName", "fullName", "smartName", "typeName", "productName",
  "archicadLayer", "boltName", "boltFullName", "classificationName",
])];

export function filterObjects(objects, text, filters) {
  const terms = normalizeSearchText(text).split(/\s+/).filter(Boolean);
  if (!terms.length && !filters.length) return objects;
  return objects.filter((obj) => {
    if (!matchesFilters(obj, filters)) return false;
    if (!terms.length) return true;
    const remaining = new Set(terms);
    function match(value) {
      if (!hasValue(value)) return false;
      const candidate = normalizeSearchText(value);
      for (const term of remaining) if (candidate.includes(term)) remaining.delete(term);
      return remaining.size === 0;
    }
    for (const field of searchFields) {
      if (match(obj[field])) return true;
    }
    for (const [, property] of propertyEntries(obj)) {
      if (match(property.value)) return true;
    }
    return false;
  });
}
