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
    p.modelId, p.objectId, end.modelId, end.objectId, end.positionX, end.positionY, end.positionZ]);
}

// Connect for Browser can assign its own markup ID and normalize the picks.
// An invisible, session-unique suffix survives readback without changing the
// rendered caption. It also distinguishes coincident objects in linked models.
function stamp(id) {
  return "\u2063" + [...id.toString(16)].map(digit => String.fromCharCode(0xfe00 + parseInt(digit, 16))).join("");
}

const receiptId = record => record?.id ?? (typeof record === "number" || typeof record === "string" ? record : undefined);
const validId = id => Number.isSafeInteger(id) || (typeof id === "string" && id.length > 0);
const tokenOf = record => typeof record?.text === "string" ? record.text.match(/\u2063[\ufe00-\ufe0f]+$/u)?.[0] : undefined;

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
    this.lastIssue = "";
  }

  async add(entries, revision, colorFor, isCurrent) {
    if (!this.existing) this.existing = new Set((await this.api.getTextMarkups() || []).map(item => item.id));
    if (!isCurrent()) return [];
    const items = entries.map(entry => {
      while (this.existing.has(this.nextId)) this.nextId++;
      const id = this.nextId++;
      const start = { ...asPick(entry.anchor), modelId: entry.obj.modelId, objectId: entry.obj.id };
      const end = asPick(entry.labelPosition);
      const markup = { id, text: entry.caption + stamp(id), start, end };
      const hex = colorFor(entry.category);
      if (hex) {
        const rgb = parseInt(hex.slice(1), 16);
        markup.color = { r: rgb >> 16, g: (rgb >> 8) & 255, b: rgb & 255, a: 255 };
      }
      return { entry, markup };
    });
    for (const { markup } of items) this.pending.set(markup.id, markup);
    const response = await this.api.addTextMarkup(items.map(item => item.markup));
    const received = Array.isArray(response) ? response : response ? [response] : [];
    const byId = new Map();
    const byPick = new Map();
    const byToken = new Map();
    const remember = record => {
      const id = receiptId(record);
      if (!validId(id) || this.existing.has(id)) return;
      byId.set(id, typeof record === "object" ? record : { id });
      byPick.set(fingerprint(record), record);
      if (tokenOf(record)) byToken.set(tokenOf(record), record);
    };
    for (const record of received) remember(record);
    // Hosts may return only IDs, in a different order. Join their readback
    // to our physical endpoints before associating a plate with an object.
    let readback = [];
    if (items.some(({ markup }) => !byId.has(markup.id) && !byToken.has(stamp(markup.id)) && !byPick.has(fingerprint(markup)))) {
      readback = await this.api.getTextMarkups() || [];
      const uniqueTokens = new Map();
      for (const record of readback) {
        const expected = this.pending.get(record.id);
        if (expected && fingerprint(record) === fingerprint(expected)) byId.set(record.id, record);
        if (byId.has(record.id) && record.start && record.end) remember(record);
        const token = tokenOf(record);
        if (token && !this.existing.has(record.id)) uniqueTokens.set(token, uniqueTokens.has(token) ? null : record);
      }
      for (const [token, record] of uniqueTokens) if (record && !byToken.has(token)) byToken.set(token, record);
    }
    const added = [];
    for (const { entry, markup } of items) {
      const ack = byId.get(markup.id) || byToken.get(stamp(markup.id)) || byPick.get(fingerprint(markup));
      if (!validId(ack?.id) || this.existing.has(ack.id)) continue;
      this.pending.delete(markup.id);
      this.existing.add(ack.id);
      this.owned.set(ack.id, { token: stamp(markup.id), fingerprint: fingerprint(ack.start ? ack : markup) });
      added.push({ key: entry.key, obj: entry.obj, markupId: ack.id, labelPosition: entry.labelPosition, revision });
    }
    if (added.length !== items.length) {
      const describe = record => record && [typeof receiptId(record), Object.keys(Object(record)).join(","),
        "text=" + typeof record.text, "tag=" + Boolean(tokenOf(record))].join(" / ");
      this.lastIssue = "Gửi " + items.length + " · phản hồi " + received.length + " · đọc lại " + readback.length +
        " · " + (describe(received[0]) || describe(readback.at(-1)) || "trống");
    }
    return added;
  }

  async remove(ids) {
    if (!ids.length) return;
    // A saved view can replace the scene and recycle its markup IDs.
    // Check current content before removing anything the project may now own.
    const requested = new Set(ids);
    const records = await this.api.getTextMarkups() || [];
    const current = records.filter(record => {
      const own = this.owned.get(record.id);
      return requested.has(record.id) && own && (own.fingerprint === fingerprint(record) || own.token === tokenOf(record));
    }).map(record => record.id);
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
    const tokens = new Set([...this.pending.keys()].map(stamp));
    const ids = records.filter(record => {
      const requested = this.pending.get(record.id);
      return !this.existing?.has(record.id) && ((requested && fingerprint(record) === fingerprint(requested)) ||
        tokens.has(tokenOf(record)));
    }).map(record => record.id);
    if (ids.length) await this.api.removeMarkups(ids);
    this.pending.clear();
  }
}
