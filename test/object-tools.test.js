import test from "node:test";
import { DEFAULT_STYLE, inkFor, measureBadge, readStyle } from "../src/labelBadge.js";
import assert from "node:assert/strict";
import XLSX from "xlsx-js-style";
import { buildFieldCatalog, filterObjects, mergePropertySets, objectKey, rawFieldKey, readField } from "../src/objectCatalog.js";
import { makeProjector, placeLabels } from "../src/labelLayout.js";
import { exportToExcel } from "../src/excelExport.js";
import { renderComponentLabel } from "../src/componentLabel.js";
import { buildStatistics } from "../src/statisticsData.js";

const raw = (name, properties) => ({ name, properties: Object.entries(properties).map(([name, value]) => ({ name, value })) });
const tekla = {
  modelId: "tekla", modelName: "Steel.ifc", id: 7, sourceApp: "Tekla", assemblyPos: "A-01", name: "Beam",
  propertySets: [raw("Tekla Controls", { Status: false, Quantity: 0 }), raw("Fabrication", { Status: "Ready" })],
};
const revit = {
  modelId: "revit", modelName: "Architecture.rvt", id: 7, sourceApp: "Revit", assemblyPos: "A-010", name: "Wall",
  revitFamily: "Basic Wall", propertySets: [raw("Revit Identity", { Note: "x".repeat(200) + "Handover" })],
};
const unknown = { modelId: "revit", id: 8, name: "Object #8", metadataStatus: "Chưa có" };
const objects = [tekla, revit, unknown];

