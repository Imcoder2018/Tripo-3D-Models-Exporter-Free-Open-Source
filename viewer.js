// Tripo 3D Studio - Free & Open-Source 3D Model Viewer & Exporter
// Author: Muhammad Waqar Sikandar (https://github.com/Imcoder2018)
// License: MIT - 100% local in-browser processing, zero backend servers or telemetry.

// Full-Page 3D Inspector, Multi-Format Exporter & Local Folder Gallery v3.2.0
const tools = window.TripoGlbTools;

let viewer = null;
let thumbViewer = null;
let currentBuffer = null;
let currentParsed = null;
let currentName = "tripo_model";
let currentSourceName = "tripo_model.glb";
let currentSiblingMap = null;
let sourceTabId = null;
let capturedModels = [];
let selectedFormat = tools.DEFAULT_FORMAT;
let targetSize = 120;
let saveAsEnabled = false;

// Local folder gallery state
let galleryItems = []; // { id, file, name, relPath, ext, size, thumbUrl, tris, error }
let activeGalleryId = null;
let activeExtFilter = "ALL";
let thumbJobId = 0;

function showToast(text, isErr, ms) {
  const el = document.getElementById("viewerToast");
  el.className = "toast " + (isErr ? "err" : "ok");
  el.textContent = text;
  clearTimeout(el._timer);
  el._timer = setTimeout(() => { el.className = "toast"; el.textContent = ""; }, ms || 5000);
}

function base64ToArrayBuffer(b64) {
  const bin = atob(b64);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return arr.buffer;
}

async function fetchModelUrl(url) {
  try {
    const r = await fetch(url, { credentials: "omit" });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.arrayBuffer();
  } catch (directErr) {
    if (sourceTabId == null) throw directErr;
    return await new Promise((resolve, reject) => {
      chrome.tabs.sendMessage(sourceTabId, { type: "FETCH_MODEL_BASE64", url }, (res) => {
        if (chrome.runtime.lastError || !res || !res.ok) {
          reject(new Error((res && res.error) || directErr.message));
          return;
        }
        resolve(base64ToArrayBuffer(res.base64));
      });
    });
  }
}

function buildFormatGrid() {
  const grid = document.getElementById("viewerFormatGrid");
  grid.innerHTML = "";
  tools.FORMATS.forEach((fmt) => {
    const btn = document.createElement("button");
    btn.className = "fmt-card" + (fmt.id === selectedFormat ? " selected" : "");
    btn.dataset.fmt = fmt.id;
    const badgeCls = fmt.id === "blender" ? "blender" : (fmt.id === "3mf" ? "print" : "");
    btn.innerHTML = `
      <div class="fmt-top">
        <span class="fmt-title">${fmt.label}</span>
        ${fmt.badge ? `<span class="fmt-badge ${badgeCls}">${fmt.badge}</span>` : ""}
      </div>
      <span class="fmt-sub">${fmt.sub}</span>
    `;
    btn.addEventListener("click", () => {
      selectedFormat = fmt.id;
      chrome.runtime.sendMessage({ type: "SAVE_PREFS", preferredFormat: selectedFormat });
      updateExportUI();
    });
    grid.appendChild(btn);
  });
}

function updateExportUI() {
  const meta = tools.getFormatMeta(selectedFormat);
  document.querySelectorAll(".fmt-card").forEach(el => {
    el.classList.toggle("selected", el.dataset.fmt === selectedFormat);
  });
  document.getElementById("viewerExt").textContent = meta.ext;
  document.getElementById("viewerFormatNote").textContent = meta.note;
  document.getElementById("viewerScaleWrap").classList.toggle("hidden", !meta.usesScale);

  const rawName = document.getElementById("viewerFilename").value || currentName;
  const clean = tools.sanitizeFilename(rawName, selectedFormat);
  const btn = document.getElementById("btnViewerExport");
  btn.textContent = `Export & Save ${clean.full.length > 26 ? meta.short : clean.full}`;
  btn.disabled = !currentBuffer;

  const origBtn = document.getElementById("btnDownloadOriginal");
  const srcFmt = currentParsed && currentParsed.stats && currentParsed.stats.sourceFormat;
  if (currentBuffer && srcFmt && !srcFmt.startsWith("GLB")) {
    origBtn.classList.remove("hidden");
    origBtn.textContent = `Download Original .${srcFmt}`;
  } else {
    origBtn.classList.add("hidden");
  }
}

