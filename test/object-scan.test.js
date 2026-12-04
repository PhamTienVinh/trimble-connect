import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "vite";

function makeElement() {
  const element = new EventTarget();
  element.style = {};
  element.value = "";
  element.querySelector = () => null;
  element.querySelectorAll = () => [];
  element.setAttribute = () => {};
  element.classList = { contains: () => false, toggle: () => {} };
  element.replaceChildren = () => {};
  element.append = () => {};
  element.selectedOptions = [];
  return element;
}

test("workspace scan inventories both models, retries missing IDs and keeps assembly metadata", async () => {
  const ui = new Map();
  globalThis.document = {
    readyState: "loading",
    addEventListener() {},
    querySelectorAll: () => [],
    createElement(tag) {
      if (tag !== "canvas") return makeElement();
      const ctx = new Proxy({ measureText: (text) => ({ width: text.length * 10 }) }, {
        get: (target, key) => target[key] || (() => {}),
      });
      return Object.assign(makeElement(), { getContext: () => ctx, toDataURL: () => "data:image/png;base64,mock" });
    },
    getElementById(id) {
      if (!ui.has(id)) ui.set(id, id === "label-sample" ? this.createElement("canvas") : makeElement());
      return ui.get(id);
    },
  };
  globalThis.window = new EventTarget();
  window.innerWidth = 730;
  window.screen = { availWidth: 1440, availHeight: 900 };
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
      { name: "Tekla Common", properties: [
        { name: "PART_POS", value: "B7" },
        { name: "ASSEMBLY_WEIGHT", value: 1000 },
        { name: "NetWeight (t)", value: 0.4 },
        { name: "GrossWeight", value: 450, type: 3 },
        { name: "Weight per unit length", value: 5000, type: 3 },
      ] },
      { name: "Qto_BeamBaseQuantities", properties: [
        { name: "Length", value: 6175.125, type: 0 },
        { name: "Width", value: 9800, type: 0 },
        { name: "OuterSurfaceArea", value: "2500000 mm²" },
        { name: "CrossSectionArea", value: "120 cm²" },
        { name: "NetSurfaceArea", value: 2.49, type: 1 },
        { name: "GrossVolume", value: "0,5 m³" },
        { name: "NetVolume", value: "480000000 mm³" },
      ] },
      { name: "Custom", properties: [{ name: "Length (m)", value: 100 }, { name: "NetVolume (m³)", value: 8 }] },
    ] };
    const wall = { id: 7, class: "IfcWall", product: { name: "Wall 7" }, properties: [
      { name: "Revit Identity", properties: [{ name: "Family", value: "Basic Wall" },
        { name: "Assembly Code", value: "B2010" }, { name: "Type Mark", value: "W-1" }] },
      { name: "Materials", properties: [{ name: "Structural Material", value: "Concrete" },
        { name: "Mass Density", value: "2,35 t/m³" }] },
      { name: "Qto_WallBaseQuantities", properties: [{ name: "NetVolume", value: 1.5, type: 2 },
        { name: "GrossVolume", value: 2, type: 2 }, { name: "Length", value: 7200, type: 0 },
        { name: "GrossSideArea", value: 12, type: 1 }, { name: "NetSideArea", value: 10, type: 1 },
        { name: "GrossFootprintArea", value: 20, type: 1 }] },
    ] };
    const assembly = { id: 90, class: "IfcElementAssembly", product: { name: "Frame" }, properties: [
      { name: "Tekla Assembly", properties: [{ name: "ASSEMBLY_POS", value: "A-7" },
        { name: "ASSEMBLY_WEIGHT", value: 1000 }] },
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
    assert.equal(beamRecord.netWeight, 400);
    assert.equal(beamRecord.grossWeight, 450);
    assert.equal(beamRecord.weightSource, "ifc");
    assert.equal(beamRecord.length, 6.175125);
    assert.match(beamRecord.lengthSource, /Qto_BeamBaseQuantities \/ Length/);
    assert.equal(beamRecord.netArea, 2.49);
    assert.equal(beamRecord.grossArea, 2.524);
    assert.ok(Math.abs(beamRecord.netVolume - 0.48) < 1e-12);
    assert.equal(beamRecord.grossVolume, 0.5);
    assert.equal(explorer.getAllObjects().find(({ id }) => id === 90).weight, 1000);
    const wallRecord = explorer.getAllObjects().find(({ modelId }) => modelId === "revit");
    assert.equal(wallRecord.sourceApp, "Revit");
    assert.equal(wallRecord.classification, "B2010");
    assert.equal(wallRecord.assemblyPosCode, "");
    assert.equal(wallRecord.assemblyPos, "");
    assert.equal(wallRecord.density, 2350);
    assert.equal(wallRecord.netWeight, 3525);
    assert.equal(wallRecord.grossWeight, 4700);
    assert.equal(wallRecord.densitySource, "ifc");
    assert.equal(wallRecord.massMaterial, "Bê tông");
    assert.equal(wallRecord.length, 7.2);
    assert.equal(wallRecord.area, 10);
    assert.equal(wallRecord.grossArea, 12);
    assert.equal(wallRecord.areaBasis, "Mặt bên");

    document.getElementById("search-input").value = "Wall 7";
    document.getElementById("select-filter-results").dispatchEvent(new Event("click"));
    await new Promise(setImmediate);
    assert.deepEqual(selectionCalls.at(-1), { modelObjectIds: [{ modelId: "revit", objectRuntimeIds: [7] }] });
    assert.equal(explorer.getSelectedObjects()[0].name, "Wall 7");

    explorer.setObjectSelection(["tekla:7", "revit:7", "tekla:90"]);
    const selectionTotals = document.getElementById("selected-stats").innerHTML;
    assert.equal(document.getElementById("stats-selected-totals").innerHTML, selectionTotals);
    assert.equal(document.getElementById("stats-selected-count").textContent, "3 đã chọn");
    for (const [quantity, value] of [["length", "13,375125"], ["weight", "3.925"], ["area", "12,49"], ["volume", "1,98"]]) {
      assert.match(selectionTotals, new RegExp('data-quantity="' + quantity + '">.*?<dd>' + value.replace(".", "\\.") + "</dd>"));
    }
    explorer.setObjectSelection([]);
    assert.equal(document.getElementById("objects-selection-summary").hidden, true);
    assert.equal(document.getElementById("stats-selection-summary").hidden, true);

    // Both continuous lists extend beyond their former page sizes.
    const modelSize = 160;
    const catalogs = ["tekla", "revit"].map((modelId) => ({
      modelId,
      objects: Array.from({ length: modelSize }, (_, id) => ({
        id: id + 1,
        class: id === 0 ? "IfcElementAssembly" : "IfcBeam",
        product: { name: modelId + (id === 0 ? " assembly" : " beam " + id) },
      })),
    }));
    const [, revitCatalog] = catalogs;
    const setVolume = (index, name, volume) => Object.assign(revitCatalog.objects[index], {
      product: { name },
      properties: [{ name: "Qto_BeamBaseQuantities", properties: [{ name: "NetVolume", value: volume }] }],
    });
    setVolume(1, "THÉP I:BF11-400X372X6X14:6290211", "0,060268 m³");
    revitCatalog.objects[1].properties.push({
      name: "Ifc Material", properties: [{ name: "Name", value: "BF11-400X372X6X14" }],
    });
    setVolume(2, "Dầm bê tông cốt thép", "1000000000 mm³");
    setVolume(3, "Cấu kiện chưa rõ vật liệu", 1);
    setVolume(4, "Bê tông nhẹ", 1);
    setVolume(5, "Vách tầng 1", 2);
    revitCatalog.objects[5].properties.push(
      { name: "Ifc Material", properties: [{ name: "Name", value: "Vách 250" }] },
      { name: "Dimensions", properties: [{ name: "Structural Material", value: "Cast-in-Place Concrete" }] },
    );
    setVolume(6, "Reinforcing Bar for Concrete", 0.01);
    revitCatalog.objects[6].class = "IfcReinforcingBar";
    setVolume(7, "Cột BÊ-TÔNG", 1.25);
    revitCatalog.objects[7].properties.push({
      name: "Ifc Material", properties: [{ name: "Name", value: "COL250X250" }],
    });
    revitCatalog.objects[8].properties = [{ name: "Dimensions", properties: [
      { name: "Arc Length (m)", value: "7,853981633974483" },
      { name: "Length", value: 7000, type: 0 },
      { name: "Perimeter", value: 30000, type: 0 },
     ] }];
    revitCatalog.objects[9].properties = [{ name: "Curve Axis", properties: [
      { name: "Centerline Radius", value: 5000, type: 0 },
      { name: "Sweep Angle", value: 90, type: 4 },
      { name: "Chord Length", value: 7071, type: 0 },
    ] }];
    revitCatalog.objects[10].properties = [{ name: "Dimensions", properties: [
      { name: "Chord Length", value: 7071, type: 0 }, { name: "Perimeter", value: 25000, type: 0 },
      { name: "Width", value: 500, type: 0 }, { name: "CrossSectionArea", value: 3, type: 1 },
    ] }];
    const systemIcon = { id: 42 };
    const icons = new Map([[42, systemIcon]]);
    viewer.getObjects = async () => catalogs;
    viewer.getObjectProperties = async (model, ids) => catalogs.find(({ modelId }) => modelId === model).objects
      .filter(({ id }) => ids.includes(id));
    viewer.getHierarchyChildren = async () => [];
    viewer.getObjectBoundingBoxes = async (model, ids) => ids.filter((id) => id !== modelSize).reverse().map((id) => ({
      id,
      boundingBox: {
        min: { x: id + (model === "tekla" ? 0 : 1000), y: 0, z: 0 },
        max: { x: id + (model === "tekla" ? 0 : 1000), y: 2, z: 1 },
      },
    }));
    viewer.getObjectPositions = async (model, ids) => model === "tekla" && ids.includes(modelSize)
      ? [{ id: modelSize, position: { x: modelSize, y: 1, z: 1 } }]
      : [];
    viewer.addIcon = async (batch) => {
      assert.ok(batch.length <= 16);
      for (const icon of batch) icons.set(icon.id, icon);
    };
    viewer.removeIcon = async (batch) => batch.forEach(({ id }) => icons.delete(id));
    let cameraRequests = 0;
    viewer.getCamera = async () => {
      cameraRequests++;
      throw new Error("camera unavailable");
    };
    document.getElementById("search-input").value = "";
    await explorer.scanObjects();
    const mass = (id) => explorer.getAllObjects().find((obj) => obj.modelId === "revit" && obj.id === id);
    assert.equal(mass(2).material, "BF11-400X372X6X14");
    assert.equal(mass(2).massMaterial, "Thép");
    assert.ok(Math.abs(mass(2).netWeight - 473.1038) < 1e-8);
    assert.equal(mass(2).weightSource, "calculated");
    assert.equal(mass(3).massMaterial, "Bê tông cốt thép");
    assert.equal(mass(3).netWeight, 2500);
    assert.equal(mass(3).densitySource, "default");
    assert.equal(mass(4).netWeight, 7850);
    assert.equal(mass(5).netWeight, 2400);
    assert.equal(mass(6).material, "Vách 250");
    assert.equal(mass(6).massMaterial, "Bê tông");
    assert.equal(mass(6).netWeight, 4800);
    assert.equal(mass(7).massMaterial, "Thép");
    assert.equal(mass(7).netWeight, 78.5);
    assert.equal(mass(8).netWeight, 3000);
    assert.equal(mass(9).netWeight, 0);
    assert.equal(mass(9).length, 7.853981633974483);
    assert.match(mass(9).lengthSource, /Arc Length/);
    assert.equal(mass(10).length, 5 * Math.PI / 2);
    assert.match(mass(10).lengthSource, /bán kính tim/);
    assert.equal(mass(11).length, 0);
    assert.equal(mass(11).area, 0);
    assert.equal(explorer.getAllObjects().length, modelSize * 2);
    assert.equal(document.getElementById("object-tree").innerHTML.match(/data-uid=/g).length, modelSize * 2);
    assert.equal(document.getElementById("object-tree").innerHTML.match(/class="tree-group tree-group-leaf"/g).length, 2,
      "single-record assemblies appear once without a redundant group header");
    const labelManager = await server.ssrLoadModule("/src/labelManager.js");
    labelManager.initLabelManager({}, viewer);
    const power = document.getElementById("btn-toggle-labels");
    document.getElementById("tab-labels").classList.contains = () => true;
    const openTab = () => window.dispatchEvent(new CustomEvent("tab-changed", { detail: "labels" }));
    openTab();
    await until(() => document.getElementById("label-preview-count").textContent === "320");
    document.getElementById("label-settings-button").dispatchEvent(new Event("click"));
    document.getElementById("btn-reset-label-style").dispatchEvent(new Event("click"));
    openTab();
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.deepEqual([...icons.values()], [systemIcon], "opening and editing only updates the panel");
    const displayMode = document.getElementById("label-display-mode");
    displayMode.value = "all";
    displayMode.dispatchEvent(new Event("change"));
    power.dispatchEvent(new Event("click"));
    await until(() => document.getElementById("label-status-text").textContent === "Đã xử lý toàn bộ phạm vi nhãn.");
    assert.equal(icons.size, modelSize * 2, "319 objects plus an unrelated icon");
    assert.equal(document.getElementById("label-preview-list").innerHTML.match(/data-label-index=/g).length, modelSize * 2);
    assert.equal(cameraRequests, 0, "full mode does not depend on camera data");
    assert.equal(new Set([...icons.values()].filter((icon) => icon.position).map((icon) => icon.position.x)).size, modelSize * 2 - 1);
    assert.equal(document.getElementById("label-coverage-note").textContent, "1 chưa có vị trí 3D");
    displayMode.value = "adaptive";
    displayMode.dispatchEvent(new Event("change"));
    await until(() => document.getElementById("label-status-text").textContent.includes("tập nhãn ưu tiên"));
    assert.equal(icons.size, 17, "adaptive fallback displays 16 labels and preserves unrelated icons");
    assert.ok(cameraRequests > 0);
    power.dispatchEvent(new Event("click"));
    await until(() => document.getElementById("label-status-text").textContent === "Nhãn 3D đang tắt");
    assert.deepEqual([...icons.values()], [systemIcon]);
    displayMode.value = "all";
    displayMode.dispatchEvent(new Event("change"));
    let releaseBatch;
    let lateBatches = 0;
    viewer.addIcon = async batch => {
      lateBatches++;
      await new Promise(resolve => { releaseBatch = resolve; });
      batch.forEach(icon => icons.set(icon.id, icon));
    };
    power.dispatchEvent(new Event("click"));
    await until(() => Boolean(releaseBatch));
    power.dispatchEvent(new Event("click"));
    openTab();
    releaseBatch();
    await until(() => document.getElementById("label-status-text").textContent === "Nhãn 3D đang tắt");
    assert.deepEqual([...icons.values()], [systemIcon], "late add is cleaned up even after re-entering the tab");
    assert.equal(lateBatches, 1);
  } finally {
    for (const interval of intervals) clearInterval(interval);
    await server.close();
    globalThis.setInterval = originalInterval;
    delete globalThis.window;
    delete globalThis.document;
  }
});

async function until(predicate) {
  const end = Date.now() + 3000;
  while (!predicate() && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.ok(predicate(), "Viewer operation reached its expected end state");
}
