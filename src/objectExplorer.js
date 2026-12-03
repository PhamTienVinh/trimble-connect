/**
 * objectExplorer.js — IFC Object Statistics, Search, Highlight, Isolate & Labels
 *
 * Scans all objects from loaded models, extracts IFC properties,
 * groups them, provides real-time search, 3D highlight/isolate, and labels.
 */

import { onEvent } from "./main.js";
import { buildFieldCatalog, filterObjects, mergePropertySets, objectKey } from "./objectCatalog.js";

// ── State ──
let apiRef = null;
let viewerRef = null;
let allObjects = []; // { id, modelId, name, assembly, group, type, material, volume, weight, area, length, profile, class }
let filteredObjects = [];
let catalogObjects = [];
let catalogById = new Map();
let scanInProgress = null;
let scanAgain = false;
let incompleteModels = new Set();
let filterGroups = buildFieldCatalog([]);
let treePage = 0;
const TREE_PAGE_SIZE = 240;
let selectedIds = new Set(); // Set of "modelId:objectId"
// Assembly hierarchy maps (built during scan)
let assemblyMembershipMap = new Map(); // "modelId:objectId" -> "modelId:assemblyParentId"
let assemblyChildrenMap = new Map(); // "modelId:assemblyParentId" -> Set([objectId1, objectId2, ...])
let assemblyNodeInfoMap = new Map(); // "modelId:assemblyNodeId" -> { id, name, class, modelId, assemblyWeight }
let savedAssemblyContainers = []; // Full IfcElementAssembly objects saved before removal (for display)
let loadedModelNames = []; // Model file names for Excel export
let isolateActive = false;
let searchTimeout = null;
let lastClickedItem = null; // for Shift+click range selection
let lastClickAction = "select"; // "select" or "deselect" — for Shift range
let lastClickedGroupEl = null; // for Shift+click range selection on group headers
let lastGroupClickAction = "select"; // "select" or "deselect" — for group Shift range
let lastClickedSubgroupEl = null; // for Shift+click range selection on subgroup headers
let lastSubgroupClickAction = "select"; // "select" or "deselect" — for subgroup Shift range
let lastClickedSub2groupEl = null; // for Shift+click range selection on sub2group headers
let lastSub2groupClickAction = "select"; // "select" or "deselect" — for sub2group Shift range
let selectionSyncQueue = Promise.resolve();
let selectionSyncVersion = 0;
let isSyncingFromViewer = false; // flag to prevent re-entry during sync
let lastViewerSelectionKey = ""; // dedup key for polling
let selectionFromPanel = false; // true when selection originates from panel click
let shouldScrollToTop = false; // flag to scroll to top after renderTree()

// ── Undo/Redo State ──
let selectionHistory = []; // Stack of Set snapshots (serialized as arrays)
let selectionHistoryIndex = -1; // Current position in history
const MAX_UNDO_HISTORY = 50; // Max number of undo steps
let isUndoRedoAction = false; // Prevent pushing state during undo/redo

// Save the current selection state to the undo history
function pushSelectionState() {
  if (isUndoRedoAction) return; // Don't save during undo/redo

  // If we're not at the end of history, truncate forward history
  if (selectionHistoryIndex < selectionHistory.length - 1) {
    selectionHistory = selectionHistory.slice(0, selectionHistoryIndex + 1);
  }

  // Save current state as a snapshot
  selectionHistory.push([...selectedIds]);

  // Enforce max history limit
  if (selectionHistory.length > MAX_UNDO_HISTORY) {
    selectionHistory.shift();
  }

  selectionHistoryIndex = selectionHistory.length - 1;
  updateUndoRedoButtons();
}

// Undo: restore previous selection state
function undoSelection() {
  if (selectionHistoryIndex <= 0) return; // Nothing to undo

  selectionHistoryIndex--;
  const snapshot = selectionHistory[selectionHistoryIndex];

  isUndoRedoAction = true;
  selectedIds.clear();
  for (const uid of snapshot) {
    selectedIds.add(uid);
  }

  // Update UI
  renderTree();
  updateSummary();
  notifySelectionChanged();
  applyHighlightColors();
  syncSelectionToViewer();
  isUndoRedoAction = false;

  updateUndoRedoButtons();
  console.log(`[ObjectExplorer] Undo → ${selectedIds.size} selected (step ${selectionHistoryIndex + 1}/${selectionHistory.length})`);
}

// Redo: restore next selection state
function redoSelection() {
  if (selectionHistoryIndex >= selectionHistory.length - 1) return; // Nothing to redo

  selectionHistoryIndex++;
  const snapshot = selectionHistory[selectionHistoryIndex];

  isUndoRedoAction = true;
  selectedIds.clear();
  for (const uid of snapshot) {
    selectedIds.add(uid);
  }

  // Update UI
  renderTree();
  updateSummary();
  notifySelectionChanged();
  applyHighlightColors();
  syncSelectionToViewer();
  isUndoRedoAction = false;

  updateUndoRedoButtons();
  console.log(`[ObjectExplorer] Redo → ${selectedIds.size} selected (step ${selectionHistoryIndex + 1}/${selectionHistory.length})`);
}

// Update undo/redo button states (enabled/disabled)
function updateUndoRedoButtons() {
  // Undo/Redo removed as per user request
}




// ── Init ──
export function initObjectExplorer(api, viewer) {
  apiRef = api;
  viewerRef = viewer;

  // Listen for model state changes
  onEvent("viewer.onModelStateChanged", () => {
    console.log("[ObjectExplorer] Model state changed, scanning...");
    scanAgain = Boolean(scanInProgress);
    scanObjects();
  });

  // Listen for TC viewer selection changes
  onEvent("viewer.onSelectionChanged", (data) => {
    // Skip echo events from our own setSelection calls
    if (isSyncingFromViewer) return;
    handleViewerSelectionChanged(data);
  });

  // Backup: poll viewer.getSelection() every 2 seconds to catch missed events
  setInterval(async () => {
    if (isSyncingFromViewer || !viewerRef || allObjects.length === 0) return;
    try {
      const sel = await viewerRef.getSelection();
      if (sel) {
        handleViewerSelectionChanged(sel);
      }
    } catch (e) {
      /* ignore polling errors */
    }
  }, 2000);

  // UI bindings
  const searchInput = document.getElementById("search-input");
  if (searchInput) {
    searchInput.addEventListener("input", onSearchInput);
  }
  
  const searchClearBtn = document.getElementById("search-clear-btn");
  if (searchClearBtn) {
    searchClearBtn.addEventListener("click", clearSearch);
  }
  document.getElementById("objects-prev-page").addEventListener("click", () => {
    treePage--;
    shouldScrollToTop = true;
    renderTree();
  });
  document.getElementById("objects-next-page").addEventListener("click", () => {
    treePage++;
    shouldScrollToTop = true;
    renderTree();
  });
  document.getElementById("add-object-filter").addEventListener("click", () => addFilterRow());
  document.getElementById("clear-object-filters").addEventListener("click", () => {
    document.getElementById("object-filter-rows").replaceChildren();
    clearSearch();
  });
  document.getElementById("select-filter-results").addEventListener("click", () => {
    applyObjectFilters();
    pushSelectionState();
    selectedIds = new Set(filteredObjects.map(objectKey));
    selectionFromPanel = true;
    updateSummary();
    renderTree();
    notifySelectionChanged();
    syncSelectionToViewer();
  });
  
  const groupBySelect = document.getElementById("group-by-select");
  if (groupBySelect) {
    groupBySelect.addEventListener("change", renderTree);
  }
  
  const isolateBtn = document.getElementById("btn-isolate");
  if (isolateBtn) {
    isolateBtn.addEventListener("click", toggleIsolate);
  }
  
  const resetBtn = document.getElementById("btn-reset");
  if (resetBtn) {
    resetBtn.addEventListener("click", resetAll);
  }
  
  const refreshBtn = document.getElementById("btn-refresh");
  if (refreshBtn) {
    refreshBtn.addEventListener("click", scanObjects);
  }
  

  
  const collapseBtn = document.getElementById("btn-collapse-all");
  if (collapseBtn) {
    collapseBtn.addEventListener("click", collapseAll);
  }
  
  const expandBtn = document.getElementById("btn-expand-all");
  if (expandBtn) {
    expandBtn.addEventListener("click", expandAll);
  }

  // Undo/Redo removed

  // Initialize undo/redo button states
  updateUndoRedoButtons();
}

// ── Export data for statistics module ──
export function getAllObjects() {
  return catalogObjects;
}
export function getFilteredObjects() {
  return filteredObjects;
}
export function getSelectedIds() {
  return selectedIds;
}
export function getSelectedObjects() {
  return [...selectedIds].map((key) => catalogById.get(key)).filter(Boolean);
}
export function getSavedAssemblyContainers() {
  return savedAssemblyContainers;
}

export function getModelNames() {
  return loadedModelNames;
}

// ══════════════════════════════════════════════════════════════════════════════
// ── PUBLIC API: Assembly Container Information ──
// ══════════════════════════════════════════════════════════════════════════════
// 
// These functions help identify which IfcElementAssembly container a child object
// belongs to, and provide information about assembly relationships.
//

/**
 * Get the IfcElementAssembly container information for a child object
 * @param {Object} obj - The object to query
 * @returns {Object|null} Container info: { id, modelId, name, assemblyPos, assemblyName, assemblyPosCode }
 *                        or null if the object is not part of an assembly
 */
export function getAssemblyContainerForObject(obj) {
  if (!obj) return null;
  
  const objectKey = `${obj.modelId}:${obj.id}`;
  const assemblyKey = assemblyMembershipMap.get(objectKey);
  
  if (!assemblyKey) return null;
  
  // Get the assembly container info from nodeInfoMap
  const nodeInfo = assemblyNodeInfoMap.get(assemblyKey);
  if (!nodeInfo) return null;
  
  return {
    id: nodeInfo.id,
    modelId: nodeInfo.modelId,
    name: nodeInfo.name,
    ifcClass: nodeInfo.class,
    assemblyPos: nodeInfo.assemblyPos,
    assemblyName: nodeInfo.assemblyName,
    assemblyPosCode: nodeInfo.assemblyPosCode,
    assemblyWeight: nodeInfo.assemblyWeight || 0,
  };
}

/**
 * Get all children of a specific IfcElementAssembly container
 * @param {string} modelId - The model ID
 * @param {number} containerId - The IfcElementAssembly object ID
 * @returns {Array} Array of child objects that belong to this container
 */
export function getAssemblyChildren(modelId, containerId) {
  const containerKey = `${modelId}:${containerId}`;
  const childIds = assemblyChildrenMap.get(containerKey);
  
  if (!childIds || childIds.size === 0) return [];
  
  // Use Map lookup instead of find() for O(1) per child
  const children = [];
  for (const childId of childIds) {
    const key = `${modelId}:${childId}`;
    const obj = catalogById.get(key);
    if (obj) children.push(obj);
  }
  
  return children;
}

/**
 * Get raw child IDs for an assembly container (does NOT require children to be in allObjects)
 * Use this for isolate/selection operations where raw IDs are needed
 */
export function getAssemblyChildIds(modelId, containerId) {
  const containerKey = `${modelId}:${containerId}`;
  const childIds = assemblyChildrenMap.get(containerKey);
  if (!childIds) return [];
  return [...childIds]; // Return array of numeric IDs
}

/**
 * Get all assembly containers (IfcElementAssembly nodes) with their info
 * @returns {Array} Array of container info objects
 */
export function getAssemblyContainers() {
  const containers = [];
  for (const [key, nodeInfo] of assemblyNodeInfoMap) {
    containers.push({
      key,
      id: nodeInfo.id,
      modelId: nodeInfo.modelId,
      name: nodeInfo.name,
      ifcClass: nodeInfo.class,
      assemblyPos: nodeInfo.assemblyPos,
      assemblyName: nodeInfo.assemblyName,
      assemblyPosCode: nodeInfo.assemblyPosCode,
      assemblyWeight: nodeInfo.assemblyWeight || 0,
      childCount: (assemblyChildrenMap.get(key) || new Set()).size,
    });
  }
  return containers;
}

// ── Object Scanning ──
export function scanObjects() {
  if (!scanInProgress) {
    scanInProgress = (async () => {
      do {
        scanAgain = false;
        await scanCurrentModels();
      } while (scanAgain);
    })().finally(() => { scanInProgress = null; });
  }
  return scanInProgress;
}

async function scanCurrentModels() {
  showLoading(true, "Đang kết nối mô hình 3D...");
  allObjects = [];
  incompleteModels = new Set();

  try {
    // Get all loaded models
    let models = [];
    try {
      models = await viewerRef.getModels("loaded") || [];
    } catch (e) {
      console.warn("[ObjectExplorer] getModels failed:", e);
      try {
        models = await viewerRef.getModels() || [];
      } catch (e2) {
        console.warn("[ObjectExplorer] getModels() also failed:", e2);
      }
    }

    models = models.filter((model) => model?.id && (!model.state || model.state === "loaded"));
    // Save model names for Excel export and object tagging
    loadedModelNames = models.map(m => m.name || m.fileName || m.id || "").filter(n => n);
    const modelNameMap = new Map();
    for (const m of models) {
      if (m && m.id) {
        modelNameMap.set(m.id, m.name || m.fileName || m.id || "");
      }
    }
    console.log("[ObjectExplorer] Loaded model names:", loadedModelNames);

    showLoading(true, "Đang đọc danh sách cấu kiện từ viewer...");

    const objectsByModel = new Map(models.map(({ id }) => [id, new Map()]));
    function remember(records, expectedModel) {
      for (const { modelId, objects } of records || []) {
        if (!modelId || (expectedModel && modelId !== expectedModel)) continue;
        if (!objectsByModel.has(modelId)) objectsByModel.set(modelId, new Map());
        const entries = objectsByModel.get(modelId);
        for (const record of objects || []) {
          const id = typeof record === "number" ? record : record?.id;
          if (!Number.isInteger(id)) continue;
          if (!entries.has(id) || typeof record === "object") entries.set(id, record);
        }
      }
    }
    try {
      remember(await viewerRef.getObjects());
    } catch (error) {
      console.warn("[ObjectExplorer] Could not enumerate workspace objects", error);
    }

    for (const [modelId, entries] of objectsByModel) {
      if (!entries.size) {
        try {
          remember(await viewerRef.getObjects({ modelObjectIds: [{ modelId }] }), modelId);
        } catch (error) {
          console.warn("[ObjectExplorer] Could not enumerate model", modelId, error);
        }
      }
      if (!entries.size) {
        incompleteModels.add(modelId);
        for (const hierarchy of [1, 2, 4]) {
          try {
            const pending = [...await viewerRef.getHierarchyChildren(modelId, [0], hierarchy, true) || []];
            while (pending.length) {
              const node = pending.pop();
              if (Number.isInteger(node?.id) && !entries.has(node.id)) {
                entries.set(node.id, { id: node.id, class: node.class, product: { name: node.name } });
              }
              if (node?.children) pending.push(...node.children);
            }
          } catch (error) {
            console.warn("[ObjectExplorer] Could not enumerate hierarchy", modelId, hierarchy, error);
          }
        }
      }
      await fetchAndParseProperties(modelId, [...entries.keys()], entries);
    }
    for (const id of objectsByModel.keys()) {
      if (!modelNameMap.has(id)) models.push({ id });
    }

    // Deduplicate: keep only unique modelId:objectId (prefer the one with more data)
    const seen = new Map();
    for (const obj of allObjects) {
      const key = `${obj.modelId}:${obj.id}`;
      const existing = seen.get(key);
      if (!existing) {
        seen.set(key, obj);
      } else {
        // Keep the entry with more physical data
        // Score includes: volume, weight, area, assembly info, profile, bolt info
        const existingScore = 
          (existing.volume > 0 ? 3 : 0) +
          (existing.weight > 0 ? 2 : 0) +
          (existing.area > 0 ? 2 : 0) +
          (existing.assemblyPos ? 2 : 0) +
          (existing.profile ? 1 : 0) +
          (existing.isTeklaBolt ? 2 : 0) +
          (existing.isTekla ? 1 : 0);
        
        const newScore = 
          (obj.volume > 0 ? 3 : 0) +
          (obj.weight > 0 ? 2 : 0) +
          (obj.area > 0 ? 2 : 0) +
          (obj.assemblyPos ? 2 : 0) +
          (obj.profile ? 1 : 0) +
          (obj.isTeklaBolt ? 2 : 0) +
          (obj.isTekla ? 1 : 0);
        
        if (newScore > existingScore) {
          seen.set(key, obj);
        }
      }
    }
    const beforeDedup = allObjects.length;
    allObjects = Array.from(seen.values());
    if (beforeDedup !== allObjects.length) {
      console.log(`[ObjectExplorer] Deduplicated: ${beforeDedup} → ${allObjects.length} objects (removed ${beforeDedup - allObjects.length} duplicates)`);
    }

    // Build IFC hierarchy-based assembly map (like TC Windows)
    await buildAssemblyHierarchyMap(models);

    // ── KEY STEP: Fetch properties directly from IfcElementAssembly containers ──
    // TC API does NOT inherit properties from parent to children.
    // We must explicitly fetch the parent container's properties (ASSEMBLY_POS, etc.)
    // and propagate them to children ourselves.
    await fetchAssemblyContainerProperties();
    for (const obj of allObjects) {
      obj.modelName ||= modelNameMap.get(obj.modelId) || obj.modelId;
      if (!obj.sourceApp && obj.modelName.toLowerCase().endsWith(".rvt")) obj.sourceApp = "Revit";
      obj.sourceApp ||= "Chưa xác định";
    }

    enrichAssemblyFromHierarchy();
    assignAssemblyInstances();
    buildAssemblyDisplayNames();

    // Step 3: Remove ALL IfcElementAssembly containers from allObjects
    // BUT save full objects for assembly grouping display (container headers)
    const beforeAssemblyDedup = allObjects.length;
    savedAssemblyContainers = [];
    allObjects = allObjects.filter((obj) => {
      const cls = (obj.ifcClass || "").toLowerCase();
      if (cls === "ifcelementassembly" || cls.includes("elementassembly")) {
        // Save the FULL object (with all parsed properties) for display purposes
        savedAssemblyContainers.push({ ...obj, isAssemblyAggregate: true, isAssemblyContainer: true });
        return false; // REMOVE — container, not a real 3D object
      }
      return true;
    });

    // ── Estimate bolt quantities ──
    // Bolts (IfcMechanicalFastener) typically have no volume/weight/area.
    // Estimate from bolt dimensions: V ≈ π×(d/2)²×L, W = V × 7850
    let boltsEstimated = 0;
    for (const obj of allObjects) {
      if (!obj.isTeklaBolt) continue;
      if (obj.weight > 0 || obj.volume > 0) continue; // already has data
      
      // Parse bolt diameter (mm) and length (mm)
      const diameter = parseBoltDimension(obj.boltSize);
      const length = parseBoltDimension(obj.boltLength);
      
      if (diameter > 0 && length > 0) {
        const dMeters = diameter / 1000;
        const lMeters = length / 1000;
        const boltVolume = Math.PI * Math.pow(dMeters / 2, 2) * lMeters;
        const count = obj.boltCount > 0 ? obj.boltCount : 1;
        obj.volume = boltVolume * count;
        obj.weight = obj.volume * 7850;
        obj.area = Math.PI * dMeters * lMeters * count;
        obj.boltEstimated = true;
        obj.weightSource = "calculated";
        boltsEstimated++;
      } else if (diameter > 0) {
        const dMeters = diameter / 1000;
        const estimatedLength = diameter * 3;
        const lMeters = estimatedLength / 1000;
        const boltVolume = Math.PI * Math.pow(dMeters / 2, 2) * lMeters;
        const count = obj.boltCount > 0 ? obj.boltCount : 1;
        obj.volume = boltVolume * count;
        obj.weight = obj.volume * 7850;
        obj.area = Math.PI * dMeters * lMeters * count;
        obj.boltEstimated = true;
        obj.weightSource = "calculated";
        boltsEstimated++;
      }
    }
    if (boltsEstimated > 0) {
      console.log(`[ObjectExplorer] ✓ Estimated quantities for ${boltsEstimated} bolt objects from dimensions`);
    }

    catalogObjects = [...allObjects, ...savedAssemblyContainers];
    catalogById = new Map(catalogObjects.map((obj) => [objectKey(obj), obj]));
    selectedIds = new Set([...selectedIds].filter((key) => catalogById.has(key)));
    selectionHistory = [[...selectedIds]];
    selectionHistoryIndex = 0;
    filterGroups = buildFieldCatalog(catalogObjects);
    document.querySelectorAll(".object-filter-row").forEach(refreshFilterFields);
    applyObjectFilters();
    const missing = catalogObjects.filter((obj) => obj.metadataStatus !== "Đã đọc").length;
    const status = [];
    if (missing) status.push(missing.toLocaleString("vi-VN") + " đối tượng thiếu thuộc tính");
    if (incompleteModels.size) status.push(incompleteModels.size + " model chưa xác nhận đủ ID");
    document.getElementById("object-scan-status").textContent = status.join(" · ");

    // Notify statistics module
    window.dispatchEvent(
      new CustomEvent("objects-scanned", { detail: catalogObjects }),
    );
  } catch (error) {
    console.error("[ObjectExplorer] Scan failed:", error);
    document.getElementById("object-scan-status").textContent = "Quét model thất bại. Kết quả đang hiển thị từ lần quét trước." ;
  } finally {
    showLoading(false);
  }
}

