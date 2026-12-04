import {
  getAssemblyContainerForObject,
  getFilteredObjects,
  getObjectByKey,
  getSelectedObjects,
} from "./objectExplorer.js";
import { FILTER_GROUPS, normalizeSearchText, objectKey, propertyEntries, readField } from "./objectCatalog.js";
import { QUANTITIES, toStatisticsObject } from "./statisticsData.js";
import { massSourceLabel } from "./massQuantities.js";
import { icon } from "./panelIcons.js";

const integer = new Intl.NumberFormat("vi-VN");
const quantityNumbers = new Map(QUANTITIES.map(({ key, digits }) =>
  [key, new Intl.NumberFormat("vi-VN", { maximumFractionDigits: digits })]));
const summaryFields = [
  ["partPos", "Mã cấu kiện"], ["assemblyPos", "Mã cụm"], ["assemblyPosCode", "Mã vị trí cụm"],
  ["profile", "Tiết diện"], ["material", "Vật liệu"], ["level", "Tầng"],
  ["revitFamily", "Revit Family"], ["revitType", "Revit Type"], ["revitMark", "Revit Mark"],
];

const stringify = (value) => value == null || value === "" ? "—" :
  typeof value === "object" ? JSON.stringify(value, null, 2) : String(value);
const displayName = (obj) => obj.name || obj.smartName || "Cấu kiện #" + obj.id;

function fieldValue(obj, key) {
  return readField(obj, key).map(stringify).join(" · ");
}

function summaryRows(obj) {
  const parent = obj.isAssemblyContainer ? null : getAssemblyContainerForObject(obj);
  const assembly = parent?.assemblyName || parent?.name || fieldValue(obj, "assemblyName");
  return [
    ["Cụm lắp dựng", assembly],
    ...summaryFields.map(([key, label]) => [label, fieldValue(obj, key)]),
    ["Runtime ID", String(obj.id)],
  ].filter(([, content]) => content);
}

function commonRows(objects) {
  return [["modelName", "Mô hình"], ["sourceApp", "Phần mềm nguồn"], ["ifcClass", "Lớp IFC"], ...summaryFields]
    .flatMap(([key, label]) => {
      const first = fieldValue(objects[0], key);
      if (objects.some((obj) => fieldValue(obj, key) !== first)) return [[label, "Nhiều giá trị"]];
      return first ? [[label, first]] : [];
    });
}

function propertyGroups(obj) {
  const groups = FILTER_GROUPS.map(([name, fields]) => [name, fields.flatMap(([key, label]) => {
    const value = fieldValue(obj, key);
    return value ? [[label, value]] : [];
  })]);
  const raw = new Map();
  for (const [group, property] of propertyEntries(obj)) {
    if (!raw.has(group)) raw.set(group, []);
    const value = stringify(property.value);
    const unit = typeof property.unit === "string" && value !== "—" ? " " + property.unit : "";
    raw.get(group).push([property.name, value + unit]);
  }
  return [...groups, ...raw].filter(([, fields]) => fields.length);
}

function renderFields(rows) {
  const list = document.createElement("dl");
  list.className = "inspector-fields";
  for (const [label, content] of rows) {
    const key = document.createElement("dt");
    key.textContent = label;
    const value = document.createElement("dd");
    value.textContent = content;
    list.append(key, value);
  }
  return list;
}

