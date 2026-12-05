import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { NativeLabels, nativeCaption } from "../src/nativeLabels.js";
import { makeProjector, placeCallouts } from "../src/labelLayout.js";
import { nativeTextBounds, plateColor, plateImage } from "../src/labelPlate.js";
import { readStyle } from "../src/labelBadge.js";

const entry = modelId => ({
  obj: { id: 14, modelId }, key: modelId + ":14", anchor: { x: 1.75, y: -2, z: 0.15 },
  labelPosition: { x: 2, y: -2, z: 0.4 },
  caption: "DẦM · THÉP BF11\nS355", category: "beam",
});

test("native labels send text and millimetres, match reassigned IDs across models and remove only their annotations", async () => {
  const entries = [entry("tekla"), entry("revit")];
  const unrelated = { id: 7, text: "Ghi chú của dự án" };
  let scene = [unrelated];
  const removed = [];
  const layer = new NativeLabels({
    getTextMarkups: async () => scene,
    addTextMarkup: async payload => {
      for (const item of payload) {
        assert.deepEqual(item.color, { r: 18, g: 52, b: 86, a: 255 });
        assert.equal(item.iconPath, undefined);
        assert.equal(item.text.split("\u2063")[0], entries[0].caption);
        assert.deepEqual(item.end, { positionX: 2000, positionY: -2000, positionZ: 400 });
        assert.deepEqual([item.start.positionX, item.start.positionY, item.start.positionZ], [1750, -2000, 150]);
        assert.equal(item.start.objectId, 14);
      }
      const converted = payload.map((item, index) => ({ ...item, id: 10 + index }));
      scene.push(...converted);
      return converted.reverse();
    },
    removeMarkups: async ids => {
      removed.push(...ids);
      scene = scene.filter(item => !ids.includes(item.id));
    },
  });
  const result = await layer.add(entries, "r1", () => "#123456", () => true);
  assert.deepEqual(result.map(item => [item.key, item.markupId]), [["tekla:14", 10], ["revit:14", 11]]);
  await layer.remove(result.map(item => item.markupId));
  assert.deepEqual(scene, [unrelated]);
  assert.deepEqual(removed, [10, 11]);
  const content = { text: "THÉP BF11", subText: "S355" };
  assert.equal(nativeCaption(content, "DẦM", { addCategoryPrefix: true, showDetails: true }), entries[0].caption);
});

test("native callouts keep their physical tip, avoid ambiguous leaders and reuse stable world positions", () => {
  const camera = { position: { x: 0, y: 0, z: 20 }, lookAt: { x: 0, y: 0, z: 0 }, upDirection: { x: 0, y: 1, z: 0 } };
  const view = { width: 800, height: 500, limit: 32 };
  for (const projectionType of ["ortho", "perspective"]) {
    const project = makeProjector({ ...camera, projectionType, orthoSize: 20 }, 800, 500);
    const anchor = { x: 0, y: 0, z: 0 };
    const first = { key: "A:1", anchor, position: { ...anchor, z: 0.5 }, badge: { width: 100, height: 32 }, leaderScale: 0.5 };
    const entries = [first, { ...first, key: "B:1" }, { ...first, key: "A:2",
      anchor: { ...anchor, x: 6 }, position: { ...anchor, x: 6 } }];
    const results = placeCallouts(entries, project, view, new Map());
    assert.deepEqual(results.map(r => r.key), ["A:1", "A:2"]);
    const [placed] = results;
    assert.equal(placed.anchor, anchor);
    assert.ok(Math.abs(project(placed.position).y - project(placed.labelPosition).y - 18) < 1e-8);
    const active = new Map(results.map(r => [r.key, r]));
    assert.equal(placeCallouts(entries, project, view, active)[0].labelPosition, placed.labelPosition);
    const [fallback] = placeCallouts(entries, null, { limit: 1 }, new Map());
    assert.notDeepEqual(fallback.anchor, fallback.labelPosition);
  }
});