function updateInspector(parsed) {
  const st = parsed.stats;
  document.getElementById("stFormat").textContent = st.sourceFormat || "GLB";
  document.getElementById("stTris").textContent = st.triangles.toLocaleString();
  document.getElementById("stVerts").textContent = st.vertices.toLocaleString();
  document.getElementById("stSize").textContent = tools.formatBytes(st.byteLength);
  document.getElementById("stParts").textContent = String(st.primitives);

  const [sx, sy, sz] = parsed.bounds.size;
  const scale = targetSize / parsed.bounds.maxDim;
  document.getElementById("stDims").textContent =
    `${(sx * scale).toFixed(1)} × ${(sy * scale).toFixed(1)} × ${(sz * scale).toFixed(1)} mm`;

  const setCheck = (id, ok, label) => {
    const el = document.getElementById(id);
    el.className = "check-pill" + (ok ? " ok" : "");
    el.textContent = (ok ? "✓ " : "— ") + label;
  };
  setCheck("chkTex", st.hasTextures, "Textures");
  setCheck("chkNorm", st.hasNormals, "Normals");
  setCheck("chkUV", st.hasUVs, "UV Map");
}

async function displayLoadedBuffer(arrayBuffer, displayName, sourceNameOrUrl, siblingMap) {
  const parsed = await tools.parseAnyModel(arrayBuffer, sourceNameOrUrl || displayName, siblingMap || null);
  currentBuffer = arrayBuffer;
  currentParsed = parsed;
  currentSourceName = sourceNameOrUrl || displayName || "tripo_model.glb";
  currentSiblingMap = siblingMap || null;
  currentName = (displayName || "tripo_model").replace(/\.(glb|gltf|fbx|obj|stl|ply|3mf|dae|zip)$/i, "");

  if (!viewer) {
    viewer = new window.TripoViewer3D(document.getElementById("viewerCanvas"), {
      autoRotate: true, showGrid: true, showBBox: false, bgTheme: "dark"
    });
  }
  viewer.loadParsedModel(parsed);
  viewer.resize();

  document.getElementById("emptyStage").classList.add("hidden");
  document.getElementById("topModelName").textContent = `${currentName} (${parsed.stats.sourceFormat})`;
  document.getElementById("viewerFilename").value = currentName;
  document.getElementById("btnSnapshot").disabled = false;

  updateInspector(parsed);
  updateExportUI();
}

async function loadFromUrl(url, name) {
  if (!url) return;
  const empty = document.getElementById("emptyStage");
  empty.classList.remove("hidden");
  document.getElementById("emptyTitle").textContent = "Loading 3D Model...";
  document.getElementById("emptySub").textContent = "Fetching geometry & textures...";
  document.getElementById("urlInput").value = url;

  try {
    const buf = await fetchModelUrl(url);
    await displayLoadedBuffer(buf, name || "tripo_model", url, null);
    showToast("Model loaded — inspect in 3D or export below.", false, 3500);
  } catch (err) {
    document.getElementById("emptyTitle").textContent = "Could Not Load Model";
    document.getElementById("emptySub").textContent = err.message;
    showToast("Load error: " + err.message, true, 7000);
  }
}

// ---- Local Multi-File & Folder Gallery with Automatic Offscreen 3D Thumbnails ----
function isSupportedModelFile(name) {
  const m = String(name || "").toLowerCase().match(/\.([a-z0-9]+)$/);
  return m ? tools.SUPPORTED_EXTS.includes(m[1]) : false;
}