// ── Fetch properties in batches (with adaptive batching, concurrency limit, and live progress) ──
async function fetchAndParseProperties(modelId, objectIds, inlineObjects) {
  const isLargeModel = objectIds.length > 5000;
  const BATCH_SIZE = isLargeModel ? 250 : 150;
  const CONCURRENCY = 4;
  let processed = 0;

  for (let i = 0; i < objectIds.length; i += BATCH_SIZE * CONCURRENCY) {
    const chunkPromises = [];
    for (let c = 0; c < CONCURRENCY; c++) {
      const start = i + c * BATCH_SIZE;
      if (start >= objectIds.length) break;
      const batch = objectIds.slice(start, start + BATCH_SIZE);
      chunkPromises.push(fetchSingleBatchWithRetry(modelId, batch, inlineObjects));
    }
    const chunkResults = await Promise.all(chunkPromises);
    for (const results of chunkResults) {
      for (const obj of results) {
        allObjects.push(obj);
      }
    }

    processed = Math.min(i + BATCH_SIZE * CONCURRENCY, objectIds.length);
    const pct = Math.round((processed / objectIds.length) * 100);
    showLoading(true, `Đang quét mô hình: ${processed.toLocaleString()} / ${objectIds.length.toLocaleString()} cấu kiện (${pct}%)...`);
    
    // Nhường quyền cho browser event loop để UI không bị đơ và giải phóng bộ nhớ tạm
    await new Promise((r) => setTimeout(r, 0));
  }
}

async function fetchSingleBatchWithRetry(modelId, batch, inlineObjects) {
  const found = new Map();
  async function fetchProperties(ids) {
    try {
      const records = await viewerRef.getObjectProperties(modelId, ids);
      for (const record of records || []) {
        if (Number.isInteger(record?.id)) found.set(record.id, record);
      }
    } catch (error) {
      console.warn("[ObjectExplorer] Could not fetch property batch", modelId, ids.length, error);
    }
  }

  await fetchProperties(batch);
  const missing = batch.filter((id) => !found.has(id));
  for (let start = 0; start < missing.length; start += 50) {
    await fetchProperties(missing.slice(start, start + 50));
  }

  return batch.map((id) => {
    const source = found.get(id);
    const inlineRecord = inlineObjects.get(id);
    const inline = typeof inlineRecord === "object" ? inlineRecord : undefined;
    const record = source ? {
      ...inline,
      ...source,
      class: source.class || inline?.class,
      product: { ...inline?.product, ...source.product },
      properties: mergePropertySets(source.properties || [], inline?.properties || []),
    } : inline || { id };
    const parsed = parseObjectProperties(record, modelId);
    parsed.metadataStatus = source?.properties?.length ? "Đã đọc" : inline?.properties?.length ? "Một phần" : "Chưa có";
    return parsed;
  });
}

// ── Centralized Assembly Property Classifier ──
// Classifies any IFC property name into assembly categories.
// Returns: "pos" | "name" | "code" | "mark" | "generic" | null
//
// Tekla exports assembly properties in multiple formats:
//   1. Direct: "ASSEMBLY_POS", "ASSEMBLY_NAME", "ASSEMBLY_POSITION_CODE"
//   2. Prefixed: "Tekla.ASSEMBLY_POS", "Tekla Common/ASSEMBLY_POS"
//   3. ASSEMBLY. prefix on children: "ASSEMBLY.ASSEMBLY_POS" (inherits from parent assembly)
//   4. User-defined labels: "Assembly Pos", "Asm Pos", etc.
//   5. Slash-separated: "TeklaCommon/ASSEMBLY_POS"
function classifyAssemblyProperty(rawPropName) {
  if (!rawPropName) return null;

  // Strip ALL prefix notations:
  // "Tekla.ASSEMBLY_POS" → "ASSEMBLY_POS"
  // "TeklaCommon/ASSEMBLY_POS" → "ASSEMBLY_POS"
  // "ASSEMBLY.ASSEMBLY_POS" → "ASSEMBLY_POS"
  // "Pset_TeklaCommon/ASSEMBLY.ASSEMBLY_POS" → "ASSEMBLY_POS"
  // "ASSEMBLY_NAME.ASSEMBLY_POS" → "ASSEMBLY_POS" (compound names)
  let cleanName = rawPropName;
  
  // First strip path-like prefixes (slashes)
  const lastSlash = rawPropName.lastIndexOf("/");
  if (lastSlash > 0 && lastSlash < rawPropName.length - 1) {
    cleanName = rawPropName.substring(lastSlash + 1);
  }
  
  // Then strip ASSEMBLY. prefix (Tekla uses this for child-to-parent inheritance)
  // Handle nested: "ASSEMBLY.ASSEMBLY.ASSEMBLY_POS" → "ASSEMBLY_POS"
  while (cleanName.toUpperCase().startsWith("ASSEMBLY.")) {
    cleanName = cleanName.substring(9); // len("ASSEMBLY.") = 9
  }
  
  // Handle compound dot-separated patterns like "ASSEMBLY_NAME.ASSEMBLY_POS"
  // Take the last dot-segment if it looks like a known assembly property
  const lastDot = cleanName.lastIndexOf(".");
  if (lastDot > 0 && lastDot < cleanName.length - 1) {
    const afterDot = cleanName.substring(lastDot + 1);
    const afterDotNorm = afterDot.toLowerCase().replace(/[\s_\-]/g, "");
    // Only strip the prefix if the suffix looks like a known assembly property
    if (
      afterDotNorm.startsWith("assembly") ||
      afterDotNorm.startsWith("castunit") ||
      afterDotNorm === "mainpartpos" ||
      afterDotNorm === "mainpartposition" ||
      afterDotNorm === "mainpartmark" ||
      afterDotNorm === "positioncode" ||
      afterDotNorm === "preliminarymark"
    ) {
      cleanName = afterDot;
    } else {
      cleanName = cleanName.substring(lastDot + 1);
    }
  }

  // Normalize: lowercase, remove spaces, underscores, dots, hyphens
  const norm = cleanName.toLowerCase().replace(/[\s_.\-]/g, "");

  // ── ASSEMBLY_POS detection ──
  if (
    norm === "assemblypos" ||
    norm === "assemblyposition" ||
    norm === "asmpos" ||
    norm === "asmposition"
  ) {
    if (!norm.includes("code") && !norm.includes("prefix") && !norm.includes("number")) {
      return "pos";
    }
  }

  // ── ASSEMBLY_MARK detection ──
  // Also recognizes "assembly/cast unit mark" (Tekla cast unit naming convention)
  if (
    norm === "assemblymark" ||
    norm === "assemblemark" ||
    norm === "asmmark" ||
    norm === "castunitmark" ||
    norm === "assemblycastunitmark"
  ) {
    return "mark";
  }

  // ── ASSEMBLY_NAME detection ──
  if (
    norm === "assemblyname" ||
    norm === "assemblename" ||
    norm === "asmname" ||
    norm === "assemblypartname"
  ) {
    return "name";
  }

  // ── ASSEMBLY_POSITION_CODE detection ──
  // Also recognizes "assembly/cast unit position code" and common typo "ASSEMBLY_POSTION_CODE"
  if (
    norm === "assemblypositioncode" ||
    norm === "assemblyposcode" ||
    norm === "assemblyprefixcode" ||
    norm === "assemblyprefix" ||
    norm === "positioncode" ||
    norm === "asmposcode" ||
    norm === "asmpositioncode" ||
    norm === "assemblyposprefix" ||
    norm === "assemblypostioncode" ||     // common typo: POSTION → POSITION
    norm === "castunitpositioncode" ||    // cast unit naming variant
    norm === "castunitposcode" ||         // cast unit short variant
    norm === "assemblycastunitpositioncode"
  ) {
    return "code";
  }

  // ── Assembly Weight detection ──
  // Tekla exports: WEIGHT_NET, ASSEMBLY.WEIGHT, CAST_UNIT_WEIGHT, ASSEMBLY_WEIGHT
  if (
    norm === "weightnet" ||
    norm === "netweight" ||
    norm === "assemblyweight" ||
    norm === "castunitweight" ||
    norm === "castunitweightnet" ||
    norm === "assemblyweightnet" ||
    norm === "assemblynetweight" ||
    norm === "asmweight" ||
    norm === "asmweightnet" ||
    norm === "totalassemblyweight" ||
    norm === "assemblygrossweight"
  ) {
    return "weight";
  }

  // ── Generic assembly fallback ──
  if (
    norm === "assembly" ||
    norm === "teklaassembly" ||
    norm === "teklaassemblymark" ||
    norm === "preliminarymark"
  ) {
    return "generic";
  }

  // ── ArchiCAD Assembly / Classification ──
  if (
    norm === "archicadassembly" ||
    norm === "acassembly" ||
    norm === "archicadclassification" ||
    norm === "archicadid"
  ) {
    return "generic";
  }

  // ── Allplan / Nemetschek ──
  if (
    norm === "allplanassembly" ||
    norm === "allplanmark" ||
    norm === "nemetschekmark" ||
    norm === "allplanpositionmark"
  ) {
    return "mark";
  }

  // ── Advance Steel ──
  if (
    norm === "advancesteelassemblymark" ||
    norm === "asassemblymark" ||
    norm === "asmark" ||
    norm === "advancesteelmark"
  ) {
    return "mark";
  }
  if (
    norm === "advancesteelassemblyname" ||
    norm === "asassemblyname" ||
    norm === "advancesteelname"
  ) {
    return "name";
  }

  // ── GRAITEC / Bocad / ProSteel ──
  if (
    norm === "graitecassemblymark" ||
    norm === "bocadmark" ||
    norm === "prosteelmark" ||
    norm === "prosteelassembly"
  ) {
    return "mark";
  }

  // Regex fallback for unusual patterns (e.g. "Asm Pos", "Main_Part_Pos")
  if (/^ass?e?m(?:bly)?[\s_.-]?pos(?:ition)?$/i.test(cleanName)) return "pos";
  if (/^ass?e?m(?:bly)?[\s_.-]?mark$/i.test(cleanName)) return "mark";
  if (/^ass?e?m(?:bly)?[\s_.-]?name$/i.test(cleanName)) return "name";
  if (/^ass?e?m(?:bly)?[\s_.-]?pos(?:ition)?[\s_.-]?code$/i.test(cleanName)) return "code";
  if (/^pos(?:ition)?[\s_.-]?code$/i.test(cleanName)) return "code";

  // Cast unit patterns (Tekla concrete cast unit naming)
  if (/^cast[\s_.-]?unit[\s_.-]?mark$/i.test(cleanName)) return "mark";
  if (/^cast[\s_.-]?unit[\s_.-]?pos(?:ition)?[\s_.-]?code$/i.test(cleanName)) return "code";
  if (/^cast[\s_.-]?unit[\s_.-]?pos(?:ition)?$/i.test(cleanName)) return "pos";
  if (/^cast[\s_.-]?unit[\s_.-]?name$/i.test(cleanName)) return "name";
  // Handle "assembly/cast unit" prefix forms (after slash-strip)
  if (/^(?:ass?e?m(?:bly)?[\s_./\\-]?)?cast[\s_.-]?unit[\s_.-]?mark$/i.test(cleanName)) return "mark";
  if (/^(?:ass?e?m(?:bly)?[\s_./\\-]?)?cast[\s_.-]?unit[\s_.-]?pos(?:it?ion)?[\s_.-]?code$/i.test(cleanName)) return "code";
  // Typo fallback: POSTION (missing I) in any pattern
  if (/^ass?e?m(?:bly)?[\s_.-]?post?ion[\s_.-]?code$/i.test(cleanName)) return "code";

  // ── Assembly Weight patterns (Tekla) ──
  if (/^weight[\s_.-]?net$/i.test(cleanName)) return "weight";
  if (/^net[\s_.-]?weight$/i.test(cleanName)) return "weight";
  if (/^ass?e?m(?:bly)?[\s_.-]?weight(?:[\s_.-]?net)?$/i.test(cleanName)) return "weight";
  if (/^cast[\s_.-]?unit[\s_.-]?weight(?:[\s_.-]?net)?$/i.test(cleanName)) return "weight";
  if (/^(?:ass?e?m(?:bly)?[\s_./\\-]?)?cast[\s_.-]?unit[\s_.-]?weight$/i.test(cleanName)) return "weight";
  if (/^total[\s_.-]?(?:assembly[\s_.-]?)?weight$/i.test(cleanName)) return "weight";

  return null;
}

// ── Assembly Instance Assignment by Tekla Properties ──
// Uses ASSEMBLY_POS as unique instance identifier (unique per physical assembly in Tekla)
function assignAssemblyInstances() {
  for (const obj of allObjects) {
    const parent = assemblyMembershipMap.get(objectKey(obj));
    if (parent) {
      obj.assemblyInstanceId = parent;
    } else if (obj.assemblyPos) {
      obj.assemblyInstanceId = `${obj.modelId}:pos_${obj.assemblyPos}`;
    } else {
      obj.assemblyInstanceId = "";
    }
    if (obj.isAssemblyParent || obj.ifcClass.toLowerCase() === "ifcelementassembly") obj.partRole = "Assembly";
    else if (obj.isTeklaBolt) obj.partRole = "Bu-lông / phụ kiện";
    else if (obj.isMainPart) obj.partRole = "Chi tiết chính";
    else if (parent) obj.partRole = "Chi tiết trong cụm";
    else obj.partRole = "Độc lập";
  }

  const uniqueInstances = new Set(allObjects.filter(o => o.assemblyInstanceId).map(o => o.assemblyInstanceId));
  console.log(`[ObjectExplorer] Assigned ${uniqueInstances.size} assembly instances`);
}

// ── Build Assembly Hierarchy Map ──
// Walks the IFC hierarchy to find assembly groupings.
// Two strategies (like Trimble Connect for Windows):
// 1. IfcElementAssembly nodes → explicit assembly grouping
// 2. Parent-child relationships → any parent node can serve as assembly grouping
// Also stores a parentMap for fallback: object → its direct parent node
let hierarchyParentMap = new Map(); // "modelId:childId" → { id, name, class, modelId }

async function buildAssemblyHierarchyMap(models) {
  assemblyMembershipMap.clear();
  assemblyChildrenMap.clear();
  assemblyNodeInfoMap.clear();
  hierarchyParentMap.clear();

  if (!viewerRef || !models || models.length === 0) return;

  const knownClasses = new Map(allObjects.map((obj) => [objectKey(obj), obj.ifcClass]));
  for (const model of models) {
    const modelId = model.id || model;
    try {
      // getHierarchyChildren(modelId, entityIds, hierarchyType, recursive)
      // NOTE: The 3rd argument is HierarchyType (not "depth").
      // If we pass a wrong HierarchyType, assembly membership mapping becomes incomplete,
      // causing many objects to fall back to "(Không xác định)".
      const HierarchyType = {
        Unknown: 0,
        SpatialHierarchy: 1,
        SpatialContainment: 2,
        Containment: 3,
        ElementAssembly: 4,
        Group: 5,
        System: 6,
        Zone: 7,
        VoidsElement: 8,
        FillsElement: 9,
        ConnectsPortToElement: 10,
        ConnectsPorts: 11,
        ServicesBuildings: 12,
        Positions: 13,
      };

      // 1) Build general parent->child relationships from spatial hierarchy
      const spatialRootNodes = await viewerRef.getHierarchyChildren(
        modelId,
        [0],
        HierarchyType.SpatialHierarchy,
        true,
      ).catch(() => []);

      // Walk spatial tree to fill hierarchyParentMap for all nodes
      function walkSpatialTree(nodes, parentNode) {
        for (const node of nodes) {
          if (parentNode) {
            hierarchyParentMap.set(`${modelId}:${node.id}`, {
              id: parentNode.id,
              name: parentNode.name || "",
              class: parentNode.class || "",
              modelId: modelId,
            });
          }

          if (node.children && node.children.length > 0) {
            walkSpatialTree(node.children, node);
          }
        }
      }

      walkSpatialTree(spatialRootNodes || [], null);

      // 2) Build assembly membership from element-assembly hierarchy
      const assemblyRootNodes = await viewerRef.getHierarchyChildren(
        modelId,
        [0],
        HierarchyType.ElementAssembly,
        true,
      );

      if (!assemblyRootNodes || assemblyRootNodes.length === 0) continue;

      // Walk assembly tree to fill assembly membership maps
      function walkAssemblyTree(nodes) {
        for (const node of nodes) {
          const className = node.class || knownClasses.get(objectKey({ modelId, id: node.id })) || "";
          const nodeClass = className.toLowerCase();

          // Strategy 1: IfcElementAssembly → explicit assembly grouping
          if (nodeClass === "ifcelementassembly" || nodeClass.includes("elementassembly")) {
            const assemblyKey = `${modelId}:${node.id}`;
            const childSet = new Set();

            // Store assembly node info for later enrichment
            // Note: node.name is the IFC entity name. Assembly properties
            // (assemblyPos, assemblyName, assemblyPosCode) will be enriched
            // later from the parsed object properties.
            assemblyNodeInfoMap.set(assemblyKey, {
              id: node.id,
              name: node.name || "",
              class: className,
              modelId: modelId,
              // These will be filled from parsed object properties later
              assemblyPos: "",
              assemblyName: "",
              assemblyPosCode: "",
              assemblyWeight: 0,    // WEIGHT_NET / CAST_UNIT_WEIGHT (kg)
            });

            function collectChildren(childNodes) {
              if (!childNodes) return;
              for (const child of childNodes) {
                childSet.add(child.id);
                assemblyMembershipMap.set(`${modelId}:${child.id}`, assemblyKey);
                if (child.children && child.children.length > 0) {
                  collectChildren(child.children);
                }
              }
            }

            if (node.children && node.children.length > 0) {
              collectChildren(node.children);
            }

            assemblyChildrenMap.set(assemblyKey, childSet);
            assemblyMembershipMap.set(`${modelId}:${node.id}`, assemblyKey);
          }

          if (node.children && node.children.length > 0) {
            walkAssemblyTree(node.children);
          }
        }
      }

      walkAssemblyTree(assemblyRootNodes);
    } catch (e) {
      console.warn(`[ObjectExplorer] buildAssemblyHierarchyMap failed for ${modelId}:`, e);
    }
  }

  console.log(`[ObjectExplorer] Assembly hierarchy: ${assemblyChildrenMap.size} IfcElementAssembly nodes, ${assemblyMembershipMap.size} mapped objects, ${hierarchyParentMap.size} parent-child relationships`);
}

