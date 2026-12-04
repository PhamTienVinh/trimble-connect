import {
  getAllObjects,
  getFilteredObjects,
  getSelectedObjects,
  getSelectedIds,
  getAssemblyContainerForObject,
  getAssemblyChildren,
  getSavedAssemblyContainers,
  getModelNames,
  setObjectSelection,
  toggleObjectIsolation,
} from "./objectExplorer.js";
import { objectKey } from "./objectCatalog.js";
import { buildStatistics, QUANTITIES } from "./statisticsData.js";
import { renderComponentLabel } from "./componentLabel.js";
import { setCommandText } from "./panelIcons.js";

const SCROLL_BATCH = 48;
const BULK_OPEN_ROWS = 8;
const byId = (id) => document.getElementById(id);
const integer = new Intl.NumberFormat("vi-VN");
const format = new Map(QUANTITIES.map(({ digits }) => [
  digits, new Intl.NumberFormat("vi-VN", { maximumFractionDigits: digits }),
]));
const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[char]);

let result = null;
let groupLimit = SCROLL_BATCH;
let observer;
let exporting = false;
let showScopeTotals = false;
const opened = new Map();

export function initSteelStatistics() {
  const scope = byId("stats-filter-scope");
  const search = byId("stats-search");
  let searchTimer;
  const resetTable = () => {
    groupLimit = SCROLL_BATCH;
    byId("stats-table-container").scrollTop = 0;
    opened.clear();
    updateStatistics();
  };

  for (const element of [scope, byId("stats-group-by")]) element.addEventListener("change", resetTable);
  search.addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(resetTable, 140);
  });
  window.addEventListener("objects-scanned", resetTable);
  window.addEventListener("tab-changed", (event) => {
    if (event.detail === "statistics") updateStatistics();
  });
  window.addEventListener("objects-filtered", () => {
    if (scope.value === "filtered") resetTable();
  });
  window.addEventListener("selection-changed", () => {
    if (!getSelectedIds().size) showScopeTotals = false;
    if (!byId("tab-statistics").classList.contains("active")) return;
    if (scope.value === "selected") updateStatistics();
    else updateSelectionControls();
  });

  byId("stats-metric-switch").addEventListener("click", (event) => {
    const button = event.target.closest("button[data-mode]");
    if (!button) return;
    byId("statistics-results").dataset.mode = button.dataset.mode;
    for (const option of byId("stats-metric-switch").querySelectorAll("button")) {
      option.setAttribute("aria-pressed", String(option === button));
    }
  });
  byId("stats-scope-toggle").addEventListener("click", () => {
    showScopeTotals = !showScopeTotals;
    updateScopeTotalsVisibility();
  });
  if (typeof IntersectionObserver === "function") {
    observer = new IntersectionObserver(loadScrolledRows, {
      root: byId("stats-table-container"),
      rootMargin: "240px 0px",
    });
  }
  byId("btn-export-scope").addEventListener("click", exportExcel);
  byId("btn-container-isolate").addEventListener("click", toggleObjectIsolation);
  byId("btn-stats-select").addEventListener("click", () => {
    const { rows } = getStatistics();
    if (rows.length) setObjectSelection(rows.map(objectKey));
  });
  byId("btn-stats-expand-all").addEventListener("click", () => setAllGroupsExpanded(true));
  byId("btn-stats-collapse-all").addEventListener("click", () => setAllGroupsExpanded(false));
  byId("stats-table-body").addEventListener("click", handleTableClick);
  byId("stats-table-body").addEventListener("change", handleTableSelection);
}

function readStatsScope(scope) {
  if (scope === "selected") return getSelectedObjects();
  if (scope === "filtered") return getFilteredObjects();
  return getAllObjects();
}

function getStatistics() {
  const scope = byId("stats-filter-scope").value;
  const groupBy = byId("stats-group-by").value;
  return buildStatistics(readStatsScope(scope), groupBy, byId("stats-search").value,
    getAssemblyContainerForObject, getAssemblyChildren);
}

