/**
 * excelExport.js — Export IFC object data to Excel (.xlsx)
 *
 * Multi-sheet workbook with:
 * - Tổng hợp: grouped summary by current filter
 * - Chi tiết: all object records with full columns (hierarchical grouping)
 * - Theo Assembly Container: grouped by IfcElementAssembly container → children
 * - Assembly Hierarchy: full 3-level structure (CODE > NAME > POS > children)
 * - Theo Object Type / Profile / IFC Class / Vật liệu / Group / Tên / Reference
 */

import XLSX from "xlsx-js-style";
import { objectKey } from "./objectCatalog.js";
import { massSourceLabel } from "./massQuantities.js";
import { QUANTITIES, quantityTotals, toStatisticsObject } from "./statisticsData.js";

// ── Red pastel color styles ──
const border_thin = {
  top:{style:"thin",color:{rgb:"E6B8B7"}},
  bottom:{style:"thin",color:{rgb:"E6B8B7"}},
  left:{style:"thin",color:{rgb:"E6B8B7"}},
  right:{style:"thin",color:{rgb:"E6B8B7"}},
};
const S = {
  title:   { font:{bold:true,sz:14,color:{rgb:"FFFFFF"}}, fill:{fgColor:{rgb:"A93226"}}, alignment:{horizontal:"center"}, border:border_thin },
  header:  { font:{bold:true,sz:10,color:{rgb:"FFFFFF"}}, fill:{fgColor:{rgb:"C0392B"}}, alignment:{horizontal:"center"}, border:border_thin },
  grp1:    { font:{bold:true,sz:10,color:{rgb:"6E2C00"}}, fill:{fgColor:{rgb:"F1948A"}}, border:border_thin },
  grp2:    { font:{bold:true,sz:10,color:{rgb:"78281F"}}, fill:{fgColor:{rgb:"F5B7B1"}}, border:border_thin },
  grp3:    { font:{bold:false,sz:10,italic:true,color:{rgb:"943126"}}, fill:{fgColor:{rgb:"FADBD8"}}, border:border_thin },
  data:    { font:{sz:10}, fill:{fgColor:{rgb:"FFFFFF"}}, border:border_thin },
  dataAlt: { font:{sz:10}, fill:{fgColor:{rgb:"FBE9E7"}}, border:border_thin },
  footer:  { font:{bold:true,sz:10,color:{rgb:"FFFFFF"}}, fill:{fgColor:{rgb:"A93226"}}, border:border_thin },
  info:    { font:{sz:10,italic:true,color:{rgb:"C0392B"}} },
};

const basisHeaders = [
  "Thể tích Gross (m³)", "Thể tích Net (m³)", "Diện tích Gross (m²)", "Diện tích Net (m²)",
  "Khối lượng Gross (kg)", "Khối lượng Net (kg)",
];
const primaryHeaders = QUANTITIES.map(({ label, unit }) => label + " (" + unit + ")");
const quantityHeaders = [...basisHeaders, ...primaryHeaders];
const quantityWidths = quantityHeaders.map(() => ({ wch: 22 }));
const primaryNote = "Số liệu chính ưu tiên Net, sau đó giá trị chung của mô hình, cuối cùng Gross. Ô trống là dữ liệu chưa có.";

function applyStyle(ws, row, col, style) {
  const addr = XLSX.utils.encode_cell({r:row,c:col});
  if (!ws[addr]) ws[addr] = {v:"",t:"s"};
  ws[addr].s = {...(ws[addr].s||{}), ...style};
}
function styleRow(ws, row, colCount, style) {
  for (let c=0;c<colCount;c++) applyStyle(ws,row,c,style);
}

/**
 * Export data to Excel file.
 * @param {Array} data - Object and assembly records in the export scope
 * @param {string} groupBy - current grouping key
 * @param {boolean} selectedOnly - Whether exporting only selected items
 * @param {Object} options - { modelNames, savedContainers, assemblyChildrenMap }
 */