function getFileExt(name) {
  const m = String(name || "").toLowerCase().match(/\.([a-z0-9]+)$/);
  return m ? m[1] : "";
}

async function loadFileCollection(fileList, folderLabel) {
  const allFiles = Array.from(fileList || []);
  if (!allFiles.length) return;

  // Map all files by lowercase relative path so .gltf/.obj can find sibling .bin/.mtl/textures
  const siblingMap = new Map();
  for (const f of allFiles) {
    const rel = (f.webkitRelativePath || f._relPath || f.name).replace(/\\/g, "/").toLowerCase();
    siblingMap.set(rel, f);
    if (!siblingMap.has(f.name.toLowerCase())) siblingMap.set(f.name.toLowerCase(), f);
  }

  const modelFiles = allFiles.filter(f => isSupportedModelFile(f.name));
  if (!modelFiles.length) {
    showToast("No supported 3D files found (.glb, .gltf, .fbx, .obj, .stl, .ply, .3mf, .dae).", true, 6000);
    return;
  }

  // Single file uploaded directly (no folder gallery needed unless gallery already open)
  if (modelFiles.length === 1 && !folderLabel) {
    const f = modelFiles[0];
    try {
      const buf = await f.arrayBuffer();
      await displayLoadedBuffer(buf, f.name, f.name, siblingMap);
      showToast(`Loaded ${f.name}`, false, 3500);
    } catch (err) {
      showToast(`Failed loading ${f.name}: ${err.message}`, true, 7000);
    }
    return;
  }

  // Multi-file or Folder mode -> populate Gallery Sidebar & auto-generate 3D thumbnails!
  thumbJobId++;
  const myJob = thumbJobId;
  activeExtFilter = "ALL";
  currentSiblingMap = siblingMap;

  modelFiles.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }));
  const inferredFolder = folderLabel || ((modelFiles[0].webkitRelativePath || "").split("/")[0] || "Uploaded Models");

  galleryItems = modelFiles.map((file, idx) => ({
    id: idx,
    file,
    name: file.name,
    relPath: file.webkitRelativePath || file._relPath || file.name,
    ext: getFileExt(file.name).toUpperCase(),
    size: file.size,
    thumbUrl: null,
    tris: null,
    error: null
  }));

  document.getElementById("galTitle").textContent = inferredFolder;
  document.getElementById("galSearch").value = "";
  const sidebar = document.getElementById("gallerySidebar");
  sidebar.classList.remove("hidden");
  const toggleBtn = document.getElementById("btnToggleGallery");
  toggleBtn.classList.remove("hidden");
  toggleBtn.textContent = `Gallery (${galleryItems.length})`;

  buildGalleryFilterChips();
  renderGalleryCards();

  // Open the first model right away in the main 3D Inspector
  await selectGalleryItem(galleryItems[0].id, false);
  if (viewer) setTimeout(() => viewer.resize(), 60);

  // Render live 3D thumbnail previews sequentially using one reusable offscreen WebGL canvas
  renderThumbnailsQueue(myJob, siblingMap);
}

function buildGalleryFilterChips() {
  const wrap = document.getElementById("galFormatChips");
  wrap.innerHTML = "";
  const counts = {};
  galleryItems.forEach(it => { counts[it.ext] = (counts[it.ext] || 0) + 1; });
  const exts = ["ALL", ...Object.keys(counts).sort()];
  exts.forEach(ext => {
    const chip = document.createElement("button");
    chip.className = "gal-chip" + (ext === activeExtFilter ? " active" : "");
    chip.textContent = ext === "ALL" ? `All (${galleryItems.length})` : `${ext} (${counts[ext]})`;
    chip.addEventListener("click", () => {
      activeExtFilter = ext;
      buildGalleryFilterChips();
      renderGalleryCards();
    });
    wrap.appendChild(chip);
  });
}

