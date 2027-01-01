// Tripo 3D Studio - Free & Open-Source 3D Model Viewer & Exporter
// Author: Muhammad Waqar Sikandar (https://github.com/Imcoder2018)
// License: MIT - 100% local in-browser processing, zero backend servers or telemetry.

// Popup v3.0.0 - Live 3D Preview, Custom Filename & Multi-Format Exporter
const tools = window.TripoGlbTools;

let activeTabId = null;
let currentState = null;
let selectedFormat = tools.DEFAULT_FORMAT;
let targetSize = 120;
let saveAsEnabled = false;
let userEditedName = false;

let viewer = null;
let loadedUrl = null;
let cachedBuffer = null;
let cachedParsed = null;
const modes = ["textured", "clay", "wire_overlay", "normals"];
let modeIdx = 0;

function showMessage(text, type, duration) {
  const b = document.getElementById("messageBanner");
  if (!b) return;
  b.className = `msg-banner ${type || "success"}`;
  b.textContent = text;
  clearTimeout(b._timer);
  b._timer = setTimeout(() => { b.className = "msg-banner"; b.textContent = ""; }, duration || 4500);
}

function base64ToArrayBuffer(b64) {
  const bin = atob(b64);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return arr.buffer;
}

async function fetchGlbWithFallback(url) {
  try {
    const resp = await fetch(url, { credentials: "omit" });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return await resp.arrayBuffer();
  } catch (directErr) {
    if (activeTabId == null) throw directErr;
    return await new Promise((resolve, reject) => {
      chrome.tabs.sendMessage(activeTabId, { type: "FETCH_MODEL_BASE64", url }, (res) => {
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
  const grid = document.getElementById("formatGrid");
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
      updateFormatUI();
    });
    grid.appendChild(btn);
  });
}

function updateFormatUI() {
  const meta = tools.getFormatMeta(selectedFormat);
  document.querySelectorAll(".fmt-card").forEach(el => {
    el.classList.toggle("selected", el.dataset.fmt === selectedFormat);
  });
  document.getElementById("filenameExt").textContent = meta.ext;
  document.getElementById("formatNote").textContent = meta.note;
  document.getElementById("scaleRow").classList.toggle("hidden", !meta.usesScale);

  const rawName = document.getElementById("customFilename").value || (currentState && currentState.modelName) || "tripo_model";
  const clean = tools.sanitizeFilename(rawName, selectedFormat);
  const btn = document.getElementById("btnDownloadPrimary");
  const shortName = clean.full.length > 26 ? meta.short : clean.full;
  btn.textContent = `Download ${shortName}`;
  btn.disabled = !(currentState && currentState.modelUrl);
}

async function loadPopupPreview(url) {
  const overlay = document.getElementById("viewportOverlay");
  const titleEl = document.getElementById("overlayTitle");
  const subEl = document.getElementById("overlaySub");
  const statsEl = document.getElementById("statsPill");
  const dotEl = document.getElementById("statusDot");

  if (!url) {
    dotEl.className = "dot";
    statsEl.textContent = "No model detected";
    overlay.classList.remove("hidden");
    titleEl.textContent = "No 3D Model Detected Yet";
    subEl.textContent = "Open a model in Tripo3D Studio, or launch the full 3D Viewer to inspect a local .glb file.";
    return;
  }

  if (loadedUrl === url && cachedParsed && viewer) {
    overlay.classList.add("hidden");
    return;
  }

  dotEl.className = "dot active";
  statsEl.textContent = "Loading 3D preview...";
  overlay.classList.remove("hidden");
  titleEl.textContent = "Loading 3D Preview...";
  subEl.textContent = "Downloading geometry & embedded PBR textures...";

  try {
    const buf = await fetchGlbWithFallback(url);
    const parsed = await tools.parseAnyModel(buf, url);
    loadedUrl = url;
    cachedBuffer = buf;
    cachedParsed = parsed;

    if (!viewer) {
      viewer = new window.TripoViewer3D(document.getElementById("popupCanvas"), {
        autoRotate: true,
        showGrid: true
      });
    }
    viewer.loadParsedModel(parsed);
    viewer.resize();
    overlay.classList.add("hidden");
    statsEl.textContent = `${parsed.stats.sourceFormat || '3D'} · ${tools.formatCount(parsed.stats.triangles)} tris · ${tools.formatBytes(parsed.stats.byteLength)}`;
  } catch (err) {
    loadedUrl = null;
    cachedBuffer = null;
    cachedParsed = null;
    overlay.classList.remove("hidden");
    titleEl.textContent = "Preview Unavailable";
    subEl.textContent = err.message;
    statsEl.textContent = "Ready (no preview)";
  }
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error("Failed encoding download"));
    reader.readAsDataURL(blob);
  });
}