// ══════════════════════════════════════════════════════════════════════════════
// ── Fetch properties directly from IfcElementAssembly containers ──
// ══════════════════════════════════════════════════════════════════════════════
// 
// PROBLEM: TC Viewer API does NOT implement "Values inherited from higher
//   level assembly". When you call getObjectProperties() for an IfcBeam child,
//   you get ONLY properties written directly on that IfcBeam.
//   ASSEMBLY_POS, ASSEMBLY_NAME, ASSEMBLY_POSITION_CODE are typically 
//   stored ONLY on the IfcElementAssembly container in Tekla IFC exports.
//
// SOLUTION: Explicitly fetch properties for EVERY IfcElementAssembly node
//   found in the hierarchy, extract assembly properties, then propagate
//   them to all children via enrichAssemblyFromHierarchy().
//
// This is the missing link that makes the extension understand
// "inherited values" — something TC web shows but doesn't expose via API.
// ══════════════════════════════════════════════════════════════════════════════
async function fetchAssemblyContainerProperties() {
  const byKey = new Map(allObjects.map((obj) => [objectKey(obj), obj]));
  const missingByModel = new Map();
  for (const [key, node] of assemblyNodeInfoMap) {
    if (byKey.get(key)?.metadataStatus === "Đã đọc") continue;
    if (!missingByModel.has(node.modelId)) missingByModel.set(node.modelId, new Map());
    missingByModel.get(node.modelId).set(node.id, {
      id: node.id, class: node.class, product: { name: node.name },
    });
  }
  for (const [modelId, entries] of missingByModel) {
    const ids = [...entries.keys()];
    for (let start = 0; start < ids.length; start += 100) {
      const records = await fetchSingleBatchWithRetry(modelId, ids.slice(start, start + 100), entries);
      for (const obj of records) {
        const key = objectKey(obj);
        const previous = byKey.get(key);
        if (!previous || obj.metadataStatus === "Đã đọc") byKey.set(key, obj);
      }
    }
  }
  for (const [key, node] of assemblyNodeInfoMap) {
    const obj = byKey.get(key);
    if (!obj) continue;
    node.assemblyPos = obj.assemblyPos;
    node.assemblyName = obj.assemblyName;
    node.assemblyPosCode = obj.assemblyPosCode;
    node.assemblyWeight = obj.assemblyWeight || obj.weight;
  }
  allObjects = [...byKey.values()];
}

function enrichAssemblyFromHierarchy() {
  const byKey = new Map(allObjects.map((obj) => [objectKey(obj), obj]));
  for (const obj of allObjects) {
    const key = objectKey(obj);
    const spatialParent = hierarchyParentMap.get(key);
    const spatialKey = spatialParent && objectKey(spatialParent);
    const spatialClass = (spatialParent?.class || byKey.get(spatialKey)?.ifcClass || "").toLowerCase();
    if (!obj.level && spatialClass === "ifcbuildingstorey") obj.level = spatialParent.name;
    if (!assemblyMembershipMap.has(key) && spatialClass === "ifcelementassembly") {
      const container = byKey.get(spatialKey);
      if (container) {
        assemblyMembershipMap.set(key, spatialKey);
        if (!assemblyChildrenMap.has(spatialKey)) assemblyChildrenMap.set(spatialKey, new Set());
        assemblyChildrenMap.get(spatialKey).add(obj.id);
        if (!assemblyNodeInfoMap.has(spatialKey)) {
          assemblyNodeInfoMap.set(spatialKey, { ...container, class: container.ifcClass });
        }
      }
    }
    const assemblyKey = assemblyMembershipMap.get(key);
    obj.isAssemblyParent = assemblyChildrenMap.has(key);
    obj.isAssemblyComponent = Boolean(assemblyKey && assemblyKey !== key);
    if (!obj.isAssemblyComponent) continue;
    const parent = assemblyNodeInfoMap.get(assemblyKey);
    if (!parent) continue;
    for (const field of ["assemblyName", "assemblyPos", "assemblyPosCode", "assemblyWeight"]) {
      obj[field] ||= parent[field] || obj[field];
    }
  }
}

// Build human-readable display names for assembly groups
function buildAssemblyDisplayNames() {
  for (const obj of allObjects) {
    if (obj.assemblyPos) {
      // For Tekla: show ASSEMBLY_POS as the display name
      obj.assemblyDisplayName = obj.assemblyPos;
    } else if (obj.assembly) {
      obj.assemblyDisplayName = obj.assembly;
    } else {
      obj.assemblyDisplayName = "";
    }
  }
}

// ── Parse bolt dimension value (mm) ──
// Handles formats: "20", "M20", "20mm", "20.0", "M20x60", "Ø20"
function parseBoltDimension(value) {
  if (!value) return 0;
  const str = String(value).trim();
  if (!str) return 0;
  
  // Try to extract first number from the string
  // Handle M-prefix (metric bolt: M20 → 20)
  const mMatch = str.match(/[Mm](\d+(?:[.,]\d+)?)/);
  if (mMatch) return parseFloat(mMatch[1].replace(",", "."));
  
  // Handle Ø prefix
  const diaMatch = str.match(/[Øø∅](\d+(?:[.,]\d+)?)/);
  if (diaMatch) return parseFloat(diaMatch[1].replace(",", "."));
  
  // Generic number extraction
  const numMatch = str.match(/(\d+(?:[.,]\d+)?)/);
  if (numMatch) return parseFloat(numMatch[1].replace(",", "."));
  
  return 0;
}

// Parses numeric quantity values returned from Trimble Connect.
// Handles cases like "0,12", "1,234.56", "1.234,56", "12.3 m³", etc.
function parseQuantityNumber(value) {
  if (value === null || value === undefined) return NaN;
  if (typeof value === "number") return Number.isFinite(value) ? value : NaN;

  const raw = String(value).trim();
  if (!raw) return NaN;

  // Extract the first numeric-like token.
  const m = raw.match(/[-+]?\d[\d.,]*/);
  if (!m) return NaN;

  let numStr = m[0];
  const hasDot = numStr.includes(".");
  const hasComma = numStr.includes(",");

  if (hasDot && hasComma) {
    // Decimal separator is whichever appears last.
    const lastDot = numStr.lastIndexOf(".");
    const lastComma = numStr.lastIndexOf(",");
    const decimalSep = lastDot > lastComma ? "." : ",";
    const thousandSep = decimalSep === "." ? "," : ".";
    numStr = numStr.replace(new RegExp("\\" + thousandSep, "g"), "");
    if (decimalSep === ",") numStr = numStr.replace(",", ".");
  } else if (hasComma && !hasDot) {
    const parts = numStr.split(",");
    if (parts.length === 2 && parts[1].length === 3) numStr = parts.join("");
    else numStr = numStr.replace(",", ".");
  }

  const n = parseFloat(numStr);
  return Number.isFinite(n) ? n : NaN;
}

// ── Tekla Bolt & Fastener Property Detector ──
// Identifies and extracts ALL Tekla Bolt properties from IFC property sets.
// Covers: BOLT_STANDARD, BOLT_FULL_NAME, BOLT_SHORT_NAME, BOLT_SIZE, BOLT_LENGTH,
// BOLT_MATERIAL_LENGTH, BOLT_THREAD_LENGTH, BOLT_NPARTS, BOLT_COUNTERSUNK,
// BOLT_EDGE_DISTANCE, BOLT_EDGE_DISTANCE_MIN, NUT_COUNT, NUT_TYPE, NUT_NAME,
// WASHER_COUNT, WASHER_TYPE, WASHER_NAME, BOLT_COUNT, and more.
// Also detects objects from IFC class: IfcMechanicalFastener, IfcDiscreteAccessory, IfcFastener
function detectTeklaBoltProperties(props, modelId) {
  const boltProps = {
    isTeklaBolt: false,
    boltType: "",
    boltName: "",
    boltSize: "",
    boltGrade: "",
    boltStandard: "",
    boltFullName: "",
    boltShortName: "",
    boltLength: "",
    boltThreadLength: "",
    boltMaterialLength: "",
    boltCount: 0,
    boltNParts: 0,
    boltCountersunk: false,
    boltEdgeDistance: "",
    boltEdgeDistanceMin: "",
    washerType: "",
    washerName: "",
    washerCount: 0,
    nutType: "",
    nutName: "",
    nutCount: 0,
    tightened: false,
    comments: "",
    allBoltProperties: {}, // Store all detected bolt-related properties
  };

  // ── Step 1: Detect from IFC class ──
  const ifcClass = (props.class || "").toLowerCase();
  const BOLT_IFC_CLASSES = [
    "ifcmechanicalfastener", "ifcmechanicalfastenertype",
    "ifcdiscreteaccessory", "ifcdiscreteaccessorytype",
    "ifcfastener", "ifcfastenertype",
    "ifcbolt", "ifcbolttype",
    "ifcboltgroup", "ifcboltgrouptype",
    "ifcboltassembly", "ifcboltassemblytype",
  ];
  if (BOLT_IFC_CLASSES.some(cls => ifcClass.includes(cls))) {
    boltProps.isTeklaBolt = true;
  }

  // ── Step 2: Detect from product info ──
  if (props.product) {
    const productName = (props.product.name || "").toLowerCase();
    const productType = (props.product.objectType || "").toLowerCase();
    const productDesc = (props.product.description || "").toLowerCase();
    if (
      productName.includes("bolt") || productName.includes("nut") ||
      productName.includes("washer") || productName.includes("fastener") ||
      productName.includes("anchor") || productName.includes("screw") ||
      productType.includes("bolt") || productType.includes("fastener") ||
      productType.includes("mechanicalfastener") ||
      productDesc.includes("bolt") || productDesc.includes("fastener")
    ) {
      boltProps.isTeklaBolt = true;
      if (!boltProps.boltName && props.product.name) boltProps.boltName = props.product.name;
    }
  }

  // ── Step 3: Scan all property sets ──
  const propertySets = props.properties || [];

  // Property set names that indicate bolt/fastener data
  const BOLT_PSET_PATTERNS = [
    "bolt", "fastener", "mechanicalfastener",
    "pset_mechanicalfastenerbolt", "pset_mechanicalfastenercommon",
    "teklacommon", "tekla common", "tekla_common",
    "teklaquantity", "tekla quantity", "tekla_quantity",
    "teklaassembly", "tekla assembly", "tekla_assembly",
    "bolt assembly catalog", "boltassemblycatalog",
    "connection", "discreteaccessory",
  ];

  for (const pSet of propertySets) {
    const setName = (pSet.name || "").toLowerCase();
    const setNameNorm = setName.replace(/[\s_.\-]/g, "");
    const properties = pSet.properties || [];

    // Check if this property set is bolt-related
    const isBoltPropSet = BOLT_PSET_PATTERNS.some(p => 
      setNameNorm.includes(p.replace(/[\s_.\-]/g, ""))
    );

    for (const prop of properties) {
      const propNameRaw = prop.name || "";
      const propNameLower = propNameRaw.toLowerCase();
      const propValue = String(prop.value ?? "").trim();
      if (!propValue) continue;

      // Normalize: strip dots, underscores, spaces, hyphens, parens
      const norm = propNameLower.replace(/[\s_.\-()]/g, "");

      // Store all properties from bolt-related property sets
      if (isBoltPropSet) {
        boltProps.allBoltProperties[propNameRaw] = propValue;
      }

      // ═══ BOLT STANDARD ═══
      if (norm === "boltstandard" || norm === "standard" && isBoltPropSet) {
        boltProps.boltStandard = propValue;
        boltProps.isTeklaBolt = true;
      }

      // ═══ BOLT FULL NAME ═══
      if (norm === "boltfullname" || norm === "fullname" && isBoltPropSet) {
        boltProps.boltFullName = propValue;
        boltProps.isTeklaBolt = true;
      }

      // ═══ BOLT SHORT NAME ═══
      if (norm === "boltshortname" || norm === "shortname" && isBoltPropSet) {
        boltProps.boltShortName = propValue;
        boltProps.isTeklaBolt = true;
      }

      // ═══ BOLT NAME ═══
      if (
        norm === "boltname" ||
        (norm === "name" && isBoltPropSet && !boltProps.boltName)
      ) {
        boltProps.boltName = propValue;
        boltProps.isTeklaBolt = true;
      }

      // ═══ BOLT TYPE ═══
      if (
        norm === "bolttype" ||
        (norm === "type" && isBoltPropSet && !boltProps.boltType) ||
        norm === "predefinedtype" && ifcClass.includes("fastener")
      ) {
        boltProps.boltType = propValue;
        boltProps.isTeklaBolt = true;
      }

      // ═══ BOLT SIZE / DIAMETER ═══
      if (
        norm === "boltsize" || norm === "boltdiameter" ||
        norm === "nominaldiameter" ||
        (norm === "size" && isBoltPropSet) ||
        (norm === "diameter" && isBoltPropSet)
      ) {
        boltProps.boltSize = propValue;
        boltProps.isTeklaBolt = true;
      }

      // ═══ BOLT LENGTH ═══
      if (
        norm === "boltlength" ||
        (norm === "nominallength" && isBoltPropSet) ||
        (norm === "length" && isBoltPropSet && !boltProps.boltLength)
      ) {
        boltProps.boltLength = propValue;
        boltProps.isTeklaBolt = true;
      }

      // ═══ BOLT THREAD LENGTH ═══
      if (norm === "boltthreadlength" || norm === "threadlength") {
        boltProps.boltThreadLength = propValue;
        boltProps.isTeklaBolt = true;
      }

      // ═══ BOLT MATERIAL LENGTH ═══
      if (norm === "boltmateriallength" || norm === "materiallength") {
        boltProps.boltMaterialLength = propValue;
        boltProps.isTeklaBolt = true;
      }

      // ═══ BOLT GRADE ═══
      if (
        norm === "boltgrade" ||
        (norm === "grade" && isBoltPropSet)
      ) {
        boltProps.boltGrade = propValue;
        boltProps.isTeklaBolt = true;
      }

      // ═══ BOLT COUNT ═══
      if (
        norm === "boltcount" || norm === "numberofbolts" ||
        norm === "boltnumber" || norm === "quantity" && isBoltPropSet
      ) {
        const count = parseQuantityNumber(propValue);
        if (!isNaN(count) && count > 0) {
          boltProps.boltCount = Math.floor(count);
          boltProps.isTeklaBolt = true;
        }
      }

      // ═══ BOLT NPARTS ═══
      if (norm === "boltnparts" || norm === "nparts") {
        const n = parseQuantityNumber(propValue);
        if (!isNaN(n) && n > 0) {
          boltProps.boltNParts = Math.floor(n);
          boltProps.isTeklaBolt = true;
        }
      }

      // ═══ BOLT COUNTERSUNK ═══
      if (norm === "boltcountersunk" || norm === "countersunk") {
        boltProps.boltCountersunk =
          propValue.toLowerCase() === "yes" ||
          propValue.toLowerCase() === "true" ||
          propValue === "1";
        boltProps.isTeklaBolt = true;
      }

      // ═══ BOLT EDGE DISTANCE ═══
      if (norm === "boltedgedistance" || norm === "edgedistance") {
        boltProps.boltEdgeDistance = propValue;
        boltProps.isTeklaBolt = true;
      }
      if (norm === "boltedgedistancemin" || norm === "edgedistancemin") {
        boltProps.boltEdgeDistanceMin = propValue;
        boltProps.isTeklaBolt = true;
      }

      // ═══ WASHER TYPE ═══
      if (
        norm === "washertype" || norm === "washername" ||
        (norm.includes("washer") && norm.includes("type"))
      ) {
        boltProps.washerType = propValue;
        boltProps.isTeklaBolt = true;
      }

      // ═══ WASHER NAME ═══
      if (norm === "washername" && !boltProps.washerName) {
        boltProps.washerName = propValue;
        boltProps.isTeklaBolt = true;
      }

      // ═══ WASHER COUNT ═══
      if (
        norm === "washercount" || norm === "numberofwashers" ||
        (norm.includes("washer") && norm.includes("count"))
      ) {
        const count = parseQuantityNumber(propValue);
        if (!isNaN(count) && count > 0) {
          boltProps.washerCount = Math.floor(count);
          boltProps.isTeklaBolt = true;
        }
      }

      // ═══ NUT TYPE ═══
      if (
        norm === "nuttype" || norm === "nutname" ||
        (norm.includes("nut") && norm.includes("type"))
      ) {
        boltProps.nutType = propValue;
        boltProps.isTeklaBolt = true;
      }

      // ═══ NUT NAME ═══
      if (norm === "nutname" && !boltProps.nutName) {
        boltProps.nutName = propValue;
        boltProps.isTeklaBolt = true;
      }

      // ═══ NUT COUNT ═══
      if (
        norm === "nutcount" || norm === "numberofnuts" ||
        (norm.includes("nut") && norm.includes("count"))
      ) {
        const count = parseQuantityNumber(propValue);
        if (!isNaN(count) && count > 0) {
          boltProps.nutCount = Math.floor(count);
          boltProps.isTeklaBolt = true;
        }
      }

      // ═══ TIGHTENED STATUS ═══
      if (
        norm === "tightened" || norm === "tightenedtorque" ||
        norm === "preloaded" || norm === "pretensioned"
      ) {
        boltProps.tightened =
          propValue.toLowerCase() === "yes" ||
          propValue.toLowerCase() === "true" ||
          propValue === "1";
        boltProps.isTeklaBolt = true;
      }

      // ═══ COMMENTS ═══
      if (norm === "comment" || norm === "comments" || norm === "notes" || norm === "remark") {
        if (!boltProps.comments) boltProps.comments = propValue;
      }

      // ═══ Auto-detect bolt by property name patterns ═══
      if (
        norm.startsWith("bolt") ||
        (isBoltPropSet && (
          norm.includes("fastener") || norm.includes("washer") || norm.includes("nut")
        ))
      ) {
        boltProps.isTeklaBolt = true;
        // Store any unrecognized bolt property
        if (!boltProps.allBoltProperties[propNameRaw]) {
          boltProps.allBoltProperties[propNameRaw] = propValue;
        }
      }
    }
  }

  return boltProps;
}

