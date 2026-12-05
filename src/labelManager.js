// Owns the extension's 3D icons and the corresponding preview list.

import {
  getAllObjects,
  getSelectedObjects,
  getSelectedIds,
  getFilteredObjects,
  getObjectByKey,
  setObjectSelection,
} from "./objectExplorer.js";
import { onEvent } from "./main.js";
import { buildFieldCatalog, normalizeSearchText, objectKey, readField } from "./objectCatalog.js";
import { defaultCallout, makeProjector, placeCallouts, placeLabels } from "./labelLayout.js";
import { resolveLabelGeometry } from "./labelGeometry.js";
import { renderScrollBlocks } from "./scrollBlocks.js";
import { DEFAULT_STYLE, readStyle, measureBadge, drawBadge } from "./labelBadge.js";
import { nativeTextBounds, plateColor, plateImage } from "./labelPlate.js";
import { NativeLabels, nativeCaption } from "./nativeLabels.js";
import { setCommandText } from "./panelIcons.js";
import { renderComponentLabel } from "./componentLabel.js";


let viewerRef = null;
let nativeLayer = null;
let labelsEnabled = false;
let loadingPaused = false;
let currentLabelField = "smartName";
let labelScope = "all";
let labelCategory = "all";
let labelLimit = 32;
let labelDisplayMode = "adaptive";
let geometryVersion = 0;
let spriteCanvas;
let panelReady = false;
let scopeDirty = true;
let refreshTimer;
const STYLE_KEY = "ddc.labels.style.v1";
const uncertainIcons = new Map();
const resolved = new Set();
const positioned = new Map();
const pendingIcons = new Map();
const renderFailures = new Set();
let counts = { noPosition: 0, noField: 0, unavailable: 0 };
let labelEpoch = 0;
let styleRevision = "";
let camera = null;
let cameraTimer;
let plateCamera;
let plateTurns = [];
let cameraRequested = false;

let targetsDirty = true;
let renderTimer = null;
let rendering = false;
let renderError = false;
let renderAgain = false;
let previewQuery = "";

let warmIndex = 0;
let focusedObject = null;
let targetObjects = [];
let targetIndex = new Map();
let nextIconId = 500000000 + Math.floor(Math.random() * 500000000);
const geometryCache = new Map();
const badgeCache = new Map();
const activeLabels = new Map();
const activeByIconId = new Map();

let labelConfig = { ...DEFAULT_STYLE };

// ── Phân loại Cấu kiện Kết cấu Thép / BIM Thông Minh ──
export function classifyObjectCategory(obj) {
  if (!obj) return "other";
  const cls = (obj.ifcClass || "").toLowerCase();
  const name = (obj.name || "").toUpperCase();
  const desc = (obj.description || "").toUpperCase();
  const type = (obj.ifcType || obj.typeName || obj.profile || obj.smartName || "").toUpperCase();
  const revit = (obj.revitCategory || "").toLowerCase();
  if (obj.isAssemblyContainer || cls === "ifcelementassembly") return "assembly";
  if (/^ifc(wall|curtainwall)/.test(cls) || /^walls?$/.test(revit)) return "wall";
  if (/^ifc(slab|roof)/.test(cls) || /^(floors|roofs)$/.test(revit)) return "slab";
  if (/^ifc(door|window|opening)/.test(cls) || /^(doors|windows)$/.test(revit)) return "opening";
  if (/^ifc(reinforcing|tendon)/.test(cls) || revit.includes("rebar")) return "rebar";
  if (/^ifc(space|zone|spatialzone)/.test(cls) || /^(rooms|spaces)$/.test(revit)) return "space";
  if (/^ifc(flow|duct|pipe|cable|distribution|electric|air|sanitary|light|pump|valve)/.test(cls) ||
      /^(mechanical|plumbing|electrical|ducts?|pipes?|lighting)\b/.test(revit)) return "mep";

  // 1. BU LÔNG & ĐAI ỐC PHẢI XÉT TRƯỚC HẾT (Tránh nhầm đai ốc chân cột thành Cột!)
  if (
    cls.includes("fastener") ||
    cls.includes("bolt") ||
    Boolean(obj.ifcFastenerType) ||
    name.startsWith("NUT") ||
    name.startsWith("BOLT") ||
    name.startsWith("WASH") ||
    name.startsWith("ANCHOR") ||
    type.startsWith("NUT") ||
    type.startsWith("BOLT") ||
    type.startsWith("M2") ||
    type.startsWith("M3")
  ) {
    return "fastener";
  }

  // 2. BẢN MÃ & TẤM LIÊN KẾT PHẢI XÉT THỨ HAI (Tránh nhầm bản mã chân cột thành Cột!)
  if (
    cls.includes("plate") ||
    Boolean(obj.ifcPlateType) ||
    name.startsWith("PLT") ||
    name.startsWith("BPL") ||
    name.startsWith("SPLICE") ||
    name.startsWith("GUSSET") ||
    name.startsWith("STIFF") ||
    name.startsWith("SHIM") ||
    name.startsWith("CAP") ||
    type.startsWith("PLT") ||
    type.startsWith("BPL") ||
    type.startsWith("FLAT")
  ) {
    return "plate";
  }

  // 3. DẦM (BEAM)
  if (
    cls.includes("beam") ||
    Boolean(obj.ifcBeamType) ||
    name.startsWith("BEAM") ||
    name.startsWith("GIRDER") ||
    name.startsWith("JOIST") ||
    name.startsWith("RAFTER") ||
    name.startsWith("PURLIN") ||
    name.startsWith("B_") ||
    name.includes("BEAM") ||
    desc.includes("BEAM")
  ) {
    return "beam";
  }

  // 4. CỘT (COLUMN)
  if (
    cls.includes("column") ||
    Boolean(obj.ifcColumnType) ||
    name.startsWith("COL") ||
    name.startsWith("PILLAR") ||
    name.startsWith("POST") ||
    name.startsWith("C_") ||
    name.includes("COLUMN") ||
    desc.includes("COLUMN")
  ) {
    return "column";
  }

  // 5. THANH KẾT CẤU CHÍNH / KHUNG DÀN / GIẰNG (MEMBER)
  if (
    cls.includes("member") ||
    Boolean(obj.ifcMemberType) ||
    cls.includes("truss") ||
    cls.includes("brace") ||
    name.startsWith("BRACE") ||
    name.startsWith("TRUSS") ||
    name.startsWith("STRUT") ||
    name.startsWith("TIE") ||
    name.startsWith("MEMBER") ||
    name.startsWith("M_") ||
    type.startsWith("HSS") ||
    type.startsWith("W") ||
    type.startsWith("IPE") ||
    type.startsWith("HEA") ||
    type.startsWith("HEB")
  ) {
    return "member";
  }

  return "other";
}

