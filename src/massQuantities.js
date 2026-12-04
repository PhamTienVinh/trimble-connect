import { normalizeSearchText } from "./objectCatalog.js";

export const STEEL_DENSITY = 7850;

const steel = { label: "Thép", density: STEEL_DENSITY };
const concrete = { label: "Bê tông", density: 2400 };
const reinforcedConcrete = { label: "Bê tông cốt thép", density: 2500 };

export function inferMassMaterial(obj, materials) {
  // These steel components can refer to concrete in their names.
  if (/^ifc(?:reinforcingbar|reinforcingmesh|tendon(?:anchor)?|mechanicalfastener|fastener|bolt(?:group)?)(?:type)?$/i.test(obj.ifcClass)) return steel;

  const identification = normalizeSearchText([
    ...materials, obj.productName, obj.name, obj.productObjectType, obj.ifcType, obj.profile,
    obj.revitFamily, obj.revitFamilyAndType, obj.revitType,
  ].filter(Boolean).join("|")
    .replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2"))
    .replace(/[\s_.-]+/g, " ");
  if (!/\b(?:concrete|be ?tong|btxm|btct)\b|\bc\d{2}\s*[/]\s*\d{2}\b/.test(identification)) return steel;
  if (/\b(?:reinforced|prestressed|btct|cot thep|du ung luc)\b/.test(identification)) return reinforcedConcrete;
  return concrete;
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
    if (obj.densitySource === "ifc") return "Ước tính theo khối lượng riêng trong mô hình";
    if (obj.massMaterial === concrete.label) return "Ước tính theo khối lượng riêng của bê tông thường";
    return "Ước tính theo khối lượng riêng mặc định";
  }
  return "Từ mô hình";
}
