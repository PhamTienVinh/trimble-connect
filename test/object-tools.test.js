import test from "node:test";
import assert from "node:assert/strict";
import XLSX from "xlsx-js-style";
import { buildFieldCatalog, filterObjects, mergePropertySets, objectKey, rawFieldKey, readField } from "../src/objectCatalog.js";
import { makeProjector, placeLabels } from "../src/labelLayout.js";
import { exportToExcel } from "../src/excelExport.js";
import { renderComponentLabel } from "../src/componentLabel.js";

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