function getFilteredGalleryItems() {
  const q = (document.getElementById("galSearch").value || "").trim().toLowerCase();
  return galleryItems.filter(it => {
    if (activeExtFilter !== "ALL" && it.ext !== activeExtFilter) return false;
    if (q && !it.name.toLowerCase().includes(q) && !it.relPath.toLowerCase().includes(q)) return false;
    return true;
  });
}

function renderGalleryCards() {
  const listEl = document.getElementById("galList");
  const items = getFilteredGalleryItems();
  document.getElementById("galCount").textContent = `${items.length} of ${galleryItems.length} models`;
  listEl.innerHTML = "";

  items.forEach(it => {
    const card = document.createElement("div");
    card.className = "gal-card" + (it.id === activeGalleryId ? " active" : "");
    card.dataset.gid = String(it.id);

    const thumbHtml = it.thumbUrl
      ? `<img src="${it.thumbUrl}" alt="${it.name}" />`
      : `<div class="gal-thumb-placeholder">${it.error ? "Preview error" : "Queued 3D preview..."}</div>`;

    const triBadge = it.tris != null ? `<span class="gal-tri-pill">${tools.formatCount(it.tris)} tris</span>` : "";
    const subPath = it.relPath !== it.name ? it.relPath : tools.formatBytes(it.size);

    card.innerHTML = `
      <div class="gal-thumb-box">
        ${thumbHtml}
        <span class="gal-ext-pill">${it.ext}</span>
        ${triBadge}
      </div>
      <div class="gal-meta">
        <div class="gal-name" title="${it.name}">${it.name}</div>
        <div class="gal-path" title="${subPath}">${subPath}</div>
      </div>
    `;
    card.addEventListener("click", () => selectGalleryItem(it.id, true));
    listEl.appendChild(card);
  });
}

function updateSingleGalleryCard(item) {
  const card = document.querySelector(`.gal-card[data-gid="${item.id}"]`);
  if (!card) return;
  const box = card.querySelector(".gal-thumb-box");
  if (!box) return;
  const triBadge = item.tris != null ? `<span class="gal-tri-pill">${tools.formatCount(item.tris)} tris</span>` : "";
  const body = item.thumbUrl
    ? `<img src="${item.thumbUrl}" alt="${item.name}" />`
    : `<div class="gal-thumb-placeholder">${item.error ? "Preview failed" : "Rendering..."}</div>`;
  box.innerHTML = `${body}<span class="gal-ext-pill">${item.ext}</span>${triBadge}`;
}

async function selectGalleryItem(id, collapseFullGrid) {
  const item = galleryItems.find(x => x.id === id);
  if (!item) return;
  activeGalleryId = id;
  document.querySelectorAll(".gal-card").forEach(c => {
    c.classList.toggle("active", Number(c.dataset.gid) === id);
  });
  if (collapseFullGrid) {
    document.getElementById("gallerySidebar").classList.remove("full-grid");
    document.getElementById("btnGalExpand").textContent = "⊞ Grid";
  }

  try {
    const buf = await item.file.arrayBuffer();
    await displayLoadedBuffer(buf, item.name, item.name, currentSiblingMap);
  } catch (err) {
    showToast(`Could not open ${item.name}: ${err.message}`, true, 6000);
  }
}

async function renderThumbnailsQueue(jobId, siblingMap) {
  const prog = document.getElementById("galProgress");
  prog.classList.remove("hidden");

  if (!thumbViewer) {
    const c = document.getElementById("thumbCanvas");
    c.width = 240; c.height = 170;
    thumbViewer = new window.TripoViewer3D(c, {
      autoRotate: false, showGrid: true, showBBox: false, bgTheme: "dark"
    });
    thumbViewer.setPaused(true); // Manual single-frame rendering = zero background GPU waste!
  }

  for (let i = 0; i < galleryItems.length; i++) {
    if (jobId !== thumbJobId) return;
    const item = galleryItems[i];
    prog.textContent = `Generating 3D previews (${i + 1}/${galleryItems.length})...`;

    try {
      const buf = await item.file.arrayBuffer();
      if (jobId !== thumbJobId) return;
      const parsed = await tools.parseAnyModel(buf, item.name, siblingMap);
      item.tris = parsed.stats.triangles;
      thumbViewer.loadParsedModel(parsed);
      // Give embedded textures a brief moment to decode into WebGL before capturing snapshot
      if (parsed.stats.hasTextures) {
        await new Promise(r => setTimeout(r, 90));
      }
      if (jobId !== thumbJobId) return;
      item.thumbUrl = thumbViewer.captureScreenshot();
    } catch (err) {
      item.error = err.message;
    }

    updateSingleGalleryCard(item);
    await new Promise(r => requestAnimationFrame(r));
  }

  if (jobId === thumbJobId) {
    prog.classList.add("hidden");
  }
}