function renderMeasurement(obj, { key, label, unit, gross, net }) {
  const section = document.createElement("section");
  section.className = key === "weight" ? "inspector-quantity inspector-mass" : "inspector-quantity";
  const heading = document.createElement("h3");
  heading.textContent = key === "weight" && obj.massMaterial ? label + " " + obj.massMaterial.toLocaleLowerCase("vi") : label;
  section.append(heading);
  const number = quantityNumbers.get(key);
  const values = document.createElement("dl");
  values.className = "inspector-quantity-values";
  const variants = [["Gross", obj[gross]], ["Net", obj[net]]].filter(([, value]) => value > 0);
  const rows = variants.length && variants.some(([, value]) => value === obj[key])
    ? variants : [["Giá trị", obj[key]], ...variants];
  for (const [basis, quantity] of rows) {
    if (!(quantity > 0)) continue;
    const pair = document.createElement("div");
    const term = document.createElement("dt");
    const value = document.createElement("dd");
    term.textContent = basis;
    if (rows.length === 1 && basis === "Giá trị") term.hidden = true;
    value.textContent = number.format(quantity) + " " + unit;
    pair.append(term, value);
    values.append(pair);
  }
  if (values.childElementCount) section.append(values);
  let source = "";
  if (!obj[key]) source = "Chưa có dữ liệu";
  else if (key === "weight") {
    source = massSourceLabel(obj);
    if (obj.weightSource === "calculated" && obj.density > 0) source += " · " + number.format(obj.density) + " kg/m³";
  } else if (key === "length") source = obj.lengthSource;
  else if (key === "area" ? obj.areaEstimated : obj.boltEstimated) source = "Ước tính từ kích thước bu lông";
  else if (key === "area") source = obj.areaBasis;
  if (source) {
    const note = document.createElement("p");
    note.textContent = source;
    section.append(note);
  }
  return section;
}