export function exportToExcel(data, groupBy, selectedOnly, options = {}) {
  if (!data || data.length === 0) {
    console.warn("[ExcelExport] No data to export");
    return;
  }

  const { modelNames = [], savedContainers = [], getChildrenFn, summaryGroup, contributions,
    scopeLabel = selectedOnly ? "Đã chọn" : "Toàn bộ dự án" } = options;
  data = data.map(toStatisticsObject);
  const totals = (rows) => quantityTotals(rows, contributions);
  const grand = totals(data);

  const wb = XLSX.utils.book_new();
  const now = new Date();
  const dateStr = now.toISOString().slice(0, 10);
  const timeStr = now.toLocaleTimeString("vi-VN");

  XLSX.utils.book_append_sheet(wb, createQuantitySheet(data, grand, scopeLabel), "Định lượng");

  // ══════════════════════════════════════════════════════════════════════════
  // ── Sheet 1: Tổng hợp (Grouped by current filter) ──
  // ══════════════════════════════════════════════════════════════════════════
  const groups = Object.create(null);
  for (const obj of data) {
    const group = summaryGroup?.(obj);
    const key = group?.key ?? (getGroupKey(obj, groupBy) || "(Không xác định)");
    groups[key] ??= { label: group?.label ?? key, rows: [] };
    groups[key].rows.push(obj);
  }

  const summaryHeader = [
    ["BÁO CÁO THỐNG KÊ ĐỐI TƯỢNG IFC"],
    [`Ngày xuất: ${dateStr} ${timeStr}`],
    [`Chế độ: ${scopeLabel}`],
    [`Nhóm theo: ${getGroupLabel(groupBy)}`],
    [`Tổng số đối tượng: ${data.length}`],
    [primaryNote],
    [getGroupLabel(groupBy), "Số lượng", ...quantityHeaders],
  ];

  const summaryRows = [];

  for (const key of Object.keys(groups).sort()) {
    const g = groups[key];
    summaryRows.push([g.label, g.rows.length, ...quantityCells(totals(g.rows))]);
  }
  summaryRows.push([]);
  summaryRows.push(["TỔNG CỘNG", data.length, ...quantityCells(grand)]);

  const wsSummary = XLSX.utils.aoa_to_sheet([...summaryHeader, ...summaryRows]);
  const summaryWidth = summaryHeader[6].length;
  wsSummary["!cols"] = [{ wch: 35 }, { wch: 12 }, ...quantityWidths];
  wsSummary["!merges"] = [0, 5].map((row) => ({ s: { r: row, c: 0 }, e: { r: row, c: summaryWidth - 1 } }));
  styleRow(wsSummary, 0, summaryWidth, S.title);
  for (let i = 1; i < 6; i++) styleRow(wsSummary, i, summaryWidth, S.info);
  styleRow(wsSummary, 6, summaryWidth, S.header);
  const dataStart = 7;
  for (let i=0; i<summaryRows.length; i++) {
    const rowIdx = dataStart + i;
    if (summaryRows[i].length === 0) continue;
    if (summaryRows[i][0] === "TỔNG CỘNG") styleRow(wsSummary, rowIdx, summaryWidth, S.footer);
    else styleRow(wsSummary, rowIdx, summaryWidth, i % 2 === 0 ? S.data : S.dataAlt);
  }
  XLSX.utils.book_append_sheet(wb, wsSummary, "Tổng hợp");

  // ══════════════════════════════════════════════════════════════════════════
  // ── Sheet 2: Chi tiết (full columns) ──
  // ══════════════════════════════════════════════════════════════════════════
  const detailHeader = [
    ["CHI TIẾT ĐỐI TƯỢNG IFC"],
    [`Ngày xuất: ${dateStr} | ${scopeLabel} | ${data.length} đối tượng`],
    [],
    [
      "STT", "Tên", "Profile", "Reference", "IFC Class", "Object Type",
      "Assembly Pos", "Assembly Name", "Assembly Code",
      "Group", "Vật liệu",
      ...basisHeaders,
      "Bolt Standard", "Bolt Size", "Bolt Length", "Bolt Grade",
      "Bolt Count", "Nut Type", "Nut Count", "Washer Type", "Washer Count",
      "Model", "Runtime ID", "Phần mềm nguồn", "Trạng thái thuộc tính", "Part Pos",
      "Revit Category", "Revit Family", "Revit Type", "Tầng", "Workset", "Phase", "Revit Assembly Code", "Nguồn khối lượng",
      "Khối lượng riêng dùng để tính (kg/m³)", "Nhóm khối lượng",
      ...primaryHeaders, "Nguồn chiều dài", "Cơ sở diện tích", "Nguồn thể tích", "Nguồn diện tích",
    ],
  ];

  const sortedData = [...data].sort((a, b) => {
    const codeA = (a.assemblyPosCode || "zzz").toLowerCase();
    const codeB = (b.assemblyPosCode || "zzz").toLowerCase();
    if (codeA !== codeB) return codeA.localeCompare(codeB);
    const nameA = (a.assemblyName || "zzz").toLowerCase();
    const nameB = (b.assemblyName || "zzz").toLowerCase();
    if (nameA !== nameB) return nameA.localeCompare(nameB);
    return (a.name || "").localeCompare(b.name || "");
  });

  const detailRows = [];
  let currentCode = null;
  let currentAsmName = null;
  let stt = 0;
  const mergeRows = [];

  for (const obj of sortedData) {
    const code = obj.assemblyPosCode || "(Không có Assembly Code)";
    const asmName = obj.assemblyName || "(Không có Assembly Name)";

    if (code !== currentCode) {
      currentCode = code;
      currentAsmName = null;
      detailRows.push([]);
      const headerRowIdx = detailHeader.length + detailRows.length;
      detailRows.push([`▶ ASSEMBLY CODE: ${code}`]);
      mergeRows.push(headerRowIdx);
    }

    if (asmName !== currentAsmName) {
      currentAsmName = asmName;
      const headerRowIdx = detailHeader.length + detailRows.length;
      detailRows.push([`   ▸ ASSEMBLY NAME: ${asmName}`]);
      mergeRows.push(headerRowIdx);
    }

    stt++;
    detailRows.push([
      stt, obj.name || "", obj.profile || "", obj.referenceName || "",
      obj.ifcClass || "", obj.type || "",
      obj.assemblyPos || "", obj.assemblyName || "", obj.assemblyPosCode || "",
      obj.group || "", obj.material || "",
      ...basisCells(obj),
      obj.boltStandard || obj.boltFullName || "", obj.boltSize || "",
      obj.boltLength || "", obj.boltGrade || "",
      obj.boltCount || "", obj.nutType || "", obj.nutCount || "",
      obj.washerType || "", obj.washerCount || "",
      obj.modelName || obj.modelId, obj.id, obj.sourceApp, obj.metadataStatus, obj.partPos,
      obj.revitCategory, obj.revitFamily, obj.revitType, obj.level, obj.revitWorkset, obj.revitPhase || obj.phase,
      obj.classification, massSourceLabel(obj),
      obj.weightSource === "calculated" && obj.density > 0 ? obj.density : "",
      obj.massMaterial || "",
      ...primaryCells(obj), obj.lengthSource || "", obj.areaBasis || "",
      obj.boltEstimated ? "Ước tính từ kích thước bu lông" : obj.volume ? "Từ mô hình" : "",
      obj.areaEstimated ? "Ước tính từ kích thước bu lông" : obj.area ? "Từ mô hình" : "",
    ]);
  }

  const detailColumns = detailHeader[3];
  const detailTotal = Array(detailColumns.length).fill("");
  detailTotal[1] = "TỔNG CỘNG";
  detailTotal.splice(detailColumns.indexOf(basisHeaders[0]), basisHeaders.length, ...basisCells(grand));
  detailTotal.splice(detailColumns.indexOf(primaryHeaders[0]), primaryHeaders.length, ...primaryCells(grand));
  detailRows.push([], detailTotal);

  const wsDetail = XLSX.utils.aoa_to_sheet([...detailHeader, ...detailRows]);
  wsDetail["!cols"] = [
    { wch: 6 }, { wch: 28 }, { wch: 18 }, { wch: 18 }, { wch: 22 }, { wch: 22 },
    { wch: 18 }, { wch: 22 }, { wch: 18 }, { wch: 18 }, { wch: 15 },
    { wch: 18 }, { wch: 18 }, { wch: 22 }, { wch: 18 }, { wch: 22 }, { wch: 22 },
    { wch: 20 }, { wch: 12 }, { wch: 12 }, { wch: 12 },
    { wch: 10 }, { wch: 15 }, { wch: 10 }, { wch: 15 }, { wch: 10 },
    { wch: 25 }, { wch: 14 }, { wch: 20 }, { wch: 23 }, { wch: 16 },
    { wch: 22 }, { wch: 22 }, { wch: 22 }, { wch: 16 }, { wch: 16 }, { wch: 16 }, { wch: 22 }, { wch: 56 }, { wch: 38 }, { wch: 20 },
    ...quantityWidths.slice(basisHeaders.length), { wch: 54 }, { wch: 28 }, { wch: 36 }, { wch: 36 },
  ];
  const colCount = detailHeader[3].length - 1;
  const merges = [{ s: { r: 0, c: 0 }, e: { r: 0, c: colCount } }];
  for (const rowIdx of mergeRows) {
    merges.push({ s: { r: rowIdx, c: 0 }, e: { r: rowIdx, c: colCount } });
  }
  wsDetail["!merges"] = merges;
  const CC = colCount + 1;
  styleRow(wsDetail, 0, CC, S.title);
  styleRow(wsDetail, 1, CC, S.info);
  styleRow(wsDetail, 3, CC, S.header);
  for (const rowIdx of mergeRows) {
    const row = wsDetail[XLSX.utils.encode_cell({r: rowIdx, c: 0})];
    const val = row?.v || "";
    if (String(val).startsWith("▶") || String(val).startsWith("   ▸")) {
      styleRow(wsDetail, rowIdx, CC, String(val).startsWith("▶") ? S.grp1 : S.grp2);
    }
  }
  const totalRowIdx = detailHeader.length + detailRows.length - 1;
  styleRow(wsDetail, totalRowIdx, CC, S.footer);
  XLSX.utils.book_append_sheet(wb, wsDetail, "Chi tiết");

  // ══════════════════════════════════════════════════════════════════════════
  // ── Sheet 3: Theo Assembly Container ──
  // Groups by IfcElementAssembly container → shows container info + children
  // ══════════════════════════════════════════════════════════════════════════
  if (savedContainers && savedContainers.length > 0) {
    try {
      const containerRows = [
        ["THỐNG KÊ THEO ASSEMBLY CONTAINER (IfcElementAssembly)"],
        [`Ngày xuất: ${dateStr} | ${savedContainers.length} containers | ${data.length} đối tượng`],
        [],
        ["Assembly Pos", "Assembly Name", "Position Code", "Tên Container",
         "Children", "Tên", "Profile", "IFC Class", ...quantityHeaders],
      ];

      const dataLookup = new Map(data.map((obj) => [objectKey(obj), obj]));
      const sheetRows = [];
      let totalChildren = 0;

      // Sort containers
      const sorted = [...savedContainers].sort((a, b) => {
        const posA = (a.assemblyPos || "").toLowerCase();
        const posB = (b.assemblyPos || "").toLowerCase();
        if (posA !== posB) return posA.localeCompare(posB);
        return (a.assemblyName || a.name || "").localeCompare(b.assemblyName || b.name || "");
      });

      for (const container of sorted) {
        const asmPos = container.assemblyPos || "";
        const asmName = container.assemblyName || "";
        const posCode = container.assemblyPosCode || "";
        const containerName = container.name || "";

        const children = (getChildrenFn?.(container.modelId, container.id) ?? [])
          .map((child) => dataLookup.get(objectKey(child))).filter(Boolean);
        const scopedContainer = dataLookup.get(objectKey(container));
        const members = scopedContainer ? [scopedContainer, ...children] : children;
        for (const member of members) sheetRows.push(member);
        totalChildren += children.length;

        // Container header row
        containerRows.push([
          asmPos, asmName, posCode, containerName,
          children.length, "", "", "",
          ...quantityCells(totals(members)),
        ]);

        // Children rows
        for (const child of children.sort((a, b) => (a.name || "").localeCompare(b.name || ""))) {
          containerRows.push([
            "", "", "", "",
            "", child.name || "", child.profile || "", child.ifcClass || "",
            ...quantityCells(child),
          ]);
        }
      }

      // Total row
      containerRows.push([]);
      containerRows.push([
        "TỔNG CỘNG", `${savedContainers.length} containers`, "", "",
        totalChildren, "", "", "",
        ...quantityCells(totals(sheetRows)),
      ]);

      const wsContainer = XLSX.utils.aoa_to_sheet(containerRows);
      const containerWidth = containerRows[3].length;
      wsContainer["!cols"] = [
        { wch: 18 }, { wch: 25 }, { wch: 18 }, { wch: 28 },
        { wch: 10 }, { wch: 28 }, { wch: 18 }, { wch: 22 },
        ...quantityWidths,
      ];
      wsContainer["!merges"] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: containerWidth - 1 } }];
      styleRow(wsContainer, 0, containerWidth, S.title);
      styleRow(wsContainer, 1, containerWidth, S.info);
      styleRow(wsContainer, 3, containerWidth, S.header);
      let alt = 0;
      for (let i = 4; i < containerRows.length; i++) {
        const row = containerRows[i];
        if (!row || row.length === 0) continue;
        const v0 = String(row[0] || "");
        const v4 = row[4]; // children count
        if (v0 === "TỔNG CỘNG") { styleRow(wsContainer, i, containerWidth, S.footer); }
        else if (v0 || row[1] || row[2] || row[3]) {
          // Container header row (has pos/name/code/containerName)
          if (typeof v4 === "number" && v4 > 0) {
            styleRow(wsContainer, i, containerWidth, S.grp1);
          } else {
            styleRow(wsContainer, i, containerWidth, alt % 2 === 0 ? S.data : S.dataAlt); alt++;
          }
        } else {
          // Child row
          styleRow(wsContainer, i, containerWidth, alt % 2 === 0 ? S.data : S.dataAlt); alt++;
        }
      }
      XLSX.utils.book_append_sheet(wb, wsContainer, "Theo Assembly Container");
    } catch (e) {
      console.warn("[ExcelExport] Failed to create Assembly Container sheet:", e);
    }
  }

  // ══════════════════════════════════════════════════════════════════════════
  // ── Sheet 4+: Grouped sheets (standard categories) ──
  // ══════════════════════════════════════════════════════════════════════════
  const groupSheets = [
    { key: "objectType", label: "Object Type", sheetName: "Theo Object Type" },
    { key: "profile", label: "Profile", sheetName: "Theo Profile" },
    { key: "referenceName", label: "Reference Name", sheetName: "Theo Reference" },
    { key: "ifcClass", label: "IFC Class", sheetName: "Theo IFC Class" },
    { key: "name", label: "Tên", sheetName: "Theo Tên" },
    { key: "group", label: "Group", sheetName: "Theo Group" },
    { key: "material", label: "Vật liệu", sheetName: "Theo Vật liệu" },
  ];

  for (const gs of groupSheets) {
    if (gs.key === groupBy) continue;
    try {
      const ws = createGroupSheet(data, gs.key, gs.label, totals, grand);
      XLSX.utils.book_append_sheet(wb, ws, gs.sheetName);
    } catch (e) {
      console.warn(`[ExcelExport] Failed to create sheet "${gs.sheetName}":`, e);
    }
  }

  // ══════════════════════════════════════════════════════════════════════════
  // ── Assembly Hierarchy sheet — full 3-level structure ──
  // ══════════════════════════════════════════════════════════════════════════
  try {
    const hierRows = [
      ["ASSEMBLY HIERARCHY — CẤU TRÚC PHÂN CẤP ĐẦY ĐỦ"],
      [`Ngày xuất: ${dateStr} | ${data.length} đối tượng`],
      [],
      ["Assembly Code", "Assembly Name", "Assembly Pos", "Tên", "Profile", "IFC Class", ...quantityHeaders],
    ];

    const codeMap = Object.create(null);
    for (const obj of data) {
      const code = obj.assemblyPosCode || "(Không có Code)";
      const name = obj.assemblyName || obj.assembly || "(Không có Name)";
      const pos = obj.assemblyPos || "(Không có Pos)";
      if (!codeMap[code]) codeMap[code] = Object.create(null);
      if (!codeMap[code][name]) codeMap[code][name] = Object.create(null);
      if (!codeMap[code][name][pos]) codeMap[code][name][pos] = [];
      codeMap[code][name][pos].push(obj);
    }

    for (const codeKey of Object.keys(codeMap).sort()) {
      const nameMap = codeMap[codeKey];
      const codeRows = Object.values(nameMap).flatMap((positions) => Object.values(positions).flat());
      hierRows.push([`▶ ${codeKey} (${codeRows.length})`, "", "", "", "", "", ...quantityCells(totals(codeRows))]);

      for (const nameKey of Object.keys(nameMap).sort()) {
        const posMap = nameMap[nameKey];
        const nameRows = Object.values(posMap).flat();
        hierRows.push(["", `▸ ${nameKey} (${nameRows.length})`, "", "", "", "", ...quantityCells(totals(nameRows))]);

        for (const posKey of Object.keys(posMap).sort()) {
          const items = posMap[posKey];
          hierRows.push(["", "", `▹ ${posKey} (${items.length})`, "", "", "", ...quantityCells(totals(items))]);

          for (const child of items.sort((a,b) => (a.name||"").localeCompare(b.name||""))) {
            hierRows.push(["", "", "", child.name || "", child.profile || "", child.ifcClass || "",
              ...quantityCells(child)]);
          }
        }
      }
      hierRows.push([]);
    }

    hierRows.push(["TỔNG CỘNG", "", `${data.length} objects`, "", "", "", ...quantityCells(grand)]);

    const wsHier = XLSX.utils.aoa_to_sheet(hierRows);
    const hierarchyWidth = hierRows[3].length;
    wsHier["!cols"] = [{ wch: 25 }, { wch: 30 }, { wch: 25 }, { wch: 28 }, { wch: 18 }, { wch: 22 }, ...quantityWidths];
    wsHier["!merges"] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: hierarchyWidth - 1 } }];
    styleRow(wsHier, 0, hierarchyWidth, S.title); styleRow(wsHier, 1, hierarchyWidth, S.info); styleRow(wsHier, 3, hierarchyWidth, S.header);
    let altIdx = 0;
    for (let i = 4; i < hierRows.length; i++) {
      const row = hierRows[i];
      if (!row || row.length === 0) continue;
      const v0 = String(row[0] || ""); const v1 = String(row[1] || ""); const v2 = String(row[2] || "");
      if (v0 === "TỔNG CỘNG") styleRow(wsHier, i, hierarchyWidth, S.footer);
      else if (v0.startsWith("▶")) styleRow(wsHier, i, hierarchyWidth, S.grp1);
      else if (v1.startsWith("▸")) styleRow(wsHier, i, hierarchyWidth, S.grp2);
      else if (v2.startsWith("▹")) styleRow(wsHier, i, hierarchyWidth, S.grp3);
      else { styleRow(wsHier, i, hierarchyWidth, altIdx % 2 === 0 ? S.data : S.dataAlt); altIdx++; }
    }
    XLSX.utils.book_append_sheet(wb, wsHier, "Assembly Hierarchy");
  } catch (e) {
    console.warn("[ExcelExport] Failed to create Assembly Hierarchy sheet:", e);
  }

  // ══════════════════════════════════════════════════════════════════════════
  // ── Download with smart filename ──
  // ══════════════════════════════════════════════════════════════════════════
  let modelLabel = "";
  if (modelNames && modelNames.length > 0) {
    // Use first model name, remove file extension
    modelLabel = modelNames[0].replace(/\.(ifc|ifczip|ifcxml)$/i, "").replace(/[^a-zA-Z0-9_\-\u00C0-\u024F\u1E00-\u1EFF\u0400-\u04FF\u4E00-\u9FFF\uAC00-\uD7AF]/g, "_");
    if (modelLabel.length > 40) modelLabel = modelLabel.substring(0, 40);
  }
  const fileParts = ["Thong_Ke"];
  if (modelLabel) fileParts.push(modelLabel);
  fileParts.push(dateStr);
  if (selectedOnly) fileParts.push("selected");
  const filename = fileParts.join("_") + ".xlsx";

  XLSX.writeFile(wb, filename);
  console.log(`[ExcelExport] Exported ${data.length} records to ${filename}`);
}