// Recursive Drag-and-Drop support for BOTH files AND whole folders!
async function collectDroppedFiles(dataTransfer) {
  const collected = [];
  let folderName = null;

  async function walkEntry(entry, prefix) {
    if (entry.isFile) {
      await new Promise((resolve) => {
        entry.file((f) => {
          f._relPath = prefix ? `${prefix}/${f.name}` : f.name;
          collected.push(f);
          resolve();
        }, () => resolve());
      });
    } else if (entry.isDirectory) {
      if (!folderName) folderName = entry.name;
      const reader = entry.createReader();
      const readAll = () => new Promise((resolve) => {
        const entries = [];
        const step = () => {
          reader.readEntries((batch) => {
            if (!batch.length) resolve(entries);
            else { entries.push(...batch); step(); }
          }, () => resolve(entries));
        };
        step();
      });
      const children = await readAll();
      for (const child of children) {
        await walkEntry(child, prefix ? `${prefix}/${entry.name}` : entry.name);
      }
    }
  }

  const items = Array.from(dataTransfer.items || []);
  const hasEntries = items.some(it => typeof it.webkitGetAsEntry === "function");
  if (hasEntries) {
    for (const it of items) {
      const entry = it.webkitGetAsEntry();
      if (entry) await walkEntry(entry, "");
    }
  } else {
    collected.push(...Array.from(dataTransfer.files || []));
  }
  return { files: collected, folderName };
}

// ---- Export Handler ----
async function exportFromViewer(overrideFormat) {
  if (!currentBuffer) return;
  const fmt = overrideFormat || selectedFormat;
  const btn = document.getElementById("btnViewerExport");
  btn.disabled = true;
  showToast(`Exporting ${fmt.toUpperCase()}...`, false, 8000);

  try {
    const rawName = document.getElementById("viewerFilename").value || currentName;
    const res = await tools.exportModel(currentBuffer, {
      format: fmt,
      filename: rawName,
      sourceName: currentSourceName,
      targetSize: Number(document.getElementById("viewerScale").value) || 120,
      parsed: currentParsed,
      siblingMap: currentSiblingMap
    });

    const blobUrl = URL.createObjectURL(res.blob);
    if (chrome.downloads && chrome.downloads.download) {
      chrome.downloads.download(
        { url: blobUrl, filename: res.filename, saveAs: saveAsEnabled },
        () => {
          setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
          if (chrome.runtime.lastError) showToast("Canceled or failed: " + chrome.runtime.lastError.message, true, 5000);
          else showToast(`Saved ${res.filename} (${tools.formatBytes(res.size)})`, false, 5000);
        }
      );
    } else {
      const a = document.createElement("a");
      a.href = blobUrl; a.download = res.filename;
      document.body.appendChild(a); a.click(); document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(blobUrl), 25000);
      showToast(`Saved ${res.filename} (${tools.formatBytes(res.size)})`, false, 5000);
    }
  } catch (err) {
    showToast("Export error: " + err.message, true, 7000);
  } finally {
    btn.disabled = !currentBuffer;
  }
}

