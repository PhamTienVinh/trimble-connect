const LINEAR_UNITS = { mm: 0.001, cm: 0.01, m: 1, km: 1000, in: 0.0254, ft: 0.3048 };
const AREA_UNITS = { mm2: 1e-6, cm2: 1e-4, m2: 1, in2: 0.00064516, ft2: 0.09290304 };
const VOLUME_UNITS = { mm3: 1e-9, cm3: 1e-6, m3: 1, in3: 0.000016387064, ft3: 0.028316846592, l: 0.001 };
const ANGLE_UNITS = { rad: 1, deg: Math.PI / 180, "°": Math.PI / 180 };
export const MASS_UNITS = { kg: 1, g: 0.001, t: 1000, tonne: 1000, lb: 0.45359237, lbs: 0.45359237 };
export const DENSITY_UNITS = { "kg/m3": 1, "g/cm3": 1000, "t/m3": 1000, "lb/ft3": 16.01846337396 };
export const unitInName = /\s*[([]([^()\[\]]+)[)\]]$/;

export function parseEngineeringQuantity(prop, units, defaultUnit, isTyped = false) {
  const value = prop.value;
  let number = value;
  let suffix;
  if (typeof value === "string") {
    const match = value.trim().replace(/(?<=\d)\s+(?=\d{3}(?:\D|$))/g, "")
      .match(/^([-+]?(?:\d[\d.,]*|[.,]\d+)(?:e[-+]?\d+)?)\s*(.*?)$/i);
    if (!match) return NaN;
    let [, numeric] = match;
    suffix = match[2];
    if (numeric.includes(",") && numeric.includes(".")) {
      numeric = numeric.lastIndexOf(",") > numeric.lastIndexOf(".")
        ? numeric.replace(/\./g, "").replace(",", ".") : numeric.replace(/,/g, "");
    } else if (numeric.includes(",")) {
      numeric = numeric.indexOf(",") === numeric.lastIndexOf(",") ? numeric.replace(",", ".") : numeric.replace(/,/g, "");
    }
    number = Number(numeric);
  }
  const unit = String(prop.unit || suffix || (isTyped ? defaultUnit : prop.name?.match(unitInName)?.[1])
    || defaultUnit || "").toLowerCase().replace(/[\s^]/g, "").replace(/²/g, "2").replace(/³/g, "3");
  return Number.isFinite(number) && Object.hasOwn(units, unit) ? number * units[unit] : NaN;
}

export function recordQuantity(target, field, value, priority, source = "") {
  if (value > 0 && Number.isFinite(value) && priority > (target[field]?.priority ?? -1)) {
    target[field] = { value, priority, source };
  }
}

const lengthAlongPath = /^(?:actualarclength|arclength|curvelength|sweptlength|pathlength|centerlinelength|centrelinelength|axislength|developedlength|unfoldedlength|chieudaitheotim|chieudaiquanhcung|chieudaiduongcong)$/;
const partLength = /^(?:length|netlength|lengthnet|grosslength|lengthgross|cutlength|cuttinglength|lengthactual|actuallength|partlength|overalllength|nominallength|chieudai|chieudaicat|chieudaithucte)$/;
const areaKinds = {
  surface: { label: "Bề mặt", rank: 8 },
  side: { label: "Mặt bên", rank: 6 },
  floor: { label: "Mặt sàn", rank: 6 },
  outer: { label: "Mặt ngoài, chưa gồm mặt đầu", rank: 5 },
  generic: { label: "", rank: 4 },
  footprint: { label: "Mặt bằng", rank: 3 },
  projected: { label: "Hình chiếu", rank: 2 },
  ceiling: { label: "Mặt trần", rank: 1 },
};

