import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "vite";

function makeElement() {
  const element = new EventTarget();
  element.style = {};
  element.value = "";
  element.querySelector = () => null;
  element.querySelectorAll = () => [];
  return element;
}

test("workspace scan inventories both models, retries missing IDs and keeps assembly metadata", async () => {
  const ui = new Map();
  globalThis.document = {
    readyState: "loading",
    addEventListener() {},
    querySelectorAll: () => [],
    getElementById(id) {
      if (!ui.has(id)) ui.set(id, makeElement());
      return ui.get(id);
    },
  };
  globalThis.window = new EventTarget();
  const originalInterval = globalThis.setInterval;
  const intervals = [];
  globalThis.setInterval = (...args) => {
    const interval = originalInterval(...args).unref();
    intervals.push(interval);
    return interval;
  };
  document.getElementById("group-by-select").value = "assemblyContainer";
  const server = await createServer({ server: { middlewareMode: true }, appType: "custom" });
  try {
    const explorer = await server.ssrLoadModule("/src/objectExplorer.js");
    const selectionCalls = [];
    const propertyCalls = [];
    const beam = { id: 7, class: "IfcBeam", product: { name: "Beam 7" }, properties: [
      { name: "Tekla Common", properties: [{ name: "PART_POS", value: "B7" }] },
    ] };
    const wall = { id: 7, class: "IfcWall", product: { name: "Wall 7" }, properties: [
      { name: "Revit Identity", properties: [{ name: "Family", value: "Basic Wall" },
        { name: "Assembly Code", value: "B2010" }, { name: "Type Mark", value: "W-1" }] },
    ] };
    const assembly = { id: 90, class: "IfcElementAssembly", product: { name: "Frame" }, properties: [
      { name: "Tekla Assembly", properties: [{ name: "ASSEMBLY_POS", value: "A-7" }] },
    ] };
    const viewer = {
      getModels: async () => [{ id: "tekla", name: "Steel.ifc" }, { id: "revit", name: "Architecture.rvt" }],
      getObjects: async (selector) => selector
        ? [{ modelId: "revit", objects: [wall] }]
        : [{ modelId: "tekla", objects: [beam, { id: 8, product: { name: "Unclassified" } }] }],
      getHierarchyChildren: async (model, ids, type) => model === "tekla" && type === 4
        ? [{ id: 90, name: "Frame", class: "IfcElementAssembly", children: [{ id: 7, class: "IfcBeam" }] }]
        : [],
      getObjectProperties: async (model, ids) => {
        propertyCalls.push([model, ids]);
        const records = model === "tekla" ? [beam, assembly] : [wall];
        return records.filter(({ id }) => ids.includes(id));
      },
      getSelection: async () => [],
      setSelection: async (selector) => { selectionCalls.push(selector); },
    };
    explorer.initObjectExplorer({}, viewer);
    await explorer.scanObjects();
    assert.equal(explorer.getAllObjects().length, 4);
    assert.deepEqual(explorer.getAllObjects().map(({ modelId, id }) => modelId + ":" + id).sort(),
      ["revit:7", "tekla:7", "tekla:8", "tekla:90"]);
    const unlabeled = explorer.getAllObjects().find(({ id }) => id === 8);
    assert.equal(unlabeled.name, "Unclassified");
    assert.equal(unlabeled.metadataStatus, "Chưa có");
    assert.ok(propertyCalls.some(([model, ids]) => model === "tekla" && ids.length === 1 && ids[0] === 8));
    const beamRecord = explorer.getAllObjects().find(({ ifcClass }) => ifcClass === "IfcBeam");
    assert.equal(beamRecord.assemblyPos, "A-7");
    assert.equal(beamRecord.partPos, "B7");
    assert.equal(beamRecord.sourceApp, "Tekla");
    const wallRecord = explorer.getAllObjects().find(({ modelId }) => modelId === "revit");
    assert.equal(wallRecord.sourceApp, "Revit");
    assert.equal(wallRecord.classification, "B2010");
    assert.equal(wallRecord.assemblyPosCode, "");
    assert.equal(wallRecord.assemblyPos, "");

    document.getElementById("search-input").value = "Wall 7";
    document.getElementById("select-filter-results").dispatchEvent(new Event("click"));
    await new Promise(setImmediate);
    assert.deepEqual(selectionCalls.at(-1), { modelObjectIds: [{ modelId: "revit", objectRuntimeIds: [7] }] });
    assert.equal(explorer.getSelectedObjects()[0].name, "Wall 7");
  } finally {
    for (const interval of intervals) clearInterval(interval);
    await server.close();
    globalThis.setInterval = originalInterval;
    delete globalThis.window;
    delete globalThis.document;
  }
});