// ObjectProperties: { id: number, class?: string, product?: Product, properties?: PropertySet[] }
// Product: { name?: string, description?: string, objectType?: string }
// PropertySet: { name?: string, properties?: Property[] }
// Property: { name: string, value: string|number, type: PropertyType }
function parseObjectProperties(props, modelId) {
  const result = {
    id: props.id,
    modelId,
    name: "",
    assembly: "",
    assemblyName: "",     // ASSEMBLY_NAME from Tekla
    assemblyPos: "",      // ASSEMBLY_POS from Tekla (unique per assembly instance)
    assemblyPosCode: "",  // ASSEMBLY_POSITION_CODE from Tekla
    assemblyWeight: 0,    // WEIGHT_NET / CAST_UNIT_WEIGHT / ASSEMBLY.WEIGHT from Tekla (kg)
    assemblyWeightSource: "", // "ifc" = from IFC property on assembly container
    group: "",
    type: "",
    material: "",
    volume: 0,
    netVolume: 0,
    grossVolume: 0,
    weight: 0,
    netWeight: 0,
    grossWeight: 0,
    area: 0,
    grossArea: 0,
    netArea: 0,            // Net surface area (excludes openings/cuts)
    length: 0,
    profile: "",
    ifcType: "",          // Name from Ifc Beam Type, Ifc Column Type, etc. (e.g. "HSS400X400X16")
    typeName: "",         // Type Name
    ifcBeamType: "",      // Explicit Name from Ifc Beam Type
    ifcMemberType: "",    // Explicit Name from Ifc Member Type
    ifcColumnType: "",    // Explicit Name from Ifc Column Type
    ifcPlateType: "",     // Explicit Name from Ifc Plate Type
    ifcFastenerType: "",  // Explicit Name from Ifc Mechanical Fastener Type
    modelName: "",        // Loaded model / IFC file name
    fullName: "",         // Combined Name [Type]
    smartName: "",        // Smart recognized engineering designation
    propertySets: props.properties || [],
    position: props.position,
    referenceName: "",    // Reference / Reference Name from IFC
    productName: "",      // Product Name
    productObjectType: "", // Product Object Type
    productDescription: "", // Product Description
    ifcClass: props.class || "",
    isTekla: false,
    isAssemblyParent: false,     // Marked as IfcElementAssembly or assembly parent node
    isAssemblyComponent: false,  // Marked as component/child of an assembly
    isAssemblyAggregate: false,  // Marked: quantities zeroed to prevent double-counting
    // ── Tekla Part Hierarchy ──
    partPos: "",          // PART_POS from Tekla (unique per part)
    isMainPart: false,    // MAIN_PART flag from Tekla
    partRole: "",         // Classified role: mainPart, secondaryPart, bolt, accessory, standalone
    phase: "",            // PHASE from Tekla
    hierarchyLevel: "",   // HIERARCHY_LEVEL from Tekla
    // ── Preserved original quantities (before assembly zeroing) ──
    originalWeight: 0,
    originalVolume: 0,
    originalArea: 0,
    // ── Tekla Bolt Properties (comprehensive) ──
    isTeklaBolt: false,
    boltEstimated: false,  // If true, quantities were estimated from bolt dimensions
    boltType: "",
    boltName: "",
    boltSize: "",
    boltGrade: "",
    boltStandard: "",
    boltFullName: "",
    boltShortName: "",
    boltLength: "",
    boltThreadLength: "",
    boltMaterialLength: "",
    boltCount: 0,
    boltNParts: 0,
    boltCountersunk: false,
    boltEdgeDistance: "",
    boltEdgeDistanceMin: "",
    washerType: "",
    washerName: "",
    washerCount: 0,
    nutType: "",
    nutName: "",
    nutCount: 0,
    boltTightened: false,
    boltComments: "",
    allBoltProperties: {}, // All detected bolt properties
    // ── Density & Weight Source tracking ──
    density: 0,           // kg/m³ — the density used for weight calculation
    densityLabel: "",     // Human-readable label: "Thép", "Bê tông", "Gỗ", "Nhôm"
    weightSource: "",     // "ifc" = from IFC property, "calculated" = Volume × Density
    // ── Source Application Detection ──
    sourceApp: "",        // "Tekla" | "Revit" | "ArchiCAD" | "Allplan" | "AdvanceSteel" | "ETABS" | "Bentley" | ""
    // ── Revit-specific Properties ──
    revitCategory: "",    // Category (e.g., "Structural Framing", "Columns", "Walls")
    revitFamily: "",      // Family (e.g., "W Shapes-Column", "Basic Wall")
    revitType: "",        // Type Name (e.g., "W14X48", "Generic - 200mm")
    revitFamilyAndType: "", // Family and Type combined
    revitLevel: "",       // Level (e.g., "Level 1", "Floor 3")
    revitTypeMark: "",
    revitMark: "",        // Mark (instance identifier in Revit)
    revitPhase: "",       // Phase Created
    revitWorkset: "",     // Workset
    // ── ArchiCAD-specific Properties ──
    archicadLayer: "",    // Layer
    archicadID: "",       // Element ID
    archicadRenovation: "", // Renovation Status
    // ── Generic Multi-Software Properties ──
    classification: "",   // Classification system code (UniFormat, OmniClass, Uniclass, etc.)
    classificationName: "", // Classification description/name
    level: "",            // Level/storey (from any software)
    description: "",      // Description (from any software)
    tag: "",              // Tag / Mark / Label (from any software)
  };

  // ── Detect Tekla Bolt Properties (comprehensive) ──
  const boltProps = detectTeklaBoltProperties(props, modelId);
  if (boltProps.isTeklaBolt) {
    result.isTeklaBolt = true;
    result.boltType = boltProps.boltType;
    result.boltName = boltProps.boltName;
    result.boltSize = boltProps.boltSize;
    result.boltGrade = boltProps.boltGrade;
    result.boltStandard = boltProps.boltStandard;
    result.boltFullName = boltProps.boltFullName;
    result.boltShortName = boltProps.boltShortName;
    result.boltLength = boltProps.boltLength;
    result.boltThreadLength = boltProps.boltThreadLength;
    result.boltMaterialLength = boltProps.boltMaterialLength;
    result.boltCount = boltProps.boltCount;
    result.boltNParts = boltProps.boltNParts;
    result.boltCountersunk = boltProps.boltCountersunk;
    result.boltEdgeDistance = boltProps.boltEdgeDistance;
    result.boltEdgeDistanceMin = boltProps.boltEdgeDistanceMin;
    result.washerType = boltProps.washerType;
    result.washerName = boltProps.washerName;
    result.washerCount = boltProps.washerCount;
    result.nutType = boltProps.nutType;
    result.nutName = boltProps.nutName;
    result.nutCount = boltProps.nutCount;
    result.boltTightened = boltProps.tightened;
    result.boltComments = boltProps.comments;
    result.allBoltProperties = boltProps.allBoltProperties;
    result.isTekla = true; // Mark as Tekla if it has bolt properties
  }

  // Product info (standardized)
  if (props.product) {
    result.name = props.product.name || "";
    result.type = props.product.objectType || props.class || "";
    result.productName = props.product.name || "";
    result.productObjectType = props.product.objectType || "";
  }

  // IFC Class as type fallback
  if (!result.type && props.class) {
    result.type = props.class;
  }

  // Auto-detect bolt from IFC class (before property parsing)
  const ifcClassLower = (props.class || "").toLowerCase();
  const BOLT_IFC_CLASSES_PARSE = [
    "ifcmechanicalfastener", "ifcmechanicalfastenertype",
    "ifcdiscreteaccessory", "ifcdiscreteaccessorytype",
    "ifcfastener", "ifcfastenertype",
    "ifcbolt", "ifcbolttype",
    "ifcboltgroup", "ifcboltgrouptype",
    "ifcboltassembly", "ifcboltassemblytype",
  ];
  if (BOLT_IFC_CLASSES_PARSE.some(cls => ifcClassLower.includes(cls))) {
    result.isTeklaBolt = true;
    result.isTekla = true;
  }

  // Parse property sets
  const propertySets = props.properties || [];
  for (const pSet of propertySets) {
    const setName = (pSet.name || "").toLowerCase();
    const properties = pSet.properties || [];

    // Detect source application origin by property set name
    const setNameNorm = setName.replace(/[\s_.\-]/g, "");
    if (
      setName.includes("tekla") ||
      setNameNorm === "teklaquantity" ||
      setNameNorm === "teklacommon" ||
      setNameNorm === "teklabim" ||
      setNameNorm === "teklaassembly" ||
      setNameNorm.startsWith("psettekla")
    ) {
      result.isTekla = true;
      if (!result.sourceApp) result.sourceApp = "Tekla";
    }
    if (setName.includes("revit")) result.sourceApp ||= "Revit";
    // ArchiCAD detection
    if (
      setName.includes("archicad") ||
      setNameNorm.startsWith("acpset") ||
      setName.includes("graphisoft") ||
      setNameNorm === "gspropertygroup" ||
      setNameNorm.startsWith("archicad")
    ) {
      if (!result.sourceApp) result.sourceApp = "ArchiCAD";
    }
    // Allplan / Nemetschek detection
    if (
      setName.includes("allplan") ||
      setName.includes("nemetschek") ||
      setNameNorm.startsWith("allplan")
    ) {
      if (!result.sourceApp) result.sourceApp = "Allplan";
    }
    // Advance Steel detection
    if (
      setName.includes("advance steel") ||
      setName.includes("advancesteel") ||
      setNameNorm.startsWith("as") && setNameNorm.includes("steel")
    ) {
      if (!result.sourceApp) result.sourceApp = "AdvanceSteel";
    }
    // ETABS / SAP2000 / CSI detection
    if (
      setName.includes("etabs") ||
      setName.includes("sap2000") ||
      setName.includes("csi") ||
      setNameNorm.startsWith("etabs") ||
      setNameNorm.startsWith("sap2000")
    ) {
      if (!result.sourceApp) result.sourceApp = "ETABS";
    }
    // Bentley / MicroStation / OpenBuildings detection
    if (
      setName.includes("bentley") ||
      setName.includes("microstation") ||
      setName.includes("openbuildings") ||
      setName.includes("prosteel") ||
      setName.includes("prostructures")
    ) {
      if (!result.sourceApp) result.sourceApp = "Bentley";
    }
    // STAAD.Pro detection
    if (setName.includes("staad")) {
      if (!result.sourceApp) result.sourceApp = "STAAD";
    }
    // SolidWorks detection
    if (setName.includes("solidworks") || setNameNorm.startsWith("sw") && setNameNorm.includes("property")) {
      if (!result.sourceApp) result.sourceApp = "SolidWorks";
    }
    // Rhino / Grasshopper detection
    if (setName.includes("rhino") || setName.includes("grasshopper") || setName.includes("geometrygym")) {
      if (!result.sourceApp) result.sourceApp = "Rhino";
    }
    // GRAITEC / Bocad detection
    if (setName.includes("graitec") || setName.includes("bocad")) {
      if (!result.sourceApp) result.sourceApp = "GRAITEC";
    }
    // Qto_ standard quantity property sets (IFC standard — used by ALL software)
    const isQtoPropertySet = setNameNorm.startsWith("qto") || setName.startsWith("qto_");

    // Tekla detection from assembly properties is done in the main property loop below

    for (const prop of properties) {
      const propName = (prop.name || "").toLowerCase();
      const propValue = prop.value;
      const propType = prop.type;
      const rawPropName = prop.name || "";

      const sourceName = rawPropName.toLowerCase().replace(/[^a-z]/g, "");
      if (["authoringapplication", "application", "applicationfullname", "originatingsystem", "sourceapplication", "software"].includes(sourceName)) {
        const software = String(propValue || "");
        if (/\btekla\b/i.test(software)) result.sourceApp = "Tekla";
        else if (/\brevit\b/i.test(software)) result.sourceApp = "Revit";
      }

      // ── IFC Type Properties (e.g. Ifc Beam Type, Ifc Column Type, Ifc Member Type, etc.) ──
      const setNameLower = (pSet.name || "").toLowerCase();
      const isIfcTypePSet = setNameNorm.includes("type") || setNameLower.includes("type");
      if (isIfcTypePSet) {
        if (
          propName === "name" ||
          propName === "typename" ||
          propName === "type name" ||
          propName === "type" ||
          propName === "profile" ||
          propName === "profilename" ||
          propName === "section"
        ) {
          const typeVal = String(propValue || "").trim();
          if (typeVal) {
            if (!result.ifcType) result.ifcType = typeVal;
            if (!result.typeName) result.typeName = typeVal;
            if (!result.profile) result.profile = typeVal;

            if (setNameLower.includes("beam")) result.ifcBeamType = typeVal;
            if (setNameLower.includes("member")) result.ifcMemberType = typeVal;
            if (setNameLower.includes("column")) result.ifcColumnType = typeVal;
            if (setNameLower.includes("plate")) result.ifcPlateType = typeVal;
            if (setNameLower.includes("fastener") || setNameLower.includes("bolt")) result.ifcFastenerType = typeVal;
          }
        }
      }

      // Also check standalone profile / section properties across any property set
      if (
        propName === "profile" ||
        propName === "profilename" ||
        propName === "section" ||
        propName === "section name" ||
        propName === "crosssection" ||
        propName === "shape"
      ) {
        const pVal = String(propValue || "").trim();
        if (pVal) {
          if (!result.profile) result.profile = pVal;
          if (!result.ifcType) result.ifcType = pVal;
        }
      }

      // ── IFC Material Properties (e.g. Ifc Material, Material, Materials, Pset_MaterialCommon) ──
      const isIfcMaterialPSet = setNameNorm.includes("material") || setName.toLowerCase().includes("material");
      if (isIfcMaterialPSet) {
        if (
          propName === "material" ||
          propName === "material name" ||
          propName === "materials" ||
          propName === "name" ||
          propName === "standard" ||
          propName === "grade"
        ) {
          const matVal = String(propValue || "").trim();
          if (matVal && !result.material) {
            result.material = matVal;
          }
        }
      }

      // Name (if not already set from product)
      if (!result.name && (propName === "name" || propName === "tên")) {
        result.name = String(propValue || "");
      }

      // ── Assembly Properties Detection (using centralized classifier) ──
      const asmVal = String(propValue || "").trim();

      if (asmVal) {
        // Classify the property — try propName alone first, then pSetName/propName
        let asmClass = classifyAssemblyProperty(rawPropName);
        if (!asmClass && pSet.name) {
          asmClass = classifyAssemblyProperty(`${pSet.name}/${rawPropName}`);
        }

        if (asmClass === "pos" && !result.assemblyPos) {
          result.assemblyPos = asmVal;
        } else if (asmClass === "mark") {
          result.assemblyPos ||= asmVal;
        } else if (asmClass === "name" && !result.assemblyName) {
          result.assemblyName = asmVal;
        } else if (asmClass === "code" && !result.assemblyPosCode) {
          result.assemblyPosCode = asmVal;
        } else if (asmClass === "weight") {
          const asmW = parseQuantityNumber(asmVal);
          if (!isNaN(asmW) && asmW > 0 && asmW > result.assemblyWeight) {
            result.assemblyWeight = asmW;
            result.assemblyWeightSource = "ifc";
          }
        } else if (asmClass === "generic" && !result.assembly) {
          result.assembly = asmVal;
        }
      }

      // Group
      if (
        propName === "group" ||
        propName === "nhóm" ||
        propName === "groupname" ||
        propName === "group name"
      ) {
        if (!result.group) result.group = String(propValue || "");
      }

      // Material
      if (
        propName === "material" ||
        propName === "vật liệu" ||
        propName === "materials" ||
        propName === "materialname"
      ) {
        if (!result.material) result.material = String(propValue || "");
      }

      // Volume (PropertyType.VolumeMeasure = 2, value in m³)
      const normalizedVolume = propName
        .replace(/[\s_.\-]/g, "")
        .replace(/[()]/g, "");
      if (
        propType === 2 ||
        propName === "volume" ||
        propName === "thể tích" ||
        propName === "grossvolume" ||
        propName === "netvolume" ||
        propName === "net volume" ||
        propName === "gross volume" ||
        normalizedVolume === "volume" ||
        normalizedVolume === "grossvolume" ||
        normalizedVolume === "netvolume" ||
        normalizedVolume === "totalvolume" ||
        normalizedVolume.includes("volume") ||
        // IFC BaseQuantities
        propName === "nominalvolume" ||
        propName === "nominal volume" ||
        normalizedVolume === "nominalvolume"
      ) {
        const v = parseQuantityNumber(propValue);
        if (!isNaN(v)) {
          if (v > result.volume) result.volume = v;
          const isNet = normalizedVolume.includes("net") || propName.includes("net");
          const isGross = normalizedVolume.includes("gross") || normalizedVolume.includes("nominal") || propName.includes("gross") || propName.includes("nominal");
          if (isNet && v > result.netVolume) result.netVolume = v;
          if (isGross && v > result.grossVolume) result.grossVolume = v;
        }
      }

      // Weight (PropertyType.MassMeasure = 3, value in kg)
      const normalizedWeight = propName.replace(/[\s_.\-]/g, "").replace(/[()]/g, "");
      if (
        propType === 3 ||
        propName === "weight" ||
        propName === "khối lượng" ||
        propName === "grossweight" ||
        propName === "netweight" ||
        propName === "mass" ||
        propName === "trọng lượng" ||
        normalizedWeight.includes("weight") ||
        normalizedWeight.includes("mass") ||
        // IFC BaseQuantities
        normalizedWeight === "nominalmass" ||
        normalizedWeight === "nominalweight" ||
        normalizedWeight === "grossmass" ||
        normalizedWeight === "netmass" ||
        normalizedWeight === "totalmass" ||
        normalizedWeight === "totalweight"
      ) {
        const w = parseQuantityNumber(propValue);
        if (!isNaN(w) && w > 0) {
          if (w > result.weight) {
            result.weight = w;
            result.weightSource = "ifc";
          }
          const isNet = normalizedWeight.includes("net") || propName.includes("net");
          const isGross = normalizedWeight.includes("gross") || normalizedWeight.includes("nominal") || propName.includes("gross") || propName.includes("nominal");
          if (isNet && w > result.netWeight) result.netWeight = w;
          if (isGross && w > result.grossWeight) result.grossWeight = w;
        }
      }

      // Surface Area (m²) — only match actual surface area properties,
      // NOT cross-section area, reinforcement area, etc.
      const normalizedArea = propName.replace(/[\s_.\-]/g, "").replace(/[()]/g, "");
      const isCrossSectionArea = normalizedArea.includes("crosssection") ||
        normalizedArea.includes("reinforcement") ||
        normalizedArea.includes("rebar");
      if (
        !isCrossSectionArea && (
          propName === "area" ||
          propName === "diện tích" ||
          propName === "diện tích bề mặt" ||
          propName === "surfacearea" ||
          propName === "surface area" ||
          propName === "netsurfacearea" ||
          propName === "net surface area" ||
          propName === "grosssurfacearea" ||
          propName === "gross surface area" ||
          propName === "totalsurfacearea" ||
          propName === "total surface area" ||
          propName === "outersurfacearea" ||
          propName === "outer surface area" ||
          propName === "netarea" ||
          propName === "grossarea" ||
          propName === "totalarea" ||
          normalizedArea === "area" ||
          normalizedArea === "surfacearea" ||
          normalizedArea === "netsurfacearea" ||
          normalizedArea === "grosssurfacearea" ||
          normalizedArea === "totalsurfacearea" ||
          normalizedArea === "outersurfacearea" ||
          normalizedArea === "netarea" ||
          normalizedArea === "grossarea" ||
          normalizedArea === "totalarea" ||
          // IFC BaseQuantities for various element types
          normalizedArea === "nominalarea" ||
          normalizedArea === "nominalsurfacearea" ||
          normalizedArea === "footprintarea" ||
          normalizedArea === "projectedarea" ||
          normalizedArea === "lateralarea" ||
          normalizedArea === "lateralsurfacearea" ||
          // Specific element area quantities
          normalizedArea === "netsidearea" ||
          normalizedArea === "grosssidearea" ||
          normalizedArea === "netfloorarea" ||
          normalizedArea === "grossfloorarea" ||
          normalizedArea === "netceilingarea" ||
          normalizedArea === "grossceilingarea"
        )
      ) {
        const a = parseQuantityNumber(propValue);
        if (!isNaN(a)) {
          if (a > result.area) result.area = a;
          // Track net area separately (property names containing "net")
          const isNetArea = normalizedArea.startsWith("net") ||
            propName.startsWith("net") ||
            propName === "net surface area" ||
            propName === "net area";
          const isGrossArea = normalizedArea.startsWith("gross") ||
            propName.startsWith("gross") ||
            propName === "gross surface area" ||
            propName === "gross area";
          if (isNetArea && a > result.netArea) {
            result.netArea = a;
          }
          if (isGrossArea && a > result.grossArea) {
            result.grossArea = a;
          }
        }
      }

      // Length (m)
      const normalizedLength = propName
        .replace(/[\s_.\-]/g, "")
        .replace(/[()]/g, "");
      if (
        propType === 0 ||
        propName === "length" ||
        propName === "chiều dài" ||
        propName === "span" ||
        propName === "overalllength" ||
        propName === "netlength" ||
        propName === "totallength" ||
        propName === "height" ||
        propName === "chiều cao" ||
        normalizedLength.includes("length") ||
        // IFC BaseQuantities
        normalizedLength === "nominallength" ||
        normalizedLength === "nominalheight" ||
        normalizedLength === "nominalwidth" ||
        normalizedLength === "overallheight" ||
        normalizedLength === "overallwidth" ||
        normalizedLength === "depth" ||
        normalizedLength === "nominaldepth"
      ) {
        const l = parseQuantityNumber(propValue);
        if (!isNaN(l) && l > result.length) result.length = l;
      }

      // Profile
      const propNameNorm = propName.replace(/[\s_.\-]/g, "").replace(/[()]/g, "");
      if (
        propName === "profile" ||
        propName === "profilename" ||
        propName === "profile name" ||
        propName === "profiletype" ||
        propName === "profile_name" ||
        propName === "cross section" ||
        propName === "section" ||
        propName === "sectionname" ||
        propName === "section_name" ||
        propName === "crosssectionarea" ||
        propNameNorm === "profilename" ||
        propNameNorm === "profile"
      ) {
        if (!result.profile) result.profile = String(propValue || "");
      }

      // Reference Name
      if (
        propName === "reference" ||
        propName === "referencename" ||
        propName === "reference name" ||
        propName === "reference_name" ||
        propNameNorm === "reference" ||
        propNameNorm === "referencename"
      ) {
        if (!result.referenceName) result.referenceName = String(propValue || "");
      }

      // Detect Tekla via assembly-related property names (using classifier)
      if (!result.isTekla && classifyAssemblyProperty(rawPropName)) {
        result.isTekla = true;
      }

      // Type from property
      if (
        !result.type &&
        (propName === "objecttype" ||
          propName === "type" ||
          propName === "ifctype" ||
          propName === "typename" ||
          propName === "predefinedtype" ||
          propNameNorm === "elementtype")
      ) {
        result.type = String(propValue || "");
      }

      // ── Revit-specific Property Extraction ──
      if (setName === "identity data" || setName.includes("revit") ||
          ["constraints", "construction", "phasing"].includes(setName)) {
        if (propName === "category" && !result.revitCategory) {
          result.revitCategory = String(propValue || "");
        }
        if ((propName === "family" || propNameNorm === "familyname") && !result.revitFamily) {
          result.revitFamily = String(propValue || "");
        }
        if ((propName === "family and type" || propNameNorm === "familyandtype") && !result.revitFamilyAndType) {
          result.revitFamilyAndType = String(propValue || "");
        }
        if ((propName === "type" || propNameNorm === "typename" || propName === "type name") && !result.revitType) {
          result.revitType = String(propValue || "");
        }
        if (propNameNorm === "typemark" && !result.revitTypeMark) result.revitTypeMark = String(propValue ?? "");
        if ((propName === "mark" || propNameNorm === "instancemark") && !result.revitMark) {
          result.revitMark = String(propValue || "");
        }
        if ((propName === "level" || propNameNorm === "referencelevel" || propName === "schedule level") && !result.revitLevel) {
          result.revitLevel = String(propValue || "");
          if (!result.level) result.level = result.revitLevel;
        }
        if ((propName === "workset" || propNameNorm === "worksetname") && !result.revitWorkset) {
          result.revitWorkset = String(propValue || "");
        }
        if ((propName === "phase created" || propNameNorm === "phasecreated") && !result.revitPhase) {
          result.revitPhase = String(propValue || "");
        }
      }

      // ── Revit Assembly Code / Description (can appear in multiple psets) ──
      if (/^(assemblycode|(uniformat|omniclass|uniclass|classification)(code|number))$/.test(propNameNorm) && !result.classification) {
        result.classification = String(propValue || "");
      }
      if (/^(assemblydescription|(uniformat|omniclass|uniclass|classification)(description|name|title))$/.test(propNameNorm) && !result.classificationName) {
        result.classificationName = String(propValue || "");
      }

      // ── Category detection (Revit, ArchiCAD, any software) ──
      if (!result.revitCategory && propName === "category") {
        result.revitCategory = String(propValue || "");
      }

      // ── ArchiCAD-specific Property Extraction ──
      if (setName.includes("archicad") || setNameNorm.startsWith("acpset")) {
        if ((propName === "layer" || propNameNorm === "archicadlayer") && !result.archicadLayer) {
          result.archicadLayer = String(propValue || "");
        }
        if ((propName === "element id" || propNameNorm === "elementid" || propNameNorm === "archicadid") && !result.archicadID) {
          result.archicadID = String(propValue || "");
        }
        if ((propNameNorm === "renovationstatus" || propName === "renovation status") && !result.archicadRenovation) {
          result.archicadRenovation = String(propValue || "");
        }
      }

      // ── Generic Level/Storey detection (any software) ──
      if (!result.level && (
        propName === "level" ||
        propName === "storey" ||
        propName === "floor" ||
        propNameNorm === "referencelevel" ||
        propNameNorm === "baselevel" ||
        propNameNorm === "buildingstorey" ||
        propName === "tầng"
      )) {
        result.level = String(propValue || "");
      }

      // ── Generic Description (any software) ──
      if (!result.description && (
        propName === "description" ||
        propName === "mô tả" ||
        propNameNorm === "longdescription"
      )) {
        result.description = String(propValue || "");
      }

      // ── Generic Tag / Mark (any software) ──
      if (!result.tag && (
        propName === "tag" ||
        propNameNorm === "tagnumber" ||
        propNameNorm === "elementtag" ||
        (propName === "mark" && setName !== "identity data")
      )) {
        result.tag = String(propValue || "");
      }

      // ── Classification systems (UniFormat, OmniClass, Uniclass, MasterFormat) ──
      if (!result.classification && (
        propNameNorm === "classificationcode" ||
        propNameNorm === "classificationreference" ||
        propNameNorm === "uniformat" ||
        propNameNorm === "uniformatcode" ||
        propNameNorm === "omniclass" ||
        propNameNorm === "omniclassnumber" ||
        propNameNorm === "uniclass" ||
        propNameNorm === "uniclasscode" ||
        propNameNorm === "masterformat" ||
        propNameNorm === "masterformatcode"
      )) {
        result.classification = String(propValue || "");
      }
      if (!result.classificationName && (
        propNameNorm === "classificationname" ||
        propNameNorm === "classificationdescription" ||
        propNameNorm === "classificationtitle" ||
        propNameNorm === "uniformatdescription" ||
        propNameNorm === "omniclasstitle" ||
        propNameNorm === "uniclasstitle" ||
        propNameNorm === "masterformattitle"
      )) {
        result.classificationName = String(propValue || "");
      }

      // ── Qto_ standard quantity extraction (IFC standard — any software) ──
      if (isQtoPropertySet) {
        // Volume from Qto_ sets (e.g., Qto_BeamBaseQuantities/NetVolume)
        if (propNameNorm === "netvolume" || propNameNorm === "grossvolume" || propNameNorm === "volume") {
          const v = parseQuantityNumber(propValue);
          if (!isNaN(v)) {
            if (v > result.volume) result.volume = v;
            if (propNameNorm === "netvolume" && v > result.netVolume) result.netVolume = v;
            if (propNameNorm === "grossvolume" && v > result.grossVolume) result.grossVolume = v;
          }
        }
        // Weight from Qto_ sets
        if (propNameNorm === "netweight" || propNameNorm === "grossweight" || propNameNorm === "weight" || propNameNorm === "mass") {
          const w = parseQuantityNumber(propValue);
          if (!isNaN(w) && w > 0) {
            if (w > result.weight) {
              result.weight = w;
              result.weightSource = "ifc";
            }
            if ((propNameNorm === "netweight" || propNameNorm === "netmass") && w > result.netWeight) result.netWeight = w;
            if ((propNameNorm === "grossweight" || propNameNorm === "grossmass") && w > result.grossWeight) result.grossWeight = w;
          }
        }
        // Area from Qto_ sets
        if (propNameNorm === "netsurfacearea" || propNameNorm === "grosssurfacearea" ||
            propNameNorm === "netarea" || propNameNorm === "grossarea" ||
            propNameNorm === "area" || propNameNorm === "outersurfacearea" ||
            propNameNorm === "netsidearea" || propNameNorm === "grosssidearea" ||
            propNameNorm === "netfloorarea" || propNameNorm === "grossfloorarea") {
          const a = parseQuantityNumber(propValue);
          if (!isNaN(a)) {
            if (a > result.area) result.area = a;
            // Track net/gross area separately from Qto_ sets
            if (propNameNorm.startsWith("net") && a > result.netArea) {
              result.netArea = a;
            }
            if (propNameNorm.startsWith("gross") && a > result.grossArea) {
              result.grossArea = a;
            }
          }
        }
        // Length from Qto_ sets
        if (propNameNorm === "length" || propNameNorm === "netlength" ||
            propNameNorm === "grosslength" || propNameNorm === "height" ||
            propNameNorm === "width" || propNameNorm === "depth" ||
            propNameNorm === "perimeter") {
          const l = parseQuantityNumber(propValue);
          if (!isNaN(l) && l > result.length) result.length = l;
        }
      }

      // ── Pset_*Common property extraction (IFC standard — any software) ──
      // These standard property sets contain common properties for each element type
      if (setNameNorm.startsWith("pset") && setNameNorm.endsWith("common")) {
        if (propNameNorm === "reference" && !result.referenceName) {
          result.referenceName = String(propValue || "");
        }
        if (propNameNorm === "status" && !result.description) {
          result.description = String(propValue || "");
        }
      }

      // ── Tekla Part Hierarchy Properties ──
      const propNameNormForPart = propName.replace(/[\s_.\-]/g, "").replace(/[()]/g, "");
      
      // PART_POS (unique per part within assembly)
      if (
        propNameNormForPart === "partpos" ||
        propNameNormForPart === "partposition" ||
        propNameNormForPart === "partmark" ||
        ["mainpartpos", "mainpartposition", "mainpartmark", "singlepartmark"].includes(propNameNormForPart) ||
        propName === "part_pos" ||
        propName === "part pos"
      ) {
        if (!result.partPos) result.partPos = String(propValue || "");
      }

      // MAIN_PART flag
      if (
        propNameNormForPart === "mainpart" ||
        propNameNormForPart === "ismainpart" ||
        propName === "main_part" ||
        propName === "main part"
      ) {
        const val = String(propValue || "").toLowerCase();
        result.isMainPart = (val === "yes" || val === "true" || val === "1" || val === "main");
      }

      // PHASE
      if (
        propNameNormForPart === "phase" ||
        propName === "phase" ||
        propName === "giai đoạn"
      ) {
        if (!result.phase) result.phase = String(propValue || "");
      }

      // HIERARCHY_LEVEL
      if (
        propNameNormForPart === "hierarchylevel" ||
        propNameNormForPart === "hierarchy" ||
        propName === "hierarchy_level"
      ) {
        if (!result.hierarchyLevel) result.hierarchyLevel = String(propValue || "");
      }
    }
  }

  if (!result.sourceApp && result.revitFamily && (result.revitType || result.revitFamilyAndType)) {
    result.sourceApp = "Revit";
  }
  if (result.sourceApp === "Tekla") result.isTekla = true;

  // Fallback: use product description as assembly (generic) if still empty
  if (!result.assembly && props.product && props.product.description) {
    const desc = props.product.description.trim();
    if (desc && desc !== result.name) {
      result.assembly = desc;
    }
  }

  // Keep Tekla assembly fields strict:
  // - assemblyPos      <- ASSEMBLY_POS / ASSEMBLY_MARK only
  // - assemblyName     <- ASSEMBLY_NAME only
  // - assemblyPosCode  <- ASSEMBLY_POSITION_CODE only
  // Avoid cross-filling between these fields to prevent false grouping.

  // Smart name resolution: If name is generic (BEAM, COLUMN, POINT, etc.) or empty, enrich with IFC type / profile
  const isGenericName = !result.name ||
    /^(BEAM|COLUMN|MEMBER|PLATE|SLAB|WALL|OBJECT|ELEMENT|PART|CONTAINER|POINT|ITEM|COMPONENT|PIECE)$/i.test(result.name.trim()) ||
    /^IFC/i.test(result.name.trim()) ||
    /^OBJECT \d+$/i.test(result.name.trim());

  const bestType = result.ifcBeamType || result.ifcMemberType || result.ifcColumnType || result.ifcPlateType || result.ifcFastenerType || result.ifcType || result.profile;

  if (isGenericName) {
    if (bestType) {
      result.name = bestType;
    } else if (result.assemblyPos) {
      result.name = result.assemblyPos;
    } else if (result.referenceName) {
      result.name = result.referenceName;
    }
  }

  // Combined full name (Tên + Tiết diện)
  if (bestType && result.name && result.name !== bestType) {
    result.fullName = `${result.name} [${bestType}]`;
  } else {
    result.fullName = result.name || bestType || `Object #${props.id}`;
  }

  // Smart Name: The best engineering identifier available
  result.smartName = bestType || result.name || result.assemblyPos || `Object #${props.id}`;

  // Fallback name
  if (!result.name) result.name = `Object #${props.id}`;

  // Calculate weight from volume if not provided
  {
    const steel = /\b(?:steel|stainless|a36|a572|a992|ss400|s235|s275|s355|s450)\b|thép/i.test(result.material);
    const density = steel ? 7850 : 0;
    const densityLabel = steel ? "Thép" : "";
    // Store density info on every object for transparency
    result.density = density;
    result.densityLabel = densityLabel;

    // Fallbacks for volume
    if (result.volume === 0) {
      result.volume = Math.max(result.netVolume, result.grossVolume);
    }
    if (result.netVolume === 0 && result.volume > 0) result.netVolume = result.volume;
    if (result.grossVolume === 0 && result.volume > 0) result.grossVolume = result.volume;
    if (result.netVolume > 0 && result.grossVolume === 0) result.grossVolume = result.netVolume;
    if (result.grossVolume > 0 && result.netVolume === 0) result.netVolume = result.grossVolume;

    // Fallbacks for weight
    if (result.weight === 0) {
      result.weight = Math.max(result.netWeight, result.grossWeight);
    }
    if (result.netWeight === 0 && result.weight > 0) result.netWeight = result.weight;
    if (result.grossWeight === 0 && result.weight > 0) result.grossWeight = result.weight;
    if (result.netWeight > 0 && result.grossWeight === 0) result.grossWeight = result.netWeight;
    if (result.grossWeight > 0 && result.netWeight === 0) result.netWeight = result.grossWeight;

    // Fallbacks for area
    if (result.area === 0) {
      result.area = Math.max(result.netArea, result.grossArea);
    }
    if (result.netArea === 0 && result.area > 0) result.netArea = result.area;
    if (result.grossArea === 0 && result.area > 0) result.grossArea = result.area;
    if (result.netArea > 0 && result.grossArea === 0) result.grossArea = result.netArea;
    if (result.grossArea > 0 && result.netArea === 0) result.netArea = result.grossArea;

    if (density && result.weight === 0 && result.volume > 0) {
      result.weight = result.volume * density;
      result.weightSource = "calculated";
    }
    if (density && result.netWeight === 0 && result.netVolume > 0) {
      result.netWeight = result.netVolume * density;
    }
    if (density && result.grossWeight === 0 && result.grossVolume > 0) {
      result.grossWeight = result.grossVolume * density;
    }

    // If weight came from IFC but no weightSource set yet, mark it
    if (result.weight > 0 && !result.weightSource) {
      result.weightSource = "ifc";
    }
  }

  return result;
}

