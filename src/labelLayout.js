const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
const subtract = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const cross = (a, b) => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
const normalized = (v) => {
  const length = Math.hypot(v.x, v.y, v.z);
  return length > 1e-8 ? { x: v.x / length, y: v.y / length, z: v.z / length } : null;
};

export function finitePoint(value) {
  if (Array.isArray(value)) value = { x: value[0], y: value[1], z: value[2] };
  return value && [value.x, value.y, value.z].every(Number.isFinite) ? value : null;
}

function rotated(axis, q) {
  const point = cross(q, axis);
  const double = { x: point.x * 2, y: point.y * 2, z: point.z * 2 };
  const perpendicular = cross(q, double);
  return normalized({
    x: axis.x + q.w * double.x + perpendicular.x,
    y: axis.y + q.w * double.y + perpendicular.y,
    z: axis.z + q.w * double.z + perpendicular.z,
  });
}

export function makeProjector(camera, width, height) {
  const origin = finitePoint(camera?.position);
  if (!origin) return null;
  const target = finitePoint(camera.lookAt);
  const q = camera.quaternion;
  const hasRotation = finitePoint(q) && Number.isFinite(q.w);
  const forward = (target && normalized(subtract(target, origin))) ||
    (hasRotation && rotated({ x: 0, y: 0, z: -1 }, q));
  if (!forward) return null;
  const preferredUp = finitePoint(camera.upDirection) ||
    (hasRotation && rotated({ x: 0, y: 1, z: 0 }, q)) || { x: 0, y: 0, z: 1 };
  const right = normalized(cross(forward, preferredUp)) ||
    normalized(cross(forward, { x: 0, y: 1, z: 0 })) ||
    normalized(cross(forward, { x: 0, y: 0, z: 1 }));
  if (!right) return null;
  const up = cross(right, forward);
  const ortho = camera.projectionType === "ortho";
  if (ortho && !(camera.orthoSize > 0)) return null;
  const halfAngle = Math.max(10, Math.min(150, camera.fieldOfView || 60)) * Math.PI / 360;
  return (point) => {
    const offset = subtract(point, origin);
    const depth = dot(offset, forward);
    if (depth <= 0) return null;
    const heightWorld = ortho ? camera.orthoSize : 2 * depth * Math.tan(halfAngle);
    return { x: width / 2 + dot(offset, right) * height / heightWorld, y: height / 2 - dot(offset, up) * height / heightWorld };
  };
}

export function placeLabels(entries, project, { width, height, size, limit }) {
  if (!project) {
    const fallback = [];
    for (const entry of entries) {
      fallback.push(entry);
      if (fallback.length >= limit) break;
    }
    return fallback;
  }
  const visible = [];
  const cells = new Map();
  const cellSize = 64;
  for (const entry of entries) {
    const point = project(entry.position);
    if (!point || point.x < 0 || point.y < 0 || point.x > width || point.y > height) continue;
    const badge = entry.badge;
    const w = badge?.width ?? size;
    const top = point.y + (badge?.top ?? -size * 0.65);
    const bottom = badge ? point.y + Math.max(0, badge.top + badge.height) : point.y;
    const box = { left: point.x - w / 2 - 4, right: point.x + w / 2 + 4, top: top - 4, bottom: bottom + 4 };
    const keys = [];
    let overlap = false;
    for (let x = Math.floor(box.left / cellSize); !overlap && x <= Math.floor(box.right / cellSize); x++) {
      for (let y = Math.floor(box.top / cellSize); y <= Math.floor(box.bottom / cellSize); y++) {
        const key = x + ":" + y;
        if (cells.get(key)?.some(other => other.left < box.right && other.right > box.left &&
          other.top < box.bottom && other.bottom > box.top)) {
          overlap = true;
          break;
        }
        keys.push(key);
      }
    }
    if (overlap) continue;
    for (const key of keys) {
      if (!cells.has(key)) cells.set(key, []);
      cells.get(key).push(box);
    }
    visible.push(entry);
    if (visible.length >= limit) break;
  }
  return visible;
}