async function saveExportBlob(blob, filename, saveAs) {
  // When Save As dialog opens, Chrome closes the popup which revokes popup blob URLs.
  // Routing <=25MB through background.js via data URL keeps Save As rock-solid!
  if (saveAs && blob.size <= 25 * 1024 * 1024) {
    const dataUrl = await blobToDataUrl(blob);
    return await new Promise((resolve, reject) => {
      chrome.runtime.sendMessage({ type: "SAVE_DOWNLOAD", url: dataUrl, filename, saveAs: true }, (res) => {
        if (chrome.runtime.lastError || !res || !res.ok) {
          reject(new Error((res && res.error) || (chrome.runtime.lastError && chrome.runtime.lastError.message) || "Download failed"));
        } else {
          resolve(res);
        }
      });
    });
  }

  const blobUrl = URL.createObjectURL(blob);
  if (chrome.downloads && chrome.downloads.download) {
    return await new Promise((resolve, reject) => {
      chrome.downloads.download({ url: blobUrl, filename, saveAs: false }, (id) => {
        setTimeout(() => URL.revokeObjectURL(blobUrl), 30000);
        if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
        else resolve({ ok: true, downloadId: id });
      });
    });
  }
  const a = document.createElement("a");
  a.href = blobUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(blobUrl), 20000);
  return { ok: true };
}

async function handleExport() {
  if (!currentState || !currentState.modelUrl) {
    showMessage("Open a Tripo3D model page first.", "error");
    return;
  }
  const btn = document.getElementById("btnDownloadPrimary");
  const meta = tools.getFormatMeta(selectedFormat);
  btn.disabled = true;
  showMessage(`Preparing ${meta.label}...`, "success", 8000);

  try {
    const buf = (loadedUrl === currentState.modelUrl && cachedBuffer)
      ? cachedBuffer
      : await fetchGlbWithFallback(currentState.modelUrl);

    const rawName = document.getElementById("customFilename").value || currentState.modelName;
    const result = await tools.exportModel(buf, {
      format: selectedFormat,
      filename: rawName,
      sourceName: currentState.modelUrl,
      targetSize: Number(document.getElementById("scaleInput").value) || 120,
      parsed: loadedUrl === currentState.modelUrl ? cachedParsed : null
    });

    await saveExportBlob(result.blob, result.filename, saveAsEnabled);
    showMessage(`Saved ${result.filename} (${tools.formatBytes(result.size)})`, "success", 5000);
  } catch (err) {
    showMessage("Export failed: " + err.message, "error", 8000);
  } finally {
    btn.disabled = !(currentState && currentState.modelUrl);
  }
}

function openFullViewer() {
  const customName = (document.getElementById("customFilename").value || (currentState && currentState.modelName) || "tripo_model").trim();
  chrome.runtime.sendMessage({
    type: "OPEN_VIEWER",
    url: currentState ? currentState.modelUrl : null,
    name: customName,
    models: currentState ? currentState.models : [],
    tabId: activeTabId
  });
}

function refreshState() {
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    activeTabId = tabs[0] ? tabs[0].id : null;
    chrome.runtime.sendMessage({ type: "GET_STATE", tabId: activeTabId }, (state) => {
      if (chrome.runtime.lastError || !state) return;
      const firstInit = !currentState;
      currentState = state;

      if (firstInit) {
        selectedFormat = state.preferredFormat || tools.DEFAULT_FORMAT;
        targetSize = state.targetSize || 120;
        saveAsEnabled = !!state.saveAs;
        document.getElementById("scaleInput").value = targetSize;
        document.getElementById("chkSaveAs").checked = saveAsEnabled;
        buildFormatGrid();
      }

      if (!userEditedName && state.modelName) {
        document.getElementById("customFilename").value = state.modelName;
      }

      const pickerRow = document.getElementById("modelPickerRow");
      const sel = document.getElementById("modelSelect");
      const models = state.models || [];
      if (models.length > 1) {
        pickerRow.classList.remove("hidden");
        sel.innerHTML = "";
        models.forEach((m, idx) => {
          const opt = document.createElement("option");
          opt.value = m.url;
          opt.textContent = `${idx + 1}. ${m.name}`;
          if (m.url === state.modelUrl) opt.selected = true;
          sel.appendChild(opt);
        });
      } else {
        pickerRow.classList.add("hidden");
      }

      document.getElementById("debugPanel").textContent = [
        "version:  " + state.version,
        "tabId:    " + activeTabId,
        "priority: " + (state.modelPriority || 0),
        "url:      " + (state.modelUrl || "(none)")
      ].join("\n");

      updateFormatUI();
      loadPopupPreview(state.modelUrl);
    });
  });
}