function setupControls() {
  document.querySelectorAll("[data-mode]").forEach(btn => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("[data-mode]").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      if (viewer) viewer.setRenderMode(btn.dataset.mode);
    });
  });

  document.querySelectorAll("[data-cam]").forEach(btn => {
    btn.addEventListener("click", () => { if (viewer) viewer.setView(btn.dataset.cam); });
  });

  document.getElementById("btnDockGrid").addEventListener("click", (e) => {
    if (!viewer) return;
    const next = !viewer.showGrid; viewer.setShowGrid(next); e.currentTarget.classList.toggle("active", next);
  });
  document.getElementById("btnDockBBox").addEventListener("click", (e) => {
    if (!viewer) return;
    const next = !viewer.showBBox; viewer.setShowBBox(next); e.currentTarget.classList.toggle("active", next);
  });
  document.getElementById("btnDockSpin").addEventListener("click", (e) => {
    if (!viewer) return;
    const next = !viewer.autoRotate; viewer.setAutoRotate(next); e.currentTarget.classList.toggle("active", next);
  });
  document.getElementById("lightSlider").addEventListener("input", (e) => {
    if (viewer) viewer.setLightAngle(Number(e.target.value));
  });
  document.querySelectorAll(".swatch").forEach(btn => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".swatch").forEach(s => s.classList.remove("active"));
      btn.classList.add("active");
      if (viewer) viewer.setBgTheme(btn.dataset.bg);
    });
  });

  // File & Folder Pickers
  const fileInput = document.getElementById("localFileInput");
  const folderInput = document.getElementById("localFolderInput");
  document.getElementById("btnLoadLocal").addEventListener("click", () => fileInput.click());
  document.getElementById("btnStageLoadLocal").addEventListener("click", () => fileInput.click());
  document.getElementById("btnLoadFolder").addEventListener("click", () => folderInput.click());
  document.getElementById("btnStageLoadFolder").addEventListener("click", () => folderInput.click());

  fileInput.addEventListener("change", (e) => {
    if (e.target.files && e.target.files.length) loadFileCollection(e.target.files, null);
    fileInput.value = "";
  });
  folderInput.addEventListener("change", (e) => {
    if (e.target.files && e.target.files.length) {
      const firstRel = e.target.files[0].webkitRelativePath || "";
      const folderName = firstRel.split("/")[0] || "Selected Folder";
      loadFileCollection(e.target.files, folderName);
    }
    folderInput.value = "";
  });

  // Gallery UI Controls
  const sidebar = document.getElementById("gallerySidebar");
  document.getElementById("btnToggleGallery").addEventListener("click", () => {
    sidebar.classList.toggle("hidden");
    if (viewer) setTimeout(() => viewer.resize(), 60);
  });
  document.getElementById("btnGalClose").addEventListener("click", () => {
    sidebar.classList.add("hidden");
    sidebar.classList.remove("full-grid");
    if (viewer) setTimeout(() => viewer.resize(), 60);
  });
  document.getElementById("btnGalExpand").addEventListener("click", (e) => {
    const isGrid = sidebar.classList.toggle("full-grid");
    e.currentTarget.textContent = isGrid ? "◧ Split" : "⊞ Grid";
  });
  document.getElementById("galSearch").addEventListener("input", renderGalleryCards);

  // Keyboard arrows to step through folder models quickly
  window.addEventListener("keydown", (e) => {
    if (!galleryItems.length || e.target.tagName === "INPUT" || e.target.tagName === "SELECT") return;
    if (e.key === "ArrowDown" || e.key === "ArrowRight" || e.key === "ArrowUp" || e.key === "ArrowLeft") {
      const items = getFilteredGalleryItems();
      if (!items.length) return;
      const curIdx = items.findIndex(it => it.id === activeGalleryId);
      const delta = (e.key === "ArrowDown" || e.key === "ArrowRight") ? 1 : -1;
      const nextIdx = (curIdx + delta + items.length) % items.length;
      e.preventDefault();
      selectGalleryItem(items[nextIdx].id, false);
    }
  });

  // Drag & Drop (Files OR Whole Folders!)
  const stage = document.getElementById("stageWrap");
  const dropOverlay = document.getElementById("dropOverlay");
  stage.addEventListener("dragover", (e) => { e.preventDefault(); dropOverlay.classList.remove("hidden"); });
  stage.addEventListener("dragleave", (e) => { if (e.target === dropOverlay) dropOverlay.classList.add("hidden"); });
  stage.addEventListener("drop", async (e) => {
    e.preventDefault();
    dropOverlay.classList.add("hidden");
    const { files, folderName } = await collectDroppedFiles(e.dataTransfer);
    if (files.length) loadFileCollection(files, folderName);
  });

  document.getElementById("btnLoadUrl").addEventListener("click", () => {
    const url = (document.getElementById("urlInput").value || "").trim();
    if (!/^https?:\/\//i.test(url)) { showToast("Enter a valid http(s) URL.", true); return; }
    loadFromUrl(url, "tripo_model");
  });

  document.getElementById("btnSnapshot").addEventListener("click", () => {
    if (!viewer) return;
    const pngUrl = viewer.captureScreenshot();
    const { base } = tools.sanitizeFilename(document.getElementById("viewerFilename").value || currentName, "glb");
    const a = document.createElement("a");
    a.href = pngUrl; a.download = `${base}_preview.png`;
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    showToast(`Saved ${base}_preview.png`, false, 3000);
  });

  document.getElementById("viewerFilename").addEventListener("input", updateExportUI);
  document.getElementById("viewerSaveAs").addEventListener("change", (e) => {
    saveAsEnabled = e.target.checked;
    chrome.runtime.sendMessage({ type: "SAVE_PREFS", saveAs: saveAsEnabled });
  });
  document.getElementById("viewerScale").addEventListener("change", (e) => {
    targetSize = Math.max(10, Math.min(1000, Number(e.target.value) || 120));
    e.target.value = targetSize;
    chrome.runtime.sendMessage({ type: "SAVE_PREFS", targetSize });
    if (currentParsed) updateInspector(currentParsed);
  });
  document.getElementById("btnViewerExport").addEventListener("click", () => exportFromViewer(null));
  document.getElementById("btnDownloadOriginal").addEventListener("click", () => exportFromViewer("original"));

  document.getElementById("assetSelect").addEventListener("change", (e) => {
    const found = capturedModels.find(m => m.url === e.target.value);
    if (found) loadFromUrl(found.url, found.name);
  });
}

