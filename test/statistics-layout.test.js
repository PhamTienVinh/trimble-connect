import test from "node:test";
import assert from "node:assert/strict";
import { buildStatistics } from "../src/statisticsData.js";
import { readBounds, resolveLabelGeometry } from "../src/labelGeometry.js";

test("statistics searches across assembly and member names and keeps exact totals", () => {
  const containerA = { id: 1, modelId: "a", name: "Cụm dầm", assemblyPos: "A7", isAssemblyContainer: true, grossWeight: 190 };
  const containerB = { ...containerA, modelId: "b" };
  const parts = [
    { id: 2, modelId: "a", name: "Bản mã", grossWeight: 90, netWeight: 80 },
    { id: 3, modelId: "a", name: "Dầm chính", grossWeight: 100 },
    { id: 2, modelId: "b", name: "Bản mã", grossWeight: 110 },
  ];
  const readParent = (part) => part.modelId === "a" ? containerA : containerB;
  const totals = buildStatistics([containerA, containerB, ...parts], "assemblyContainer", "", readParent);
  assert.equal(totals.groups.length, 2);
  assert.equal(totals.rows.length, 5);
  assert.equal(totals.totals.grossWeight, 300);
  const search = buildStatistics([containerA, containerB, ...parts], "assemblyContainer", "a7 ban ma", readParent);
  assert.equal(search.rows.length, 2);
  assert.equal(search.totals.grossWeight, 200);
  assert.equal(search.totals.netWeight, 80);
});

test("geometry validates boxes, retries after failure and drops stale work", async () => {
  assert.equal(readBounds({ boundingBox: { min: [2, 0, 0], max: [1, 0, 0] } }), null);
  assert.equal(readBounds({ boundingBox: { min: [null, 0, 0], max: [1, 0, 0] } }), null);
  const entries = [{ key: "a:7", obj: { id: 7, modelId: "a" } }, { key: "b:7", obj: { id: 7, modelId: "b" } }];
  let requests = 0;
  const viewer = {
    getObjectBoundingBoxes: async (model) => {
      requests++;
      if (model === "a" && requests === 1) throw new Error("retry");
      if (model === "a") return [{ id: 7, boundingBox: { min: [0, 0, 0], max: [2, 2, 2] } }];
      throw new Error("unavailable");
    },
    getObjectPositions: async () => [],
  };
  const result = await resolveLabelGeometry(viewer, entries);
  assert.equal(result.get("a:7").status, "positioned");
  assert.equal(result.get("b:7").status, "unavailable");
  assert.equal(requests, 4);
  assert.equal((await resolveLabelGeometry(viewer, entries, () => false)).size, 0);
  let current = true;
  const slowViewer = {
    async getObjectBoundingBoxes() {
      current = false;
      return [{ id: 7, boundingBox: { min: [0, 0, 0], max: [2, 2, 2] } }];
    },
  };
  assert.equal((await resolveLabelGeometry(slowViewer, entries, () => current)).size, 0);
});
