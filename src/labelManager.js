// Owns the extension's 3D icons and the corresponding object details panel.

import {
  getAllObjects,
  getSelectedObjects,
  getSelectedIds,
  getFilteredObjects,
  setObjectSelection,
} from "./objectExplorer.js";
import { onEvent } from "./main.js";
import { buildFieldCatalog, FILTER_GROUPS, objectKey, readField } from "./objectCatalog.js";
import { makeProjector, placeLabels } from "./labelLayout.js";
import { resolveLabelGeometry } from "./labelGeometry.js";


let viewerRef = null;
let labelsEnabled = false;
let currentLabelField = "smartName";
let labelScope = "all";
let labelCategory = "all";
let labelLimit = 32;
let labelDisplayMode = "all";
let geometryVersion = 0;
let compactCanvas;
const uncertainIcons = new Map();
const resolved = new Set();
const positioned = new Map();
const pendingIcons = new Map();
const renderFailures = new Set();
let counts = { noPosition: 0, noField: 0, unavailable: 0 };
let labelEpoch = 0;
let styleRevision = "";
let camera = null;
let paused = false;
let targetsDirty = true;
let renderTimer = null;
let rendering = false;
let renderAgain = false;
let previewPage = 0;
let previewQuery = "";
let autoOpened = false;
let warmIndex = 0;
let focusedObject = null;
let targetObjects = [];
let targetIndex = new Map();
let nextIconId = 500000000 + Math.floor(Math.random() * 500000000);
const PREVIEW_PAGE_SIZE = 30;
const geometryCache = new Map();
const badgeCache = new Map();
const activeLabels = new Map();
const activeByIconId = new Map();

// ── Cấu hình tùy biến nhãn (Mặc định) ──
const DEFAULT_LABEL_CONFIG = {
  bgColor: "#2563EB", // Màu nền mặc định
  textColor: "#FFFFFF", // Màu chữ
  borderColor: "#FFFFFF", // Màu viền
  borderWidth: 1.5, // Độ dày viền (px)
  borderRadius: 8, // Bo góc (px)
  fontSize: 16, // Cỡ chữ (px) — Đã tăng lên 16px to rõ ràng, dễ đọc trên 3D
  scale: 1.15, // Độ to nhỏ (tỉ lệ) — Mặc định 1.15x hiển thị to bản, sắc nét
  opacity: 0.95, // Độ mờ nền
  zOffset: 0.0, // Độ cao nhô khỏi bề mặt (m) — 0.0 = chân ghim chạm đúng bề mặt cấu kiện
  unitScale: "auto", // "auto" | "mm" | "m"
  badgeMode: "anchorLeader", // "anchorLeader" | "canvasBadge" | "card2Line" | "centroidBadge" | "pinMarker"
  anchorPos: "topSurface", // "topSurface" | "centroid"
  colorByCategory: true, // Tự động tô màu theo loại cấu kiện
  addCategoryPrefix: true, // Thêm tiền tố loại ([DẦM], [CỘT], [BẢN MÃ])
  clickToSelect: true, // Nhấp nhãn trên 3D để sáng cấu kiện
  hasShadow: true, // Bóng đổ 3D
  showIcon: true, // Hiện biểu tượng icon
  fallbackToName: true, // Tự động dùng Tên nếu trường trống
  zoomOnClick: true, // Zoom camera khi nhấp thẻ trong danh sách
};

// Cấu hình hiện hành
let labelConfig = { ...DEFAULT_LABEL_CONFIG };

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

// ── Biểu tượng Icon đại diện cho từng loại trường ──
const FIELD_ICONS = {
  smartName: "✨",
  ifcType: "🏢",
  ifcBeamType: "🪵",
  ifcMemberType: "🏗️",
  ifcColumnType: "🏛️",
  ifcPlateType: "📐",
  productName: "📦",
  productObjectType: "🏷️",
  profile: "📏",
  name: "🏷️",
  material: "🪨",
  assemblyName: "🏗️",
  assemblyPos: "📍",
  assemblyPosCode: "🔢",
  referenceName: "📎",
  ifcClass: "🧱",
  weight: "⚖️",
  volume: "📦",
  length: "📏",
  type: "📦",
  modelName: "📁",
  revitType: "🔧",
  revitFamily: "🏠",
  level: "🏢",
  description: "📝",
  tag: "🔖",
  group: "📁",
};

// ── Danh sách các trường hiển thị ──
export const LABEL_FIELD_OPTIONS = [
  { value: "smartName", label: "✨ Tên nhận diện thông minh (Smart Recognition - Đề xuất)" },
  { value: "ifcType", label: "🏢 IFC Type / Tiết diện chung (Beam / Member / Column Type)" },
  { value: "ifcBeamType", label: "🪵 Ifc Beam Type (Dầm)" },
  { value: "ifcMemberType", label: "🏗️ Ifc Member Type (Thanh kết cấu)" },
  { value: "ifcColumnType", label: "🏛️ Ifc Column Type (Cột)" },
  { value: "ifcPlateType", label: "📐 Ifc Plate Type (Bản mã)" },
  { value: "productName", label: "📦 Product Name (Tên cấu kiện từ file IFC)" },
  { value: "productObjectType", label: "🏷️ Product Object Type" },
  { value: "profile", label: "📏 Profile / Tiết diện (HSS, W, IPE...)" },
  { value: "name", label: "🏷️ Tên Object" },
  { value: "material", label: "🪨 Vật liệu (STEEL, Concrete...)" },
  { value: "assemblyName", label: "🏗️ Assembly Name / Mark" },
  { value: "assemblyPos", label: "📍 Assembly Pos / Part Pos" },
  { value: "assemblyPosCode", label: "🔢 Position Code" },
  { value: "referenceName", label: "📎 Reference Name" },
  { value: "ifcClass", label: "🧱 IFC Class" },
  { value: "weight", label: "⚖️ Khối lượng (kg / tấn)" },
  { value: "volume", label: "📦 Thể tích (m³)" },
  { value: "length", label: "📏 Chiều dài (mm)" },
  { value: "type", label: "📦 Object Type" },
  { value: "modelName", label: "📁 File IFC / Model Name" },
  { value: "revitType", label: "🔧 Revit Type" },
  { value: "revitFamily", label: "🏠 Revit Family" },
  { value: "level", label: "🏢 Tầng / Level" },
  { value: "description", label: "📝 Mô tả" },
  { value: "tag", label: "🔖 Tag" },
];

/**
 * Trích xuất Bounding Box từ đối tượng trả về của TC Workspace API
 * Kiểm tra chặt chẽ isFinite cho tất cả 6 trục (X, Y, Z, min, max) để không bao giờ lọt NaN vào Three.js!
 */