test("label plates reuse images across names, wrap long identifiers, and migrate stored styles", () => {
  const ctx = { measureText: line => ({ width: Array.from(line).length * 8 }) };
  globalThis.document = { baseURI: "https://example.test/extension/index.html?v=2.5.0", createElement: () => ({ getContext: () => ctx }) };
  try {
    const name = "DẦM-BF11-400X372X6X14:6270477".repeat(3);
    const badge = nativeTextBounds(name);
    assert.equal(badge.caption.replaceAll("\n", ""), name);
    assert.ok(badge.caption.includes("\n"));
    assert.ok(badge.side >= badge.height && badge.width >= 200);
    const a = nativeTextBounds("THÉP BF11"), b = nativeTextBounds("THÉP BF12");
    assert.equal(plateImage(a.aspect, plateColor("#15283b"), "right"), plateImage(b.aspect, plateColor("#15283b"), "right"));
    const compact = nativeTextBounds("THÉP I:BF11-400X372X6X14:6290211", 112);
    const point = { x: 0, y: 0, z: 0 };
    const view = { width: 360, height: 500, limit: 16 };
    const project = makeProjector({ position: { x: 0, y: 0, z: 10 }, lookAt: point }, view.width, view.height);
    const layout = placeCallouts([{ key: "beam", position: point, anchor: point, badge: compact }], project, view, new Map());
    assert.equal(layout.length, 1, "a centrally located beam still fits in a narrow camera viewport");
    for (const tone of ["#ffffff", "#101820"]) {
      for (const aspect of [1, 1.5, 2, 3, 4, 6, 8, 12, 16]) {
        for (const direction of ["left", "right"]) {
          const url = new URL(plateImage(aspect, tone, direction));
          assert.ok(url.pathname.startsWith("/extension/label-plates/"));
          const data = readFileSync(new URL("../public/" + url.pathname.slice("/extension/".length), import.meta.url));
          assert.equal(data.subarray(1, 4).toString(), "PNG");
          assert.equal(data.readUInt32BE(16), data.readUInt32BE(20));
        }
      }
    }
    assert.notEqual(plateColor("#ffffff"), plateColor("#15283b"));
    assert.equal(readStyle({ renderer: "native", theme: "category" }).backdrop, true);
    assert.equal(readStyle({ backdrop: false }).backdrop, false);
  } finally { delete globalThis.document; }
});

test("a partial native write is reconciled by owned ID and pick before retrying", async () => {
  const unrelated = { id: 42, text: "Existing" };
  let scene = [unrelated];
  let fail = true;
  const layer = new NativeLabels({
    getTextMarkups: async () => scene,
    addTextMarkup: async batch => {
      if (fail) {
        scene.push(batch[0]);
        throw Error("interrupted");
      }
      scene.push(...batch);
      return batch;
    },
    removeMarkups: async ids => { scene = scene.filter(record => !ids.includes(record.id)); },
  });
  const add = () => layer.add([entry("tekla"), entry("revit")], "r1", () => null, () => true);
  await assert.rejects(add, /interrupted/);
  await layer.reconcilePending();
  assert.deepEqual(scene, [unrelated]);
  fail = false;
  assert.equal((await add()).length, 2);
  assert.equal(scene.length, 3);
});

test("shuffled ID-only receipts map identical captions to their actual models", async () => {
  let scene = [];
  const layer = new NativeLabels({
    getTextMarkups: async () => scene,
    addTextMarkup: async batch => {
      scene = batch.map((mark, index) => ({ ...mark, id: 51 + index }));
      return [{ id: 52 }, { id: 51 }];
    },
    removeMarkups: async ids => { scene = scene.filter(record => !ids.includes(record.id)); },
  });
  const added = await layer.add([entry("tekla"), entry("revit")], "r1", () => null, () => true);
  assert.deepEqual(added.map(record => [record.key, record.markupId]), [["tekla:14", 51], ["revit:14", 52]]);
  await layer.remove([52]);
  assert.equal(scene[0].start.modelId, "tekla");
});

test("live-style readback recovers opaque IDs and normalized picks without claiming pre-existing notes", async () => {
  const prior = { id: "existing", text: "Project note" };
  let scene = [prior];
  const layer = new NativeLabels({
    getTextMarkups: async () => scene,
    addTextMarkup: async marks => {
      scene.push(...marks.map((m, i) => ({ id: "host-" + i, text: m.text, start: {}, end: {} })).reverse());
    },
    removeMarkups: async ids => { scene = scene.filter(record => !ids.includes(record.id)); },
  });
  const added = await layer.add([entry("tekla"), entry("revit")], "r1", () => null, () => true);
  assert.deepEqual(added.map(r => r.markupId), ["host-0", "host-1"]);
  await layer.remove(added.map(r => r.markupId));
  assert.deepEqual(scene, [prior]);
});

test("missing acknowledgements are read back without claiming other marks with the same caption", async () => {
  const input = entry("model");
  const scene = [];
  const layer = new NativeLabels({
    getTextMarkups: async () => scene,
    addTextMarkup: async ([mark]) => { scene.push({ ...mark, id: 73 }, mark); return []; },
    removeMarkups: async ids => { assert.deepEqual(ids, [scene[1].id]); },
  });
  const added = await layer.add([input], "r1", () => null, () => true);
  assert.equal(added.length, 1);
  assert.notEqual(added[0].markupId, 73);
  await layer.remove(added.map(item => item.markupId));
});

test("a different saved view can reuse a markup ID without losing its note when labels turn off", async () => {
  let scene = [];
  const layer = new NativeLabels({
    getTextMarkups: async () => scene,
    addTextMarkup: async items => (scene = items),
    removeMarkups: async () => assert.fail("a replaced note belongs to the current view"),
  });
  const [added] = await layer.add([entry("model")], "first", () => null, () => true);
  scene = [{ ...scene[0], text: "A note in the newly opened view" }];
  await layer.remove([added.markupId]);
  assert.equal(scene.length, 1);
});