function createQuantitySheet(data, grand, scopeLabel) {
  const header = ["Mô hình", "Runtime ID", "Cấu kiện", ...primaryHeaders,
    "Nguồn chiều dài", "Nguồn khối lượng", "Cơ sở diện tích"];
  const rows = [["ĐỊNH LƯỢNG CẤU KIỆN"], [scopeLabel + " · " + primaryNote], header];
  for (const obj of data) {
    rows.push([obj.modelName || obj.modelId, obj.id, obj.name, ...primaryCells(obj),
      obj.lengthSource || "", massSourceLabel(obj), obj.areaBasis || ""]);
  }
  rows.push(["TỔNG CỘNG", "", "", ...primaryCells(grand)]);
  const sheet = XLSX.utils.aoa_to_sheet(rows);
  const lastColumn = header.length - 1;
  sheet["!cols"] = [{ wch: 28 }, { wch: 14 }, { wch: 40 },
    ...quantityWidths.slice(basisHeaders.length), { wch: 50 }, { wch: 50 }, { wch: 26 }];
  sheet["!merges"] = [0, 1].map((row) => ({ s: { r: row, c: 0 }, e: { r: row, c: lastColumn } }));
  sheet["!autofilter"] = { ref: XLSX.utils.encode_range({ s: { r: 2, c: 0 }, e: { r: rows.length - 2, c: lastColumn } }) };
  styleRow(sheet, 0, header.length, S.title);
  styleRow(sheet, 1, header.length, S.info);
  styleRow(sheet, 2, header.length, S.header);
  styleRow(sheet, rows.length - 1, header.length, S.footer);
  return sheet;
}