function updateStatistics() {
  if (!byId("tab-statistics").classList.contains("active")) return;
  result = getStatistics();
  const { rows, groups, coverage, totals } = result;
  const scope = byId("stats-filter-scope").value;
  const searched = Boolean(byId("stats-search").value.trim());
  if (searched && groups.length === 1 && !opened.has(groups[0].key)) {
    opened.set(groups[0].key, observer ? SCROLL_BATCH : groups[0].rows.length);
  }
  byId("stats-result-count").textContent = integer.format(rows.length) + " đối tượng";
  const metrics = byId("stats-metrics");
  metrics.innerHTML = rows.length ? QUANTITIES.map(({ key, label, unit, gross, net, digits }) =>
    '<div class="stat-overview-metric"><div class="stat-overview-label">' + label + ' <span>' + unit + '</span></div>' +
    metricValues(totals, { key, gross, net, digits }) + '</div>').join("") : "";
  byId("stats-scope-caption").textContent = byId("stats-filter-scope").selectedOptions[0]?.textContent || "";
  byId("stats-group-count").textContent = integer.format(groups.length) + " nhóm";
  const select = byId("btn-stats-select");
  select.disabled = !rows.length;
  setCommandText(select, rows.length ? "Chọn " + integer.format(rows.length) : "Chọn kết quả");
  select.setAttribute("aria-label", "Chọn " + integer.format(rows.length) + " cấu kiện trong kết quả thống kê");
  const missingValues = QUANTITIES.filter(({ key }) => coverage[key])
    .map(({ key, label }) => label.toLocaleLowerCase("vi") + " " + integer.format(coverage[key]));
  byId("stats-quantity-status").textContent = missingValues.length
    ? "Thiếu số liệu ở cấu kiện · " + missingValues.join(" · ") : "";
  byId("btn-export-scope").disabled = exporting || !rows.length;
  const empty = byId("stats-placeholder");
  empty.hidden = rows.length > 0;
  empty.textContent = searched ? "Không tìm thấy nhóm hoặc đối tượng khớp." :
    scope === "selected" ? "Chọn đối tượng trong mô hình hoặc trong tab Đối tượng." :
    scope === "filtered" ? "Bộ lọc ở tab Đối tượng chưa trả về kết quả." :
    "Mở mô hình 3D để xem thống kê.";
  byId("stats-table").hidden = !rows.length;
  renderTable();
}

function metricLine(row, variant, key, digits) {
  const value = row[key] > 0 ? format.get(digits).format(row[key]) : "—";
  return '<span class="metric-line" data-variant="' + variant + '">' +
    (variant === "Gross" || variant === "Net" ? '<small>' + variant + '</small>' : '') +
    '<span>' + value + '</span></span>';
}

function metricValues(row, { key, gross, net, digits }) {
  if (!gross) return metricLine(row, "Length", key, digits);
  return metricLine(row, "Principal", key, digits) + metricLine(row, "Gross", gross, digits) + metricLine(row, "Net", net, digits);
}

function metricCells(row) {
  return QUANTITIES.map(({ key, label, unit, gross, net, digits }) =>
    '<td role="cell" class="stat-metric"><span class="compact-metric-title">' + label + " · " + unit + '</span>' +
    metricValues(row, { key, gross, net, digits }) + '</td>').join("");
}

function countCell(count, heading = false) {
  return '<td role="cell" class="stat-count"' + (heading ? ' aria-label="' + integer.format(count) + ' đối tượng"' : "") +
    '>' + integer.format(count) + '</td>';
}

function groupHtml(group, index) {
  const visible = opened.get(group.key) || 0;
  const title = escapeHtml(group.title);
  const subtitle = group.subtitle ? '<small>' + escapeHtml(group.subtitle) + '</small>' : "";
  const header = '<tr role="row" class="stat-group" data-group-index="' + index + '"><th scope="row" role="rowheader">' +
    '<div class="stat-name-controls"><input type="checkbox" class="stat-checkbox" aria-label="Chọn nhóm ' + title + '">' +
    '<button type="button" class="stat-disclosure" data-toggle-group aria-expanded="' + Boolean(visible) + '">' +
    '<span class="stat-chevron" aria-hidden="true"></span><span class="stat-name"><strong>' + title + '</strong>' + subtitle + '</span></button></div></th>' +
    countCell(group.rows.length, true) + metricCells(group.totals) + '</tr>';
  if (!visible) return header;
  return header + memberRows(group, index, 0, visible) +
    (visible < group.rows.length ? scrollMarker('data-scroll-members="' + index + '"') : "");
}