async function initViewer() {
  buildFormatGrid();
  setupControls();

  const store = await chrome.storage.local.get([
    "viewer_target", "latest_model_url", "latest_model_name", "latest_models",
    "pref_format", "pref_target_size", "pref_save_as"
  ]);

  selectedFormat = store.pref_format || tools.DEFAULT_FORMAT;
  targetSize = store.pref_target_size || 120;
  saveAsEnabled = !!store.pref_save_as;
  document.getElementById("viewerScale").value = targetSize;
  document.getElementById("viewerSaveAs").checked = saveAsEnabled;
  updateExportUI();

  const params = new URLSearchParams(window.location.search);
  const target = store.viewer_target || {};
  sourceTabId = target.tabId != null ? target.tabId : null;
  capturedModels = (target.models && target.models.length ? target.models : store.latest_models) || [];

  const initialUrl = params.get("url") || target.url || store.latest_model_url || null;
  const initialName = params.get("name") || target.name || store.latest_model_name || "tripo_model";

  if (capturedModels.length > 1) {
    const card = document.getElementById("assetSwitcherCard");
    const sel = document.getElementById("assetSelect");
    card.classList.remove("hidden");
    sel.innerHTML = "";
    capturedModels.forEach((m, idx) => {
      const opt = document.createElement("option");
      opt.value = m.url;
      opt.textContent = `${idx + 1}. ${m.name}`;
      if (m.url === initialUrl) opt.selected = true;
      sel.appendChild(opt);
    });
  }

  if (initialUrl) loadFromUrl(initialUrl, initialName);
}

document.addEventListener("DOMContentLoaded", initViewer);