function createGroupSheet(data, groupBy, label, totals, grand) {
  const groups = Object.create(null);
  for (const obj of data) {
    const key = getGroupKey(obj, groupBy) || "(Không xác định)";
    (groups[key] ??= []).push(obj);
  }

  const rows = [
    [`THỐNG KÊ THEO ${label.toUpperCase()}`],
    [],
    [label, "Số lượng", ...quantityHeaders],
  ];

  for (const key of Object.keys(groups).sort()) {
    rows.push([key, groups[key].length, ...quantityCells(totals(groups[key]))]);
  }

  rows.push([]);
  rows.push(["TỔNG CỘNG", data.length, ...quantityCells(grand)]);

  const ws = XLSX.utils.aoa_to_sheet(rows);
  const groupWidth = rows[2].length;
  ws["!cols"] = [{ wch: 35 }, { wch: 12 }, ...quantityWidths];
  ws["!merges"] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: groupWidth - 1 } }];
  styleRow(ws, 0, groupWidth, S.title); styleRow(ws, 2, groupWidth, S.header);
  let alt = 0;
  for (let i = 3; i < rows.length; i++) {
    const row = rows[i];
    if (!row || row.length === 0) continue;
    const v0 = String(row[0] || "");
    if (v0 === "TỔNG CỘNG") styleRow(ws, i, groupWidth, S.footer);
    else { styleRow(ws, i, groupWidth, alt % 2 === 0 ? S.data : S.dataAlt); alt++; }
  }
  return ws;
}