function memberRows(group, index, start, end) {
  let html = "";
  for (let i = start; i < Math.min(end, group.rows.length); i++) {
    const row = group.rows[i];
    const name = row.name || "Cấu kiện #" + row.id;
    const key = escapeHtml(objectKey(row));
    html += '<tr role="row" class="stat-member" data-group-index="' + index + '" data-member-index="' + i + '"><th scope="row" role="rowheader">' +
      '<div class="stat-name-controls"><input type="checkbox" class="stat-checkbox" aria-label="Chọn ' + escapeHtml(name) + '">' +
      '<button class="component-button stat-inspect-button" type="button" data-inspect-key="' + key + '" data-inspect-anchor="' + key + '">' +
      renderComponentLabel(row, name, { marker: false }) + '</button></div></th>' +
      countCell(1) + metricCells(row) + '</tr>';
  }
  return html;
}

function scrollMarker(attribute) {
  return '<tr class="stats-scroll-marker" ' + attribute + ' aria-hidden="true"><td colspan="' + (QUANTITIES.length + 2) + '"></td></tr>';
}

function observeScrollMarkers() {
  if (observer) {
    for (const marker of byId("stats-table-body").querySelectorAll(".stats-scroll-marker")) observer.observe(marker);
  }
}

function renderTable() {
  const { groups } = result;
  observer?.disconnect();
  const shown = observer ? Math.min(groupLimit, groups.length) : groups.length;
  byId("stats-table-body").innerHTML = groups.slice(0, shown).map(groupHtml).join("") +
    (shown < groups.length ? scrollMarker('data-scroll-groups data-next-index="' + shown + '"') : "");
  updateSelectionControls();
  byId("btn-stats-expand-all").disabled = groups.every((group) => opened.get(group.key));
  byId("btn-stats-collapse-all").disabled = !groups.some((group) => opened.get(group.key));
  observeScrollMarkers();
  window.dispatchEvent(new Event("panel-list-rendered"));
}

function setAllGroupsExpanded(expanded) {
  if (!result) return;
  if (expanded) {
    for (const group of result.groups) {
      if (!opened.get(group.key)) {
        opened.set(group.key, observer ? Math.min(BULK_OPEN_ROWS, group.rows.length) : group.rows.length);
      }
    }
  } else opened.clear();
  renderTable();
}

function loadScrolledRows(entries) {
  const body = byId("stats-table-body");
  const visible = entries.filter((entry) => entry.isIntersecting && body.contains(entry.target));
  if (!visible.length) return;
  for (const { target: marker } of visible) {
    observer.unobserve(marker);
    let remaining = false;
    if (marker.hasAttribute("data-scroll-groups")) {
      const start = Number(marker.dataset.nextIndex);
      const end = Math.min(start + SCROLL_BATCH, result.groups.length);
      marker.insertAdjacentHTML("beforebegin", result.groups.slice(start, end).map((group, i) => groupHtml(group, start + i)).join(""));
      groupLimit = end;
      marker.dataset.nextIndex = end;
      remaining = end < result.groups.length;
    } else {
      const index = Number(marker.dataset.scrollMembers);
      const group = result.groups[index];
      const start = opened.get(group.key);
      const end = Math.min(start + SCROLL_BATCH, group.rows.length);
      marker.insertAdjacentHTML("beforebegin", memberRows(group, index, start, end));
      opened.set(group.key, end);
      remaining = end < group.rows.length;
    }
    if (!remaining) marker.remove();
  }
  updateSelectionControls();
  observeScrollMarkers();
  window.dispatchEvent(new Event("panel-list-rendered"));
}