// ── Bảng màu sắc nhận diện theo loại cấu kiện ──
export const CATEGORY_COLORS = {
  beam: "#2563EB",     // Xanh dương đậm — Dầm chính/phụ
  column: "#059669",   // Xanh ngọc lục bảo — Cột
  member: "#7C3AED",   // Tím hoàng gia — Thanh kết cấu / Giằng / Khung dàn
  plate: "#D97706",    // Hổ phách / Cam đồng — Bản mã, Stiffener
  fastener: "#DC2626", // Đỏ — Bu-lông, đai ốc
  assembly: "#854D0E",
  wall: "#334155",
  slab: "#4338CA",
  opening: "#0F766E",
  rebar: "#9F1239",
  space: "#475569",
  mep: "#0369A1",
  other: "#475569",    // Xám than chì — Cấu kiện khác
};

// Tiền tố tiếng Việt hiển thị
export const CATEGORY_LABELS_VI = {
  beam: "DẦM",
  column: "CỘT",
  member: "KẾT CẤU",
  plate: "BẢN MÃ",
  fastener: "BU-LÔNG",
  assembly: "ASSEMBLY",
  wall: "TƯỜNG",
  slab: "SÀN / MÁI",
  opening: "CỬA / LỖ MỞ",
  rebar: "CỐT THÉP",
  space: "KHÔNG GIAN",
  mep: "MEP",
  other: "CẤU KIỆN",
};

// Thứ tự ưu tiên cấu kiện (Dầm, Cột, Thanh kết cấu luôn được ưu tiên trước!)
const CATEGORY_PRIORITY = {
  column: 1,
  beam: 2,
  member: 3,
  other: 4,
  plate: 5,
  fastener: 6,
  assembly: 7,
  wall: 4,
  slab: 4,
  opening: 4,
  rebar: 6,
  space: 8,
  mep: 4,
};

export function initLabelManager(api, viewer) {
  viewerRef = viewer;
  const markup = api?.markup;
  if (typeof markup?.addTextMarkup === "function" && typeof markup?.removeMarkups === "function" &&
      typeof markup?.getTextMarkups === "function") nativeLayer = new NativeLabels(markup);
  initLabelPanel();
  syncStyleControls();
  updateLivePreview();
  syncPower();
  window.addEventListener("tab-changed", ({ detail }) => {
    if (detail !== "labels") return;
    if (scopeDirty) scheduleLabelRender(0);
    else {
      updatePreviewFocus();
      updateLivePreview();
    }
  });
  document.getElementById("label-preview-search").addEventListener("input", (event) => {
    previewQuery = normalizeSearchText(event.target.value);
    renderPreviewList();
    document.getElementById("label-preview-list").scrollTop = 0;
  });
  document.getElementById("label-preview-list").addEventListener("click", (event) => {
    const button = event.target.closest("[data-label-index]");
    if (!button) return;
    const entry = targetObjects[Number(button.dataset.labelIndex)];
    if (entry) selectLabelObject(entry.obj, true, button);
  });
  window.addEventListener("objects-scanned", () => {
    geometryCache.clear();
    geometryVersion++;
    const select = document.getElementById("label-field-select");
    select.querySelectorAll("optgroup").forEach((group) => group.remove());
    const known = new Set([...select.options].map((option) => option.value));
    for (const [name, fields] of buildFieldCatalog(getAllObjects())) {
      const group = document.createElement("optgroup");
      group.label = name;
      for (const [key, label] of fields) {
        if (!known.has(key)) group.append(new Option(label, key));
      }
      if (group.children.length) select.append(group);
    }
    select.value = currentLabelField;
    if (!select.value) select.value = currentLabelField = "smartName";
    if (focusedObject) {
      const key = objectKey(focusedObject);
      focusedObject = getObjectByKey(key) || null;
    }
    invalidateScope();
  });
  window.addEventListener("objects-filtered", () => {
    if (labelScope === "filtered") invalidateScope();
  });
  window.addEventListener("selection-changed", ({ detail }) => {
    const selected = getSelectedIds();
    focusedObject = selected.size === 1 ? getSelectedObjects()[0] || null : null;
    if (document.getElementById("tab-labels").classList.contains("active")) {
      updatePreviewFocus(selected.size === 1 && detail?.source === "viewer");
      updateLivePreview();
    }
    if (labelScope === "selected") invalidateScope();
    else if (labelsEnabled && labelDisplayMode === "adaptive") scheduleLabelRender();
  });
  window.addEventListener("inspection-changed", ({ detail }) => {
    focusedObject = getObjectByKey(detail.key) || getSelectedObjects()[0] || null;
    if (document.getElementById("tab-labels").classList.contains("active")) {
      updatePreviewFocus();
      updateLivePreview();
    }
    if (labelsEnabled && labelDisplayMode === "adaptive") scheduleLabelRender(0);
  });
  let lastWrap = wrapWidth();
  window.addEventListener("resize", () => {
    const width = wrapWidth();
    if (labelsEnabled && labelDisplayMode === "adaptive") {
      if (useNative() && width !== lastWrap) refreshLabels();
      else scheduleLabelRender();
    }
    lastWrap = width;
  });
  window.addEventListener("objects-visibility-changed", () => { if (labelScope === "visible") invalidateScope(); });
  onEvent("viewer.onCameraChanged", (event) => {
    clearTimeout(cameraTimer);
    cameraTimer = setTimeout(() => {
      camera = event?.data || event;
      if (labelsEnabled && (labelDisplayMode === "adaptive" || (useNative() && hasBackdrop()))) scheduleLabelRender(0);
    }, 160);
  });
  onEvent("viewer.onModelStateChanged", () => {
    if (labelScope === "visible") invalidateScope();
  });
  onEvent("viewer.onIconPicked", handleIconPicked);
  const pickPanel = document.getElementById("label-pick-panel");
  document.getElementById("label-pick-dismiss").addEventListener("click", () => { pickPanel.hidden = true; });
  document.getElementById("label-pick-options").addEventListener("change", ({ target }) => {
    const obj = getObjectByKey(target.value);
    pickPanel.hidden = true;
    if (labelsEnabled && obj && targetIndex.has(target.value)) selectLabelObject(obj, true);
  });
  onEvent("extension.closing", clearLabels);

  invalidateScope();
}

