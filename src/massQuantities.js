import { normalizeSearchText } from "./objectCatalog.js";

export const STEEL_DENSITY = 7850;

export function inferMaterialDensity(obj) {
  const material = normalizeSearchText(obj.material ?? "").replace(/[()[\]<>]/g, "").trim();
  const identification = material && !/^(?:by category|default|metal|unknown|chua xac dinh|[-—])$/.test(material)
    ? material : normalizeSearchText([obj.productName, obj.name, obj.revitFamilyAndType, obj.revitType, obj.profile].filter(Boolean).join(" "));
  const steel = /\b(?:steel|stainless|thep|a36|a572|a992|ss400|s(?:235|275|355|450)[a-z0-9]*|q(?:235|345|355)[a-z0-9]*)\b/
    .test(identification.replace(/\bcot thep\b/g, ""));
  const concrete = /\b(?:concrete|be tong|btxm)\b|\bbtct\b|\bc\d{2}\s*[/]\s*\d{2}\b/.test(identification);
  if (steel === concrete) return 0;
  if (steel) return STEEL_DENSITY;
  if (/\b(?:light\s*weight|heavy\s*weight|aerated|cellular|nhe|sieu nhe|khi chung ap|aac|foam|foamed|eps|nang)\b/.test(identification)) return 0;
  return /\b(?:reinforced|prestressed|btct|cot thep|du ung luc)\b/.test(identification) ? 2500 : 2400;
}

export function objectMass(obj) {
  const aggregate = obj.isAssemblyContainer || obj.isAssemblyAggregate;
  const fallback = obj.weight || (aggregate && obj.assemblyWeightSource === "ifc" ? obj.assemblyWeight : 0) || 0;
  return { grossWeight: obj.grossWeight || fallback, netWeight: obj.netWeight || fallback };
}

export function massSourceLabel(obj) {
  const { grossWeight, netWeight } = objectMass(obj);
  if (!(grossWeight > 0 || netWeight > 0)) return "Chưa có dữ liệu";
  if (obj.boltEstimated) return "Ước tính từ kích thước bu lông";
  if (obj.weightSource === "calculated") {
    return obj.densitySource === "ifc"
      ? "Ước tính từ thể tích và khối lượng riêng trong mô hình"
      : "Ước tính từ thể tích và khối lượng riêng mặc định";
  }
  return "Từ mô hình";
}