function handleTableClick(event) {
  const toggle = event.target.closest("[data-toggle-group]");
  if (!toggle) return;
  const index = Number(toggle.closest("tr").dataset.groupIndex);
  const group = result.groups[index];
  if (!group) return;
  if (opened.get(group.key)) opened.set(group.key, 0);
  else opened.set(group.key, observer ? SCROLL_BATCH : group.rows.length);
  const container = byId("stats-table-container");
  const scrollTop = container.scrollTop;
  renderTable();
  container.scrollTop = scrollTop;
  byId("stats-table-body").querySelector('[data-group-index="' + index + '"] [data-toggle-group]')?.focus({ preventScroll: true });
}

function rowsForCheckbox(checkbox) {
  const { groupIndex, memberIndex } = checkbox.closest("tr").dataset;
  const group = result.groups[Number(groupIndex)];
  return memberIndex === undefined ? group.rows : [group.rows[Number(memberIndex)]];
}

function handleTableSelection(event) {
  if (!event.target.matches(".stat-checkbox")) return;
  const selected = new Set(getSelectedIds());
  for (const row of rowsForCheckbox(event.target)) {
    if (event.target.checked) selected.add(objectKey(row));
    else selected.delete(objectKey(row));
  }
  setObjectSelection(selected);
}

function updateSelectionControls() {
  if (!result) return;
  const selected = getSelectedIds();
  updateScopeTotalsVisibility();
  for (const checkbox of byId("stats-table-body").querySelectorAll(".stat-checkbox")) {
    const rows = rowsForCheckbox(checkbox);
    const count = rows.reduce((sum, row) => sum + Number(selected.has(objectKey(row))), 0);
    checkbox.checked = count === rows.length;
    checkbox.indeterminate = count > 0 && count < rows.length;
    checkbox.closest("tr").classList.toggle("stat-selected", count > 0);
  }
}

function updateScopeTotalsVisibility() {
  const hasSelection = getSelectedIds().size > 0;
  if (!hasSelection) showScopeTotals = false;
  const hasResults = Boolean(result?.rows.length);
  const toggle = byId("stats-scope-toggle");
  toggle.hidden = !hasSelection || !hasResults;
  toggle.setAttribute("aria-expanded", String(showScopeTotals));
  byId("stats-metrics").hidden = !hasResults || (hasSelection && !showScopeTotals);
}

async function exportExcel() {
  if (exporting) return;
  const stats = getStatistics();
  if (!stats.rows.length) return;
  const button = byId("btn-export-scope");
  const buttonText = button.querySelector(".button-label-text");
  const scope = byId("stats-filter-scope");
  const groupBy = byId("stats-group-by").value;
  const query = byId("stats-search").value.trim();
  const scopeLabel = scope.selectedOptions[0].textContent + (query ? " · Tìm: " + query : "");
  const selectedOnly = scope.value !== "all" || Boolean(query);
  const assembly = buildStatistics(stats.rows, "assemblyContainer", "", getAssemblyContainerForObject);
  const childrenByAssembly = new Map(assembly.groups.filter((group) => group.containerKey)
    .map((group) => [group.containerKey, group.rows.filter((row) => !row.isAssemblyContainer)]));
  const containers = getSavedAssemblyContainers().filter((container) => childrenByAssembly.has(objectKey(container)));
  const modelNames = getModelNames();
  exporting = true;
  button.disabled = true;
  buttonText.textContent = "Đang xuất…";
  try {
    const { exportToExcel } = await import("./excelExport.js");
    exportToExcel(stats.rows, groupBy, selectedOnly, {
      scopeLabel,
      modelNames,
      savedContainers: containers,
      contributions: stats.contributions,
      getChildrenFn: (modelId, id) => childrenByAssembly.get(objectKey({ modelId, id })) || [],
      summaryGroup: (row) => {
        const { key, title, subtitle } = stats.groupByObject.get(objectKey(row));
        return { key, label: subtitle ? title + " (" + subtitle + ")" : title };
      },
    });
  } catch (error) {
    console.warn("[Statistics] Excel export failed", error);
    byId("stats-quantity-status").textContent = "Chưa xuất được Excel. Hãy thử lại.";
  } finally {
    exporting = false;
    buttonText.textContent = "Xuất Excel";
    button.disabled = !result?.rows.length;
  }
}