function handleIconPicked(event) {
  if (!labelsEnabled || !labelConfig.clickToSelect) return;
  const payload = event?.data ?? event;
  const picks = Array.isArray(payload) ? payload : [payload];
  const matches = new Map();
  for (const pick of picks) {
    const entry = activeByIconId.get(Number(pick?.id ?? pick));
    if (entry && targetIndex.has(entry.key)) matches.set(entry.key, entry.obj);
  }
  const panel = document.getElementById("label-pick-panel");
  panel.hidden = matches.size < 2;
  if (matches.size === 1) {
    selectLabelObject(matches.values().next().value, true);
  } else if (matches.size > 1) {
    const select = document.getElementById("label-pick-options");
    select.replaceChildren(new Option("Chọn cấu kiện…", ""));
    for (const [key, obj] of matches) {
      const title = getFormattedLabelText(obj, currentLabelField).text || obj.name;
      select.append(new Option([title, "#" + obj.id, obj.modelName || obj.modelId].join(" · "), key));
    }
    document.getElementById("label-pick-title").textContent = matches.size + " cấu kiện tại điểm bấm";
    if (!document.getElementById("tab-labels").classList.contains("active")) document.getElementById("tab-labels-btn").click();
    select.focus();
  }
}

async function selectLabelObject(obj, zoom, trigger = null) {
  const key = objectKey(obj);
  focusedObject = obj;
  updatePreviewFocus(true);
  window.dispatchEvent(new CustomEvent("object-inspected", { detail: { key, trigger } }));
  if (labelsEnabled && labelDisplayMode === "adaptive") scheduleLabelRender(0);
  const selector = { modelObjectIds: [{ modelId: obj.modelId, objectRuntimeIds: [obj.id] }] };
  try {
    await setObjectSelection([key]);
    if (zoom && labelConfig.zoomOnClick) await viewerRef.setCamera(selector);
  } catch (error) {
    updateUIState(activeLabels.size, "Viewer chưa chọn được đối tượng. Hãy thử lại.", targetObjects.length);
    console.warn("[LabelManager] Selection failed", error);
  }
}

function scheduleLabelRender(delay = 100) {
  if (renderTimer !== null) return;
  renderTimer = setTimeout(() => {
    renderTimer = null;
    if (rendering) {
      renderAgain = true;
      return;
    }
    rendering = true;
    const epoch = labelEpoch;
    reconcileLabels().catch((error) => {
      if (epoch !== labelEpoch) return;
      console.warn("[LabelManager] Could not update icons", error);
      renderError = true;
      showProgressBar(false);
      const message = labelsEnabled && useNative() ? "Viewer chưa cập nhật được chữ. Bấm Thử lại hoặc chọn Thẻ tùy chỉnh." : "Viewer chưa đồng bộ. Bấm Thử lại để cập nhật.";
      updateUIState(activeLabels.size, message, targetObjects.length);
      document.getElementById("label-retry").hidden = false;
    }).finally(() => {
      rendering = false;
      if (renderAgain) {
        renderAgain = false;
        scheduleLabelRender(0);
      }
    });
  }, delay);
}

async function readTargetObjects() {
  if (!viewerRef) return [];
  if (labelScope === "selected") return getSelectedObjects();
  if (labelScope === "filtered") return getFilteredObjects();
  if (labelScope === "visible") {
    const visible = new Set();
    for (const model of await viewerRef.getObjects(undefined, { visible: true }) || []) {
      for (const obj of model.objects || []) {
        visible.add(model.modelId + ":" + (typeof obj === "number" ? obj : obj.id));
      }
    }
    return getAllObjects().filter((obj) => visible.has(objectKey(obj)));
  }
  return getAllObjects();
}

function sortedTargets(objects) {
  return objects.map((obj) => ({ obj, key: objectKey(obj), category: classifyObjectCategory(obj) }))
    .filter(({ category }) => labelCategory === "all" || labelCategory === category ||
      (labelCategory === "structural" && ["beam", "column", "member"].includes(category)))
    .sort((a, b) => (CATEGORY_PRIORITY[a.category] - CATEGORY_PRIORITY[b.category]) ||
      a.obj.modelId.localeCompare(b.obj.modelId) || a.obj.id - b.obj.id);
}

function getAnchor(entry) {
  const geometry = geometryCache.get(entry.key);
  if (!geometry || geometry.status !== "positioned") return null;
  const scale = labelConfig.unitScale === "mm" ? 0.001 : 1;
  let point = geometry.point;
  if (geometry.box) {
    const { min, max } = geometry.box;
    point = { x: (min.x + max.x) / 2, y: (min.y + max.y) / 2,
      z: labelConfig.anchorPos === "centroid" ? (min.z + max.z) / 2 : max.z };
  }
  return { x: point.x * scale, y: point.y * scale, z: point.z * scale };
}

function priorityEntries() {
  const priority = new Map();
  const focusKey = focusedObject && objectKey(focusedObject);
  const selected = getSelectedIds();
  if (focusKey && targetIndex.has(focusKey)) priority.set(focusKey, targetObjects[targetIndex.get(focusKey)]);
  for (const key of selected) {
    if (targetIndex.has(key)) priority.set(key, targetObjects[targetIndex.get(key)]);
    if (priority.size >= 48) break;
  }
  return priority;
}

function forgetIcon(entry) {
  activeLabels.delete(entry.key);
  if (entry.icon) activeByIconId.delete(entry.icon.id);
}

async function removeIcons(entries, stillCurrent) {
  if (!stillCurrent() || !entries.length) return;
  const markups = entries.filter(entry => entry.markupId !== undefined);
  if (markups.length) {
    await nativeLayer.remove(markups.map(entry => entry.markupId));
    for (const entry of markups) {
      if (entry.icon) uncertainIcons.set(entry.icon.id, entry.icon);
      forgetIcon(entry);
    }
    await removeUncertainIcons();
  }
  const icons = entries.filter(entry => entry.markupId === undefined && entry.icon);
  for (let start = 0; start < icons.length && stillCurrent(); start += 96) {
    const batch = icons.slice(start, start + 96);
    await viewerRef.removeIcon(batch.map(entry => entry.icon));
    batch.forEach(forgetIcon);
    await yieldFrame();
  }
}

async function makeIcon(entry, revision) {
  const { category, badge } = entry;
  const imageKey = JSON.stringify([labelConfig.theme === "category" ? category : "", badge.lines, badge.detail]);
  let path = badgeCache.get(imageKey);
  if (!path) {
    spriteCanvas ||= document.createElement("canvas");
    drawBadge(spriteCanvas, badge, labelConfig, CATEGORY_COLORS[category]);
    const canvas = spriteCanvas;
    // toBlob takes a snapshot before returning, so the canvas is reusable while
    // the browser encodes the PNG. A data URL can cross the Viewer iframe origin.
    path = typeof canvas.toBlob === "function" ? new Promise((resolve, reject) => {
      canvas.toBlob(blob => {
        if (!blob) { reject(new Error("Không thể tạo ảnh nhãn")); return; }
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
      }, "image/png");
    }) : canvas.toDataURL("image/png");
    if (badgeCache.size >= 384) badgeCache.delete(badgeCache.keys().next().value);
    badgeCache.set(imageKey, path);
  }
  let iconPath;
  try { iconPath = await path; } catch (error) {
    if (badgeCache.get(imageKey) === path) badgeCache.delete(imageKey);
    throw error;
  }
  const icon = { id: nextIconId++, iconPath, size: badge.side, position: entry.position };
  return { key: entry.key, obj: entry.obj, icon, revision };
}