function getGroupKey(obj, groupBy) {
  switch (groupBy) {
    case "assemblyName": case "assemblyPos": case "assemblyPosCode": case "partPos":
    case "sourceApp": case "modelName": case "level": case "revitCategory": case "revitFamily":
      return obj[groupBy] || "(Không xác định)";
    case "assemblyContainer": return obj.assemblyName || obj.assembly || "(Không xác định)";
    case "name": return obj.name;
    case "group": return obj.group;
    case "objectType": return obj.type || obj.ifcClass || "(Không xác định)";
    case "material": return obj.material;
    case "profile": return obj.profile || "(Không xác định)";
    case "referenceName": return obj.referenceName || "(Không xác định)";
    case "ifcClass": return obj.ifcClass || "(Không xác định)";
    default: return obj.assemblyDisplayName || obj.assembly;
  }
}

function getGroupLabel(groupBy) {
  switch (groupBy) {
    case "assemblyName": return "Assembly Name";
    case "assemblyPos": return "Assembly Pos";
    case "assemblyPosCode": return "Assembly Position Code";
    case "partPos": return "Part Pos";
    case "sourceApp": return "Phần mềm nguồn";
    case "modelName": return "Model";
    case "level": return "Tầng";
    case "revitCategory": return "Revit Category";
    case "revitFamily": return "Revit Family";
    case "assemblyContainer": return "Assembly Container";
    case "name": return "Tên";
    case "group": return "Group";
    case "objectType": return "Object Type";
    case "material": return "Vật liệu";
    case "profile": return "Profile Name";
    case "referenceName": return "Reference Name";
    case "ifcClass": return "IFC Class";
    default: return groupBy;
  }
}

const numericCell = (value) => Number.isFinite(value) && value > 0 ? value : "";

function basisCells(quantity) {
  const { grossVolume, netVolume, grossArea, netArea, grossWeight, netWeight } = quantity;
  return [grossVolume, netVolume, grossArea, netArea, grossWeight, netWeight].map(numericCell);
}

function primaryCells(quantity) {
  return QUANTITIES.map(({ key }) => numericCell(quantity[key]));
}

function quantityCells(quantity) {
  return [...basisCells(quantity), ...primaryCells(quantity)];
}