// ── Search and filters ──
function refreshFilterFields(row) {
  const select = row.querySelector(".object-filter-field");
  const previous = select.value;
  const groups = filterGroups.map(([name, fields]) => {
    const group = document.createElement("optgroup");
    group.label = name;
    for (const [key, label, numeric] of fields) {
      const option = new Option(label, key);
      option.dataset.numeric = numeric ? "true" : "false";
      group.append(option);
    }
    return group;
  });
  select.replaceChildren(...groups);
  if (previous && ![...select.options].some((option) => option.value === previous)) {
    select.add(new Option(row.dataset.fieldLabel || previous, previous));
  }
  select.value = previous || "assemblyPos";
  row.dataset.fieldLabel = select.selectedOptions[0]?.textContent || "";
}

function addFilterRow() {
  const row = document.createElement("div");
  row.className = "object-filter-row";
  row.innerHTML = '<select class="object-filter-field" aria-label="Thuộc tính"></select>' +
    '<select class="object-filter-operator" aria-label="Điều kiện">' +
    '<option value="eq">Bằng</option><option value="contains">Chứa</option>' +
    '<option value="gte">≥</option><option value="lte">≤</option>' +
    '<option value="exists">Có giá trị</option><option value="missing">Thiếu giá trị</option></select>' +
    '<input class="object-filter-value" aria-label="Giá trị" placeholder="Giá trị" autocomplete="off">' +
    '<button type="button" class="icon-btn" aria-label="Xóa điều kiện">×</button>';
  refreshFilterFields(row);
  const value = row.querySelector("input");
  row.addEventListener("input", onSearchInput);
  row.addEventListener("change", () => {
    const operator = row.querySelector(".object-filter-operator").value;
    row.dataset.fieldLabel = row.querySelector(".object-filter-field").selectedOptions[0]?.textContent || "";
    value.disabled = operator === "exists" || operator === "missing";
    applyObjectFilters();
  });
  row.querySelector("button").addEventListener("click", () => {
    row.remove();
    applyObjectFilters();
  });
  document.getElementById("object-filter-rows").append(row);
}

function onSearchInput() {
  clearTimeout(searchTimeout);
  searchTimeout = setTimeout(applyObjectFilters, 175);
}

function applyObjectFilters() {
  clearTimeout(searchTimeout);
  const query = document.getElementById("search-input").value;
  document.getElementById("search-clear-btn").style.display = query ? "block" : "none";
  const filters = [...document.querySelectorAll(".object-filter-row")].flatMap((row) => {
    const select = row.querySelector(".object-filter-field");
    const operator = row.querySelector(".object-filter-operator").value;
    const value = row.querySelector("input").value.trim();
    if (!select.value || (!value && operator !== "exists" && operator !== "missing")) return [];
    return [{ field: select.value, operator, value, numeric: select.selectedOptions[0]?.dataset.numeric === "true" }];
  });
  filteredObjects = filterObjects(catalogObjects, query, filters);
  treePage = 0;
  document.getElementById("select-filter-results").disabled = filteredObjects.length === 0;
  updateSummary();
  renderTree();
  window.dispatchEvent(new CustomEvent("objects-filtered", { detail: filteredObjects }));
}

function clearSearch() {
  document.getElementById("search-input").value = "";
  applyObjectFilters();
}

// ── Check if groupBy mode should use assembly container grouping ──
// Assembly grouping uses IfcElementAssembly containers as intermediate level:
//   Level 1: Assembly value (name/pos/code)
//   Level 2: IfcElementAssembly containers (grouping only — no weight)
//   Level 3: Children within each container (actual quantities)
function isAssemblyGroupingMode(groupBy) {
  return groupBy === "assemblyName" || groupBy === "assemblyPos" || groupBy === "assemblyPosCode";
}

// ── Check if this is the dedicated "Assembly Container" view ──
// Shows IfcElementAssembly containers AS the primary items with their own quantities
function isAssemblyContainerMode(groupBy) {
  return groupBy === "assemblyContainer";
}

// ── Get assembly field key from groupBy ──
function getAssemblyFieldKeyForTree(groupBy) {
  switch (groupBy) {
    case "assemblyName": return "assemblyName";
    case "assemblyPos": return "assemblyPos";
    case "assemblyPosCode": return "assemblyPosCode";
    default: return null;
  }
}

// ── Get assembly group icon ──
function getAssemblyGroupIcon(groupBy) {
  switch (groupBy) {
    case "assemblyName": return "🏗️";
    case "assemblyPos": return "📍";
    case "assemblyPosCode": return "🔖";
    case "assemblyContainer": return "📦";
    default: return "📦";
  }
}