async function addNativeBatch(batch, revision, stillCurrent) {
  const plates = new Map();
  if (hasBackdrop()) {
    for (const entry of batch) {
      const icon = { id: nextIconId++, position: entry.labelPosition, size: Math.ceil(entry.badge.side * 392 / 192),
        iconPath: plateImage(entry.badge.aspect, plateColor(nativeColor(entry.category)), entry.plateSide) };
      plates.set(entry.key, { icon, entry });
      uncertainIcons.set(icon.id, icon);
    }
  }
  try {
    if (plates.size) await viewerRef.addIcon([...plates.values()].map(plate => plate.icon));
    if (!stillCurrent()) return;
    const added = await nativeLayer.add(batch, revision, nativeColor, stillCurrent);
    for (const item of added) {
      const pair = plates.get(item.key);
      if (pair) {
        uncertainIcons.delete(pair.icon.id);
        item.icon = { ...pair.icon, iconPath: "" };
        item.anchor = pair.entry.anchor;
        item.plateSide = pair.entry.plateSide;
        item.aspect = pair.entry.badge.aspect;
        item.tone = plateColor(nativeColor(pair.entry.category));
        activeByIconId.set(pair.icon.id, item);
      }
      activeLabels.set(item.key, item);
    }
    for (const item of batch) if (!activeLabels.has(item.key)) renderFailures.add(item.key);
  } finally {
    // Includes rejected, partially acknowledged, and superseded paired writes.
    try { await nativeLayer.reconcilePending(); } finally { await removeUncertainIcons(); }
  }
}

async function addIcons(entries, revision, stillCurrent) {
  if (useNative()) {
    const fresh = entries.filter(({ key }) => !activeLabels.has(key) && !renderFailures.has(key));
    for (let start = 0; start < fresh.length && stillCurrent() && !loadingPaused; start += 48) {
      const batch = fresh.slice(start, start + 48);
      await addNativeBatch(batch, revision, stillCurrent);
      await yieldFrame();
    }
    return;
  }
  async function send(batch) {
    if (!batch.length || !stillCurrent()) return;
    try {
      await viewerRef.addIcon(batch.map(({ icon }) => icon));
      for (const entry of batch) {
        // Viewer removal identifies the icon by ID. The image stays in the bounded sprite cache.
        entry.icon = { ...entry.icon, iconPath: "" };
        activeLabels.set(entry.key, entry);
        activeByIconId.set(entry.icon.id, entry);
      }
    } catch {
      // Some hosts apply a prefix of the batch before rejecting it.
      try {
        await viewerRef.removeIcon(batch.map(({ icon }) => icon));
      } catch {
        for (const entry of batch) uncertainIcons.set(entry.icon.id, entry.icon);
        for (const entry of batch) renderFailures.add(entry.key);
        return;
      }
      if (batch.length === 1) {
        renderFailures.add(batch[0].key);
        return;
      }
      const middle = Math.ceil(batch.length / 2);
      await send(batch.slice(0, middle));
      await send(batch.slice(middle));
    }
  }

  for (let start = 0; start < entries.length && stillCurrent() && !loadingPaused; start += 16) {
    const batch = await Promise.all(entries.slice(start, start + 16)
      .filter(({ key }) => !activeLabels.has(key) && !renderFailures.has(key))
      .map((entry) => makeIcon(entry, revision)));
    await send(batch);
    await yieldFrame();
  }
}

function nextEntries() {
  const batch = [];
  for (const entry of priorityEntries().values()) {
    if (!resolved.has(entry.key) && batch.length < 16) batch.push(entry);
  }
  const included = new Set(batch.map(({ key }) => key));
  const limit = labelDisplayMode === "all" ? 80 : 140;
  while (warmIndex < targetObjects.length && batch.length < limit) {
    const entry = targetObjects[warmIndex++];
    if (!resolved.has(entry.key) && !included.has(entry.key)) batch.push(entry);
  }
  return batch;
}

async function resolveEntries(batch, stillCurrent) {
  const missing = batch.filter(({ key }) => !geometryCache.has(key));
  if (missing.length) {
    const data = await resolveLabelGeometry(viewerRef, missing, stillCurrent);
    if (!stillCurrent()) return [];
    for (const [key, item] of data) geometryCache.set(key, item);
  }
  const toDraw = [];
  for (const entry of batch) {
    resolved.add(entry.key);
    const anchor = getAnchor(entry);
    if (!anchor) {
      if (geometryCache.get(entry.key)?.status === "unavailable") counts.unavailable++;
      else counts.noPosition++;
      continue;
    }
    const content = getFormattedLabelText(entry.obj, currentLabelField);
    if (!content.text) {
      counts.noField++;
      continue;
    }
    const category = CATEGORY_LABELS_VI[entry.category];
    const badge = useNative() ? nativeTextBounds(nativeCaption(content, category, labelConfig), wrapWidth()) : measureBadge(content, category, labelConfig);
    const position = { ...anchor, z: anchor.z + labelConfig.zOffset };
    const box = geometryCache.get(entry.key)?.box;
    const span = box ? Math.max(box.max.x - box.min.x, box.max.y - box.min.y, box.max.z - box.min.z) : 0;
    const leaderScale = Math.max(0.08, Math.min(2, span * (labelConfig.unitScale === "mm" ? 0.001 : 1) * 0.12));
    const placed = { ...entry, anchor, position, leaderScale, caption: badge.caption, badge };
    if (labelDisplayMode === "adaptive") positioned.set(entry.key, placed);
    toDraw.push(placed);
  }
  return toDraw;
}

function viewportEstimate() {
  const screenWidth = window.screen?.availWidth || window.innerWidth + 600;
  const screenHeight = window.screen?.availHeight || 720;
  return {
    width: Math.min(1440, Math.max(360, screenWidth - window.innerWidth - 20)),
    height: Math.min(900, Math.max(320, screenHeight - 130)),
  };
}

function wrapWidth() {
  if (labelDisplayMode === "all") return 275;
  return Math.max(96, Math.min(275, Math.floor((viewportEstimate().width / 2 - 56) / 16) * 16));
}

