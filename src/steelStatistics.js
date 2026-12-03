import {
  getAllObjects,
  getFilteredObjects,
  getSelectedObjects,
  getSelectedIds,
  getAssemblyContainerForObject,
  getSavedAssemblyContainers,
  getModelNames,
  setObjectSelection,
  toggleObjectIsolation,
} from "./objectExplorer.js";
import { objectKey } from "./objectCatalog.js";
import { buildStatistics, QUANTITIES } from "./statisticsData.js";

const GROUPS_PER_PAGE = 24;
const MEMBERS_PER_BATCH = 30;
const byId = (id) => document.getElementById(id);
const integer = new Intl.NumberFormat("vi-VN");
const format = new Map(QUANTITIES.map(({ digits }) => [
  digits, new Intl.NumberFormat("vi-VN", { maximumFractionDigits: digits }),
]));
const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[char]);

let result = null;
let page = 0;
let exporting = false;
const opened = new Map();

export function initSteelStatistics() {
  const scope = byId("stats-filter-scope");
  const search = byId("stats-search");
  let searchTimer;
  const resetTable = () => {
    page = 0;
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
  byId("stats-prev-page").addEventListener("click", () => changePage(-1));
  byId("stats-next-page").addEventListener("click", () => changePage(1));
  byId("btn-export-scope").addEventListener("click", exportExcel);
  byId("btn-container-isolate").addEventListener("click", toggleObjectIsolation);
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
  return buildStatistics(readStatsScope(scope), groupBy, byId("stats-search").value, getAssemblyContainerForObject);
}

function updateStatistics() {
  if (!byId("tab-statistics").classList.contains("active")) return;
  result = getStatistics();
  const { rows, groups, missing } = result;
  const scope = byId("stats-filter-scope").value;
  const searched = Boolean(byId("stats-search").value.trim());
  if (searched && groups.length === 1 && !opened.has(groups[0].key)) {
    opened.set(groups[0].key, MEMBERS_PER_BATCH);
  }
  byId("stats-result-count").textContent = integer.format(rows.length) + " đối tượng";
  byId("stats-group-count").textContent = integer.format(groups.length) + " nhóm";
  byId("stats-quantity-status").textContent = missing
    ? integer.format(missing) + " đối tượng chưa có số liệu định lượng."
    : "";
  byId("btn-export-scope").disabled = exporting || !rows.length;
  const empty = byId("stats-placeholder");
  empty.hidden = rows.length > 0;
  empty.textContent = searched ? "Không tìm thấy nhóm hoặc đối tượng khớp." :
    scope === "selected" ? "Chọn đối tượng trong mô hình hoặc trong tab Đối tượng." :
    scope === "filtered" ? "Bộ lọc ở tab Đối tượng chưa trả về kết quả." :
    "Mở mô hình 3D để xem thống kê.";
  byId("stats-table").hidden = !rows.length;
  page = Math.min(page, Math.max(0, Math.ceil(groups.length / GROUPS_PER_PAGE) - 1));
  renderTable();
}

function metricCells(row) {
  return QUANTITIES.map(({ label, unit, gross, net, digits }) => {
    const number = format.get(digits);
    const value = (variant, key) => row.isAssemblyContainer
      ? '<span class="metric-line" data-variant="' + variant + '">—</span>'
      : '<span class="metric-line" data-variant="' + variant + '"><small>' + variant + '</small><span>' +
        number.format(row[key] || 0) + '</span></span>';
    return '<td role="cell" class="stat-metric"><span class="compact-metric-title">' + label + " · " + unit + '</span>' +
      value("Gross", gross) + value("Net", net) + '</td>';
  }).join("");
}

function countCell(count, heading = false) {
  return '<td role="cell" class="stat-count"' + (heading ? ' aria-label="' + integer.format(count) + ' đối tượng"' : "") +
    '>' + integer.format(count) + '</td>';
}

function groupHtml(group, index) {
  const visible = opened.get(group.key) || 0;
  const title = escapeHtml(group.title);
  const subtitle = group.subtitle ? '<small>' + escapeHtml(group.subtitle) + '</small>' : "";
  let html = '<tr role="row" class="stat-group" data-group-index="' + index + '"><th scope="row" role="rowheader">' +
    '<div class="stat-name-controls"><input type="checkbox" class="stat-checkbox" aria-label="Chọn nhóm ' + title + '">' +
    '<button type="button" class="stat-disclosure" data-toggle-group aria-expanded="' + Boolean(visible) + '">' +
    '<span class="stat-chevron" aria-hidden="true"></span><span class="stat-name"><strong>' + title + '</strong>' + subtitle + '</span></button></div></th>' +
    countCell(group.rows.length, true) + metricCells(group.totals) + '</tr>';
  if (!visible) return html;
  for (let i = 0; i < Math.min(visible, group.rows.length); i++) {
    const row = group.rows[i];
    const name = escapeHtml(row.name || "Đối tượng #" + row.id);
    const detail = escapeHtml([row.isAssemblyContainer ? "Bản ghi Assembly" : row.ifcClass, row.modelName].filter(Boolean).join(" · "));
    html += '<tr role="row" class="stat-member" data-group-index="' + index + '" data-member-index="' + i + '"><th scope="row" role="rowheader">' +
      '<div class="stat-name-controls"><input type="checkbox" class="stat-checkbox" aria-label="Chọn ' + name + '">' +
      '<span class="stat-name"><strong>' + name + '</strong>' + (detail ? '<small>' + detail + '</small>' : "") + '</span></div></th>' +
      countCell(1) + metricCells(row) + '</tr>';
  }
  if (visible < group.rows.length) {
    const next = Math.min(MEMBERS_PER_BATCH, group.rows.length - visible);
    html += '<tr role="row" class="stat-more"><td role="cell" colspan="5"><button type="button" class="btn-subtle" data-more-group="' + index +
      '">Xem thêm ' + integer.format(next) + ' · còn ' + integer.format(group.rows.length - visible) + '</button></td></tr>';
  }
  return html;
}

function renderTable() {
  const { groups, rows, totals } = result;
  const offset = page * GROUPS_PER_PAGE;
  const pageGroups = groups.slice(offset, offset + GROUPS_PER_PAGE);
  byId("stats-table-body").innerHTML = pageGroups.map((group, i) => groupHtml(group, offset + i)).join("");
  byId("stats-table-footer").innerHTML = rows.length
    ? '<tr role="row"><th scope="row" role="rowheader">Tổng cộng</th>' + countCell(rows.length) + metricCells(totals) + '</tr>'
    : "";
  byId("stats-pagination").hidden = groups.length <= GROUPS_PER_PAGE;
  byId("stats-page-number").textContent = (offset + 1) + "–" + (offset + pageGroups.length) + " / " + integer.format(groups.length) + " nhóm";
  byId("stats-prev-page").disabled = page === 0;
  byId("stats-next-page").disabled = offset + pageGroups.length >= groups.length;
  updateSelectionControls();
}

function changePage(delta) {
  const next = page + delta;
  if (next < 0 || next * GROUPS_PER_PAGE >= result.groups.length) return;
  page = next;
  renderTable();
  byId("stats-table-container").scrollTop = 0;
}

function handleTableClick(event) {
  const more = event.target.closest("[data-more-group]");
  const toggle = event.target.closest("[data-toggle-group]");
  if (!more && !toggle) return;
  const index = Number(more ? more.dataset.moreGroup : toggle.closest("tr").dataset.groupIndex);
  const group = result.groups[index];
  if (!group) return;
  if (more) opened.set(group.key, (opened.get(group.key) || 0) + MEMBERS_PER_BATCH);
  else if (opened.get(group.key)) opened.set(group.key, 0);
  else opened.set(group.key, MEMBERS_PER_BATCH);
  renderTable();
  const focus = more
    ? byId("stats-table-body").querySelector('[data-more-group="' + index + '"]')
    : null;
  (focus || byId("stats-table-body").querySelector('[data-group-index="' + index + '"] [data-toggle-group]'))?.focus({ preventScroll: true });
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
  const inScope = result.rows.reduce((count, row) => count + Number(selected.has(objectKey(row))), 0);
  const display = byId("stats-selection-count");
  display.hidden = inScope === 0;
  display.textContent = integer.format(inScope) + " đã chọn";
  for (const checkbox of byId("stats-table-body").querySelectorAll(".stat-checkbox")) {
    const rows = rowsForCheckbox(checkbox);
    const count = rows.reduce((sum, row) => sum + Number(selected.has(objectKey(row))), 0);
    checkbox.checked = count === rows.length;
    checkbox.indeterminate = count > 0 && count < rows.length;
    checkbox.closest("tr").classList.toggle("stat-selected", count > 0);
  }
}

async function exportExcel() {
  if (exporting) return;
  const stats = getStatistics();
  if (!stats.rows.length) return;
  const button = byId("btn-export-scope");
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
  button.textContent = "Đang xuất…";
  try {
    const { exportToExcel } = await import("./excelExport.js");
    exportToExcel(stats.rows, groupBy, selectedOnly, {
      scopeLabel,
      modelNames,
      savedContainers: containers,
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
    button.textContent = "Xuất Excel";
    button.disabled = !result?.rows.length;
  }
}