// ══════════════════════════════════════════════════════════════════════════════
// ── Build assembly container groups for Object Tree ──
// Structure:
//   Level 1: Assembly value (name/pos/code)
//     Level 2: IfcElementAssembly containers (📦) — listing only, no weight
//       Level 3: Children within each container (actual objects)
//     Direct children (not in any IfcElementAssembly container)
//
// Uses 3 strategies to find child→container mapping:
//   Strategy 1: assemblyMembershipMap (from ElementAssembly hierarchy API)
//   Strategy 2: hierarchyParentMap (from SpatialHierarchy API)
//   Strategy 3: savedAssemblyContainers matched by assembly property values
//
// IMPORTANT: IfcElementAssembly containers are for listing/grouping ONLY.
// Actual weight/volume/area totals always come from the children.
// ══════════════════════════════════════════════════════════════════════════════
function buildAssemblyContainerGroupsForTree(objects, groupBy) {
  const fieldKey = getAssemblyFieldKeyForTree(groupBy);
  if (!fieldKey) return null;

  // ── Build comprehensive child→container lookup ──
  // Uses multiple strategies to maximize coverage
  const childToContainerKey = new Map(); // objKey → containerKey
  const containerInfoLookup = new Map(); // containerKey → { name, id, modelId, ... }

  // Strategy 1: assemblyMembershipMap (from ElementAssembly hierarchy API)
  for (const [childKey, containerKey] of assemblyMembershipMap) {
    if (childKey === containerKey) continue; // skip self-references
    childToContainerKey.set(childKey, containerKey);
    // Get container info from assemblyNodeInfoMap
    const nodeInfo = assemblyNodeInfoMap.get(containerKey);
    if (nodeInfo && !containerInfoLookup.has(containerKey)) {
      containerInfoLookup.set(containerKey, {
        key: containerKey,
        id: nodeInfo.id,
        modelId: nodeInfo.modelId,
        name: nodeInfo.name || `Container ${nodeInfo.id}`,
        ifcClass: nodeInfo.class || "IfcElementAssembly",
        assemblyPos: nodeInfo.assemblyPos || "",
        assemblyName: nodeInfo.assemblyName || "",
        assemblyPosCode: nodeInfo.assemblyPosCode || "",
        assemblyWeight: nodeInfo.assemblyWeight || 0,
      });
    }
  }

  // Strategy 2: hierarchyParentMap (from SpatialHierarchy API)
  // For children not yet mapped, check if their spatial parent is an IfcElementAssembly
  for (const obj of objects) {
    const objKey = `${obj.modelId}:${obj.id}`;
    if (childToContainerKey.has(objKey)) continue; // already mapped

    const parentInfo = hierarchyParentMap.get(objKey);
    if (parentInfo) {
      const parentCls = (parentInfo.class || "").toLowerCase();
      if (parentCls === "ifcelementassembly" || parentCls.includes("elementassembly")) {
        const parentKey = `${parentInfo.modelId}:${parentInfo.id}`;
        childToContainerKey.set(objKey, parentKey);
        if (!containerInfoLookup.has(parentKey)) {
          containerInfoLookup.set(parentKey, {
            key: parentKey,
            id: parentInfo.id,
            modelId: parentInfo.modelId,
            name: parentInfo.name || `Container ${parentInfo.id}`,
            ifcClass: parentInfo.class || "IfcElementAssembly",
            assemblyPos: "",
            assemblyName: "",
            assemblyPosCode: "",
          });
        }
      }
    }
  }

  // Strategy 3: savedAssemblyContainers matched by assembly property values
  // Build container info from saved IfcElementAssembly objects (have full parsed properties)
  for (const container of savedAssemblyContainers) {
    const containerKey = `${container.modelId}:${container.id}`;
    if (!containerInfoLookup.has(containerKey)) {
      containerInfoLookup.set(containerKey, {
        key: containerKey,
        id: container.id,
        modelId: container.modelId,
        name: container.name || `Container ${container.id}`,
        ifcClass: container.ifcClass || "IfcElementAssembly",
        assemblyPos: container.assemblyPos || "",
        assemblyName: container.assemblyName || "",
        assemblyPosCode: container.assemblyPosCode || "",
      });
    } else {
      // Enrich existing entry with saved object's parsed properties (more complete)
      const existing = containerInfoLookup.get(containerKey);
      if (!existing.assemblyPos && container.assemblyPos) existing.assemblyPos = container.assemblyPos;
      if (!existing.assemblyName && container.assemblyName) existing.assemblyName = container.assemblyName;
      if (!existing.assemblyPosCode && container.assemblyPosCode) existing.assemblyPosCode = container.assemblyPosCode;
      if (existing.name === `Container ${existing.id}` && container.name) existing.name = container.name;
    }

    // For children still unmapped: match by assemblyChildrenMap
    const childIds = assemblyChildrenMap.get(containerKey);
    if (childIds) {
      for (const childId of childIds) {
        const childKey = `${container.modelId}:${childId}`;
        if (!childToContainerKey.has(childKey)) {
          childToContainerKey.set(childKey, containerKey);
        }
      }
    }
  }

  console.log(
    `[AssemblyGrouping] child→container mappings: ${childToContainerKey.size}, ` +
    `container info entries: ${containerInfoLookup.size}, ` +
    `saved containers: ${savedAssemblyContainers.length}`
  );

  // ── Build the grouped result ──
  const assemblyGroups = Object.create(null);

  for (const obj of objects) {
    const assemblyValue = obj[fieldKey] || "(Không xác định)";

    // Ensure the assembly group exists
    if (!assemblyGroups[assemblyValue]) {
      assemblyGroups[assemblyValue] = {
        name: assemblyValue,
        containers: new Map(),
        orphans: [],
      };
    }

    const group = assemblyGroups[assemblyValue];
    const objKey = `${obj.modelId}:${obj.id}`;
    const containerKey = childToContainerKey.get(objKey);

    if (containerKey) {
      // Create container entry if not yet in this group
      if (!group.containers.has(containerKey)) {
        const info = containerInfoLookup.get(containerKey) || {
          key: containerKey, id: 0, modelId: obj.modelId,
          name: "Container", ifcClass: "IfcElementAssembly",
          assemblyPos: "", assemblyName: "", assemblyPosCode: "",
        };
        group.containers.set(containerKey, {
          info: info,
          children: [],
        });
      }
      group.containers.get(containerKey).children.push(obj);
    } else {
      // Object doesn't belong to any IfcElementAssembly container
      group.orphans.push(obj);
    }
  }

  return assemblyGroups;
}

// ── Render a single tree item HTML ──
function renderTreeItemHtml(obj, groupBy) {
  const uid = `${obj.modelId}:${obj.id}`;
  const isSelected = selectedIds.has(uid);
  const displayLabel = getObjectDisplayName(obj);
  const tooltip = buildTooltip(obj);
  let html = `<div class="tree-item${isSelected ? " selected" : ""}" data-uid="${escHtml(uid)}" data-model-id="${escHtml(obj.modelId)}" data-object-id="${obj.id}">`;
  html += `<input type="checkbox" class="tree-item-checkbox" ${isSelected ? "checked" : ""} />`;
  html += `<span class="tree-item-name" title="${escHtml(tooltip)}">${escHtml(displayLabel)}</span>`;

  // IFC Class badge
  const ifcClassBadge = getIfcClassBadge(obj.ifcClass);
  if (ifcClassBadge) {
    html += `<span class="tree-item-badge ifc-class" title="${escHtml(obj.ifcClass)}">${ifcClassBadge}</span>`;
  }

  // Tekla Structures badge
  if (obj.isTekla) {
    html += `<span class="tree-item-badge tekla" title="Vẽ bằng Tekla Structures">🏗️</span>`;
  }

  // Assembly badges — show which container this child belongs to
  // Only show when NOT already grouped by that field (avoid redundancy)
  if (groupBy !== "assemblyPos" && groupBy !== "assemblyPosCode" && obj.assemblyPos && obj.assemblyPos !== "(Không xác định)") {
    html += `<span class="tree-item-badge asm-pos" title="Assembly Pos: ${escHtml(obj.assemblyPos)}">${escHtml(obj.assemblyPos)}</span>`;
  }
  if (groupBy !== "assemblyPosCode" && groupBy !== "assemblyPos" && obj.assemblyPosCode && obj.assemblyPosCode !== "(Không xác định)") {
    html += `<span class="tree-item-badge asm-code" title="Assembly Code: ${escHtml(obj.assemblyPosCode)}">${escHtml(obj.assemblyPosCode)}</span>`;
  }

  // Show parent container info when available
  const containerInfo = getAssemblyContainerForObject(obj);
  if (containerInfo && groupBy !== "assemblyPos" && groupBy !== "assemblyPosCode") {
    // Show container relationship badge
    const containerLabel = containerInfo.assemblyPos || containerInfo.assemblyName || `Container ${containerInfo.id}`;
    html += `<span class="tree-item-badge asm-container" title="Parent Container: ${escHtml(containerLabel)}">🔗 ${escHtml(containerLabel.substring(0, 15))}</span>`;
  }

  // Profile badge
  if (obj.profile) {
    html += `<span class="tree-item-badge profile">${escHtml(obj.profile)}</span>`;
  } else if (obj.type) {
    html += `<span class="tree-item-badge">${escHtml(obj.type)}</span>`;
  }
  html += `</div>`;
  return html;
}

// ── Cascade Toggle: collapse/expand with inner levels ──
// When collapsing: also collapse all inner sub-levels
// When expanding: only expand the clicked level (inner levels stay as-is)
window._cascadeToggle = function(el, containerClass) {
  const container = el.closest('.' + containerClass);
  if (!container) return;
  
  const wasCollapsed = container.classList.contains('collapsed');
  container.classList.toggle('collapsed');
  
  // If we just collapsed (wasCollapsed=false → now collapsed=true),
  // also collapse all inner sub-levels
  if (!wasCollapsed) {
    container.querySelectorAll('.tree-subgroup').forEach(g => g.classList.add('collapsed'));
    container.querySelectorAll('.tree-sub2group').forEach(g => g.classList.add('collapsed'));
  }
};

// ══════════════════════════════════════════════════════════════════════════════
// ── Render Assembly Container Tree ──
// Shows IfcElementAssembly containers as PRIMARY items with their OWN quantities.
// Each container = 1 group in the tree, expandable to show children.
// ══════════════════════════════════════════════════════════════════════════════
function renderAssemblyContainerTree(groupBy, objects) {
  const containers = savedAssemblyContainers;
  const matched = new Set(objects.map(objectKey));
  const fmtW = (w) => w >= 1000 ? (w / 1000).toFixed(2) + " tấn" : w.toFixed(2) + " kg";
  const fmtV = (v) => v > 0 ? v.toFixed(6) + " m³" : "—";
  const fmtA = (a) => a > 0 ? a.toFixed(4) + " m²" : "—";
  const containerChildrenLookup = new Map();
  const grouped = new Set();
  const sortedContainers = [];
  for (const container of containers) {
    const key = objectKey(container);
    const children = getAssemblyChildren(container.modelId, container.id)
      .filter((child) => matched.has(objectKey(child)) && !child.isAssemblyContainer &&
        getAssemblyContainerForObject(child)?.id === container.id);
    if (matched.has(key)) children.unshift(container);
    if (!children.length) continue;
    for (const child of children) grouped.add(objectKey(child));
    sortedContainers.push(container);
    containerChildrenLookup.set(key, children);
  }
  sortedContainers.sort((a, b) => (a.assemblyName || a.name).localeCompare(b.assemblyName || b.name) ||
    (a.assemblyPos || "").localeCompare(b.assemblyPos || ""));

  let html = "";

  for (const container of sortedContainers) {
    const containerKey = `${container.modelId}:${container.id}`;
    const children = containerChildrenLookup.get(containerKey) || [];

    // Container display info
    const displayName = container.assemblyPos || container.assemblyName || container.name || `Container ${container.id}`;
    const assemblyNameLabel = container.assemblyName ? ` [${container.assemblyName}]` : "";
    const posCodeLabel = container.assemblyPosCode ? ` {${container.assemblyPosCode}}` : "";
    const containerWeight = container.weight || container.assemblyWeight || 0;
    const containerVolume = container.volume || 0;
    const containerArea = container.area || 0;

    // Checkbox state: based on children selection
    const childUids = children.map(o => `${o.modelId}:${o.id}`);
    const allChecked = childUids.length > 0 && childUids.every(uid => selectedIds.has(uid));
    const someChecked = childUids.some(uid => selectedIds.has(uid));

    // Build tooltip
    let tooltip = `📦 ${displayName}`;
    tooltip += `\nIFC Class: ${container.ifcClass || "IfcElementAssembly"}`;
    if (container.assemblyPos) tooltip += `\nAssembly Pos: ${container.assemblyPos}`;
    if (container.assemblyName) tooltip += `\nAssembly Name: ${container.assemblyName}`;
    if (container.assemblyPosCode) tooltip += `\nPosition Code: ${container.assemblyPosCode}`;
    tooltip += `\nWeight: ${fmtW(containerWeight)}`;
    tooltip += `\nVolume: ${fmtV(containerVolume)}`;
    tooltip += `\nArea: ${fmtA(containerArea)}`;
    tooltip += `\nChildren: ${children.length}`;

    html += `<div class="tree-group" data-group="${escHtml(containerKey)}">`;
    html += `<div class="tree-group-header" title="${escHtml(tooltip)}">`;
    html += `<input type="checkbox" class="tree-group-checkbox" ${allChecked ? "checked" : ""} ${!allChecked && someChecked ? 'data-indeterminate="true"' : ""} title="Chọn/bỏ chọn tất cả children" />`;
    html += `<span class="tree-toggle" onclick="_cascadeToggle(this,'tree-group')">▼</span>`;
    html += `<span class="tree-group-name" onclick="_cascadeToggle(this,'tree-group')">📦 ${escHtml(displayName)}${escHtml(assemblyNameLabel)}${escHtml(posCodeLabel)}</span>`;
    html += `<span class="tree-group-count" onclick="_cascadeToggle(this,'tree-group')">${children.length} children</span>`;
    if (containerWeight > 0) {
      html += `<span class="tree-group-weight" onclick="_cascadeToggle(this,'tree-group')" title="Khối lượng Assembly Container">⚖️ ${fmtW(containerWeight)}</span>`;
    }
    html += `</div>`;

    // Container stats row (volume + area)
    html += `<div class="tree-items">`;
    // Children
    for (const obj of children) {
      html += renderTreeItemHtml(obj, groupBy);
    }

    html += `</div></div>`;
  }


  const orphans = objects.filter((obj) => !grouped.has(objectKey(obj)));
  if (orphans.length) {
    const allChecked = orphans.every((obj) => selectedIds.has(objectKey(obj)));
    html += `<div class="tree-group" data-group="__orphans__">
      <div class="tree-group-header">
        <input type="checkbox" class="tree-group-checkbox" aria-label="Chọn đối tượng không thuộc Assembly" ${allChecked ? "checked" : ""} />
        <span class="tree-toggle" onclick="_cascadeToggle(this,'tree-group')">▼</span>
        <span class="tree-group-name" onclick="_cascadeToggle(this,'tree-group')">Ngoài Assembly</span>
        <span class="tree-group-count">${orphans.length}</span>
      </div><div class="tree-items">${orphans.map((obj) => renderTreeItemHtml(obj, groupBy)).join("")}</div></div>`;
  }
  return html;
}