async function alignVisiblePlates(project, width, height) {
  if (!project || !hasBackdrop() || !useNative()) return false;
  if (plateCamera !== camera) {
    plateCamera = camera;
    plateTurns = [];
    for (const item of activeLabels.values()) {
      if (!item.anchor || !item.icon) continue;
      const tip = project(item.anchor), label = project(item.labelPosition);
      if (!tip || !label || label.x < -item.icon.size || label.x > width + item.icon.size ||
          label.y < -item.icon.size || label.y > height + item.icon.size) continue;
      const side = label.x < tip.x ? "left" : "right";
      if (side !== item.plateSide) plateTurns.push({ item, side });
    }
  }
  const batch = plateTurns.splice(0, 48).filter(({ item }) => activeLabels.get(item.key) === item);
  if (batch.length) {
    for (const { item } of batch) item.plateSide = null;
    await viewerRef.removeIcon(batch.map(({ item }) => item.icon));
    await viewerRef.addIcon(batch.map(({ item, side }) => ({ ...item.icon, iconPath: plateImage(item.aspect, item.tone, side) })));
    for (const { item, side } of batch) item.plateSide = side;
  }
  return plateTurns.length > 0;
}

async function reconcileLabels() {
  if (renderError) return;
  const epoch = labelEpoch;
  const stillCurrent = () => epoch === labelEpoch;
  if (!labelsEnabled) {
    await clearOwnedIcons(stillCurrent);
    if (!stillCurrent()) return;
    updateUIState(0);
  }

  if (scopeDirty && (labelsEnabled || document.getElementById("tab-labels").classList.contains("active"))) {
    const objects = await readTargetObjects();
    if (!stillCurrent()) return;
    targetObjects = sortedTargets(objects);
    targetIndex = new Map(targetObjects.map((entry, index) => [entry.key, index]));
    scopeDirty = false;
    renderPreviewList();
    updateLivePreview();
  }
  if (!labelsEnabled || refreshTimer) return;
  if (loadingPaused) {
    updateUIState(activeLabels.size, "Đã tạm dừng gắn nhãn.", targetObjects.length);
    return;
  }

  if (targetsDirty) {
    warmIndex = 0;
    resolved.clear();
    positioned.clear();
    pendingIcons.clear();
    renderFailures.clear();
    counts = { noPosition: 0, noField: 0, unavailable: 0 };
    targetsDirty = false;
    await clearUncertainIcons();
    if (!stillCurrent()) return;
    await removeIcons([...activeLabels.values()].filter(entry => !targetIndex.has(entry.key)), stillCurrent);
    if (!stillCurrent()) return;
  }

  const revision = getIconStyle();
  const all = labelDisplayMode === "all";
  if (resolved.size < targetObjects.length) {
    const entries = nextEntries();
    const newlyPositioned = await resolveEntries(entries, stillCurrent);
    if (!stillCurrent()) return;
    if (all) {
      // Replace each processed batch in place so editing a style does not
      // first wipe the labels for the rest of a large model.
      const stale = entries.map(({ key }) => activeLabels.get(key)).filter(entry => entry && entry.revision !== revision);
      await removeIcons(stale, stillCurrent);
      if (!stillCurrent()) return;
      for (const entry of newlyPositioned) {
        if (!activeLabels.has(entry.key)) pendingIcons.set(entry.key, entry);
      }
    }
  }
  if (!stillCurrent()) return;

  let missingProjection = false;
  if (!camera && !cameraRequested && (!all || useNative()) && typeof viewerRef.getCamera === "function") {
    cameraRequested = true;
    try { camera = await viewerRef.getCamera(); } catch {}
    if (!stillCurrent()) return;
  }
  const { width, height } = viewportEstimate();
  const project = makeProjector(camera, width, height);
  if (all) {
    if (pendingIcons.size) {
      const batch = [...pendingIcons.values()].slice(0, 80);
      if (useNative()) for (const entry of batch) {
        entry.labelPosition = defaultCallout(entry, project);
        const tip = project?.(entry.anchor), label = project?.(entry.labelPosition);
        entry.plateSide = tip && label && label.x < tip.x ? "left" : "right";
      }
      await addIcons(batch, revision, stillCurrent);
      if (!stillCurrent()) return;
      for (const { key } of batch) {
        if (activeLabels.has(key) || renderFailures.has(key)) pendingIcons.delete(key);
      }
    }
  } else {
    missingProjection = !project;
    const priority = priorityEntries();
    function* candidates() {
      for (const key of priority.keys()) if (positioned.has(key)) yield positioned.get(key);
      for (const key of activeLabels.keys()) {
        if (!priority.has(key) && positioned.has(key)) yield positioned.get(key);
      }
      for (const entry of positioned.values()) {
        if (!priority.has(entry.key) && !activeLabels.has(entry.key)) yield entry;
      }
    }
    const bounds = { width, height, limit: project ? labelLimit : Math.min(labelLimit, 16) };
    const layout = useNative() ? placeCallouts(candidates(), project, bounds, activeLabels) : placeLabels(candidates(), project, bounds);
    const desired = new Map(layout.map(entry => [entry.key, entry]));
    await removeIcons([...activeLabels.values()].filter(entry => !desired.has(entry.key) || entry.revision !== revision ||
      (entry.markupId !== undefined && (entry.labelPosition !== desired.get(entry.key)?.labelPosition ||
        (entry.icon && entry.plateSide !== desired.get(entry.key)?.plateSide)))), stillCurrent);
    if (!stillCurrent()) return;
    await addIcons(layout, revision, stillCurrent);
    if (!stillCurrent()) return;
  }

  const warming = resolved.size < targetObjects.length || (all && pendingIcons.size > 0);
  const turning = !warming && all && await alignVisiblePlates(project, width, height);
  if (!stillCurrent()) return;
  const message = !targetObjects.length ? "Không có đối tượng trong phạm vi này."
    : warming ? "Đang xử lý vị trí và gắn nhãn…"
    : missingProjection && positioned.size ? "Chưa đủ dữ liệu camera. Đang hiện một tập nhãn ưu tiên."
    : all ? "Đã xử lý toàn bộ phạm vi nhãn."
    : "Đang hiện nhãn theo góc nhìn.";
  updateUIState(activeLabels.size, message, targetObjects.length);
  document.getElementById("label-pause").hidden = !warming && !loadingPaused;
  showProgressBar(warming, targetObjects.length ? resolved.size / targetObjects.length * 100 : 0);
  if (warming || turning) scheduleLabelRender(useNative() ? 0 : all ? 10 : 80);
}

const yieldFrame = () => new Promise((resolve) => setTimeout(resolve, 0));

function getIconStyle() {
  return JSON.stringify([styleRevision, geometryVersion, useNative() ? wrapWidth() : 0]);
}

async function clearUncertainIcons() {
  await nativeLayer?.reconcilePending();
  await removeUncertainIcons();
}

async function removeUncertainIcons() {
  const icons = [...uncertainIcons.values()];
  for (let start = 0; start < icons.length; start += 96) {
    const chunk = icons.slice(start, start + 96);
    await viewerRef.removeIcon(chunk);
    for (const { id } of chunk) uncertainIcons.delete(id);
    await yieldFrame();
  }
}

async function clearOwnedIcons(stillCurrent) {
  await clearUncertainIcons();
  if (stillCurrent()) await removeIcons([...activeLabels.values()], stillCurrent);
}

