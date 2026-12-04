import test from "node:test";
import assert from "node:assert/strict";
import { NativeLabels, nativeCaption } from "../src/nativeLabels.js";

const entry = modelId => ({
  obj: { id: 14, modelId }, key: modelId + ":14", position: { x: 1.75, y: -2, z: 0.15 },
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
        assert.equal(item.text, entries[0].caption);
        assert.deepEqual(item.end, item.start);
        assert.deepEqual([item.start.positionX, item.start.positionY, item.start.positionZ], [1750, -2000, 150]);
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