// ── Tree Rendering ──
function renderTree() {
  const container = document.getElementById("object-tree");
  const groupBy = document.getElementById("group-by-select").value;

  const offset = treePage * TREE_PAGE_SIZE;
  const treeObjects = filteredObjects.slice(offset, offset + TREE_PAGE_SIZE);
  document.getElementById("objects-prev-page").disabled = treePage === 0;
  document.getElementById("objects-next-page").disabled = offset + treeObjects.length >= filteredObjects.length;
  document.getElementById("objects-page-number").textContent = treeObjects.length
    ? (offset + 1) + "–" + (offset + treeObjects.length) + " / " + filteredObjects.length
    : "0";
  if (treeObjects.length === 0) {
    container.innerHTML = `<div class="placeholder"><p>${catalogObjects.length ? "Không có đối tượng khớp bộ lọc" : "Đang chờ mô hình 3D"}</p></div>`;
    return;
  }

  // Check if assembly container grouping applies
  const useAssemblyGrouping = isAssemblyGroupingMode(groupBy);
  const useContainerMode = isAssemblyContainerMode(groupBy);

  let html = "";

  if (useContainerMode) {
    // ══════════════════════════════════════════════════════════════════════════
    // ── Assembly Container Mode ──
    // Shows IfcElementAssembly containers AS the primary items.
    // Each container shows its OWN weight/volume/area.
    // Expandable to see children inside.
    // ══════════════════════════════════════════════════════════════════════════
    html = renderAssemblyContainerTree(groupBy, treeObjects);
  } else if (useAssemblyGrouping) {
    // ══════════════════════════════════════════════════════════════════════════
    // ── Assembly container grouping ──
    // Structure:
    //   Level 1: Assembly value (name/pos/code)
    //     Level 2: IfcElementAssembly containers (📦) — grouping only
    //       Level 3: Children (actual objects)
    //     Direct children (not in IfcElementAssembly)
    // ══════════════════════════════════════════════════════════════════════════
    const assemblyGroups = buildAssemblyContainerGroupsForTree(treeObjects, groupBy);
    const groupIcon = getAssemblyGroupIcon(groupBy);
    const sortedGroupKeys = Object.keys(assemblyGroups).sort();

    for (const groupKey of sortedGroupKeys) {
      const group = assemblyGroups[groupKey];

      // Collect ALL items in this assembly group (from containers + orphans)
      const allGroupItems = [];
      for (const [, containerEntry] of group.containers) {
        allGroupItems.push(...containerEntry.children);
      }
      allGroupItems.push(...group.orphans);

      const allGroupUids = allGroupItems.map(o => `${o.modelId}:${o.id}`);
      const allChecked = allGroupUids.length > 0 && allGroupUids.every(uid => selectedIds.has(uid));
      const someChecked = allGroupUids.some(uid => selectedIds.has(uid));

      // Calculate group weight (sum of children)
      let groupWeight = 0;
      for (const item of allGroupItems) {
        groupWeight += item.weight || 0;
      }

      // Find assembly-level weight from containers (WEIGHT_NET / CAST_UNIT_WEIGHT)
      let assemblyContainerWeight = 0;
      for (const [, containerEntry] of group.containers) {
        if (containerEntry.info && containerEntry.info.assemblyWeight > 0) {
          assemblyContainerWeight += containerEntry.info.assemblyWeight;
        }
      }

      const fmtW = (w) => w >= 1000 ? (w / 1000).toFixed(2) + " tấn" : w.toFixed(2) + " kg";
      let weightLabel = fmtW(groupWeight);
      if (assemblyContainerWeight > 0 && Math.abs(assemblyContainerWeight - groupWeight) > 0.01) {
        weightLabel += ` (Asm: ${fmtW(assemblyContainerWeight)})`;
      }

      // Level 1: Assembly value header
      html += `<div class="tree-group" data-group="${escHtml(groupKey)}">`;
      html += `<div class="tree-group-header">`;
      html += `<input type="checkbox" class="tree-group-checkbox" ${allChecked ? "checked" : ""} ${!allChecked && someChecked ? 'data-indeterminate="true"' : ""} title="Chọn/bỏ chọn nhóm" />`;
      html += `<span class="tree-toggle" onclick="_cascadeToggle(this,'tree-group')">▼</span>`;
      html += `<span class="tree-group-name" onclick="_cascadeToggle(this,'tree-group')">${groupIcon} ${escHtml(groupKey)}</span>`;
      html += `<span class="tree-group-count" onclick="_cascadeToggle(this,'tree-group')">${allGroupItems.length}</span>`;
      html += `<span class="tree-group-weight" onclick="_cascadeToggle(this,'tree-group')" title="Tổng khối lượng nhóm">⚖️ ${weightLabel}</span>`;
      html += `</div>`;
      html += `<div class="tree-items">`;

      // Level 2: IfcElementAssembly containers
      const sortedContainerKeys = Array.from(group.containers.keys()).sort((a, b) => {
        const nameA = group.containers.get(a).info.name || "";
        const nameB = group.containers.get(b).info.name || "";
        return nameA.localeCompare(nameB);
      });

      for (const containerKey of sortedContainerKeys) {
        const containerEntry = group.containers.get(containerKey);
        const containerName = containerEntry.info.name || `Container ${containerEntry.info.id}`;
        const children = containerEntry.children;

        const containerUids = children.map(o => `${o.modelId}:${o.id}`);
        const containerAllChecked = containerUids.length > 0 && containerUids.every(uid => selectedIds.has(uid));
        const containerSomeChecked = containerUids.some(uid => selectedIds.has(uid));

        html += `<div class="tree-subgroup" data-subgroup="${escHtml(containerKey)}">`;
        html += `<div class="tree-subgroup-header">`;
        html += `<input type="checkbox" class="tree-subgroup-checkbox" ${containerAllChecked ? "checked" : ""} ${!containerAllChecked && containerSomeChecked ? 'data-indeterminate="true"' : ""} title="Chọn/bỏ chọn container" />`;
        html += `<span class="tree-subgroup-toggle" onclick="_cascadeToggle(this,'tree-subgroup')">▼</span>`;
        html += `<span class="tree-subgroup-name" onclick="_cascadeToggle(this,'tree-subgroup')">📦 ${escHtml(containerName)}</span>`;
        html += `<span class="tree-subgroup-count" onclick="_cascadeToggle(this,'tree-subgroup')">${children.length}</span>`;
        // Show assembly weight from container if available
        if (containerEntry.info && containerEntry.info.assemblyWeight > 0) {
          const cw = containerEntry.info.assemblyWeight;
          const cwLabel = cw >= 1000 ? (cw / 1000).toFixed(2) + " tấn" : cw.toFixed(2) + " kg";
          html += `<span class="tree-group-weight" onclick="_cascadeToggle(this,'tree-subgroup')" title="Khối lượng assembly (WEIGHT_NET)">⚖️ ${cwLabel}</span>`;
        }
        html += `</div>`;
        html += `<div class="tree-subitems">`;

        // Level 3: Children
        for (const obj of children) {
          html += renderTreeItemHtml(obj, groupBy);
        }

        html += `</div></div>`; // close tree-subitems + tree-subgroup
      }

      // Render direct children (not in any IfcElementAssembly container)
      for (const obj of group.orphans) {
        html += renderTreeItemHtml(obj, groupBy);
      }

      html += `</div></div>`; // close tree-items + tree-group
    }
  } else {
    // ── Standard single-level grouping ──
    const groups = Object.create(null);
    for (const obj of treeObjects) {
      const key = getGroupKey(obj, groupBy) || "(Không xác định)";
      if (!groups[key]) groups[key] = [];
      groups[key].push(obj);
    }

    const sortedKeys = Object.keys(groups).sort();

    for (const key of sortedKeys) {
      const items = groups[key];
      const allGroupUids = items.map(o => `${o.modelId}:${o.id}`);
      const allChecked = allGroupUids.every(uid => selectedIds.has(uid));
      const someChecked = allGroupUids.some(uid => selectedIds.has(uid));

      html += `<div class="tree-group" data-group="${escHtml(key)}">`;
      html += `<div class="tree-group-header">`;
      html += `<input type="checkbox" class="tree-group-checkbox" ${allChecked ? "checked" : ""} ${!allChecked && someChecked ? 'data-indeterminate="true"' : ""} title="Chọn/bỏ chọn nhóm" />`;
      html += `<span class="tree-toggle" onclick="this.closest('.tree-group').classList.toggle('collapsed')">▼</span>`;
      html += `<span class="tree-group-name" onclick="this.closest('.tree-group').classList.toggle('collapsed')">${escHtml(key)}</span>`;
      html += `<span class="tree-group-count" onclick="this.closest('.tree-group').classList.toggle('collapsed')">${items.length}</span>`;
      html += `</div>`;
      html += `<div class="tree-items">`;

      for (const obj of items) {
        html += renderTreeItemHtml(obj, groupBy);
      }

      html += `</div></div>`;
    }
  }

  container.innerHTML = html;

  // Count groups for display
  const groupCount = container.querySelectorAll(".tree-group").length;
  const subGroupCount = container.querySelectorAll(".tree-subgroup").length;
  const sub2GroupCount = container.querySelectorAll(".tree-sub2group").length;
  const totalGroups = groupCount + (subGroupCount > 0 ? subGroupCount : 0) + (sub2GroupCount > 0 ? sub2GroupCount : 0);
  document.getElementById("groups-count").textContent = `${groupCount} nhóm${subGroupCount > 0 ? ` (${subGroupCount} sub` + (sub2GroupCount > 0 ? `, ${sub2GroupCount} pos` : "") + `)` : ""}`;

  // Set indeterminate state for ALL level checkboxes (can't set via HTML attribute)
  container.querySelectorAll('[data-indeterminate="true"]').forEach((cb) => {
    cb.indeterminate = true;
  });

  // Bind group checkbox events (select/deselect all items in group) with Shift+click support
  const allGroups = Array.from(container.querySelectorAll(".tree-group"));
  allGroups.forEach((groupEl) => {
    const groupCb = groupEl.querySelector(".tree-group-checkbox");
    if (!groupCb) return;

    // Use click instead of change to access shiftKey
    groupCb.addEventListener("click", (e) => {
      const treeContainer = document.getElementById("object-tree");
      const savedScroll = treeContainer.scrollTop;

      pushSelectionState(); // Save state for undo
      const doSelect = groupCb.checked;

      if (e.shiftKey && lastClickedGroupEl !== null) {
        // Shift+click: apply same action (select or deselect) to range of groups
        const lastGroupIndex = allGroups.indexOf(lastClickedGroupEl);
        const currentGroupIndex = allGroups.indexOf(groupEl);
        if (lastGroupIndex >= 0 && currentGroupIndex >= 0) {
          const start = Math.min(lastGroupIndex, currentGroupIndex);
          const end = Math.max(lastGroupIndex, currentGroupIndex);
          const shiftDoSelect = lastGroupClickAction === "select";

          // Override the checkbox state to match the range action
          groupCb.checked = shiftDoSelect;

          for (let gi = start; gi <= end; gi++) {
            const g = allGroups[gi];
            const gCb = g.querySelector(".tree-group-checkbox");
            const gItems = g.querySelectorAll(".tree-item");
            if (gCb) {
              gCb.checked = shiftDoSelect;
              gCb.indeterminate = false;
            }
            gItems.forEach((item) => {
              const uid = item.dataset.uid;
              if (shiftDoSelect) {
                selectedIds.add(uid);
                item.classList.add("selected");
                item.querySelector(".tree-item-checkbox").checked = true;
              } else {
                selectedIds.delete(uid);
                item.classList.remove("selected");
                item.querySelector(".tree-item-checkbox").checked = false;
              }
            });
          }

          selectionFromPanel = true;
          updateSummary();
          notifySelectionChanged();
          applyHighlightColors();
          syncSelectionToViewer();
          treeContainer.scrollTop = savedScroll;
          return;
        }
      }

      // Normal click: select/deselect all items in this group
      const items = groupEl.querySelectorAll(".tree-item");
      items.forEach((item) => {
        const uid = item.dataset.uid;
        if (doSelect) {
          selectedIds.add(uid);
          item.classList.add("selected");
          item.querySelector(".tree-item-checkbox").checked = true;
        } else {
          selectedIds.delete(uid);
          item.classList.remove("selected");
          item.querySelector(".tree-item-checkbox").checked = false;
        }
      });

      groupCb.indeterminate = false;
      lastClickedGroupEl = groupEl;
      lastGroupClickAction = doSelect ? "select" : "deselect";
      selectionFromPanel = true;
      updateSummary();
      notifySelectionChanged();
      applyHighlightColors();
      syncSelectionToViewer();
      treeContainer.scrollTop = savedScroll;
    });
  });

  // Bind subgroup checkbox events (Level 2 — select/deselect all items in subgroup)
  const allSubgroups = Array.from(container.querySelectorAll(".tree-subgroup"));
  allSubgroups.forEach((subEl) => {
    const subCb = subEl.querySelector(".tree-subgroup-checkbox");
    if (!subCb) return;

    subCb.addEventListener("click", (e) => {
      e.stopPropagation(); // prevent toggle of parent
      const treeContainer = document.getElementById("object-tree");
      const savedScroll = treeContainer.scrollTop;

      pushSelectionState(); // Save state for undo
      const doSelect = subCb.checked;

      if (e.shiftKey && lastClickedSubgroupEl !== null) {
        const lastIndex = allSubgroups.indexOf(lastClickedSubgroupEl);
        const currentIndex = allSubgroups.indexOf(subEl);
        if (lastIndex >= 0 && currentIndex >= 0) {
          const start = Math.min(lastIndex, currentIndex);
          const end = Math.max(lastIndex, currentIndex);
          const shiftDoSelect = lastSubgroupClickAction === "select";
          subCb.checked = shiftDoSelect;

          for (let i = start; i <= end; i++) {
            const g = allSubgroups[i];
            const gCb = g.querySelector(".tree-subgroup-checkbox");
            const gItems = g.querySelectorAll(".tree-item");
            if (gCb) {
              gCb.checked = shiftDoSelect;
              gCb.indeterminate = false;
            }
            gItems.forEach((item) => {
              const uid = item.dataset.uid;
              if (shiftDoSelect) {
                selectedIds.add(uid);
                item.classList.add("selected");
                item.querySelector(".tree-item-checkbox").checked = true;
              } else {
                selectedIds.delete(uid);
                item.classList.remove("selected");
                item.querySelector(".tree-item-checkbox").checked = false;
              }
            });
          }

          selectionFromPanel = true;
          updateGroupCheckboxStates();
          updateSummary();
          notifySelectionChanged();
          applyHighlightColors();
          syncSelectionToViewer();
          treeContainer.scrollTop = savedScroll;
          return;
        }
      }

      const items = subEl.querySelectorAll(".tree-item");
      items.forEach((item) => {
        const uid = item.dataset.uid;
        if (doSelect) {
          selectedIds.add(uid);
          item.classList.add("selected");
          item.querySelector(".tree-item-checkbox").checked = true;
        } else {
          selectedIds.delete(uid);
          item.classList.remove("selected");
          item.querySelector(".tree-item-checkbox").checked = false;
        }
      });

      subCb.indeterminate = false;
      lastClickedSubgroupEl = subEl;
      lastSubgroupClickAction = doSelect ? "select" : "deselect";
      selectionFromPanel = true;
      updateGroupCheckboxStates();
      updateSummary();
      notifySelectionChanged();
      applyHighlightColors();
      syncSelectionToViewer();
      treeContainer.scrollTop = savedScroll;
    });
  });

  // Bind sub2group checkbox events (Level 3 — select/deselect all items in sub2group)
  const allSub2groups = Array.from(container.querySelectorAll(".tree-sub2group"));
  allSub2groups.forEach((sub2El) => {
    const sub2Cb = sub2El.querySelector(".tree-sub2group-checkbox");
    if (!sub2Cb) return;

    sub2Cb.addEventListener("click", (e) => {
      e.stopPropagation(); // prevent toggle of parent
      const treeContainer = document.getElementById("object-tree");
      const savedScroll = treeContainer.scrollTop;

      pushSelectionState(); // Save state for undo
      const doSelect = sub2Cb.checked;

      if (e.shiftKey && lastClickedSub2groupEl !== null) {
        const lastIndex = allSub2groups.indexOf(lastClickedSub2groupEl);
        const currentIndex = allSub2groups.indexOf(sub2El);
        if (lastIndex >= 0 && currentIndex >= 0) {
          const start = Math.min(lastIndex, currentIndex);
          const end = Math.max(lastIndex, currentIndex);
          const shiftDoSelect = lastSub2groupClickAction === "select";
          sub2Cb.checked = shiftDoSelect;

          for (let i = start; i <= end; i++) {
            const g = allSub2groups[i];
            const gCb = g.querySelector(".tree-sub2group-checkbox");
            const gItems = g.querySelectorAll(".tree-item");
            if (gCb) {
              gCb.checked = shiftDoSelect;
              gCb.indeterminate = false;
            }
            gItems.forEach((item) => {
              const uid = item.dataset.uid;
              if (shiftDoSelect) {
                selectedIds.add(uid);
                item.classList.add("selected");
                item.querySelector(".tree-item-checkbox").checked = true;
              } else {
                selectedIds.delete(uid);
                item.classList.remove("selected");
                item.querySelector(".tree-item-checkbox").checked = false;
              }
            });
          }

          selectionFromPanel = true;
          updateGroupCheckboxStates();
          updateSummary();
          notifySelectionChanged();
          applyHighlightColors();
          syncSelectionToViewer();
          treeContainer.scrollTop = savedScroll;
          return;
        }
      }

      const items = sub2El.querySelectorAll(".tree-item");
      items.forEach((item) => {
        const uid = item.dataset.uid;
        if (doSelect) {
          selectedIds.add(uid);
          item.classList.add("selected");
          item.querySelector(".tree-item-checkbox").checked = true;
        } else {
          selectedIds.delete(uid);
          item.classList.remove("selected");
          item.querySelector(".tree-item-checkbox").checked = false;
        }
      });

      sub2Cb.indeterminate = false;
      lastClickedSub2groupEl = sub2El;
      lastSub2groupClickAction = doSelect ? "select" : "deselect";
      selectionFromPanel = true;
      updateGroupCheckboxStates();
      updateSummary();
      notifySelectionChanged();
      applyHighlightColors();
      syncSelectionToViewer();
      treeContainer.scrollTop = savedScroll;
    });
  });

  // Bind click events with Shift+click support (select AND deselect range)
  // Unified handler: works for both clicking the row and clicking the checkbox
  const allItems = Array.from(container.querySelectorAll(".tree-item"));
  allItems.forEach((el, index) => {
    el.addEventListener("click", (e) => {
      const treeContainer = document.getElementById("object-tree");
      const savedScroll = treeContainer.scrollTop;

      pushSelectionState(); // Save state for undo
      const isCheckboxClick = e.target.classList.contains("tree-item-checkbox");

      // ── Shift+click range selection ──
      if (e.shiftKey && lastClickedItem !== null) {
        const lastIndex = allItems.indexOf(lastClickedItem);
        if (lastIndex >= 0) {
          const start = Math.min(lastIndex, index);
          const end = Math.max(lastIndex, index);
          const doSelect = lastClickAction === "select";

          // If clicking checkbox, override browser's toggle to match range action
          if (isCheckboxClick) {
            e.target.checked = doSelect;
          }

          for (let i = start; i <= end; i++) {
            const item = allItems[i];
            const uid = item.dataset.uid;
            if (doSelect) {
              selectedIds.add(uid);
              item.classList.add("selected");
              item.querySelector(".tree-item-checkbox").checked = true;
            } else {
              selectedIds.delete(uid);
              item.classList.remove("selected");
              item.querySelector(".tree-item-checkbox").checked = false;
            }
          }
          selectionFromPanel = true;
          updateGroupCheckboxStates();
          updateSummary();
          notifySelectionChanged();
          applyHighlightColors();
          syncSelectionToViewer();
          treeContainer.scrollTop = savedScroll;
          return;
        }
      }

      // ── Normal click (no Shift) ──
      const uid = el.dataset.uid;

      if (isCheckboxClick) {
        // Checkbox was already toggled by browser before click event fires
        const newChecked = e.target.checked;
        lastClickAction = newChecked ? "select" : "deselect";
        if (newChecked) {
          selectedIds.add(uid);
          el.classList.add("selected");
        } else {
          selectedIds.delete(uid);
          el.classList.remove("selected");
        }
        lastClickedItem = el;
        selectionFromPanel = true;
        updateGroupCheckboxStates();
        updateSummary();
        notifySelectionChanged();
        applyHighlightColors();
        syncSelectionToViewer();
        treeContainer.scrollTop = savedScroll;
      } else {
        // Click on row text — toggle selection
        selectionFromPanel = true;
        lastClickAction = selectedIds.has(uid) ? "deselect" : "select";
        toggleSelection(uid, el);
        lastClickedItem = el;
        treeContainer.scrollTop = savedScroll;
      }
    });
  });

  // If some external action (e.g. "Thu gọn tất cả") changed list height,
  // reset scroll to the start so the UI doesn't clamp to the bottom.
  if (shouldScrollToTop) {
    if (container) container.scrollTop = 0;
    shouldScrollToTop = false;
  }
}

// ── Update group checkbox states after individual item changes ──
// Works for all levels: tree-group, tree-subgroup, tree-sub2group
function updateGroupCheckboxStates() {
  // Update Level 3 (sub2group) first — bottom up
  document.querySelectorAll(".tree-sub2group").forEach((el) => {
    const cb = el.querySelector(".tree-sub2group-checkbox");
    if (!cb) return;
    const items = el.querySelectorAll(".tree-item");
    const total = items.length;
    let checked = 0;
    items.forEach((item) => {
      if (selectedIds.has(item.dataset.uid)) checked++;
    });
    cb.checked = checked === total;
    cb.indeterminate = checked > 0 && checked < total;
  });

  // Update Level 2 (subgroup)
  document.querySelectorAll(".tree-subgroup").forEach((el) => {
    const cb = el.querySelector(".tree-subgroup-checkbox");
    if (!cb) return;
    const items = el.querySelectorAll(".tree-item");
    const total = items.length;
    let checked = 0;
    items.forEach((item) => {
      if (selectedIds.has(item.dataset.uid)) checked++;
    });
    cb.checked = checked === total;
    cb.indeterminate = checked > 0 && checked < total;
  });

  // Update Level 1 (group) — top level
  document.querySelectorAll(".tree-group").forEach((groupEl) => {
    const groupCb = groupEl.querySelector(".tree-group-checkbox");
    if (!groupCb) return;
    const items = groupEl.querySelectorAll(".tree-item");
    const total = items.length;
    let checked = 0;
    items.forEach((item) => {
      if (selectedIds.has(item.dataset.uid)) checked++;
    });
    groupCb.checked = checked === total;
    groupCb.indeterminate = checked > 0 && checked < total;
  });
}

function toggleSelection(uid, el) {
  const treeContainer = document.getElementById("object-tree");
  const savedScroll = treeContainer ? treeContainer.scrollTop : 0;

  pushSelectionState(); // Save state for undo

  if (selectedIds.has(uid)) {
    selectedIds.delete(uid);
    el.classList.remove("selected");
    el.querySelector(".tree-item-checkbox").checked = false;
  } else {
    selectedIds.add(uid);
    el.classList.add("selected");
    el.querySelector(".tree-item-checkbox").checked = true;
  }
  updateGroupCheckboxStates();
  updateSummary();
  notifySelectionChanged();
  applyHighlightColors();
  syncSelectionToViewer();

  // Restore scroll position to prevent auto-scroll
  if (treeContainer) treeContainer.scrollTop = savedScroll;
}






// ── Collapse / Expand All Groups ──
function collapseAll() {
  // Collapse ALL levels: group, subgroup, sub2group
  document.querySelectorAll(".tree-group").forEach((g) => g.classList.add("collapsed"));
  document.querySelectorAll(".tree-subgroup").forEach((g) => g.classList.add("collapsed"));
  document.querySelectorAll(".tree-sub2group").forEach((g) => g.classList.add("collapsed"));
  // Browser may clamp scrollTop to the new max position (often the bottom).
  // Force reset to top immediately after reflow.
  shouldScrollToTop = true;
  requestAnimationFrame(() => {
    const treeContainer = document.getElementById("object-tree");
    if (treeContainer) treeContainer.scrollTop = 0;
    shouldScrollToTop = false;
  });
  console.log("[ObjectExplorer] Collapse all triggered (all levels), will scroll to top");
}

function expandAll() {
  // Expand ALL levels: group, subgroup, sub2group
  document.querySelectorAll(".tree-group").forEach((g) => g.classList.remove("collapsed"));
  document.querySelectorAll(".tree-subgroup").forEach((g) => g.classList.remove("collapsed"));
  document.querySelectorAll(".tree-sub2group").forEach((g) => g.classList.remove("collapsed"));
}

function getGroupKey(obj, groupBy) {
  switch (groupBy) {
    case "assemblyName":
      return obj.assemblyName || "(Không xác định)";
    case "assemblyPos":
      return obj.assemblyPos || "(Không xác định)";
    case "assemblyPosCode":
      return obj.assemblyPosCode || "(Không xác định)";
    case "assemblyContainer":
      return obj.assemblyName || obj.assembly || "(Không xác định)";
    case "name":
      return obj.name;
    case "group":
      return obj.group;
    case "objectType":
      return obj.type || obj.ifcClass || "(Không xác định)";
    case "material":
      return obj.material;
    case "profile":
      return obj.profile || "(Không xác định)";
    case "referenceName":
      return obj.referenceName || "(Không xác định)";
    case "ifcClass":
      return obj.ifcClass || "(Không xác định)";
    case "sourceApp": case "modelName": case "level": case "revitCategory": case "revitFamily": case "revitType": case "partPos":
      return obj[groupBy] || "(Không xác định)";
    default:
      return obj.assemblyDisplayName || obj.assembly;
  }
}



// ── Highlight ──
// Selection glow is handled natively by the TC viewer via setSelection.
// No color overlay is applied — objects just glow when selected.
async function applyHighlightColors() {
  // No-op: rely on viewer's native selection highlight (glow)
}