function showProgressBar(show, percent = 0) {
  const container = document.getElementById("label-progress-container");
  const fill = document.getElementById("label-progress-fill");
  if (!container || !fill) return;

  if (show) {
    const value = Math.min(100, Math.max(0, percent));
    container.style.display = "block";
    container.setAttribute("aria-valuenow", String(Math.round(value)));
    fill.style.width = `${value}%`;
  } else {
    container.style.display = "none";
    fill.style.width = "0%";
  }
}

function syncPower() {
  const button = document.getElementById("btn-toggle-labels");
  button.disabled = !viewerRef;
  button.setAttribute("aria-pressed", String(labelsEnabled));
  setCommandText(button, labelsEnabled ? "Tắt nhãn" : "Bật nhãn");
  document.getElementById("btn-refresh-labels").disabled = !labelsEnabled;
  document.getElementById("btn-reset-3d-model").disabled = !viewerRef;
}

function invalidateScope() {
  document.getElementById("label-pick-panel").hidden = true;
  scopeDirty = true;
  targetsDirty = true;
  labelEpoch++;
  if (labelsEnabled || rendering || activeLabels.size || document.getElementById("tab-labels").classList.contains("active")) scheduleLabelRender(0);
}

export function clearLabels() {
  plateTurns = [];
  plateCamera = null;
  document.getElementById("label-pick-panel").hidden = true;
  labelsEnabled = false;
  renderError = false;
  loadingPaused = false;
  labelEpoch++;
  clearTimeout(refreshTimer);
  refreshTimer = null;
  resolved.clear();
  positioned.clear();
  pendingIcons.clear();
  renderFailures.clear();
  badgeCache.clear();
  syncPower();
  showProgressBar(false);
  updateUIState(0, activeLabels.size || rendering ? "Đang gỡ nhãn…" : null);
  scheduleLabelRender(0);
}

export async function resetModelView() {
  if (!viewerRef) return;
  try {
    await viewerRef.setCamera("reset");
  } catch (error) {
    console.warn("[LabelManager] Could not reset view", error);
  }
}

export function applyLabels() {
  if (!viewerRef) return;
  cameraRequested = false;
  labelsEnabled = true;
  loadingPaused = false;
  document.getElementById("label-pause").textContent = "Tạm dừng";
  document.getElementById("label-pause").hidden = true;
  syncPower();
  updateUIState(0, "Đang chuẩn bị nhãn…");
  refreshLabels();
}

function refreshLabels() {
  plateCamera = null;
  plateTurns = [];
  document.getElementById("label-pick-panel").hidden = true;
  clearTimeout(refreshTimer);
  refreshTimer = null;
  if (!labelsEnabled) return;
  renderError = false;
  targetsDirty = true;
  labelEpoch++;
  const { clickToSelect, zoomOnClick, ...appearance } = labelConfig;
  const style = JSON.stringify([currentLabelField, appearance]);
  if (style !== styleRevision) {
    styleRevision = style;
    badgeCache.clear();
  }
  scheduleLabelRender(0);
}

function getFormattedLabelText(obj, field) {
  if (!obj) return { text: null, subText: null, isFallback: false };

  let val = null;
  let sub = null;

  switch (field) {
    case "smartName": {
      val = obj.name || obj.smartName || obj.ifcBeamType || obj.ifcMemberType || obj.ifcColumnType || obj.ifcPlateType || obj.ifcFastenerType || obj.ifcType || obj.profile || obj.fullName || obj.name;
      sub = [...new Set([obj.assemblyPos, obj.revitFamily, obj.profile, obj.material, obj.ifcClass])].filter((value) => value && value !== val).slice(0, 2).join(" · ");
      break;
    }
    case "ifcBeamType": {
      val = obj.ifcBeamType || (obj.ifcClass && obj.ifcClass.toLowerCase().includes("beam") ? obj.ifcType || obj.profile : null);
      sub = obj.material || obj.name || "";
      break;
    }
    case "ifcMemberType": {
      val = obj.ifcMemberType || (obj.ifcClass && obj.ifcClass.toLowerCase().includes("member") ? obj.ifcType || obj.profile : null);
      sub = obj.material || obj.name || "";
      break;
    }
    case "ifcColumnType": {
      val = obj.ifcColumnType || (obj.ifcClass && obj.ifcClass.toLowerCase().includes("column") ? obj.ifcType || obj.profile : null);
      sub = obj.material || obj.name || "";
      break;
    }
    case "ifcPlateType": {
      val = obj.ifcPlateType || (obj.ifcClass && obj.ifcClass.toLowerCase().includes("plate") ? obj.ifcType || obj.profile : null);
      sub = obj.material || obj.name || "";
      break;
    }
    case "productName": {
      val = obj.productName || obj.name;
      sub = obj.ifcType || obj.profile || obj.material || "";
      break;
    }
    case "productObjectType": {
      val = obj.productObjectType || obj.type || obj.ifcClass;
      sub = obj.name || obj.ifcType || "";
      break;
    }
    case "ifcType": {
      val = obj.ifcType || obj.ifcBeamType || obj.ifcMemberType || obj.ifcColumnType || obj.ifcPlateType || obj.typeName || obj.profile;
      sub = obj.material || obj.name || "";
      break;
    }
    case "profile": {
      val = obj.profile || obj.ifcType || obj.ifcBeamType || obj.ifcMemberType;
      sub = obj.material || obj.name || "";
      break;
    }
    case "name": {
      val = obj.name || obj.productName;
      sub = obj.ifcType || obj.profile || obj.material || "";
      break;
    }
    case "material": {
      val = obj.material;
      sub = obj.ifcType || obj.name || obj.profile || "";
      break;
    }
    case "modelName": {
      val = obj.modelName || obj.fileName;
      sub = obj.name || obj.ifcType || "";
      break;
    }
    case "weight": {
      const w = obj.weight || obj.netWeight || obj.grossWeight || 0;
      if (w > 0) {
        val = w >= 1000 ? `${(w / 1000).toFixed(2)} tấn` : `${w.toFixed(1)} kg`;
      }
      sub = obj.name || obj.ifcType || "";
      break;
    }
    case "volume": {
      const v = obj.volume || obj.netVolume || obj.grossVolume || 0;
      if (v > 0) val = `${v.toFixed(3)} m³`;
      sub = obj.name || obj.ifcType || "";
      break;
    }
    case "area": {
      const a = obj.area || obj.grossArea || obj.netArea || 0;
      if (a > 0) val = `${a.toFixed(2)} m²`;
      sub = obj.name || obj.ifcType || "";
      break;
    }
    case "length": {
      const l = obj.length || 0;
      if (l > 0) val = `${Math.round(l * 1000)} mm`;
      sub = obj.name || obj.ifcType || "";
      break;
    }
    case "assemblyName": {
      const v = obj.assemblyName;
      if (v && v !== "(Không xác định)") val = String(v);
      sub = obj.assemblyPos || obj.name || "";
      break;
    }
    case "assemblyPos": {
      const v = obj.assemblyPos;
      if (v && v !== "(Không xác định)") val = String(v);
      sub = obj.assemblyName || obj.name || "";
      break;
    }
    case "assemblyPosCode": {
      const v = obj.assemblyPosCode;
      if (v && v !== "(Không xác định)") val = String(v);
      sub = obj.assemblyName || obj.name || "";
      break;
    }
    default: {
      const v = readField(obj, field).join(" · ");
      if (v !== undefined && v !== null && v !== "" && v !== "(Không xác định)") {
        val = String(v);
      }
      sub = obj.name || obj.ifcType || "";
      break;
    }
  }

  // Nếu có giá trị thực
  if (val && String(val).trim() && val !== "(Không xác định)") {
    return {
      text: String(val).trim(),
      subText: sub && String(sub).trim() && sub !== "(Không xác định)" ? String(sub).trim() : null,
      isFallback: false,
    };
  }

  // Cơ chế Fallback: Nếu trường trống và bật fallbackToName
  if (labelConfig.fallbackToName) {
    const fallbackVal =
      obj.smartName ||
      obj.ifcBeamType ||
      obj.ifcMemberType ||
      obj.ifcColumnType ||
      obj.ifcPlateType ||
      obj.ifcType ||
      obj.name ||
      obj.productName ||
      obj.profile ||
      obj.assemblyPos ||
      (obj.ifcClass ? `${obj.ifcClass} #${obj.id}` : `Object #${obj.id}`);
    const fallbackSub = obj.material || obj.profile || obj.ifcClass || "";
    return {
      text: String(fallbackVal).trim(),
      subText: fallbackSub && String(fallbackSub).trim() ? String(fallbackSub).trim() : null,
      isFallback: true,
    };
  }

  return { text: null, subText: null, isFallback: false };
}