function hexToRgba(hex, alpha = 1.0) {
  let cleanHex = (hex || "#2563EB").replace("#", "");
  if (cleanHex.length === 3) {
    cleanHex = cleanHex.split("").map((c) => c + c).join("");
  }
  const num = parseInt(cleanHex, 16);
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/**
 * Tạo icon Ghim 3D dạng Pin Marker sắc nét trong Square Canvas (512x512 PNG)
 * Điểm chóp nhọn của ghim đặt chính xác tại (cx, cy) để chạm đúng bề mặt 3D!
 */
function createPinMarkerCanvas(color = "#2563EB", textSymbol = "📍", pixels = 512) {
  const squareSize = 512;
  const canvas = document.createElement("canvas");
  canvas.width = squareSize;
  canvas.height = squareSize;
  const ctx = canvas.getContext("2d");

  ctx.clearRect(0, 0, squareSize, squareSize);

  const cx = squareSize / 2; // 256
  const cy = squareSize / 2; // 256 — Điểm ghim chạm đúng tâm 3D!

  const headR = 56;
  const headCy = cy - 88;
  const tipX = cx;
  const tipY = cy;

  // Drop shadow
  if (labelConfig.hasShadow) {
    ctx.save();
    ctx.shadowColor = "rgba(0, 0, 0, 0.75)";
    ctx.shadowBlur = 16;
    ctx.shadowOffsetY = 6;
  }

  // Pin outer path
  ctx.beginPath();
  ctx.arc(cx, headCy, headR, Math.PI * 0.85, Math.PI * 0.15, false);
  ctx.lineTo(tipX, tipY);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();

  if (labelConfig.hasShadow) {
    ctx.restore();
  }

  // White border
  ctx.lineWidth = 6;
  ctx.strokeStyle = "#FFFFFF";
  ctx.stroke();

  // Inner white circle
  ctx.beginPath();
  ctx.arc(cx, headCy, 38, 0, Math.PI * 2);
  ctx.fillStyle = "#FFFFFF";
  ctx.fill();

  // Symbol inside
  ctx.font = `bold 36px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(textSymbol, cx, headCy);

  return {
    dataUrl: encodeSprite(canvas, pixels),
    squareSize,
  };
}

/**
 * Vẽ thẻ nhãn tùy biến lên HTML5 Canvas sắc nét (512x512 PNG)
 * Trả về Data URI PNG Base64 trong Canvas VUÔNG (Square Canvas)
 *
 * ĐẶC BIỆT:
 * Trong Three.js Sprite quad, tâm sprite (0.5, 0.5) nằm tại tọa độ 3D `pointIcon.position`.
 * Bằng cách đặt điểm chân kim Bullseye ◉ tại TÂM CANVAS (cx, cy):
 * -> Chân kim Bullseye ◉ sẽ 100% khóa chặt vào bề mặt cấu kiện, KHÔNG BAO GIỜ BỊ LỆCH
 *    khi xoay hoặc phóng to/thu nhỏ camera 3D!
 * -> Nhãn chữ to, rõ ràng, đậm nét phía trên chân kim dẫn (Leader Stem) giúp người xem
 *    nhận biết từ xa thẻ này đang trỏ thẳng vào cấu kiện nào!
 * -> Tự động co cỡ chữ thông minh (auto-fit) để nội dung luôn nằm gọn bên trong thẻ,
 *    bảo đảm 100% KHÔNG BAO GIỜ BỊ CẮT XÉN CHỮ (anti-clipping)!
 */
function createLabelBadgeCanvas(text, iconSymbol = "🏷️", subText = null, category = "other", pixels = 512) {
  const fontFace = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif';

  // Xác định màu nền hiệu dụng (nếu bật tô màu theo loại)
  let effectiveBgColor = labelConfig.bgColor;
  if (labelConfig.colorByCategory && CATEGORY_COLORS[category]) {
    effectiveBgColor = CATEGORY_COLORS[category];
  }

  // Xử lý tiền tố phân loại ([DẦM], [CỘT], [BẢN MÃ])
  let displayMain = text || "";
  if (labelConfig.addCategoryPrefix && CATEGORY_LABELS_VI[category]) {
    const prefix = `[${CATEGORY_LABELS_VI[category]}]`;
    if (!displayMain.startsWith(prefix) && !displayMain.startsWith("[")) {
      displayMain = `${prefix} ${displayMain}`;
    }
  }

  // Cho phép chuỗi ký tự hiển thị đầy đủ (lên đến 45 ký tự)
  const displayStr = displayMain.length > 45 ? displayMain.slice(0, 42) + "…" : displayMain;
  const displaySubStr = subText && subText.length > 38 ? subText.slice(0, 36) + "…" : subText;

  // Cỡ chữ vẽ trên canvas 512px: Đảm bảo chữ to, rõ ràng và tỷ lệ chuẩn
  // Với fontSize = 16 và scale = 1.15 -> effectiveFontSize = 40px trên canvas 512px
  let effectiveFontSize = Math.round(Math.max(14, labelConfig.fontSize) * 2.2 * Math.max(0.75, labelConfig.scale));

  // Dùng canvas tạm để đo chiều rộng text và tự động co font chữ vừa vặn trong canvas
  const tempCanvas = document.createElement("canvas");
  const tempCtx = tempCanvas.getContext("2d");
  tempCtx.font = `bold ${effectiveFontSize}px ${fontFace}`;

  let contentWidth = Math.ceil(tempCtx.measureText(displayStr).width);

  // Chiều rộng tối đa cho chữ trong canvas 512px (chừa khoảng đệm an toàn)
  const maxContentWidth = 380;
  while (contentWidth > maxContentWidth && effectiveFontSize > 24) {
    effectiveFontSize -= 1;
    tempCtx.font = `bold ${effectiveFontSize}px ${fontFace}`;
    contentWidth = Math.ceil(tempCtx.measureText(displayStr).width);
  }

  const is2Line = Boolean(displaySubStr);
  const subFontSize = Math.round(effectiveFontSize * 0.72);

  if (is2Line) {
    tempCtx.font = `normal ${subFontSize}px ${fontFace}`;
    const subWidth = Math.ceil(tempCtx.measureText(displaySubStr).width);
    contentWidth = Math.max(contentWidth, subWidth);
  }

  const showIcon = labelConfig.showIcon && Boolean(iconSymbol);
  const iconWidth = showIcon ? Math.round(effectiveFontSize * 1.05) : 0;
  const iconSpacing = showIcon ? Math.round(effectiveFontSize * 0.35) : 0;

  const horizPadding = Math.round(24 * Math.max(0.8, labelConfig.scale));
  const vertPadding = Math.round(14 * Math.max(0.8, labelConfig.scale));

  const badgeWidth = Math.min(
    Math.max(contentWidth + iconWidth + iconSpacing + horizPadding * 2, 160),
    470
  );
  const badgeHeight = is2Line
    ? Math.round(effectiveFontSize + subFontSize + vertPadding * 2 + 10)
    : Math.round(effectiveFontSize + vertPadding * 2 + 4);

  const mode = labelConfig.badgeMode;

  // Kích thước Canvas VUÔNG CHUẨN 512 x 512 px (GPU Friendly)
  const squareSize = 512;
  const canvas = document.createElement("canvas");
  canvas.width = squareSize;
  canvas.height = squareSize;
  const ctx = canvas.getContext("2d");

  ctx.clearRect(0, 0, squareSize, squareSize);

  const cx = squareSize / 2; // 256
  const cy = squareSize / 2; // 256 (Điểm neo chuẩn tại tâm 3D!)

  if (mode === "centroidBadge") {
    // ══════════════════════════════════════════════════════════
    // CHẾ ĐỘ 1: BÁM TÂM 3D CẤU KIỆN (CENTROID)
    // ══════════════════════════════════════════════════════════
    const bx = Math.round(cx - badgeWidth / 2);
    const by = Math.round(cy - badgeHeight / 2);
    const r = Math.min(Math.round(labelConfig.borderRadius * 2.5), badgeHeight / 2);

    if (labelConfig.hasShadow) {
      ctx.save();
      ctx.shadowColor = "rgba(0, 0, 0, 0.75)";
      ctx.shadowBlur = 16;
      ctx.shadowOffsetY = 6;
    }

    drawRoundedRect(ctx, bx, by, badgeWidth, badgeHeight, r);
    ctx.fillStyle = hexToRgba(effectiveBgColor, labelConfig.opacity);
    ctx.fill();

    if (labelConfig.hasShadow) ctx.restore();

    if (labelConfig.borderWidth > 0) {
      drawRoundedRect(ctx, bx, by, badgeWidth, badgeHeight, r);
      ctx.strokeStyle = labelConfig.borderColor;
      ctx.lineWidth = labelConfig.borderWidth * 2;
      ctx.stroke();
    }

    renderBadgeText(ctx, bx, by, badgeWidth, badgeHeight, displayStr, displaySubStr, iconSymbol, showIcon, iconWidth, iconSpacing, horizPadding, vertPadding, effectiveFontSize, subFontSize, is2Line, fontFace);

  } else if (mode === "anchorLeader") {
    // ══════════════════════════════════════════════════════════
    // CHẾ ĐỘ 2: CHÂN KIM DẪN BÁM ĐỈNH BỀ MẶT (BIM LEADER STEM)
    // - Điểm Bullseye ◉ nằm tại (cx, cy) chạm đúng bề mặt kim loại!
    // - Cột chân kim dẫn (Leader Stem) vươn lên nối vào thẻ nhãn!
    // ══════════════════════════════════════════════════════════
    const stemHeight = Math.round(36 * Math.max(0.8, labelConfig.scale));
    const by = Math.round(cy - stemHeight - badgeHeight);
    const bx = Math.round(cx - badgeWidth / 2);
    const r = Math.min(Math.round(labelConfig.borderRadius * 2.5), badgeHeight / 2);

    // 1. Điểm neo Bullseye ◉ tại (cx, cy) chạm trực tiếp bề mặt
    const dotOuterR = 13;
    const dotMidR = 9;
    const dotInnerR = 5;

    if (labelConfig.hasShadow) {
      ctx.save();
      ctx.shadowColor = "rgba(0, 0, 0, 0.85)";
      ctx.shadowBlur = 12;
      ctx.shadowOffsetY = 4;
    }

    // Đường kim dẫn (Leader Stem)
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx, by + badgeHeight);
    ctx.lineWidth = 7;
    ctx.strokeStyle = "#FFFFFF";
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx, by + badgeHeight);
    ctx.lineWidth = 4;
    ctx.strokeStyle = effectiveBgColor;
    ctx.stroke();

    // Vòng ngoài Bullseye (Trắng)
    ctx.beginPath();
    ctx.arc(cx, cy, dotOuterR, 0, Math.PI * 2);
    ctx.fillStyle = "#FFFFFF";
    ctx.fill();

    // Vòng giữa (Màu thẻ)
    ctx.beginPath();
    ctx.arc(cx, cy, dotMidR, 0, Math.PI * 2);
    ctx.fillStyle = effectiveBgColor;
    ctx.fill();

    // Điểm tâm trắng
    ctx.beginPath();
    ctx.arc(cx, cy, dotInnerR, 0, Math.PI * 2);
    ctx.fillStyle = "#FFFFFF";
    ctx.fill();

    // 2. Vẽ thân thẻ nhãn phía trên
    drawRoundedRect(ctx, bx, by, badgeWidth, badgeHeight, r);
    ctx.fillStyle = hexToRgba(effectiveBgColor, labelConfig.opacity);
    ctx.fill();

    if (labelConfig.hasShadow) ctx.restore();

    // Viền thẻ
    if (labelConfig.borderWidth > 0) {
      drawRoundedRect(ctx, bx, by, badgeWidth, badgeHeight, r);
      ctx.strokeStyle = labelConfig.borderColor;
      ctx.lineWidth = labelConfig.borderWidth * 2;
      ctx.stroke();
    }

    // Vẽ chữ
    renderBadgeText(ctx, bx, by, badgeWidth, badgeHeight, displayStr, displaySubStr, iconSymbol, showIcon, iconWidth, iconSpacing, horizPadding, vertPadding, effectiveFontSize, subFontSize, is2Line, fontFace);

  } else {
    // ══════════════════════════════════════════════════════════
    // CHẾ ĐỘ 3: THẺ CHỮ CÓ ĐUÔI TAM GIÁC (PILL BADGE / CARD 2-LINE)
    // Đuôi tam giác nhọn chạm chính xác vào (cx, cy)
    // ══════════════════════════════════════════════════════════
    const tailHeight = Math.round(18 * Math.max(0.8, labelConfig.scale));
    const by = Math.round(cy - tailHeight - badgeHeight);
    const bx = Math.round(cx - badgeWidth / 2);
    const r = Math.min(Math.round(labelConfig.borderRadius * 2.5), badgeHeight / 2);
    const tailHalfW = 16;

    if (labelConfig.hasShadow) {
      ctx.save();
      ctx.shadowColor = "rgba(0, 0, 0, 0.75)";
      ctx.shadowBlur = 16;
      ctx.shadowOffsetY = 6;
    }

    ctx.beginPath();
    ctx.moveTo(bx + r, by);
    ctx.lineTo(bx + badgeWidth - r, by);
    ctx.quadraticCurveTo(bx + badgeWidth, by, bx + badgeWidth, by + r);
    ctx.lineTo(bx + badgeWidth, by + badgeHeight - r);
    ctx.quadraticCurveTo(bx + badgeWidth, by + badgeHeight, bx + badgeWidth - r, by + badgeHeight);

    ctx.lineTo(cx + tailHalfW, by + badgeHeight);
    ctx.lineTo(cx, cy);
    ctx.lineTo(cx - tailHalfW, by + badgeHeight);

    ctx.lineTo(bx + r, by + badgeHeight);
    ctx.quadraticCurveTo(bx, by + badgeHeight, bx, by + badgeHeight - r);
    ctx.lineTo(bx, by + r);
    ctx.quadraticCurveTo(bx, by, bx + r, by);
    ctx.closePath();

    ctx.fillStyle = hexToRgba(effectiveBgColor, labelConfig.opacity);
    ctx.fill();

    if (labelConfig.hasShadow) ctx.restore();

    if (labelConfig.borderWidth > 0) {
      ctx.beginPath();
      ctx.moveTo(bx + r, by);
      ctx.lineTo(bx + badgeWidth - r, by);
      ctx.quadraticCurveTo(bx + badgeWidth, by, bx + badgeWidth, by + r);
      ctx.lineTo(bx + badgeWidth, by + badgeHeight - r);
      ctx.quadraticCurveTo(bx + badgeWidth, by + badgeHeight, bx + badgeWidth - r, by + badgeHeight);

      ctx.lineTo(cx + tailHalfW, by + badgeHeight);
      ctx.lineTo(cx, cy);
      ctx.lineTo(cx - tailHalfW, by + badgeHeight);

      ctx.lineTo(bx + r, by + badgeHeight);
      ctx.quadraticCurveTo(bx, by + badgeHeight, bx, by + badgeHeight - r);
      ctx.lineTo(bx, by + r);
      ctx.quadraticCurveTo(bx, by, bx + r, by);
      ctx.closePath();

      ctx.strokeStyle = labelConfig.borderColor;
      ctx.lineWidth = labelConfig.borderWidth * 2;
      ctx.stroke();
    }

    renderBadgeText(ctx, bx, by, badgeWidth, badgeHeight, displayStr, displaySubStr, iconSymbol, showIcon, iconWidth, iconSpacing, horizPadding, vertPadding, effectiveFontSize, subFontSize, is2Line, fontFace);
  }

  return {
    dataUrl: encodeSprite(canvas, pixels),
    squareSize,
  };
}

/**
 * Vẽ hình chữ nhật bo góc
 */
function drawRoundedRect(ctx, x, y, width, height, radius) {
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + width - radius, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + radius);
  ctx.lineTo(x + width, y + height - radius);
  ctx.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
  ctx.lineTo(x + radius, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

/**
 * Vẽ chữ và biểu tượng lên thẻ
 */
function renderBadgeText(ctx, bx, by, badgeWidth, badgeHeight, displayStr, displaySubStr, iconSymbol, showIcon, iconWidth, iconSpacing, horizPadding, vertPadding, effectiveFontSize, subFontSize, is2Line, fontFace) {
  let drawX = bx + horizPadding;

  if (is2Line) {
    const line1Y = by + vertPadding + Math.round(effectiveFontSize * 0.82);
    const line2Y = line1Y + Math.round(subFontSize * 1.25);

    if (showIcon) {
      ctx.font = `${Math.round(effectiveFontSize * 1.05)}px ${fontFace}`;
      ctx.fillText(iconSymbol, drawX, line1Y + Math.round(subFontSize * 0.35));
      drawX += iconWidth + iconSpacing;
    }

    ctx.font = `bold ${effectiveFontSize}px ${fontFace}`;
    ctx.fillStyle = labelConfig.textColor;
    ctx.fillText(displayStr, drawX, line1Y);

    ctx.font = `normal ${subFontSize}px ${fontFace}`;
    ctx.fillStyle = hexToRgba(labelConfig.textColor, 0.88);
    ctx.fillText(displaySubStr, drawX, line2Y);
  } else {
    const baselineY = by + vertPadding + Math.round(effectiveFontSize * 0.82);

    if (showIcon) {
      ctx.font = `${Math.round(effectiveFontSize * 0.95)}px ${fontFace}`;
      ctx.fillText(iconSymbol, drawX, baselineY);
      drawX += iconWidth + iconSpacing;
    }

    ctx.font = `bold ${effectiveFontSize}px ${fontFace}`;
    ctx.fillStyle = labelConfig.textColor;
    ctx.fillText(displayStr, drawX, baselineY);
  }
}

/**
 * Khởi tạo Label Manager
 */

export function initLabelManager(api, viewer) {
  viewerRef = viewer;
  const openTab = () => {
    if (!autoOpened) applyLabels();
  };
  window.addEventListener("tab-changed", (event) => {
    if (event.detail === "labels") openTab();
  });
  document.getElementById("label-preview-search").addEventListener("input", (event) => {
    previewQuery = event.target.value.trim().toLocaleLowerCase("vi");
    previewPage = 0;
    renderPreviewList();
  });
  document.getElementById("label-prev-page").addEventListener("click", () => changePreviewPage(-1));
  document.getElementById("label-next-page").addEventListener("click", () => changePreviewPage(1));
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
      focusedObject = getAllObjects().find((obj) => objectKey(obj) === key) || null;
      renderObjectDetails();
    }
    if (labelsEnabled) applyLabels();
  });
  window.addEventListener("objects-filtered", () => {
    if (labelsEnabled && labelScope === "filtered") applyLabels();
  });
  window.addEventListener("selection-changed", () => {
    if (!labelsEnabled) return;
    const selected = getSelectedIds();
    if (selected.size === 1) {
      focusedObject = getSelectedObjects()[0] || null;
      if (focusedObject) locatePreviewObject(objectKey(focusedObject));
      renderPreviewList();
      renderObjectDetails();
    }
    if (labelScope === "selected") applyLabels();
    else if (labelDisplayMode === "adaptive") scheduleLabelRender();
  });
  window.addEventListener("resize", () => { if (labelsEnabled && labelDisplayMode === "adaptive") scheduleLabelRender(); });
  window.addEventListener("objects-visibility-changed", () => { if (labelsEnabled && labelScope === "visible") applyLabels(); });
  onEvent("viewer.onCameraChanged", (event) => {
    camera = event?.data || event;
    if (labelsEnabled && labelDisplayMode === "adaptive") scheduleLabelRender();
  });
  onEvent("viewer.onModelStateChanged", () => {
    if (labelsEnabled && labelScope === "visible") applyLabels();
  });
  onEvent("viewer.onIconPicked", handleIconPicked);

  bindUIControls();
  bindCustomizationControls();
  updateLivePreview();
  if (document.getElementById("tab-labels").classList.contains("active")) openTab();
}

function handleIconPicked(event) {
  if (!labelConfig.clickToSelect) return;
  const payload = event?.data ?? event;
  const picks = Array.isArray(payload) ? payload : [payload];
  for (const pick of picks) {
    const entry = activeByIconId.get(Number(pick?.id ?? pick));
    if (entry) {
      selectLabelObject(entry.obj, false);
      break;
    }
  }
}

async function selectLabelObject(obj, zoom) {
  const key = objectKey(obj);
  focusedObject = obj;
  locatePreviewObject(key);
  renderPreviewList();
  renderObjectDetails();
  if (labelsEnabled && !paused) scheduleLabelRender(0);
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
    reconcileLabels().catch((error) => {
      console.warn("[LabelManager] Could not update icons", error);
      showStopButton(false);
      showProgressBar(false);
      updateUIState(activeLabels.size, "Viewer chưa cập nhật được nhãn. Bấm Cập nhật để thử lại.", targetObjects.length);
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
  if (!geometry.box) return geometry.point;
  const { min, max } = geometry.box;
  const scale = labelConfig.unitScale === "mm" ? 0.001 : 1;
  const centered = labelConfig.anchorPos === "centroid";
  return {
    x: ((min.x + max.x) / 2) * scale,
    y: ((min.y + max.y) / 2) * scale,
    z: (centered ? (min.z + max.z) / 2 : max.z) * scale + (centered ? 0 : Number(labelConfig.zOffset)),
  };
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
  activeByIconId.delete(entry.icon.id);
}

async function removeIcons(entries, stillCurrent) {
  for (let start = 0; start < entries.length && stillCurrent(); start += 96) {
    const batch = entries.slice(start, start + 96);
    await viewerRef.removeIcon(batch.map(({ icon }) => icon));
    batch.forEach(forgetIcon);
    await yieldFrame();
  }
}

function makeIcon(entry, size, pixels, revision) {
  const { text, subText } = entry.content;
  const symbol = FIELD_ICONS[currentLabelField] || "🏷️";
  const imageKey = JSON.stringify([revision, entry.category, text, subText]);
  let path = badgeCache.get(imageKey);
  if (!path) {
    const color = labelConfig.colorByCategory ? CATEGORY_COLORS[entry.category] : labelConfig.bgColor;
    path = labelConfig.badgeMode === "pinMarker"
      ? createPinMarkerCanvas(color, symbol, pixels).dataUrl
      : createLabelBadgeCanvas(text, symbol, subText, entry.category, pixels).dataUrl;
    if (badgeCache.size >= 384) badgeCache.delete(badgeCache.keys().next().value);
    badgeCache.set(imageKey, path);
  }
  const icon = { id: nextIconId++, iconPath: path, size, position: entry.position };
  return { key: entry.key, obj: entry.obj, icon, revision };
}

async function addIcons(entries, size, pixels, revision, stillCurrent) {
  async function send(batch) {
    if (!batch.length || !stillCurrent() || paused) return;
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

  for (let start = 0; start < entries.length && stillCurrent() && !paused; start += 16) {
    const batch = entries.slice(start, start + 16)
      .filter(({ key }) => !activeLabels.has(key) && !renderFailures.has(key))
      .map((entry) => makeIcon(entry, size, pixels, revision));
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
    const position = getAnchor(entry);
    if (!position) {
      if (geometryCache.get(entry.key)?.status === "unavailable") counts.unavailable++;
      else counts.noPosition++;
      continue;
    }
    const content = getFormattedLabelText(entry.obj, currentLabelField);
    if (!content.text) {
      counts.noField++;
      continue;
    }
    const placed = { ...entry, position, content };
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

async function reconcileLabels() {
  const epoch = labelEpoch;
  const stillCurrent = () => epoch === labelEpoch;
  if (!labelsEnabled) {
    await clearOwnedIcons(stillCurrent);
    if (stillCurrent()) updateUIState(0);
    return;
  }

  if (targetsDirty) {
    const objects = await readTargetObjects();
    if (!stillCurrent()) return;
    targetObjects = sortedTargets(objects);
    targetIndex = new Map(targetObjects.map((entry, index) => [entry.key, index]));
    previewPage = Math.min(previewPage, Math.max(0, Math.ceil(targetObjects.length / PREVIEW_PAGE_SIZE) - 1));
    warmIndex = 0;
    resolved.clear();
    positioned.clear();
    pendingIcons.clear();
    renderFailures.clear();
    counts = { noPosition: 0, noField: 0, unavailable: 0 };
    targetsDirty = false;
    renderPreviewList();
    // Keep existing icons while the replacement session resolves the same keys.
    const revision = getIconStyle();
    if (uncertainIcons.size) await clearUncertainIcons();
    if (!stillCurrent()) return;
    await removeIcons([...activeLabels.values()].filter((entry) =>
      !targetIndex.has(entry.key) || entry.revision !== revision), stillCurrent);
    if (!stillCurrent()) return;
  }

  const revision = getIconStyle();
  const all = labelDisplayMode === "all";
  const pixels = getSpritePixels();
  const size = Math.round((all ? 108 : 146) * labelConfig.scale);
  if (!paused && resolved.size < targetObjects.length) {
    const newlyPositioned = await resolveEntries(nextEntries(), stillCurrent);
    if (!stillCurrent()) return;
    if (all) {
      for (const entry of newlyPositioned) {
        if (!activeLabels.has(entry.key)) pendingIcons.set(entry.key, entry);
      }
    }
  }
  if (!stillCurrent()) return;

  let missingProjection = false;
  if (all) {
    if (!paused && pendingIcons.size) {
      const batch = [...pendingIcons.values()].slice(0, 80);
      await addIcons(batch, size, pixels, revision, stillCurrent);
      if (!stillCurrent()) return;
      for (const { key } of batch) {
        if (activeLabels.has(key) || renderFailures.has(key)) pendingIcons.delete(key);
      }
    }
  } else if (!paused) {
    if (!camera && typeof viewerRef.getCamera === "function") {
      try { camera = await viewerRef.getCamera(); } catch {}
      if (!stillCurrent()) return;
    }
    const { width, height } = viewportEstimate();
    const project = makeProjector(camera, width, height);
    missingProjection = !project;
    const priority = priorityEntries();
    function* candidates() {
      for (const key of priority.keys()) if (positioned.has(key)) yield positioned.get(key);
      for (const entry of positioned.values()) if (!priority.has(entry.key)) yield entry;
    }
    const layout = placeLabels(candidates(), project, { width, height, size, limit: project ? labelLimit : Math.min(labelLimit, 16) });
    const desired = new Set(layout.map(({ key }) => key));
    await removeIcons([...activeLabels.values()].filter(({ key }) => !desired.has(key)), stillCurrent);
    if (!stillCurrent()) return;
    await addIcons(layout, size, pixels, revision, stillCurrent);
    if (!stillCurrent()) return;
  }

  const warming = resolved.size < targetObjects.length || (all && pendingIcons.size > 0);
  const message = !targetObjects.length ? "Không có đối tượng trong phạm vi này."
    : paused ? "Đã tạm dừng."
    : warming ? "Đang xử lý vị trí và gắn nhãn…"
    : missingProjection && positioned.size ? "Chưa đủ dữ liệu camera. Đang hiện một tập nhãn ưu tiên."
    : all ? "Đã xử lý toàn bộ phạm vi nhãn."
    : "Đang hiện nhãn theo góc nhìn.";
  updateUIState(activeLabels.size, message, targetObjects.length);
  showStopButton(warming && !paused);
  showProgressBar(warming && !paused, targetObjects.length ? resolved.size / targetObjects.length * 100 : 0);
  if (warming && !paused) scheduleLabelRender(all ? 10 : 80);
}

const yieldFrame = () => new Promise((resolve) => setTimeout(resolve, 0));

function getSpritePixels() {
  if (labelDisplayMode !== "all") return 512;
  return targetObjects.length > 2500 ? 160 : 256;
}

function getIconStyle() {
  return JSON.stringify([styleRevision, labelDisplayMode, getSpritePixels(), geometryVersion]);
}

async function clearUncertainIcons() {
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

function encodeSprite(canvas, pixels = 512) {
  if (pixels === canvas.width) return canvas.toDataURL("image/png");
  const reduced = compactCanvas ||= document.createElement("canvas");
  if (reduced.width !== pixels) reduced.width = pixels;
  if (reduced.height !== pixels) reduced.height = pixels;
  const ctx = reduced.getContext("2d");
  ctx.clearRect(0, 0, pixels, pixels);
  ctx.drawImage(canvas, 0, 0, pixels, pixels);
  return reduced.toDataURL("image/png");
}

function showProgressBar(show, percent = 0) {
  const container = document.getElementById("label-progress-container");
  const fill = document.getElementById("label-progress-fill");
  if (!container || !fill) return;

  if (show) {
    container.style.display = "block";
    fill.style.width = `${Math.min(100, Math.max(0, percent))}%`;
  } else {
    container.style.display = "none";
    fill.style.width = "0%";
  }
}

/**
 * Hiển thị / Ẩn nút Dừng tải
 */
function showStopButton(show) {
  const stopBtn = document.getElementById("btn-stop-labels");
  const showBtn = document.getElementById("btn-show-labels");
  const toggleBtn = document.getElementById("btn-toggle-labels");
  const refreshBtn = document.getElementById("btn-refresh-labels");
  if (stopBtn) stopBtn.style.display = show ? "inline-flex" : "none";
  if (showBtn) {
    showBtn.style.display = !labelsEnabled || paused ? "inline-flex" : "none";
    showBtn.textContent = paused ? "Tiếp tục" : "Hiện nhãn";
  }
  if (toggleBtn) toggleBtn.hidden = !labelsEnabled;
  if (refreshBtn) refreshBtn.hidden = !labelsEnabled;
}

/**
 * Dừng quá trình tải nhãn
 */

export function stopLabelLoading() {
  paused = true;
  showStopButton(false);
  scheduleLabelRender(0);
}

export async function clearLabels() {
  labelsEnabled = false;
  paused = false;
  labelEpoch++;
  clearTimeout(autoApplyTimeout);
  targetObjects = [];
  targetIndex.clear();
  resolved.clear();
  positioned.clear();
  pendingIcons.clear();
  renderFailures.clear();
  focusedObject = null;
  renderObjectDetails();
  renderPreviewList();
  showStopButton(false);
  showProgressBar(false);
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

export async function toggleLabels() {
  if (labelsEnabled) await clearLabels();
  else await applyLabels();
}

export async function applyLabels() {
  if (!viewerRef) return;
  autoOpened = true;
  labelsEnabled = true;
  paused = false;
  targetsDirty = true;
  labelEpoch++;
  showStopButton(true);
  const style = JSON.stringify([currentLabelField, labelConfig]);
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

/**
 * Tạo tooltip chi tiết khi hover chuột lên thẻ label
 */
function updateLivePreview() {
  const sampleBadge = document.getElementById("label-preview-badge-sample");
  const sampleIcon = document.getElementById("preview-sample-icon");
  const sampleText = document.getElementById("preview-sample-text");

  if (!sampleBadge) return;

  const iconSymbol = FIELD_ICONS[currentLabelField] || "🏷️";
  let sampleMain = "BEAM [HSS400X400X16]";
  let sampleSub = "STEEL/A572-GR.50";

  switch (currentLabelField) {
    case "smartName":
      sampleMain = "BEAM [HSS400X400X16]";
      sampleSub = "STEEL/A572-GR.50";
      break;
    case "ifcType":
      sampleMain = "HSS400X400X16";
      sampleSub = "STEEL/A572-GR.50";
      break;
    case "profile":
      sampleMain = "HSS400X400X16";
      sampleSub = "STEEL/A572-GR.50";
      break;
    case "material":
      sampleMain = "STEEL/A572-GR.50";
      sampleSub = "HSS400X400X16";
      break;
    case "name":
      sampleMain = "BEAM #105";
      sampleSub = "HSS400X400X16";
      break;
    case "assemblyName":
      sampleMain = "B101";
      sampleSub = "ASSEMBLY_B101";
      break;
    case "weight":
      sampleMain = "1.45 tấn";
      sampleSub = "BEAM [HSS400]";
      break;
    default: {
      const fieldOpt = LABEL_FIELD_OPTIONS.find((o) => o.value === currentLabelField);
      sampleMain = fieldOpt ? `Mẫu: ${fieldOpt.label.split(" ")[1] || "Cấu kiện"}` : "Mẫu Nhãn Cấu Kiện";
      break;
    }
  }

  if (labelConfig.addCategoryPrefix) {
    sampleMain = `[DẦM] ${sampleMain}`;
  }

  if (sampleIcon) {
    sampleIcon.textContent = iconSymbol;
    sampleIcon.style.display = labelConfig.showIcon ? "inline" : "none";
  }

  if (sampleText) {
    if (labelConfig.badgeMode !== "pinMarker") {
      sampleText.innerHTML = `<span style="font-weight:bold;">${escapeHtml(sampleMain)}</span><br><span style="font-size:0.8em;opacity:0.85;">${escapeHtml(sampleSub)}</span>`;
    } else {
      sampleText.textContent = sampleMain;
    }
  }

  const effectiveColor = labelConfig.colorByCategory ? CATEGORY_COLORS.beam : labelConfig.bgColor;

  sampleBadge.style.backgroundColor = hexToRgba(effectiveColor, labelConfig.opacity);
  sampleBadge.style.color = labelConfig.textColor;
  sampleBadge.style.fontSize = `${labelConfig.fontSize * labelConfig.scale}px`;
  sampleBadge.style.borderRadius = `${labelConfig.borderRadius * labelConfig.scale}px`;

  if (labelConfig.borderWidth > 0) {
    sampleBadge.style.border = `${labelConfig.borderWidth * labelConfig.scale}px solid ${labelConfig.borderColor}`;
  } else {
    sampleBadge.style.border = "none";
  }

  if (labelConfig.hasShadow) {
    sampleBadge.style.boxShadow = "0 4px 12px rgba(0,0,0,0.45)";
  } else {
    sampleBadge.style.boxShadow = "none";
  }
}

/**
 * Gắn sự kiện bảng tùy biến màu sắc, kích thước
 */
function bindCustomizationControls() {
  // Accordion toggle
  const accordionHeader = document.getElementById("label-custom-header");
  const accordionBody = document.getElementById("label-custom-body");
  const accordionIcon = document.getElementById("label-custom-toggle-icon");

  if (accordionHeader && accordionBody) {
    accordionHeader.addEventListener("click", () => {
      const isExpanded = accordionBody.classList.toggle("open");
      accordionHeader.setAttribute("aria-expanded", String(isExpanded));
      if (accordionIcon) {
        accordionIcon.textContent = isExpanded ? "▲" : "▼";
      }
    });
  }

  // Color Presets
  const presetContainer = document.getElementById("color-presets");
  if (presetContainer) {
    presetContainer.querySelectorAll(".color-dot").forEach((dot) => {
      dot.addEventListener("click", () => {
        presetContainer.querySelectorAll(".color-dot").forEach((d) => d.classList.remove("active"));
        dot.classList.add("active");

        const color = dot.dataset.color;
        const textColor = dot.dataset.text || "#FFFFFF";

        labelConfig.bgColor = color;
        labelConfig.textColor = textColor;

        const bgInput = document.getElementById("cfg-bg-color");
        const bgHex = document.getElementById("cfg-bg-color-hex");
        const textInput = document.getElementById("cfg-text-color");
        const textHex = document.getElementById("cfg-text-color-hex");

        if (bgInput) bgInput.value = color;
        if (bgHex) bgHex.textContent = color;
        if (textInput) textInput.value = textColor;
        if (textHex) textHex.textContent = textColor;

        updateLivePreview();
        debounceAutoApply();
      });
    });
  }

  // Background Color
  const bgInput = document.getElementById("cfg-bg-color");
  const bgHex = document.getElementById("cfg-bg-color-hex");
  if (bgInput) {
    bgInput.addEventListener("input", (e) => {
      labelConfig.bgColor = e.target.value;
      if (bgHex) bgHex.textContent = e.target.value;
      updateLivePreview();
      debounceAutoApply();
    });
  }

  // Text Color
  const textInput = document.getElementById("cfg-text-color");
  const textHex = document.getElementById("cfg-text-color-hex");
  if (textInput) {
    textInput.addEventListener("input", (e) => {
      labelConfig.textColor = e.target.value;
      if (textHex) textHex.textContent = e.target.value;
      updateLivePreview();
      debounceAutoApply();
    });
  }

  // Border Color
  const borderInput = document.getElementById("cfg-border-color");
  const borderHex = document.getElementById("cfg-border-color-hex");
  if (borderInput) {
    borderInput.addEventListener("input", (e) => {
      labelConfig.borderColor = e.target.value;
      if (borderHex) borderHex.textContent = e.target.value;
      updateLivePreview();
      debounceAutoApply();
    });
  }

  // Border Width
  const borderWidthSelect = document.getElementById("cfg-border-width");
  if (borderWidthSelect) {
    borderWidthSelect.addEventListener("change", (e) => {
      labelConfig.borderWidth = parseFloat(e.target.value) || 0;
      updateLivePreview();
      debounceAutoApply();
    });
  }

  // Font Size Slider
  const fontSizeSlider = document.getElementById("cfg-font-size");
  const fontSizeVal = document.getElementById("cfg-font-size-val");
  if (fontSizeSlider) {
    fontSizeSlider.addEventListener("input", (e) => {
      labelConfig.fontSize = parseInt(e.target.value, 10);
      if (fontSizeVal) fontSizeVal.textContent = `${labelConfig.fontSize}px`;
      updateLivePreview();
      debounceAutoApply();
    });
  }

  // Scale Slider
  const scaleSlider = document.getElementById("cfg-scale");
  const scaleVal = document.getElementById("cfg-scale-val");
  if (scaleSlider) {
    scaleSlider.addEventListener("input", (e) => {
      labelConfig.scale = parseFloat(e.target.value) || 1.15;
      if (scaleVal) scaleVal.textContent = `${labelConfig.scale.toFixed(2)}x`;
      updateLivePreview();
      debounceAutoApply();
    });
  }

  // Z-Offset Select
  const zOffsetSelect = document.getElementById("cfg-z-offset");
  if (zOffsetSelect) {
    zOffsetSelect.addEventListener("change", (e) => {
      labelConfig.zOffset = parseFloat(e.target.value) || 0.0;
      debounceAutoApply();
    });
  }

  // Border Radius Select
  const radiusSelect = document.getElementById("cfg-border-radius");
  if (radiusSelect) {
    radiusSelect.addEventListener("change", (e) => {
      labelConfig.borderRadius = parseInt(e.target.value, 10) || 0;
      updateLivePreview();
      debounceAutoApply();
    });
  }

  // Unit Scale Select
  const unitScaleSelect = document.getElementById("cfg-unit-scale");
  if (unitScaleSelect) {
    unitScaleSelect.addEventListener("change", (e) => {
      labelConfig.unitScale = e.target.value;
      debounceAutoApply();
    });
  }

  // Badge Mode Select
  const badgeModeSelect = document.getElementById("cfg-badge-mode");
  if (badgeModeSelect) {
    badgeModeSelect.addEventListener("change", (e) => {
      labelConfig.badgeMode = e.target.value;
      updateLivePreview();
      debounceAutoApply();
    });
  }

  // Anchor Pos Select
  const anchorPosSelect = document.getElementById("cfg-anchor-pos");
  if (anchorPosSelect) {
    anchorPosSelect.addEventListener("change", (e) => {
      labelConfig.anchorPos = e.target.value;
      debounceAutoApply();
    });
  }

  // Checkbox Color by Category
  const colorByCatChk = document.getElementById("cfg-color-by-category");
  if (colorByCatChk) {
    colorByCatChk.addEventListener("change", (e) => {
      labelConfig.colorByCategory = e.target.checked;
      updateLivePreview();
      debounceAutoApply();
    });
  }

  // Checkbox Category Prefix
  const catPrefixChk = document.getElementById("cfg-category-prefix");
  if (catPrefixChk) {
    catPrefixChk.addEventListener("change", (e) => {
      labelConfig.addCategoryPrefix = e.target.checked;
      updateLivePreview();
      debounceAutoApply();
    });
  }

  // Checkbox Click to Select
  const clickToSelectChk = document.getElementById("cfg-click-to-select");
  if (clickToSelectChk) {
    clickToSelectChk.addEventListener("change", (e) => {
      labelConfig.clickToSelect = e.target.checked;
    });
  }

  // Checkbox Show Icon
  const showIconChk = document.getElementById("cfg-show-icon");
  if (showIconChk) {
    showIconChk.addEventListener("change", (e) => {
      labelConfig.showIcon = e.target.checked;
      updateLivePreview();
      debounceAutoApply();
    });
  }

  // Checkbox Shadow
  const shadowChk = document.getElementById("cfg-has-shadow");
  if (shadowChk) {
    shadowChk.addEventListener("change", (e) => {
      labelConfig.hasShadow = e.target.checked;
      updateLivePreview();
      debounceAutoApply();
    });
  }

  // Checkbox Fallback to Name
  const fallbackChk = document.getElementById("cfg-fallback-name");
  if (fallbackChk) {
    fallbackChk.addEventListener("change", (e) => {
      labelConfig.fallbackToName = e.target.checked;
      debounceAutoApply();
    });
  }

  // Checkbox Zoom on Click
  const zoomOnClickChk = document.getElementById("cfg-zoom-on-click");
  if (zoomOnClickChk) {
    zoomOnClickChk.addEventListener("change", (e) => {
      labelConfig.zoomOnClick = e.target.checked;
    });
  }

  // Reset to Defaults
  const resetBtn = document.getElementById("btn-reset-label-style");
  if (resetBtn) {
    resetBtn.addEventListener("click", () => {
      labelConfig = { ...DEFAULT_LABEL_CONFIG };

      if (bgInput) bgInput.value = labelConfig.bgColor;
      if (bgHex) bgHex.textContent = labelConfig.bgColor;
      if (textInput) textInput.value = labelConfig.textColor;
      if (textHex) textHex.textContent = labelConfig.textColor;
      if (borderInput) borderInput.value = labelConfig.borderColor;
      if (borderHex) borderHex.textContent = labelConfig.borderColor;
      if (borderWidthSelect) borderWidthSelect.value = String(labelConfig.borderWidth);
      if (fontSizeSlider) fontSizeSlider.value = String(labelConfig.fontSize);
      if (fontSizeVal) fontSizeVal.textContent = `${labelConfig.fontSize}px`;
      if (scaleSlider) scaleSlider.value = String(labelConfig.scale);
      if (scaleVal) scaleVal.textContent = `${labelConfig.scale.toFixed(2)}x`;
      if (zOffsetSelect) zOffsetSelect.value = String(labelConfig.zOffset);
      if (radiusSelect) radiusSelect.value = String(labelConfig.borderRadius);
      if (unitScaleSelect) unitScaleSelect.value = labelConfig.unitScale;
      if (badgeModeSelect) badgeModeSelect.value = labelConfig.badgeMode;
      if (anchorPosSelect) anchorPosSelect.value = labelConfig.anchorPos;
      if (colorByCatChk) colorByCatChk.checked = labelConfig.colorByCategory;
      if (catPrefixChk) catPrefixChk.checked = labelConfig.addCategoryPrefix;
      if (clickToSelectChk) clickToSelectChk.checked = labelConfig.clickToSelect;
      if (showIconChk) showIconChk.checked = labelConfig.showIcon;
      if (shadowChk) shadowChk.checked = labelConfig.hasShadow;
      if (fallbackChk) fallbackChk.checked = labelConfig.fallbackToName;
      if (zoomOnClickChk) zoomOnClickChk.checked = labelConfig.zoomOnClick;

      updateLivePreview();
      debounceAutoApply();
    });
  }
}

// Hỗ trợ tự động cập nhật nhãn trên 3D sau khi kéo slider/đổi màu (debounce 400ms)
let autoApplyTimeout = null;
function debounceAutoApply() {
  if (!labelsEnabled) return;
  clearTimeout(autoApplyTimeout);
  autoApplyTimeout = setTimeout(() => {
    applyLabels();
  }, 400);
}

/**
 * Gắn sự kiện UI chính (Buttons & Selects)
 */
function bindUIControls() {
  // Nút Hiện Labels
  const showBtn = document.getElementById("btn-show-labels");
  if (showBtn) {
    showBtn.addEventListener("click", () => {
      if (labelsEnabled && paused) {
        paused = false;
        scheduleLabelRender(0);
      } else {
        applyLabels();
      }
    });
  }

  // Nút Dừng Tải
  const stopBtn = document.getElementById("btn-stop-labels");
  if (stopBtn) {
    stopBtn.addEventListener("click", () => stopLabelLoading());
  }

  // Nút Ẩn/Hiện Labels
  const toggleBtn = document.getElementById("btn-toggle-labels");
  if (toggleBtn) {
    toggleBtn.addEventListener("click", () => toggleLabels());
  }

  // Nút Refresh
  const refreshBtn = document.getElementById("btn-refresh-labels");
  if (refreshBtn) {
    refreshBtn.addEventListener("click", () => {
      geometryCache.clear();
      geometryVersion++;
      applyLabels();
    });
  }

  // Nút Khôi phục 3D Model (Reset Model)
  const reset3dBtn = document.getElementById("btn-reset-3d-model");
  if (reset3dBtn) {
    reset3dBtn.addEventListener("click", () => resetModelView());
  }

  // Dropdown chọn loại thuộc tính hiển thị
  const fieldSelect = document.getElementById("label-field-select");
  if (fieldSelect) {
    fieldSelect.addEventListener("change", (e) => {
      currentLabelField = e.target.value;
      updateLivePreview();
      if (labelsEnabled) {
        applyLabels();
      }
    });
  }

  // Dropdown chọn phạm vi áp dụng (all, selected, visible)
  const scopeSelect = document.getElementById("label-scope-select");
  if (scopeSelect) {
    scopeSelect.addEventListener("change", (e) => {
      labelScope = e.target.value;
      if (labelsEnabled) {
        applyLabels();
      }
    });
  }

  // Dropdown chọn loại cấu kiện (Category Filter)
  const categorySelect = document.getElementById("label-category-select");
  if (categorySelect) {
    categorySelect.addEventListener("change", (e) => {
      labelCategory = e.target.value;
      if (labelsEnabled) {
        applyLabels();
      }
    });
  }

  const displayMode = document.getElementById("label-display-mode");
  displayMode.addEventListener("change", () => {
    labelDisplayMode = displayMode.value;
    document.getElementById("label-density-control").hidden = labelDisplayMode === "all";
    if (labelsEnabled) applyLabels();
  });

  // Giới hạn chỉ dùng ở chế độ Gọn theo góc nhìn.
  const limitSelect = document.getElementById("label-limit-select");
  if (limitSelect) {
    limitSelect.addEventListener("change", (e) => {
      labelLimit = Number(e.target.value) || 32;
      if (labelsEnabled) {
        applyLabels();
      }
    });
  }
}

/**
 * Cập nhật thanh trạng thái giao diện
 */

function updateUIState(count = 0, message = null, total = 0) {
  document.getElementById("label-status-text").textContent = message ||
    (labelsEnabled ? count + " nhãn trên 3D" : "Nhãn 3D đang tắt");
  document.getElementById("label-status-icon").textContent = labelsEnabled ? "●" : "○";
  document.getElementById("label-stats-row").style.display = labelsEnabled ? "" : "none";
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
  document.getElementById("label-guide").style.display = labelsEnabled ? "none" : "";
  document.getElementById("label-preview-container").style.display = labelsEnabled ? "" : "none";
}

function matchingPreviewObjects() {
  if (!previewQuery) return targetObjects;
  return targetObjects.filter(({ obj }) =>
    [obj.name, obj.modelName, obj.ifcClass, obj.assemblyPos, obj.partPos, obj.id]
      .join(" ").toLocaleLowerCase("vi").includes(previewQuery));
}

function locatePreviewObject(key) {
  const index = previewQuery ? matchingPreviewObjects().findIndex((entry) => entry.key === key) : targetIndex.get(key);
  if (index >= 0) previewPage = Math.floor(index / PREVIEW_PAGE_SIZE);
}

function renderPreviewList() {
  const list = document.getElementById("label-preview-list");
  const matches = matchingPreviewObjects();
  previewPage = Math.min(previewPage, Math.max(0, Math.ceil(matches.length / PREVIEW_PAGE_SIZE) - 1));
  document.getElementById("label-preview-count").textContent = matches.length.toLocaleString("vi-VN");
  const start = previewPage * PREVIEW_PAGE_SIZE;
  const rows = matches.slice(start, start + PREVIEW_PAGE_SIZE);
  list.replaceChildren();
  for (const { obj, key } of rows) {
    const row = document.createElement("button");
    row.type = "button";
    row.className = "label-preview-item";
    row.classList.toggle("active-selected", Boolean(focusedObject && objectKey(focusedObject) === key));
    const title = document.createElement("strong");
    title.textContent = obj.name || obj.smartName;
    const subtitle = document.createElement("span");
    const { text } = getFormattedLabelText(obj, currentLabelField);
    subtitle.textContent = [obj.modelName, obj.ifcClass, text !== title.textContent && text, "#" + obj.id].filter(Boolean).join(" · ");
    row.append(title, subtitle);
    row.addEventListener("click", () => selectLabelObject(obj, true));
    list.append(row);
  }
  document.getElementById("label-prev-page").disabled = previewPage === 0;
  document.getElementById("label-next-page").disabled = start + rows.length >= matches.length;
  document.getElementById("label-page-number").textContent =
    rows.length ? (start + 1) + "–" + (start + rows.length) + " / " + matches.length : "0";
}

function changePreviewPage(change) {
  previewPage += change;
  renderPreviewList();
  scheduleLabelRender(0);
}

function renderObjectDetails() {
  const container = document.getElementById("label-object-details");
  container.hidden = !focusedObject;
  container.replaceChildren();
  if (!focusedObject) return;
  const obj = focusedObject;
  const title = document.createElement("h3");
  title.textContent = obj.name;
  const identity = document.createElement("p");
  identity.textContent = [obj.modelName, obj.ifcClass, "#" + obj.id].filter(Boolean).join(" · ");
  container.append(title, identity);
  const groups = FILTER_GROUPS.map(([name, fields]) => [name, fields.flatMap(([key, label]) =>
    readField(obj, key).map((value) => [label, value]))]);
  for (const set of obj.propertySets || []) {
    const fields = (set.properties || []).filter((property) => property?.name)
      .map((property) => [property.name, property.value ?? "—"]);
    groups.push([set.name || "Thuộc tính chung", fields]);
  }
  for (const [name, fields] of groups) {
    if (!fields.length) continue;
    const group = document.createElement("details");
    const heading = document.createElement("summary");
    heading.textContent = name + " (" + fields.length + ")";
    const values = document.createElement("dl");
    for (const [label, value] of fields) {
      const key = document.createElement("dt");
      key.textContent = label;
      const content = document.createElement("dd");
      content.textContent = typeof value === "object" ? JSON.stringify(value) : String(value);
      values.append(key, content);
    }
    group.append(heading, values);
    container.append(group);
  }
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
