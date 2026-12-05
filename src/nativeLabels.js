// TextMarkup picks use millimetres. PointIcon and the geometry cache use metres.
// Keep the full payload until the Viewer acknowledges the batch so a retry can
// reconcile a partial response without removing unrelated annotations.
function asPick(point) {
  return {
    positionX: point.x * 1000, positionY: point.y * 1000, positionZ: point.z * 1000,
  };
}

function fingerprint(markup) {
  const p = markup.start || {};
  const end = markup.end || {};
  return JSON.stringify([markup.text, p.positionX, p.positionY, p.positionZ,
    end.modelId, end.objectId, end.positionX, end.positionY, end.positionZ]);
}

export function nativeCaption(content, category, style) {
  const title = (style.addCategoryPrefix ? category + " · " : "") + content.text;
  return style.showDetails && content.subText ? title + "\n" + content.subText : title;
}

export class NativeLabels {
  constructor(api) {
    this.api = api;
    this.existing = null;
    this.owned = new Map();
    this.nextId = 2 ** 42 + crypto.getRandomValues(new Uint32Array(1))[0] * 1024;
    this.pending = new Map();
  }

  async add(entries, revision, colorFor, isCurrent) {
    if (!this.existing) this.existing = new Set((await this.api.getTextMarkups() || []).map(item => item.id));
    if (!isCurrent()) return [];
    const items = entries.map(entry => {
      while (this.existing.has(this.nextId)) this.nextId++;
      const id = this.nextId++;
      const start = asPick(entry.labelPosition);
      const end = { ...asPick(entry.anchor), modelId: entry.obj.modelId, objectId: entry.obj.id };
      const markup = { id, text: entry.caption, start, end };
      const hex = colorFor(entry.category);
      if (hex) {
        const rgb = parseInt(hex.slice(1), 16);
        markup.color = { r: rgb >> 16, g: (rgb >> 8) & 255, b: rgb & 255, a: 255 };
      }
      return { entry, markup };
    });
    for (const { markup } of items) this.pending.set(markup.id, markup);
    const received = await this.api.addTextMarkup(items.map(item => item.markup)) || [];
    const byId = new Map();
    const byPick = new Map();
    for (const record of received) {
      if (!Number.isSafeInteger(record?.id) || this.existing.has(record.id)) continue;
      byId.set(record.id, record);
      byPick.set(fingerprint(record), record);
    }
    // Hosts may return only IDs, in a different order. Join their readback
    // to our physical endpoints before associating a plate with an object.
    if (items.some(({ markup }) => !byId.has(markup.id) && !byPick.has(fingerprint(markup)))) {
      for (const record of await this.api.getTextMarkups() || []) {
        const expected = this.pending.get(record.id);
        if (expected && fingerprint(record) === fingerprint(expected)) byId.set(record.id, record);
        if (byId.has(record.id) && record.start && record.end) byPick.set(fingerprint(record), record);
      }
    }
    const added = [];
    for (const { entry, markup } of items) {
      const ack = byId.get(markup.id) || byPick.get(fingerprint(markup));
      if (!Number.isSafeInteger(ack?.id) || this.existing.has(ack.id)) continue;
      this.pending.delete(markup.id);
      this.existing.add(ack.id);
      this.owned.set(ack.id, fingerprint(ack.start ? ack : markup));
      added.push({ key: entry.key, obj: entry.obj, markupId: ack.id, labelPosition: entry.labelPosition, revision });
    }
    return added;
  }

  async remove(ids) {
    if (!ids.length) return;
    // A saved view can replace the scene and recycle its markup IDs.
    // Check current content before removing anything the project may now own.
    const requested = new Set(ids);
    const records = await this.api.getTextMarkups() || [];
    const current = records.filter(record => requested.has(record.id) &&
      this.owned.get(record.id) === fingerprint(record)).map(record => record.id);
    if (current.length) await this.api.removeMarkups(current);
    for (const id of ids) {
      this.existing?.delete(id);
      this.owned.delete(id);
    }
    if (!this.owned.size) this.existing = null;
  }

  async reconcilePending() {
    if (!this.pending.size) return;
    const records = await this.api.getTextMarkups();
    const ids = records.filter(record => {
      const requested = this.pending.get(record.id);
      return requested && fingerprint(record) === fingerprint(requested);
    }).map(record => record.id);
    if (ids.length) await this.api.removeMarkups(ids);
    this.pending.clear();
  }
}
