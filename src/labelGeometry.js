import { finitePoint } from "./labelLayout.js";

export function readBounds(item) {
  const box = item?.boundingBox || item?.box || item;
  if (!box) return null;
  const coordinates = (value) => {
    const point = Array.isArray(value) ? value : [value?.x, value?.y, value?.z];
    if (point.length < 3 || point.slice(0, 3).some((part) => part === "" || part == null)) return null;
    return finitePoint(point.slice(0, 3).map(Number));
  };
  let min = coordinates(box.min);
  let max = coordinates(box.max);
  if (!min || !max) {
    min = coordinates(Array.isArray(box) ? box.slice(0, 3) : [box.minX, box.minY, box.minZ]);
    max = coordinates(Array.isArray(box) ? box.slice(3, 6) : [box.maxX, box.maxY, box.maxZ]);
  }
  if (!min || !max || min.x > max.x || min.y > max.y || min.z > max.z) return null;
  return { min, max };
}

async function fetchById(ids, request, decode, isCurrent) {
  const values = new Map();
  const requested = new Set(ids.map(Number));
  const failed = new Set();
  if (typeof request !== "function") return { values, failed };
  async function read(batch, retry) {
    if (!isCurrent()) return;
    try {
      for (const record of await request(batch) || []) {
        const id = Number(record?.id ?? record?.objectRuntimeId ?? record?.runtimeId);
        const value = decode(record);
        if (requested.has(id) && value) values.set(id, value);
      }
    } catch {
      if (!retry) {
        for (const id of batch) failed.add(Number(id));
        return;
      }
      const size = 32;
      for (let i = 0; i < batch.length; i += size) await read(batch.slice(i, i + size), false);
    }
  }
  if (ids.length) await read(ids, true);
  return { values, failed };
}

export async function resolveLabelGeometry(viewer, entries, isCurrent = () => true) {
  const byModel = new Map();
  for (const entry of entries) {
    const { modelId } = entry.obj;
    if (!byModel.has(modelId)) byModel.set(modelId, []);
    byModel.get(modelId).push(entry);
  }
  const result = new Map();
  for (const [modelId, group] of byModel) {
    if (!isCurrent()) break;
    const bounds = await fetchById(group.map(({ obj }) => obj.id),
      viewer.getObjectBoundingBoxes && ((ids) => viewer.getObjectBoundingBoxes(modelId, ids)),
      readBounds, isCurrent);
    if (!isCurrent()) return new Map();
    const missing = group.filter(({ obj }) => !bounds.values.has(Number(obj.id)) && !finitePoint(obj.position));
    const positions = await fetchById(missing.map(({ obj }) => obj.id),
      viewer.getObjectPositions && ((ids) => viewer.getObjectPositions(modelId, ids)),
      (item) => finitePoint(item?.position), isCurrent);
    if (!isCurrent()) return new Map();
    for (const { obj, key } of group) {
      const id = Number(obj.id);
      const box = bounds.values.get(id);
      const point = finitePoint(obj.position) || positions.values.get(id);
      result.set(key, {
        box,
        point,
        status: box || point ? "positioned" : bounds.failed.has(id) || positions.failed.has(id) ? "unavailable" : "missing",
      });
    }
  }
  return result;
}