document.addEventListener("DOMContentLoaded", () => {
  buildFormatGrid();

  document.getElementById("customFilename").addEventListener("input", () => {
    userEditedName = true;
    updateFormatUI();
  });

  document.getElementById("scaleInput").addEventListener("change", (e) => {
    targetSize = Math.max(10, Math.min(1000, Number(e.target.value) || 120));
    e.target.value = targetSize;
    chrome.runtime.sendMessage({ type: "SAVE_PREFS", targetSize });
  });

  document.getElementById("chkSaveAs").addEventListener("change", (e) => {
    saveAsEnabled = e.target.checked;
    chrome.runtime.sendMessage({ type: "SAVE_PREFS", saveAs: saveAsEnabled });
  });

  document.getElementById("modelSelect").addEventListener("change", (e) => {
    const url = e.target.value;
    const found = (currentState && currentState.models || []).find(m => m.url === url);
    if (!found) return;
    userEditedName = false;
    chrome.runtime.sendMessage({ type: "SELECT_MODEL", tabId: activeTabId, url: found.url, name: found.name }, () => {
      loadedUrl = null;
      refreshState();
    });
  });

  document.getElementById("btnDownloadPrimary").addEventListener("click", handleExport);
  document.getElementById("btnOpenViewerHeader").addEventListener("click", openFullViewer);
  document.getElementById("btnOpenViewerFooter").addEventListener("click", openFullViewer);
  document.getElementById("btnEmptyOpenViewer").addEventListener("click", openFullViewer);

  document.getElementById("btnPvSpin").addEventListener("click", (e) => {
    if (!viewer) return;
    const next = !viewer.autoRotate;
    viewer.setAutoRotate(next);
    e.currentTarget.classList.toggle("active", next);
  });

  document.getElementById("btnPvMode").addEventListener("click", (e) => {
    if (!viewer) return;
    modeIdx = (modeIdx + 1) % modes.length;
    const m = modes[modeIdx];
    viewer.setRenderMode(m);
    const map = { textured: "Textured", clay: "Clay", wire_overlay: "Wire+", normals: "Normals" };
    e.currentTarget.textContent = map[m] || m;
  });

  document.getElementById("btnPvReset").addEventListener("click", () => {
    if (viewer) viewer.setView("iso");
  });

  document.getElementById("btnManualUse").addEventListener("click", () => {
    const url = (document.getElementById("manualUrl").value || "").trim();
    if (!/^https?:\/\//i.test(url)) {
      showMessage("Enter a valid http(s) .glb URL.", "error");
      return;
    }
    userEditedName = false;
    loadedUrl = null;
    chrome.runtime.sendMessage({
      type: "SELECT_MODEL",
      tabId: activeTabId,
      url,
      name: "manual_" + Date.now().toString().slice(-6)
    }, () => {
      showMessage("Manual model URL applied.", "success");
      refreshState();
    });
  });

  document.getElementById("btnClearDetection").addEventListener("click", () => {
    loadedUrl = null;
    cachedBuffer = null;
    cachedParsed = null;
    userEditedName = false;
    chrome.runtime.sendMessage({ type: "CLEAR_MODEL", tabId: activeTabId }, () => {
      if (activeTabId != null) {
        chrome.tabs.sendMessage(activeTabId, { type: "RESCAN" }, () => { void chrome.runtime.lastError; });
      }
      showMessage("Rescanning active page...", "success", 3000);
      setTimeout(refreshState, 1200);
    });
  });

  refreshState();
});