// Sync panel selection to TC viewer (one-way: panel → viewer)
// Serialize viewer writes so a slow request cannot overwrite a more recent selection.
function syncSelectionToViewer() {
  const version = ++selectionSyncVersion;
  const modelObjectIds = Object.entries(buildModelMap()).map(([modelId, ids]) => ({
    modelId, objectRuntimeIds: ids,
  }));
  const key = [...selectedIds].sort().join(",");
  isSyncingFromViewer = true;
  selectionSyncQueue = selectionSyncQueue.then(async () => {
    if (version !== selectionSyncVersion) return;
    try {
      await viewerRef.setSelection({ modelObjectIds }, "set");
      lastViewerSelectionKey = key;
    } catch (error) {
      lastViewerSelectionKey = null;
      console.warn("[ObjectExplorer] Could not set viewer selection", error);
    } finally {
      if (version === selectionSyncVersion) {
        isSyncingFromViewer = false;
        selectionFromPanel = false;
      }
    }
  });
  return selectionSyncQueue;
}

async function toggleIsolate() {
  const btn = document.getElementById("btn-isolate");

  if (isolateActive) {
    // Reset: show all objects again
    try {
      await viewerRef.setObjectState(undefined, { visible: "reset" });
      await viewerRef.setObjectState(undefined, { color: "reset" });
      isolateActive = false;
      btn.classList.remove("active");
      console.log("[ObjectExplorer] Isolation reset");
    } catch (e) {
      console.warn("[ObjectExplorer] Reset state failed:", e);
      try {
        await viewerRef.reset();
        isolateActive = false;
        btn.classList.remove("active");
      } catch (e2) {
        console.error("[ObjectExplorer] Full reset also failed:", e2);
      }
    }
    return;
  }

  const modelMap = buildModelMap();
  const totalIds = Object.values(modelMap).reduce((sum, ids) => sum + ids.length, 0);
  if (!totalIds) return;

  const modelEntities = Object.entries(modelMap).map(([modelId, ids]) => ({
    modelId,
    entityIds: ids,
  }));

  console.log(`[ObjectExplorer] Attempting isolate: ${selectedIds.size} selected → ${totalIds} total entities across ${modelEntities.length} model(s)`);

  try {
    // Primary: isolateEntities uses IModelEntities[] with { modelId, entityIds }
    await viewerRef.isolateEntities(modelEntities);
    isolateActive = true;
    btn.classList.add("active");
    console.log(`[ObjectExplorer] ✓ Isolated successfully: ${totalIds} entities`);
  } catch (e) {
    console.warn("[ObjectExplorer] isolateEntities failed, trying fallback 1 (setObjectState):", e);

    // Fallback 1: hide all, then show selected using objectRuntimeIds
    try {
      await viewerRef.setObjectState(undefined, { visible: false });
      await viewerRef.setObjectState(
        {
          modelObjectIds: Object.entries(modelMap).map(([modelId, ids]) => ({
            modelId,
            objectRuntimeIds: ids,
          })),
        },
        { visible: true },
      );
      isolateActive = true;
      btn.classList.add("active");
      console.log(`[ObjectExplorer] ✓ Fallback 1 isolate succeeded: ${totalIds} entities`);
    } catch (e2) {
      console.warn("[ObjectExplorer] Fallback 1 failed, trying fallback 2 (entityIds):", e2);

      // Fallback 2: try using entityIds format for setObjectState
      try {
        await viewerRef.setObjectState(undefined, { visible: false });
        await viewerRef.setObjectState(
          { modelObjectIds: modelEntities },
          { visible: true },
        );
        isolateActive = true;
        btn.classList.add("active");
        console.log(`[ObjectExplorer] ✓ Fallback 2 isolate succeeded: ${totalIds} entities`);
      } catch (e3) {
        console.error("[ObjectExplorer] All isolate methods failed:", e3);
      }
    }
  }
}


// ── IFC Class Badge Mapping ──
// Returns a short emoji+label badge for recognized IFC element types
function getIfcClassBadge(ifcClass) {
  if (!ifcClass) return null;
  const cls = ifcClass.toLowerCase();
  // Structural
  if (cls.includes("ifcbeam")) return "🔩 Beam";
  if (cls.includes("ifccolumn")) return "🏛️ Column";
  if (cls.includes("ifcmember")) return "📏 Member";
  if (cls.includes("ifcplate")) return "🔲 Plate";
  if (cls.includes("ifcslab")) return "⬜ Slab";
  if (cls.includes("ifcwall")) return "🧱 Wall";
  if (cls.includes("ifcfooting")) return "🏗️ Footing";
  if (cls.includes("ifcpile")) return "📍 Pile";
  if (cls.includes("ifcrailing")) return "🚧 Railing";
  if (cls.includes("ifcramp")) return "♿ Ramp";
  if (cls.includes("ifcroof")) return "🏠 Roof";
  if (cls.includes("ifcstair")) return "🪜 Stair";
  if (cls.includes("ifcchimney")) return "🏭 Chimney";
  // Architectural
  if (cls.includes("ifcdoor")) return "🚪 Door";
  if (cls.includes("ifcwindow")) return "🪟 Window";
  if (cls.includes("ifccurtainwall")) return "🏢 CurtainWall";
  if (cls.includes("ifccovering")) return "📦 Covering";
  // Connections & Bearings
  if (cls.includes("ifcbearing")) return "⚙️ Bearing";
  if (cls.includes("ifctendon")) return "🔗 Tendon";
  // Proxies & Parts
  if (cls.includes("ifcbuildingelementpart")) return "🧩 Part";
  if (cls.includes("ifcbuildingelementproxy")) return "📎 Proxy";
  if (cls.includes("ifcvirtualelement")) return "👻 Virtual";
  // Fasteners & Bolts
  if (cls.includes("ifcbolt")) return "🔩 Bolt";
  if (cls.includes("ifcmechanicalfastener")) return "⚙️ Fastener";
  if (cls.includes("ifcdiscreteaccessory")) return "🔧 Accessory";
  if (cls.includes("ifcfastener")) return "📌 Fastener";
  // Assembly
  if (cls.includes("ifcelementassembly")) return "🏗️ Assembly";
  // Reinforcement
  if (cls.includes("ifcreinforc")) return "🔗 Rebar";
  // MEP
  if (cls.includes("ifcpipesegment") || cls.includes("ifcpipefitting")) return "🔧 Pipe";
  if (cls.includes("ifcductsegment") || cls.includes("ifcductfitting")) return "💨 Duct";
  if (cls.includes("ifcflow")) return "💧 Flow";
  // Civil
  if (cls.includes("ifcbridge")) return "🌉 Bridge";
  if (cls.includes("ifcroad")) return "🛣️ Road";
  return null;
}

// ── Build a descriptive display name for tree items ──
function getObjectDisplayName(obj) {
  let name = obj.name || "";
  if (!name || /^Object \d+$/.test(name)) {
    if (obj.assembly) name = obj.assembly;
    else if (obj.type) name = obj.type;
    else if (obj.ifcClass) name = obj.ifcClass;
    else name = `Object ${obj.id}`;
  }
  return name;
}

// ── Build a rich tooltip with all available info ──
function buildTooltip(obj) {
  const parts = [];
  if (obj.name) parts.push(`Tên: ${obj.name}`);
  if (obj.profile) parts.push(`Profile: ${obj.profile}`);
  if (obj.referenceName) parts.push(`Reference: ${obj.referenceName}`);
  if (obj.type) parts.push(`Type: ${obj.type}`);
  if (obj.ifcClass) parts.push(`IFC Class: ${obj.ifcClass}`);

  // Assembly container info — show which assembly this child belongs to
  if (obj.assemblyName) parts.push(`🏗️ ASSEMBLY_NAME: ${obj.assemblyName}`);
  if (obj.assemblyPos) {
    parts.push(`📍 ASSEMBLY_POS: ${obj.assemblyPos}`);
  }
  if (obj.assemblyPosCode) {
    parts.push(`🔖 ASSEMBLY_CODE: ${obj.assemblyPosCode}`);
  }

  // Assembly group stats (simplified - no O(n²) filter)
  if (obj.assemblyPos) {
    parts.push(`[🏗️ Nhóm: ${obj.assemblyPos}]`);
  }

  if (obj.material) parts.push(`Vật liệu: ${obj.material}`);
  
  // Physical properties — same format as Statistics tab
  if (obj.volume > 0) parts.push(`V: ${obj.volume.toFixed(6)} m³`);
  if (obj.area > 0) parts.push(`A: ${obj.area.toFixed(4)} m²`);
  if (obj.weight > 0) {
    let weightStr = `W: ${obj.weight >= 1000 ? (obj.weight / 1000).toFixed(2) + " tấn" : obj.weight.toFixed(2) + " kg"}`;
    if (obj.weightSource === "ifc") {
      weightStr += ` (từ IFC)`;
    }
    parts.push(weightStr);
  }
  if (obj.length > 0) parts.push(`L: ${obj.length.toFixed(3)} m`);
  
  // ── Tekla Bolt Properties (comprehensive) ──
  if (obj.isTeklaBolt) {
    parts.push(`[TEKLA BOLT]`);
    if (obj.boltStandard) parts.push(`Standard: ${obj.boltStandard}`);
    if (obj.boltFullName) parts.push(`Full Name: ${obj.boltFullName}`);
    if (obj.boltType) parts.push(`Bolt Type: ${obj.boltType}`);
    if (obj.boltSize) parts.push(`Size: ${obj.boltSize}`);
    if (obj.boltLength) parts.push(`Length: ${obj.boltLength}`);
    if (obj.boltGrade) parts.push(`Grade: ${obj.boltGrade}`);
    if (obj.boltCount > 0) parts.push(`Bolt Count: ${obj.boltCount}`);
    if (obj.washerType) parts.push(`Washer: ${obj.washerType}${obj.washerCount > 0 ? ` (x${obj.washerCount})` : ""}`);
    if (obj.nutType) parts.push(`Nut: ${obj.nutType}${obj.nutCount > 0 ? ` (x${obj.nutCount})` : ""}`);
    if (obj.boltCountersunk) parts.push(`Countersunk: Yes`);
    if (obj.boltComments) parts.push(`Comments: ${obj.boltComments}`);
  }
  
  return parts.join(" | ") || `Object ${obj.id}`;
}

// ── Handle TC Viewer selection → sync tree checkboxes + statistics ──
// Called when user single-clicks or area-selects objects in TC 3D viewer.
// Simple approach: parse IDs, match against allObjects, update panel UI + stats.
function handleViewerSelectionChanged(data) {
  if (catalogById.size === 0) return;

  try {
    // Step 1: Extract all object IDs from event data
    const incomingUids = new Set();
    const incomingUidList = [];

    // Handle multiple data formats from TC API
    let entries = null;
    data = data?.data ?? data;
    if (data && data.modelObjectIds) {
      entries = data.modelObjectIds;
    } else if (Array.isArray(data)) {
      entries = data;
    } else if (data && typeof data === "object" && data.modelId) {
      entries = [data];
    }

    if (!Array.isArray(entries)) return;
    {
      for (const entry of entries) {
        if (!entry || !entry.modelId) continue;
        const modelId = entry.modelId;
        // Try all possible ID field names
        const ids =
          entry.objectRuntimeIds || entry.entityIds || entry.ids || [];
        for (const id of ids) {
          const uid = `${modelId}:${id}`;
          incomingUidList.push(uid);
          incomingUids.add(uid);
        }
      }
    }

    // Step 2: Dedup — if same selection as last time (from polling), skip
    const selKey = Array.from(incomingUids).sort().join(",");
    if (selKey === lastViewerSelectionKey) return;
    lastViewerSelectionKey = selKey;

    // Step 4: Match incoming IDs against our allObjects
    const knownUids = catalogById;
    const matchedUids = new Set();
    let targetUid = null;
    const unmatchedCount = { count: 0 };

    for (const uid of incomingUids) {
      if (knownUids.has(uid)) {
        matchedUids.add(uid);
      } else {
        unmatchedCount.count++;
      }
    }

    console.log(
      `[ObjectExplorer] Viewer selection: ${incomingUids.size} IDs, ${matchedUids.size} matched, ${unmatchedCount.count} unmatched`,
    );

    // Step 5: Check if selection actually changed (to avoid scroll on polling echo)
    const selectionChanged = (
      matchedUids.size !== selectedIds.size ||
      [...matchedUids].some(uid => !selectedIds.has(uid))
    );

    if (!selectionChanged) {
      // Polling returned the same selection — no need to update or scroll
      return;
    }

    // Decide which UID we should scroll to:
    // - Ctrl-add selection: scroll to the last newly-added object (relative to previous selection).
    // - Other selection types: fallback to last matched UID by incoming event order.
    pushSelectionState(); // Save state for undo
    const prevSelectedUids = new Set(selectedIds);
    const newlyAddedUids = new Set();
    for (const uid of matchedUids) {
      if (!prevSelectedUids.has(uid)) newlyAddedUids.add(uid);
    }

    if (newlyAddedUids.size > 0) {
      // Pick the last newly-added UID as it appears in the viewer event list.
      for (let i = incomingUidList.length - 1; i >= 0; i--) {
        const uid = incomingUidList[i];
        if (newlyAddedUids.has(uid)) {
          targetUid = uid;
          break;
        }
      }
    } else {
      // Fallback: pick last matched UID in viewer event order.
      for (let i = incomingUidList.length - 1; i >= 0; i--) {
        const uid = incomingUidList[i];
        if (matchedUids.has(uid)) {
          targetUid = uid;
          break;
        }
      }
    }

    // Step 6: Apply selection to panel
    selectedIds.clear();
    for (const uid of matchedUids) {
      selectedIds.add(uid);
    }

    // Step 7: Update tree UI checkboxes
    const treeItems = document.querySelectorAll(".tree-item");
    for (const el of treeItems) {
      const uid = el.dataset.uid;
      const isSelected = selectedIds.has(uid);
      el.classList.toggle("selected", isSelected);
      const cb = el.querySelector(".tree-item-checkbox");
      if (cb) cb.checked = isSelected;
    }

    // Step 8: Update summary + statistics
    updateGroupCheckboxStates();
    updateSummary();
    notifySelectionChanged();
    applyHighlightColors();

    // Auto-scroll to selected item(s) based on their position in the current tree DOM.
    // - Single selection: scroll to that item.
    // - Multiple selection: scroll to the bottom-most selected item.
    if (matchedUids.size > 0) {
      requestAnimationFrame(() => {
        const container = document.getElementById("object-tree");
        if (!container) return;

        const allTreeItems = document.querySelectorAll(".tree-item");
        let targetEl = null;

        if (targetUid) {
          for (const el of allTreeItems) {
            if (el.dataset.uid === targetUid) {
              targetEl = el;
              break;
            }
          }
        }

        // Fallback: if the target uid isn't currently rendered (filters/collapse),
        // scroll to the bottom-most selected item currently present in DOM.
        if (!targetEl) {
          for (const el of allTreeItems) {
            const uid = el.dataset.uid;
            if (matchedUids.has(uid)) {
              targetEl = el;
              targetUid = uid;
            }
          }
        }

        if (targetEl && targetUid) {
          // Auto-expand ALL parent containers if collapsed (so the element can be scrolled to).
          let didExpand = false;
          const parentGroup = targetEl.closest(".tree-group");
          if (parentGroup && parentGroup.classList.contains("collapsed")) {
            parentGroup.classList.remove("collapsed");
            didExpand = true;
          }
          const parentSubgroup = targetEl.closest(".tree-subgroup");
          if (parentSubgroup && parentSubgroup.classList.contains("collapsed")) {
            parentSubgroup.classList.remove("collapsed");
            didExpand = true;
          }
          const parentSub2group = targetEl.closest(".tree-sub2group");
          if (parentSub2group && parentSub2group.classList.contains("collapsed")) {
            parentSub2group.classList.remove("collapsed");
            didExpand = true;
          }

          const doScroll = () => {
            targetEl.scrollIntoView({ behavior: "smooth", block: "center" });
            console.log(`[ObjectExplorer] Scrolled to selected item: ${targetUid}`);
          };

          // If we just expanded, wait one more frame for layout to settle.
          if (didExpand) requestAnimationFrame(doScroll);
          else doScroll();
        }
      });
    }
  } catch (e) {
    console.warn("[ObjectExplorer] Viewer selection sync error:", e);
  }
}

// ── Reset ──
async function resetAll() {
  selectedIds.clear();
  isolateActive = false;
  lastClickedItem = null;
  lastClickedGroupEl = null;
  lastClickedSubgroupEl = null;
  lastClickedSub2groupEl = null;

  const btnIsolate = document.getElementById("btn-isolate");
  if (btnIsolate) btnIsolate.classList.remove("active");

  try {
    // Clear selection
    await syncSelectionToViewer();
  } catch (e) {
    /* ignore */
  }

  try {
    // Reset object states (visibility, color)
    await viewerRef.setObjectState(undefined, {
      visible: "reset",
      color: "reset",
    });
  } catch (e) {
    /* ignore */
  }

  updateSummary();
  notifySelectionChanged();
  renderTree();
  console.log("[ObjectExplorer] Reset complete");
}

// ── Helpers ──
function buildModelMap() {
  const map = Object.create(null);
  for (const uid of selectedIds) {
    const idx = uid.lastIndexOf(":");
    const modelId = uid.substring(0, idx);
    const objectId = parseInt(uid.substring(idx + 1));
    if (!map[modelId]) map[modelId] = [];
    if (!isNaN(objectId)) map[modelId].push(objectId);
  }
  return map;
}

function updateSummary() {
  // Format functions — same as steelStatistics.js
  const fmtVol = (v) => v.toFixed(6) + " m³";
  const fmtArea = (a) => a.toFixed(4) + " m²";
  const fmtWeight = (w) => w >= 1000 ? (w / 1000).toFixed(2) + " tấn" : w.toFixed(2) + " kg";

  // Helper to build a stat badge HTML
  const statBadge = (label, gVal, nVal) =>
    `<span class="sbadge"><b>${label}</b> <span class="sbadge-g">G:${gVal}</span> <span class="sbadge-n">N:${nVal}</span></span>`;

  // Display total objects count (simple)
  document.getElementById("total-objects-count").textContent =
    `${filteredObjects.length} objects`;

  document.getElementById("selected-objects-count").textContent =
    `${selectedIds.size} đã chọn`;

  // Calculate and display stats for selected objects
  const selStatsEl = document.getElementById("selected-stats");
  const statsRow = document.getElementById("summary-stats-row");

  if (selectedIds.size > 0) {
    let totalGrossVolume = 0, totalNetVolume = 0;
    let totalGrossWeight = 0, totalNetWeight = 0;
    let totalGrossArea = 0, totalNetArea = 0;
    for (const obj of getSelectedObjects()) {
      if (!obj.isAssemblyAggregate) {
        totalGrossVolume += obj.grossVolume || obj.volume || 0;
        totalNetVolume += obj.netVolume || obj.volume || 0;
        totalGrossWeight += obj.grossWeight || obj.weight || 0;
        totalNetWeight += obj.netWeight || obj.weight || 0;
        totalGrossArea += obj.grossArea || obj.area || 0;
        totalNetArea += obj.netArea || 0;
      }
    }

    const statsHtml =
      statBadge("V", fmtVol(totalGrossVolume), fmtVol(totalNetVolume)) +
      statBadge("W", fmtWeight(totalGrossWeight), fmtWeight(totalNetWeight)) +
      statBadge("A", fmtArea(totalGrossArea), fmtArea(totalNetArea));

    if (selStatsEl) {
      selStatsEl.innerHTML = statsHtml;
    }
    if (statsRow) statsRow.style.display = "flex";
  } else {
    if (selStatsEl) {
      selStatsEl.innerHTML = "";
    }
    if (statsRow) statsRow.style.display = "none";
  }
}



function showLoading(show, message = null) {
  const overlay = document.getElementById("loading-overlay");
  if (!overlay) return;
  overlay.style.display = show ? "flex" : "none";
  const p = overlay.querySelector("p");
  if (p) {
    if (message) {
      p.textContent = message;
    } else if (!show) {
      p.textContent = "Đang quét objects...";
    }
  }
}

function escHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// ── Notify statistics module of selection change ──
function notifySelectionChanged() {

  window.dispatchEvent(
    new CustomEvent("selection-changed", {
      detail: { selectedIds: Array.from(selectedIds), count: selectedIds.size },
    }),
  );
}