export function initObjectInspector(viewer) {
  const dock = document.getElementById("inspector-dock");
  const overlay = document.getElementById("inspector-overlay");
  const wide = matchMedia("(min-width: 700px)");
  const panel = document.createElement("section");
  panel.id = "object-inspector";
  panel.className = "object-inspector";
  panel.setAttribute("aria-labelledby", "inspector-title");
  panel.innerHTML = `
    <header class="inspector-header">
      <span class="inspector-label">${icon("box")} Thuộc tính cấu kiện</span>
      <button type="button" class="panel-icon-button" data-inspector-close aria-label="Đóng thuộc tính" title="Đóng thuộc tính">${icon("close")}</button>
      <h2 id="inspector-title" tabindex="-1"></h2>
      <p class="inspector-identity"></p>
      <p class="inspector-notice" hidden></p>
    </header>
    <div class="inspector-measurement"></div>
    <div class="inspector-actions">
      <button type="button" class="btn-subtle" data-inspector-zoom>${icon("target")} Đến cấu kiện</button>
      <button type="button" class="btn-subtle" data-inspector-copy>${icon("copy")} Sao chép mã</button>
    </div>
    <div class="inspector-status" role="status" hidden></div>
    <div class="inspector-body"></div>`;
  const by = (selector) => panel.querySelector(selector);
  const body = by(".inspector-body");
  const measurement = by(".inspector-measurement");
  const status = by(".inspector-status");
  let currentKey;
  let selected = [];
  let invoker = null;
  let highlighted = null;
  let tableRow;
  let pendingMount = false;
  let revision = 0;

  function activeTab() {
    return document.querySelector(".tab-content.active");
  }

  function clearMount() {
    panel.remove();
    tableRow?.remove();
    tableRow = null;
    dock.hidden = true;
    overlay.hidden = true;
    highlighted?.removeAttribute("aria-current");
    highlighted = null;
  }

  function mount() {
    if (currentKey === undefined) return;
    const tab = activeTab();
    if (!tab) return;
    const anchor = currentKey && tab.querySelector(`[data-inspect-anchor="${CSS.escape(currentKey)}"]`);
    if (anchor !== highlighted) {
      highlighted?.removeAttribute("aria-current");
      highlighted = anchor;
      highlighted?.setAttribute("aria-current", "true");
    }
    const notice = by(".inspector-notice");
    const outsideFilter = Boolean(currentKey && tab.id === "tab-objects" && !anchor &&
      !getFilteredObjects().some((obj) => objectKey(obj) === currentKey));
    notice.hidden = !outsideFilter;
    notice.textContent = outsideFilter ? "Cấu kiện nằm ngoài bộ lọc hiện tại." : "";

    overlay.hidden = true;
    if (wide.matches) {
      if (panel.parentElement !== dock) dock.append(panel);
      tableRow?.remove();
      tableRow = null;
      dock.hidden = false;
      return;
    }

    dock.hidden = true;
    const visibleAnchor = anchor && !anchor.closest(".collapsed") && anchor.getClientRects().length ? anchor : null;
    const row = visibleAnchor?.closest("tr");
    if (row) {
      if (tableRow?.previousElementSibling !== row) {
        tableRow?.remove();
        tableRow = document.createElement("tr");
        tableRow.className = "stats-inspector-row";
        const cell = tableRow.insertCell();
        cell.colSpan = QUANTITIES.length + 2;
        cell.append(panel);
        row.after(tableRow);
      }
    } else if (visibleAnchor) {
      const preceding = visibleAnchor.closest(".tree-item, .label-preview-item");
      if (preceding.nextElementSibling !== panel) preceding.after(panel);
      tableRow?.remove();
      tableRow = null;
    } else {
      if (panel.parentElement !== overlay) overlay.append(panel);
      overlay.hidden = false;
      tableRow?.remove();
      tableRow = null;
    }
  }

  function scheduleMount() {
    if (pendingMount || currentKey === undefined) return;
    pendingMount = true;
    queueMicrotask(() => {
      pendingMount = false;
      mount();
    });
  }

  function showStatus(message) {
    status.textContent = message;
    status.hidden = !message;
  }

  function renderObject(obj) {
    by("#inspector-title").textContent = displayName(obj);
    by(".inspector-identity").textContent = [obj.modelName, obj.sourceApp, obj.ifcClass].filter(Boolean).join(" · ");
    const quantities = toStatisticsObject(obj);
    measurement.append(...QUANTITIES.map((metric) => renderMeasurement(quantities, metric)));
    body.append(renderFields(summaryRows(obj)));
    const raw = document.createElement("details");
    raw.className = "inspector-raw";
    const groups = propertyGroups(obj);
    raw.innerHTML = `
      <summary>Thuộc tính gốc <span class="small-count">${integer.format(groups.reduce((total, [, fields]) => total + fields.length, 0))}</span></summary>
      <input type="search" aria-label="Tìm trong thuộc tính cấu kiện" placeholder="Tìm tên trường hoặc giá trị…" autocomplete="off">
      <div class="inspector-groups"></div>`;
    const search = raw.querySelector("input");
    const results = raw.querySelector(".inspector-groups");
    function renderMatches() {
      const query = normalizeSearchText(search.value);
      const items = [];
      for (const [name, fields] of groups) {
        const matches = !query || normalizeSearchText(name).includes(query) ? fields :
          fields.filter(([label, value]) => normalizeSearchText(label + " " + value).includes(query));
        if (!matches.length) continue;
        const group = document.createElement("details");
        group.open = Boolean(query) || groups.length === 1;
        const heading = document.createElement("summary");
        heading.textContent = name + " · " + integer.format(matches.length);
        group.append(heading, renderFields(matches));
        items.push(group);
      }
      if (!items.length) {
        const message = document.createElement("p");
        message.textContent = groups.length ? "Không có thuộc tính khớp." : "Viewer chưa trả thuộc tính cho cấu kiện này.";
        items.push(message);
      }
      results.replaceChildren(...items);
    }
    raw.addEventListener("toggle", () => {
      if (raw.open && !results.childElementCount) renderMatches();
    });
    search.addEventListener("input", renderMatches);
    body.append(raw);
  }

  function renderSelection() {
    by("#inspector-title").textContent = integer.format(selected.length) + " cấu kiện đã chọn";
    by(".inspector-identity").textContent = "";
    const shared = document.createElement("details");
    shared.className = "inspector-raw";
    shared.innerHTML = "<summary>Thuộc tính chung</summary>";
    shared.addEventListener("toggle", () => {
      if (shared.open && shared.childElementCount === 1) shared.append(renderFields(commonRows(selected)));
    });
    const chooser = document.createElement("details");
    chooser.className = "inspector-raw";
    chooser.innerHTML = '<summary>Xem một cấu kiện</summary><select aria-label="Cấu kiện đã chọn"></select>';
    const select = chooser.querySelector("select");
    chooser.addEventListener("toggle", () => {
      if (!chooser.open || select.options.length) return;
      select.append(new Option("Chọn cấu kiện…", ""));
      for (const obj of selected) select.append(new Option(displayName(obj) + " · " + (obj.modelName || obj.modelId), objectKey(obj)));
    });
    select.addEventListener("change", () => { if (select.value) show(select.value, invoker); });
    body.append(shared, chooser);
  }

  function show(key, trigger = null, focus = false, reveal = focus) {
    const obj = key && getObjectByKey(key);
    if (!obj && (key !== null || selected.length < 2)) return;
    currentKey = key;
    revision++;
    invoker = trigger || invoker;
    body.replaceChildren();
    measurement.replaceChildren();
    body.scrollTop = 0;
    showStatus("");
    by(".inspector-actions").hidden = !obj;
    if (obj) {
      renderObject(obj);
      if (selected.length > 1) {
        const back = document.createElement("button");
        back.type = "button";
        back.className = "btn-subtle inspector-back";
        back.textContent = "Xem vùng chọn (" + integer.format(selected.length) + ")";
        back.addEventListener("click", () => show(null, invoker, true));
        body.prepend(back);
      }
    } else renderSelection();
    mount();
    window.dispatchEvent(new CustomEvent("inspection-changed", { detail: { key } }));
    if (reveal && !wide.matches && overlay.hidden) panel.scrollIntoView({ block: "start", inline: "nearest" });
    if (focus) {
      const heading = by("#inspector-title");
      heading.focus({ preventScroll: true });
    }
  }

  function close(restoreFocus = false) {
    if (currentKey === undefined) return;
    currentKey = undefined;
    revision++;
    const target = invoker?.isConnected && invoker.getClientRects().length ? invoker : highlighted;
    clearMount();
    window.dispatchEvent(new CustomEvent("inspection-changed", { detail: { key: null } }));
    invoker = null;
    if (restoreFocus) (target?.isConnected ? target : document.querySelector(".tab-btn.active"))?.focus({ preventScroll: true });
  }

  by("[data-inspector-close]").addEventListener("click", () => close(true));
  by("[data-inspector-zoom]").addEventListener("click", async () => {
    const obj = getObjectByKey(currentKey);
    if (!obj) return;
    const request = revision;
    const button = by("[data-inspector-zoom]");
    button.disabled = true;
    try {
      await viewer.setCamera({ modelObjectIds: [{ modelId: obj.modelId, objectRuntimeIds: [obj.id] }] });
      if (revision === request) showStatus("");
    } catch {
      if (revision === request) showStatus("Viewer chưa định vị được cấu kiện. Hãy thử lại.");
    } finally {
      button.disabled = false;
    }
  });
  by("[data-inspector-copy]").addEventListener("click", async () => {
    const obj = getObjectByKey(currentKey);
    if (!obj) return;
    const request = revision;
    const code = fieldValue(obj, "partPos") || fieldValue(obj, "revitMark") || fieldValue(obj, "assemblyPos") || objectKey(obj);
    try {
      await navigator.clipboard.writeText(code);
      if (revision === request) showStatus("Đã sao chép mã.");
    } catch {
      if (revision === request) showStatus("Có thể chọn và sao chép mã trong bảng thuộc tính.");
    }
  });
  panel.addEventListener("keydown", (event) => {
    if (event.key === "Escape") close(true);
  });
  document.getElementById("workspace-panels").addEventListener("click", (event) => {
    const selectionButton = event.target.closest("[data-inspect-selection]");
    if (selectionButton) {
      selected = getSelectedObjects();
      if (selected.length) show(selected.length === 1 ? objectKey(selected[0]) : null, selectionButton, true);
      return;
    }
    const button = event.target.closest("[data-inspect-key]");
    if (button) show(button.dataset.inspectKey, button, true);
  });
  window.addEventListener("object-inspected", ({ detail }) => show(detail.key, detail.trigger, Boolean(detail.trigger)));
  window.addEventListener("selection-changed", ({ detail }) => {
    selected = getSelectedObjects();
    if (detail.source === "viewer") {
      if (selected.length === 1) show(objectKey(selected[0]), null, false, true);
      else if (selected.length > 1 && currentKey === null) show(null);
      else close();
    } else if (currentKey === null) {
      if (!selected.length) close();
      else show(selected.length === 1 ? objectKey(selected[0]) : null);
    }
  });
  window.addEventListener("objects-scanned", () => {
    selected = getSelectedObjects();
    if (currentKey && getObjectByKey(currentKey)) show(currentKey);
    else if (currentKey === null && selected.length > 1) show(null);
    else close();
  });
  for (const event of ["tab-changed", "panel-list-rendered"]) window.addEventListener(event, scheduleMount);
  wide.addEventListener("change", scheduleMount);
}