const sampleObject = {
  id: 12, name: "Dầm biên B-12", ifcClass: "IfcBeam", profile: "HEA 300", material: "S355",
  assemblyPos: "B-12", length: 6.2, weight: 547, area: 10.8, volume: 0.07,
};

function useNative() {
  return labelConfig.renderer === "native" && (!viewerRef || Boolean(nativeLayer));
}

function hasBackdrop() {
  return labelConfig.backdrop && (!viewerRef || (typeof viewerRef.addIcon === "function" && typeof viewerRef.removeIcon === "function"));
}

function nativeColor(category) {
  if (labelConfig.theme === "category") return CATEGORY_COLORS[category];
  if (labelConfig.theme === "custom") return labelConfig.bgColor;
  return labelConfig.theme === "light" ? "#ffffff" : "#15283b";
}

function updateLivePreview() {
  const canvas = document.getElementById("label-sample");
  const selected = focusedObject && targetIndex.has(objectKey(focusedObject)) ? focusedObject : null;
  const obj = selected || targetObjects[0]?.obj || sampleObject;
  const content = getFormattedLabelText(obj, currentLabelField);
  const category = classifyObjectCategory(obj);
  document.getElementById("label-sample-source").textContent = obj === sampleObject ? "Cấu kiện mẫu" : obj.modelName || obj.name;
  const native = useNative();
  const sample = document.getElementById("label-native-sample");
  sample.hidden = !native || !content.text;
  canvas.hidden = native || !content.text;
  document.getElementById("label-sample-empty").hidden = Boolean(content.text);
  if (!content.text) return;
  if (native) {
    sample.textContent = nativeTextBounds(nativeCaption(content, CATEGORY_LABELS_VI[category], labelConfig), wrapWidth()).caption;
    const color = nativeColor(category);
    sample.style.color = color;
    sample.style.background = hasBackdrop() ? plateColor(color) + "4d" : "transparent";
    sample.setAttribute("data-plate", String(hasBackdrop()));
    return;
  }
  const badge = measureBadge(content, CATEGORY_LABELS_VI[category], labelConfig);
  canvas.setAttribute("aria-label", [content.text, badge.detail].filter(Boolean).join(" · "));
  drawBadge(canvas, badge, labelConfig, CATEGORY_COLORS[category], true);
}

function syncStyleControls() {
  for (const input of document.querySelectorAll("[data-style]")) {
    const value = labelConfig[input.dataset.style];
    if (input.type === "checkbox") input.checked = value;
    else input.value = String(value);
  }
  const native = useNative();
  const renderer = document.getElementById("cfg-renderer");
  renderer.value = native ? "native" : "badge";
  const option = renderer.querySelector('option[value="native"]');
  if (option) option.disabled = Boolean(viewerRef && !nativeLayer);
  const theme = document.getElementById("cfg-theme");
  if (theme.options) {
    theme.options[0].textContent = native ? "Chữ tối" : "Nền tối";
    theme.options[1].textContent = native ? "Chữ sáng" : "Nền sáng";
  }
  document.getElementById("label-custom-color-title").textContent = native ? "Màu chữ" : "Màu nền";
  for (const key of ["fontSize", "shape"]) {
    const field = document.getElementById("cfg-" + key).closest?.("label");
    if (field) field.hidden = native;
  }
  const plateControl = document.getElementById("cfg-backdrop");
  document.getElementById("label-backdrop-control").hidden = !native;
  plateControl.disabled = Boolean(viewerRef && (typeof viewerRef.addIcon !== "function" || typeof viewerRef.removeIcon !== "function"));
  const clickControl = document.getElementById("cfg-clickToSelect").closest?.("label");
  if (clickControl) clickControl.hidden = native && !hasBackdrop();
  const note = document.getElementById("label-render-note");
  note.hidden = !native;
  note.textContent = "Bấm tên trên mô hình để tô sáng đường dẫn. Bấm tên trong danh sách để chọn cấu kiện.";
  document.getElementById("label-preview-title").textContent = native ? "Nội dung nhãn" : "Xem trước";
  document.getElementById("label-color-control").hidden = labelConfig.theme !== "custom";
  document.getElementById("label-density-control").hidden = labelDisplayMode !== "adaptive";
}

function styleChanged(render = true) {
  try { window.localStorage.setItem(STYLE_KEY, JSON.stringify(labelConfig)); } catch {}
  syncStyleControls();
  updateLivePreview();
  if (render && labelsEnabled) {
    // Stop any old batch before the delayed redraw. The latest edit wins.
    labelEpoch++;
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(refreshLabels, 150);
  }
}