export function readObjectDimensions(propertySets, ifcClass, sourceApp, normalizeKey) {
  const lengths = {};
  const volumes = {};
  const areas = {};
  const arcLengths = [];
  for (const set of propertySets) {
    const setName = set.name || "";
    const setKey = normalizeKey(setName);
    const isBase = /^qto|basequantities$/.test(setKey);
    const priority = isBase ? 2 : 1;
    const arc = {};
    const beamSurface = isBase && /^ifcbeam$/i.test(ifcClass) ? {} : null;
    for (const prop of set.properties || []) {
      if (!/(?:length|area|volum|radius|angle|d[àa]i|t[íi]ch)/i.test(prop.name || "")) continue;
      const key = normalizeKey(prop.name || "");
      const basis = key.startsWith("net") || key.endsWith("net") ? "net" :
        /^(?:gross|nominal)/.test(key) || key.endsWith("gross") ? "gross" : "";
      const source = setName ? setName + " / " + prop.name : prop.name;

      const path = lengthAlongPath.test(key);
      if (path || partLength.test(key)) {
        const rank = path ? 12 + priority : /^(?:cut(?:ting)?length|netlength|lengthnet|actuallength|lengthactual|chieudaicat|chieudaithucte)$/.test(key)
          ? 7 + priority : 4 + priority - Number(basis === "gross");
        const metricUnit = prop.type === 0 || sourceApp === "Tekla" || setKey.includes("tekla") ? "mm" : "";
        const value = parseEngineeringQuantity(prop, LINEAR_UNITS, metricUnit, prop.type === 0);
        recordQuantity(lengths, "length", value, rank, source);
      }

      if (/^(?:(?:net|gross|nominal|total|part)?volume(?:net|gross)?|thetich(?:net|gross)?)$/.test(key)) {
        const value = parseEngineeringQuantity(prop, VOLUME_UNITS, "m3", prop.type === 2);
        recordQuantity(volumes, basis ? basis + "Volume" : "volume", value, priority);
      }

      const areaMatch = key.match(/^(?:(?:net|gross|nominal|total)?(outer(?:surface)?|lateral(?:surface)?|surface|side|floor|footprint|projected|ceiling)?area(?:net|gross)?|dientich(bemat)?)$/);
      if (areaMatch) {
        const kind = /^(?:outer|lateral)/.test(areaMatch[1]) ? "outer" :
          areaMatch[1] || (areaMatch[2] ? "surface" : "generic");
        const area = areas[kind] ??= {};
        const value = parseEngineeringQuantity(prop, AREA_UNITS, "m2", prop.type === 1);
        recordQuantity(area, basis ? basis + "Area" : "area", value, priority);
        if (beamSurface && key === "outersurfacearea") beamSurface.outer = value;
      } else if (beamSurface && key === "crosssectionarea") {
        beamSurface.crossSection = parseEngineeringQuantity(prop, AREA_UNITS, "m2", prop.type === 1);
      }

      if (/^(?:centerline|centreline|axis)(?:arc)?radius$/.test(key)) {
        arc.radius = parseEngineeringQuantity(prop, LINEAR_UNITS, prop.type === 0 ? "mm" : "", prop.type === 0);
      } else if (/^(?:arcsweepangle|sweepangle|centerlinesweepangle|centrelinesweepangle)$/.test(key)) {
        arc.angle = Math.abs(parseEngineeringQuantity(prop, ANGLE_UNITS, prop.type === 4 ? "deg" : "", prop.type === 4));
      }
    }
    if (arc.radius > 0 && arc.angle > 0 && arc.angle <= 2 * Math.PI) arcLengths.push({ ...arc, setName });
    if (beamSurface?.outer > 0 && beamSurface.crossSection > 0) {
      recordQuantity(areas.surface ??= {}, "grossArea", beamSurface.outer + 2 * beamSurface.crossSection, 0);
    }
  }

  // A single circular axis can be reconstructed from its own radius and sweep.
  if (arcLengths.length === 1) {
    const { radius, angle, setName } = arcLengths[0];
    recordQuantity(lengths, "length", radius * angle, 11, [setName, "Cung tròn theo bán kính tim và góc quét"].filter(Boolean).join(" / "));
  }

  const areaKind = Object.keys(areas).filter((kind) => Object.keys(areas[kind]).length)
    .sort((a, b) => areaKinds[b].rank - areaKinds[a].rank)[0];
  const area = areas[areaKind] || {};
  return {
    length: lengths.length?.value || 0,
    lengthSource: lengths.length?.source || "",
    volume: volumes.netVolume?.value || volumes.volume?.value || volumes.grossVolume?.value || 0,
    netVolume: volumes.netVolume?.value || 0,
    grossVolume: volumes.grossVolume?.value || 0,
    area: area.netArea?.value || area.area?.value || area.grossArea?.value || 0,
    netArea: area.netArea?.value || 0,
    grossArea: area.grossArea?.value || 0,
    areaBasis: areaKinds[areaKind]?.label || "",
  };
}