test("gives identically named IFC beams distinct visible IDs", () => {
  const beam = { ifcClass: "IFCBEAM", id: 17, modelName: "Steel & Structures.ifc" };
  const first = renderComponentLabel(beam, "THÉP I:BF11-400X372X6X14:6270477");
  const second = renderComponentLabel(beam, "THÉP I:BF11-400X372X6X14:6270899", { marker: false });
  assert.match(first, />THÉP I:BF11-400X372X6X14<\/span>/);
  assert.match(first, /title="ID 6270477">#6270477<\/span>/);
  assert.match(second, /title="ID 6270899">#6270899<\/span>/);
  assert.match(first, /title="IFCBEAM">Dầm<\/span>/);
  assert.match(first, /Steel &amp; Structures\.ifc/);
  assert.match(renderComponentLabel(beam, "Dầm"), /title="ID 17">#17<\/span>/);
});

test("joins exact assembly and qualified filters and retains objects without metadata", () => {
  const status = rawFieldKey("Tekla Controls", "Status");
  const fabrication = rawFieldKey("Fabrication", "Status");
  const quantity = rawFieldKey("Tekla Controls", "Quantity");
  assert.deepEqual(readField(tekla, status), [false]);
  assert.deepEqual(readField(tekla, fabrication), ["Ready"]);
  assert.deepEqual(readField(tekla, quantity), [0]);
  const catalog = buildFieldCatalog(objects).flatMap(([, fields]) => fields);
  assert.ok(catalog.some(([key, , number]) => key === quantity && number));
  assert.ok(catalog.some(([key]) => key === fabrication));
  assert.deepEqual(filterObjects(objects, "", [
    { field: "assemblyPos", operator: "eq", value: "a-01" },
    { field: status, operator: "eq", value: "false" },
    { field: quantity, operator: "lte", value: "0", numeric: true },
  ]).map(objectKey), ["tekla:7"]);
  assert.deepEqual(filterObjects(objects, "handover", []).map(objectKey), ["revit:7"]);
  assert.deepEqual(filterObjects(objects, "", [{ field: "sourceApp", operator: "missing" }]), [unknown]);
  assert.deepEqual(filterObjects(objects, "no match", []), []);
  assert.deepEqual(filterObjects(objects, "", []), objects);
});

test("merged metadata keeps unreturned property sets and fields without overwriting complete values", () => {
  const sets = mergePropertySets([raw("Tekla", { Status: 0 })], [
    raw("Tekla", { Status: 3, Flag: false }), raw("Custom", { Status: "Painted" }),
  ]);
  assert.deepEqual(readField({ propertySets: sets }, rawFieldKey("Tekla", "Status")), [0]);
  assert.deepEqual(readField({ propertySets: sets }, rawFieldKey("Tekla", "Flag")), [false]);
  assert.deepEqual(readField({ propertySets: sets }, rawFieldKey("Custom", "Status")), ["Painted"]);
});

test("finds unaccented Vietnamese terms across object fields while keeping exact marks distinct", () => {
  const records = [
    { ...tekla, name: "Dầm biên · mái", partPos: "Đ-07" },
    { ...revit, name: "Dầm biên · tầng", partPos: "D-07" },
  ];
  assert.deepEqual(filterObjects(records, "dam bien mai d-07", []).map(objectKey), ["tekla:7"]);
  assert.deepEqual(filterObjects(records, "dam bien", [
    { field: "partPos", operator: "eq", value: "D-07" },
  ]).map(objectKey), ["revit:7"]);
});

test("camera projection rejects points behind the camera and layout preserves priority", () => {
  const camera = { position: { x: 0, y: 0, z: 0 }, lookAt: { x: 0, y: 0, z: -1 }, upDirection: { x: 0, y: 1, z: 0 }, projectionType: "ortho", orthoSize: 20 };
  const project = makeProjector(camera, 800, 400);
  const entries = [
    { key: "revit:7", position: { x: 0, y: 0, z: -1 } },
    { key: "tekla:7", position: { x: 1, y: 0.05, z: -2 } },
    { key: "tekla:8", position: { x: 10, y: 0, z: -1 } },
    { key: "behind", position: { x: 0, y: 0, z: 1 } },
  ];
  assert.deepEqual(project(entries[0].position), { x: 400, y: 200 });
  assert.equal(project(entries[3].position), null);
  const layout = placeLabels(entries, project, { width: 800, height: 400, size: 140, limit: 32 });
  assert.deepEqual(layout.map(({ key }) => key), ["revit:7", "tekla:8"]);
  assert.deepEqual(placeLabels(entries, null, { limit: 2 }), entries.slice(0, 2));
});

test("long Vietnamese labels wrap at the chosen font size and layout uses the painted bounds", () => {
  const measured = [];
  const ctx = { measureText(value) {
    const size = Number(this.font.match(/(\d+)px/)[1]);
    measured.push(size);
    return { width: Array.from(value).length * size / 2 };
  } };
  globalThis.document = { createElement: () => ({ getContext: () => ctx }) };
  try {
    const style = readStyle({ fontSize: 28, showDetails: true, enabled: true, bgColor: "invalid" });
    assert.equal(style.bgColor, DEFAULT_STYLE.bgColor);
    assert.equal(style.enabled, undefined);
    assert.equal(inkFor("#fffabc"), "#000000");
    assert.equal(inkFor("#15283b"), "#ffffff");
    const content = { text: "Dầm biên mái HEA-400 ".repeat(8), subText: "S355 · B-12" };
    const badge = measureBadge(content, "DẦM", style);
    assert.equal(badge.lines.length, 2);
    assert.ok(badge.lines[1].endsWith("…"));
    assert.equal(badge.detail, content.subText);
    assert.deepEqual(new Set(measured), new Set([28, 22]));
    const anchor = x => ({ key: x, position: { x, y: 200 }, badge });
    const entries = [anchor(160), anchor(170), anchor(470)];
    assert.deepEqual(placeLabels(entries, p => p, { width: 700, height: 400, limit: 32 }), [entries[0], entries[2]]);
  } finally {
    delete globalThis.document;
  }
});

test("Excel preserves the filtered scope and distinct records sharing a runtime ID", () => {
  const writeFile = XLSX.writeFile;
  let workbook;
  try {
    XLSX.writeFile = (value) => { workbook = value; };
    exportToExcel(objects, "sourceApp", true, { scopeLabel: "Kết quả lọc" });
  } finally {
    XLSX.writeFile = writeFile;
  }
  const summary = XLSX.utils.sheet_to_json(workbook.Sheets["Tổng hợp"], { header: 1 });
  assert.ok(summary.some(([line]) => line === "Chế độ: Kết quả lọc"));
  assert.ok(summary.some(([line]) => line === "Tổng số đối tượng: 3"));
  const detail = XLSX.utils.sheet_to_json(workbook.Sheets["Chi tiết"], { header: 1 });
  assert.deepEqual(detail.filter((row) => row[27] === 7).map((row) => row[26]).sort(), ["Architecture.rvt", "Steel.ifc"]);
  assert.ok(detail.some((row) => row[27] === 8));
});

test("Excel keeps four quantities as numbers, preserves their basis and avoids duplicate assembly totals", () => {
  const header = {
    id: 1, modelId: "tekla", name: "Cụm dầm", isAssemblyContainer: true,
    assemblyWeight: 981.25, assemblyWeightSource: "ifc", length: 12, area: 22, volume: 2,
  };
  const steel = {
    id: 2, modelId: "tekla", name: "THÉP I", weight: 981.25, weightSource: "calculated", density: 7850, massMaterial: "Thép",
    length: 7.85398163397448, lengthSource: "Qto_BeamBaseQuantities / Arc Length", area: 0.000012345, volume: 0.00000012345,
  };
  const concrete = {
    id: 3, modelId: "revit", name: "Vách bê tông", weightSource: "ifc", massMaterial: "Bê tông",
    grossWeight: 4700, netWeight: 3525, grossArea: 12, netArea: 10, grossVolume: 2, netVolume: 1.5, length: 4,
  };
  const missing = { id: 4, modelId: "tekla", name: "Chưa có khối lượng" };
  const getContainer = (row) => row.id === 2 || row.id === 4 ? header : null;
  const writeFile = XLSX.writeFile;
  let workbook;
  const exportRecords = (objects) => {
    const { rows, totals, contributions } = buildStatistics(objects, "assemblyContainer", "", getContainer);
    exportToExcel(rows, "assemblyContainer", true, { contributions, savedContainers: [header], getChildrenFn: () => [steel, missing] });
    const book = XLSX.read(XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }), { type: "buffer" });
    const sheet = (name) => XLSX.utils.sheet_to_json(book.Sheets[name], { header: 1 });
    const expected = [totals.length, totals.weight, totals.area, totals.volume];
    assert.deepEqual(sheet("Định lượng").find(([row]) => row === "TỔNG CỘNG").slice(3, 7), expected);
    assert.deepEqual(sheet("Tổng hợp").find(([row]) => row === "TỔNG CỘNG").slice(8, 12), expected);
    assert.deepEqual(sheet("Theo Vật liệu").find(([row]) => row === "TỔNG CỘNG").slice(8, 12), expected);
    assert.deepEqual(sheet("Assembly Hierarchy").find(([row]) => row === "TỔNG CỘNG").slice(12, 16), expected);
    return sheet;
  };
  try {
    XLSX.writeFile = (value) => { workbook = value; };
    const sheet = exportRecords([header, steel, concrete, missing]);
    const detail = sheet("Chi tiết");
    const byId = (id) => detail.find((row) => row[27] === id);
    assert.deepEqual(sheet("Định lượng").find((row) => row[1] === 2).slice(3, 7),
      [steel.length, steel.weight, steel.area, steel.volume]);
    assert.deepEqual(byId(1).slice(41, 45), [12, 981.25, 22, 2]);
    assert.deepEqual(byId(2).slice(15, 17), ["", ""]);
    assert.deepEqual(byId(2).slice(41, 46), [steel.length, 981.25, steel.area, steel.volume, steel.lengthSource]);
    assert.deepEqual(byId(3).slice(15, 17), [4700, 3525]);
    assert.deepEqual(byId(3).slice(41, 45), [4, 3525, 10, 1.5]);
    assert.equal(byId(2)[39], 7850);
    assert.equal(byId(2)[40], "Thép");
    assert.equal(byId(3)[40], "Bê tông");
    assert.match(byId(2)[38], /Ước tính/);
    assert.equal(byId(4)[15], "");
    assert.equal(byId(4)[38], "Chưa có dữ liệu");
    assert.equal(sheet("Tổng hợp").find(([row]) => row === "TỔNG CỘNG")[9], 4506.25);
    assert.deepEqual(sheet("Theo Assembly Container").find(([row]) => row === "TỔNG CỘNG").slice(14, 18),
      [steel.length, steel.weight, steel.area, steel.volume]);
    const assemblyOnly = exportRecords([header]);
    assert.equal(assemblyOnly("Theo Assembly Container").find(([row]) => row === "TỔNG CỘNG")[15], 981.25);
  } finally {
    XLSX.writeFile = writeFile;
  }
});