export function initLabelPanel() {
  if (panelReady) return;
  panelReady = true;
  try { labelConfig = readStyle(JSON.parse(window.localStorage.getItem(STYLE_KEY))); } catch {}
  const by = (id) => document.getElementById(id);
  by("btn-toggle-labels").addEventListener("click", () => labelsEnabled ? clearLabels() : applyLabels());
  by("label-pause").addEventListener("click", () => {
    if (!labelsEnabled) return;
    loadingPaused = !loadingPaused;
    by("label-pause").textContent = loadingPaused ? "Tiếp tục" : "Tạm dừng";
    scheduleLabelRender(0);
  });
  by("btn-refresh-labels").addEventListener("click", () => {
    cameraRequested = false;
    geometryCache.clear();
    geometryVersion++;
    refreshLabels();
  });
  by("label-retry").addEventListener("click", () => {
    renderError = false;
    if (labelsEnabled) refreshLabels();
    else scheduleLabelRender(0);
  });
  by("btn-reset-3d-model").addEventListener("click", resetModelView);
  function showSettings(open) {
    by("label-settings-pane").hidden = !open;
    by("label-list-pane").hidden = open;
    by("label-settings-button").setAttribute("aria-pressed", String(open));
    by("label-list-button").setAttribute("aria-pressed", String(!open));
  }
  by("label-settings-button").addEventListener("click", () => showSettings(true));
  by("label-list-button").addEventListener("click", () => showSettings(false));
  for (const input of document.querySelectorAll("[data-style]")) {
    input.addEventListener(input.type === "color" ? "input" : "change", () => {
      const key = input.dataset.style;
      labelConfig[key] = input.type === "checkbox" ? input.checked :
        typeof DEFAULT_STYLE[key] === "number" ? Number(input.value) : input.value;
      styleChanged(key !== "clickToSelect" && key !== "zoomOnClick");
    });
  }
  by("label-field-select").addEventListener("change", (event) => {
    currentLabelField = event.target.value;
    updateLivePreview();
    renderPreviewList();
    refreshLabels();
  });
  by("label-scope-select").addEventListener("change", (event) => {
    labelScope = event.target.value;
    invalidateScope();
  });
  by("label-category-select").addEventListener("change", (event) => {
    labelCategory = event.target.value;
    invalidateScope();
  });
  by("label-display-mode").addEventListener("change", (event) => {
    labelDisplayMode = event.target.value;
    syncStyleControls();
    refreshLabels();
  });
  by("label-limit-select").value = String(labelLimit);
  by("label-limit-select").addEventListener("change", (event) => {
    labelLimit = Number(event.target.value);
    if (labelsEnabled && labelDisplayMode === "adaptive") scheduleLabelRender(0);
  });
  by("btn-reset-label-style").addEventListener("click", () => {
    labelConfig = { ...DEFAULT_STYLE };
    currentLabelField = by("label-field-select").value = "smartName";
    labelDisplayMode = by("label-display-mode").value = "adaptive";
    labelCategory = by("label-category-select").value = "all";
    labelLimit = 32;
    by("label-limit-select").value = String(labelLimit);
    styleChanged(false);
    invalidateScope();
    refreshLabels();
  });
  syncStyleControls();
  syncPower();
  updateLivePreview();
  renderPreviewList();
}

function updateUIState(count = 0, message = null, total = 0) {
  document.getElementById("label-status-text").textContent = message ||
    (labelsEnabled ? count + " nhãn trên 3D" : "Nhãn 3D đang tắt");
  document.getElementById("label-run-summary").hidden = !labelsEnabled;
  document.getElementById("label-retry").hidden = true;
  const format = (value) => value.toLocaleString("vi-VN");
  document.getElementById("label-count-display").textContent =
    format(count) + " nhãn 3D · " + format(resolved.size) + " / " + format(total) + " đã kiểm tra";
  const notes = [];
  if (counts.noPosition) notes.push(format(counts.noPosition) + " chưa có vị trí 3D");
  if (counts.noField) notes.push(format(counts.noField) + " thiếu nội dung nhãn");
  if (counts.unavailable) notes.push(format(counts.unavailable) + " chưa đọc được từ Viewer");
  if (renderFailures.size) notes.push(format(renderFailures.size) + " Viewer chưa gắn được");
  const coverage = document.getElementById("label-coverage-note");
  coverage.textContent = labelsEnabled ? notes.join(" · ") : "";
  coverage.hidden = !coverage.textContent;
  document.getElementById("label-receipt-info").hidden = !labelsEnabled || !renderFailures.size || !nativeLayer?.lastIssue;
  document.getElementById("label-receipt-text").textContent = nativeLayer?.lastIssue || "";
}

function matchingPreviewObjects() {
  if (!previewQuery) return targetObjects;
  const terms = previewQuery.split(/\s+/);
  return targetObjects.filter(({ obj }) => {
    const text = normalizeSearchText([obj.name, obj.modelName, obj.ifcClass, obj.assemblyPos, obj.partPos, obj.id].join(" "));
    return terms.every((term) => text.includes(term));
  });
}

function updatePreviewFocus(scroll = false) {
  const list = document.getElementById("label-preview-list");
  const previous = list.querySelector(".active-selected");
  const index = focusedObject && targetIndex.get(objectKey(focusedObject));
  const next = Number.isInteger(index) ? list.querySelector('[data-label-index="' + index + '"]') : null;
  if (previous && previous !== next) {
    previous.classList.remove("active-selected");
    previous.setAttribute("aria-pressed", "false");
  }
  if (next) {
    next.classList.add("active-selected");
    next.setAttribute("aria-pressed", "true");
    if (scroll && document.getElementById("tab-labels").classList.contains("active")) {
      next.scrollIntoView({ block: "nearest" });
    }
  }
}

function renderPreviewList() {
  const list = document.getElementById("label-preview-list");
  const matches = matchingPreviewObjects();
  const focusedKey = focusedObject && objectKey(focusedObject);
  document.getElementById("label-preview-count").textContent = matches.length.toLocaleString("vi-VN");
  list.innerHTML = renderScrollBlocks(matches, ({ obj, key }) => {
    const title = obj.name || obj.smartName || "Cấu kiện #" + obj.id;
    const { text } = getFormattedLabelText(obj, currentLabelField);
    const detail = text && text !== title ? [obj.modelName, text].filter(Boolean).join(" · ") : "";
    const active = key === focusedKey;
    return '<button type="button" class="label-preview-item component-button' + (active ? ' active-selected' : '') +
      '" data-label-index="' + targetIndex.get(key) + '" data-inspect-anchor="' + escapeHtml(key) + '" aria-pressed="' + active + '">' +
      renderComponentLabel(obj, title, { detail }) + '</button>';
  });
  if (!matches.length) {
    const message = previewQuery ? "Không tìm thấy cấu kiện khớp." : "Chưa có cấu kiện trong phạm vi này.";
    list.innerHTML = '<p class="label-preview-empty">' + message + "</p>";
  }
  window.dispatchEvent(new Event("panel-list-rendered"));
}

function escapeHtml(str) {
  if (!str) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
