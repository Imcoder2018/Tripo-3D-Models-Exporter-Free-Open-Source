// Tripo 3D Studio - Free & Open-Source 3D Model Viewer & Exporter
// Author: Muhammad Waqar Sikandar (https://github.com/Imcoder2018)
// License: MIT - 100% local in-browser processing, zero backend servers or telemetry.

// Content Script v3.0.0 - Tripo 3D Studio (Collapsed-by-Default Shadow DOM Widget)
(function () {
  // Inject in-page network sniffer immediately (all frames)
  try {
    if (!window.__TRIPO_SNIFFER_INJECTED__) {
      window.__TRIPO_SNIFFER_INJECTED__ = true;
      const script = document.createElement("script");
      script.src = chrome.runtime.getURL("inpage_sniffer.js");
      script.onload = () => script.remove();
      (document.head || document.documentElement).appendChild(script);
    }
  } catch (e) {}

  let currentModelUrl = null;
  let currentModelName = "tripo_model";
  let currentPriority = 0;
  let detectedModels = [];
  let selectedFormat = "glb";
  let targetSize = 120;
  let isExpanded = false; // Always collapsed by default!
  let userEditedFilename = false;

  // Cached binary + parsed mesh for instant preview & export
  let cachedUrl = null;
  let cachedBuffer = null;
  let cachedParsed = null;
  let fetchInFlight = null;

  let shadow = null;
  let viewer = null;
  let previewModes = ["textured", "clay", "wire_overlay", "normals"];
  let previewModeIdx = 0;

  window.addEventListener("message", (event) => {
    if (!event.data) return;
    if (event.data.type === "TRIPO_ROUTE_CHANGED") { userEditedFilename = false; setTimeout(syncStateFromBg, 700); return; }
    if (event.data.type !== "TRIPO_MODEL_SNIFFED") return;
    const { url, name, priority, directLoad } = event.data.payload || {};
    if (!url) return;
    chrome.runtime.sendMessage({
      type: "MODEL_DETECTED",
      url,
      name: name || "tripo_model",
      priority: priority || 50,
      directLoad: !!directLoad
    }, (resp) => {
      if (chrome.runtime.lastError) return;
      if (resp && resp.activated) {
        if (url !== currentModelUrl) userEditedFilename = false;
        currentModelUrl = url;
        currentModelName = name || "tripo_model";
        currentPriority = priority || 50;
      }
      syncStateFromBg();
    });
  });

  // Only mount the floating UI in the top-level document
  const IS_TOP = window === window.top;

  async function fetchModelBuffer(url) {
    if (!url) throw new Error("No model detected");
    if (cachedUrl === url && cachedBuffer) return cachedBuffer;
    if (fetchInFlight && fetchInFlight.url === url) return fetchInFlight.promise;

    const promise = (async () => {
      const resp = await fetch(url, { credentials: "omit" });
      if (!resp.ok) throw new Error(`HTTP ${resp.status} loading model`);
      const buf = await resp.arrayBuffer();
      cachedUrl = url;
      cachedBuffer = buf;
      cachedParsed = null;
      return buf;
    })();
    fetchInFlight = { url, promise };
    try {
      return await promise;
    } finally {
      if (fetchInFlight && fetchInFlight.url === url) fetchInFlight = null;
    }
  }

  function triggerBlobDownload(blob, filename) {
    const blobUrl = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = blobUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(blobUrl), 20000);
  }

  async function performDownload(format, customFilename, scaleMm) {
    if (!currentModelUrl) throw new Error("No 3D model detected on this page");
    const tools = window.TripoGlbTools;
    if (!tools) throw new Error("Export tools failed to initialize");

    const buf = await fetchModelBuffer(currentModelUrl);
    const fmt = format || selectedFormat || tools.DEFAULT_FORMAT;
    const rawName = customFilename || currentModelName || "tripo_model";
    const result = await tools.exportModel(buf, {
      format: fmt,
      filename: rawName,
      sourceName: currentModelUrl,
      targetSize: scaleMm || targetSize,
      parsed: cachedUrl === currentModelUrl ? cachedParsed : null
    });
    triggerBlobDownload(result.blob, result.filename);
    return { ok: true, size: result.size, filename: result.filename };
  }

  function arrayBufferToBase64(buffer) {
    const bytes = new Uint8Array(buffer);
    let binary = "";
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }

  // Handle messages from popup & viewer
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type === "STATE_UPDATED") { syncStateFromBg(); sendResponse({ ok: true }); return true; }
    if (msg.type === "DOWNLOAD_VIA_CONTENT") {
    const fmt = msg.format === "stl"
        ? (msg.quality === "low" ? "stl_low" : "stl_high")
        : (msg.format || selectedFormat);
      performDownload(fmt, msg.filename, msg.targetSize)
        .then(r => sendResponse(r))
        .catch(e => sendResponse({ ok: false, error: e.message }));
      return true;
    }
    if (msg.type === "FETCH_MODEL_BASE64") {
      const targetUrl = msg.url || currentModelUrl;
      fetchModelBuffer(targetUrl)
        .then(buf => sendResponse({ ok: true, base64: arrayBufferToBase64(buf), byteLength: buf.byteLength }))
        .catch(e => sendResponse({ ok: false, error: e.message }));
      return true;
    }
    if (msg.type === "RESCAN") {
      currentModelUrl = null;
      currentPriority = 0;
      detectedModels = [];
      cachedUrl = null;
      cachedBuffer = null;
      cachedParsed = null;
      userEditedFilename = false;
      window.postMessage({ type: "TRIPO_TRIGGER_RESCAN" }, "*");
      renderWidgetState();
      sendResponse({ rescan: true });
      return true;
    }
    if (msg.type === "SET_MODEL_MANUAL") {
      currentModelUrl = msg.url;
      currentModelName = msg.name || "manual_model";
      currentPriority = 999;
      userEditedFilename = false;
      chrome.runtime.sendMessage({
        type: "MODEL_DETECTED",
        url: msg.url,
        name: currentModelName,
        priority: 999,
        forceSelect: true
      }, () => syncStateFromBg());
      sendResponse({ ok: true });
      return true;
    }
    return false;
  });

  if (!IS_TOP) return;

  // ---- Shadow DOM Floating Widget (Collapsed by Default) ----
  function mountWidget() {
    if (document.getElementById("tripo-studio-host")) return;
    const host = document.createElement("div");
    host.id = "tripo-studio-host";
    host.style.cssText = "position:fixed;bottom:20px;right:20px;z-index:2147483646;pointer-events:auto;";
    shadow = host.attachShadow({ mode: "open" });

    shadow.innerHTML = `
      <style>
        :host { all: initial; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
        * { box-sizing: border-box; margin: 0; padding: 0; }
        .fab {
          display: flex; align-items: center; gap: 9px;
          background: linear-gradient(135deg, #161c26 0%, #0d1118 100%);
          color: #f0f3f6; border: 1px solid rgba(232,198,120,0.42);
          border-radius: 999px; padding: 9px 15px 9px 12px;
          box-shadow: 0 10px 28px rgba(0,0,0,0.55), 0 0 0 1px rgba(255,255,255,0.04) inset;
          cursor: pointer; user-select: none;
          transition: transform 0.18s ease, box-shadow 0.18s ease, border-color 0.18s ease;
        }
        .fab:hover {
          transform: translateY(-2px);
          border-color: #e8c678;
          box-shadow: 0 14px 32px rgba(0,0,0,0.65), 0 0 18px rgba(232,198,120,0.22);
        }
        .fab.hidden, .panel.hidden { display: none !important; }
        .dot {
          width: 8px; height: 8px; border-radius: 50%; background: #5a6370; flex-shrink: 0;
        }
        .dot.ready {
          background: #3fb950;
          box-shadow: 0 0 0 3px rgba(63,185,80,0.22), 0 0 10px #3fb950;
        }
        .fab-title { font-size: 12px; font-weight: 700; color: #e8c678; letter-spacing: 0.01em; }
        .fab-pill {
          font-size: 10px; font-weight: 600; padding: 2px 7px; border-radius: 999px;
          background: rgba(255,255,255,0.06); color: #8b949e;
        }
        .fab-pill.ready { background: rgba(63,185,80,0.16); color: #3fb950; }
        .fab-chev { color: #8b949e; font-size: 11px; margin-left: 2px; }

        .panel {
          width: 348px; background: #0e131b; color: #f0f3f6;
          border: 1px solid rgba(232,198,120,0.34); border-radius: 16px;
          box-shadow: 0 20px 50px rgba(0,0,0,0.75), 0 0 24px rgba(232,198,120,0.10);
          overflow: hidden; animation: txPop 0.18s ease-out;
        }
        @keyframes txPop {
          from { opacity: 0; transform: translateY(10px) scale(0.97); }
          to   { opacity: 1; transform: translateY(0) scale(1); }
        }
        .hdr {
          display: flex; align-items: center; justify-content: space-between;
          padding: 11px 13px;
          background: linear-gradient(180deg, #171e2a 0%, #0e131b 100%);
          border-bottom: 1px solid rgba(255,255,255,0.08);
        }
        .hdr-left { display: flex; align-items: center; gap: 8px; }
        .hdr-title { font-size: 13px; font-weight: 700; color: #e8c678; }
        .hdr-badge {
          font-size: 9px; font-weight: 700; padding: 2px 6px; border-radius: 99px;
          background: rgba(63,185,80,0.16); color: #3fb950; border: 1px solid rgba(63,185,80,0.35);
        }
        .hdr-actions { display: flex; align-items: center; gap: 5px; }
        .icon-btn {
          background: rgba(255,255,255,0.05); border: 1px solid rgba(255,255,255,0.1);
          color: #c9d1d9; border-radius: 7px; height: 26px; padding: 0 8px;
          font-size: 11px; font-weight: 600; cursor: pointer; display: inline-flex;
          align-items: center; gap: 4px; transition: all 0.15s;
        }
        .icon-btn:hover { border-color: #e8c678; color: #fff; background: rgba(232,198,120,0.12); }

        .preview-wrap {
          position: relative; height: 158px; background: #090d14;
          border-bottom: 1px solid rgba(255,255,255,0.07);
        }
        .preview-canvas { width: 100%; height: 100%; display: block; cursor: grab; }
        .preview-canvas:active { cursor: grabbing; }
        .preview-empty {
          position: absolute; inset: 0; display: flex; flex-direction: column;
          align-items: center; justify-content: center; gap: 6px;
          font-size: 11px; color: #8b949e; text-align: center; padding: 12px;
          background: radial-gradient(circle at center, rgba(232,198,120,0.06), transparent 70%);
        }
        .preview-empty.hidden { display: none; }
        .pv-top-left {
          position: absolute; top: 8px; left: 8px;
          background: rgba(11,15,22,0.78); backdrop-filter: blur(6px);
          border: 1px solid rgba(255,255,255,0.1); border-radius: 99px;
          padding: 3px 8px; font-size: 10px; color: #d2dae2;
          display: flex; align-items: center; gap: 6px; pointer-events: none;
        }
        .pv-top-right {
          position: absolute; top: 8px; right: 8px; display: flex; gap: 4px;
        }
        .pv-chip {
          background: rgba(11,15,22,0.78); backdrop-filter: blur(6px);
          border: 1px solid rgba(255,255,255,0.12); color: #d2dae2;
          border-radius: 6px; padding: 3px 7px; font-size: 10px; font-weight: 600;
          cursor: pointer; transition: all 0.15s;
        }
        .pv-chip:hover, .pv-chip.active { border-color: #e8c678; color: #e8c678; }

        .body { padding: 12px 13px 13px; display: flex; flex-direction: column; gap: 10px; }

        .model-row { display: flex; gap: 6px; align-items: center; }
        .model-select {
          flex: 1; background: #151c27; border: 1px solid rgba(255,255,255,0.1);
          color: #e6edf3; border-radius: 7px; padding: 5px 8px; font-size: 11px; outline: none;
        }
        .model-select:focus { border-color: #e8c678; }
        .model-row.hidden { display: none; }

        .field-lbl {
          font-size: 10px; font-weight: 700; color: #8b949e; letter-spacing: 0.05em;
          text-transform: uppercase; margin-bottom: 4px; display: flex; justify-content: space-between;
        }
        .name-group {
          display: flex; align-items: center; background: #151c27;
          border: 1px solid rgba(255,255,255,0.12); border-radius: 8px; overflow: hidden;
        }
        .name-group:focus-within { border-color: #e8c678; }
        .name-input {
          flex: 1; background: transparent; border: none; color: #f0f3f6;
          padding: 7px 9px; font-size: 12px; outline: none; min-width: 0;
        }
        .ext-tag {
          font-size: 10px; font-weight: 700; color: #e8c678;
          background: rgba(232,198,120,0.12); padding: 7px 8px;
          border-left: 1px solid rgba(232,198,120,0.2); white-space: nowrap;
        }

        .fmt-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
        .fmt-btn {
          position: relative; background: #151c27; border: 1px solid rgba(255,255,255,0.09);
          border-radius: 8px; padding: 7px 9px; text-align: left; cursor: pointer;
          color: #d2dae2; transition: all 0.15s; display: flex; flex-direction: column; gap: 2px;
        }
        .fmt-btn:hover { background: #1b2432; border-color: rgba(232,198,120,0.45); }
        .fmt-btn.selected {
          border-color: #e8c678;
          background: linear-gradient(135deg, rgba(232,198,120,0.18) 0%, rgba(232,198,120,0.05) 100%);
          color: #fff;
        }
        .fmt-top { display: flex; align-items: center; justify-content: space-between; gap: 4px; }
        .fmt-name { font-size: 11px; font-weight: 700; }
        .fmt-badge {
          font-size: 8px; font-weight: 800; padding: 1px 5px; border-radius: 4px;
          background: rgba(232,198,120,0.22); color: #e8c678;
        }
        .fmt-badge.blender { background: rgba(234,118,0,0.25); color: #ff9f43; }
        .fmt-badge.print { background: rgba(63,185,80,0.2); color: #3fb950; }
        .fmt-sub { font-size: 9.5px; color: #8b949e; }

        .cta-row { display: flex; gap: 7px; }
        .btn-dl {
          flex: 1; background: linear-gradient(135deg, #f2d58b 0%, #d4ab53 100%);
          color: #0b0f16; border: none; border-radius: 9px; padding: 10px 12px;
          font-size: 12px; font-weight: 800; cursor: pointer;
          transition: transform 0.15s, filter 0.15s;
        }
        .btn-dl:hover:not(:disabled) { filter: brightness(1.06); transform: translateY(-1px); }
        .btn-dl:disabled { opacity: 0.45; cursor: not-allowed; }
        .btn-open {
          background: #171f2c; border: 1px solid rgba(255,255,255,0.14); color: #e6edf3;
          border-radius: 9px; padding: 0 11px; font-size: 11px; font-weight: 700;
          cursor: pointer; white-space: nowrap; transition: all 0.15s;
        }
        .btn-open:hover { border-color: #e8c678; color: #e8c678; }

        .toast {
          font-size: 11px; padding: 7px 9px; border-radius: 7px; text-align: center;
          display: none; line-height: 1.3;
        }
        .toast.ok { display: block; background: rgba(63,185,80,0.14); color: #3fb950; border: 1px solid rgba(63,185,80,0.3); }
        .toast.err { display: block; background: rgba(248,81,73,0.14); color: #f85149; border: 1px solid rgba(248,81,73,0.3); }
        .tx-credit { font-size: 9.5px; color: #7d8590; text-align: center; padding-top: 6px; border-top: 1px solid rgba(255,255,255,0.06); }
        .tx-credit a { color: #e8c678; text-decoration: none; font-weight: 600; }
        .tx-credit a:hover { text-decoration: underline; }
      </style>

      <!-- Collapsed Floating Pill (Default State) -->
      <button id="txFab" class="fab" title="Open Tripo 3D Studio Exporter">
        <span id="fabDot" class="dot"></span>
        <span class="fab-title">Tripo 3D</span>
        <span id="fabStatus" class="fab-pill">Scan</span>
        <span class="fab-chev">&#9652;</span>
      </button>

      <!-- Expanded Studio Panel -->
      <div id="txPanel" class="panel hidden">
        <div class="hdr">
          <div class="hdr-left">
            <span id="hdrDot" class="dot"></span>
            <span class="hdr-title">Tripo 3D Studio</span>
            <span class="hdr-badge">OPEN SOURCE</span>
          </div>
          <div class="hdr-actions">
            <button id="btnRescan" class="icon-btn" title="Rescan page for 3D models">&#8635;</button>
            <button id="btnOpenViewerTop" class="icon-btn" title="Open full-page 3D Viewer">3D &#8599;</button>
            <button id="btnCollapse" class="icon-btn" title="Minimize to bottom corner">&#9662;</button>
          </div>
        </div>

        <div class="preview-wrap">
          <canvas id="pvCanvas" class="preview-canvas"></canvas>
          <div id="pvEmpty" class="preview-empty">Scanning Tripo page for 3D model...</div>
          <div class="pv-top-left"><span id="pvStats">Waiting for model</span></div>
          <div class="pv-top-right">
            <button id="btnSpin" class="pv-chip active" title="Toggle turntable spin">Spin</button>
            <button id="btnMode" class="pv-chip" title="Cycle shading mode">Textured</button>
          </div>
        </div>

        <div class="body">
          <div id="modelRow" class="model-row hidden">
            <select id="modelSelect" class="model-select" title="Switch detected model"></select>
          </div>

          <div>
            <div class="field-lbl">
              <span>Custom Filename</span>
              <span id="fmtHint" style="color:#e8c678;font-weight:600;text-transform:none;"></span>
            </div>
            <div class="name-group">
              <input id="filenameInput" class="name-input" type="text" placeholder="my_3d_model" spellcheck="false" />
              <span id="extTag" class="ext-tag">.glb</span>
            </div>
          </div>

          <div>
            <div class="field-lbl"><span>Export Format (Default: Best PBR GLB)</span></div>
            <div id="fmtGrid" class="fmt-grid"></div>
          </div>

          <div class="cta-row">
            <button id="btnDownload" class="btn-dl" disabled>Download GLB</button>
            <button id="btnOpenViewer" class="btn-open" title="Open interactive full-screen 3D Inspector">3D View &#8599;</button>
          </div>

          <div id="txToast" class="toast"></div>
          <div class="tx-credit">Open Source · by <a href="https://github.com/Imcoder2018" target="_blank" rel="noopener noreferrer">Muhammad Waqar Sikandar</a></div>
        </div>
      </div>
    `;

    document.body.appendChild(host);

    // Prevent typing in custom filename from firing Tripo3D page hotkeys
    const nameInput = shadow.getElementById("filenameInput");
    ["keydown", "keyup", "keypress"].forEach(evName => {
      nameInput.addEventListener(evName, (e) => e.stopPropagation());
    });
    nameInput.addEventListener("input", () => {
      userEditedFilename = true;
      updateActionLabels();
    });

    buildFormatButtons();

    shadow.getElementById("txFab").addEventListener("click", () => setExpanded(true));
    shadow.getElementById("btnCollapse").addEventListener("click", () => setExpanded(false));
    shadow.getElementById("btnRescan").addEventListener("click", () => {
      chrome.runtime.sendMessage({ type: "CLEAR_MODEL" }, () => {
        currentModelUrl = null;
        cachedUrl = null; cachedBuffer = null; cachedParsed = null;
        userEditedFilename = false;
        window.postMessage({ type: "TRIPO_TRIGGER_RESCAN" }, "*");
        showToast("Rescanning page for 3D models...", "ok");
        renderWidgetState();
      });
    });

    const openViewer = () => {
      chrome.runtime.sendMessage({
        type: "OPEN_VIEWER",
        url: currentModelUrl,
        name: (nameInput.value || currentModelName || "tripo_model").trim(),
        models: detectedModels
      });
    };
    shadow.getElementById("btnOpenViewerTop").addEventListener("click", openViewer);
    shadow.getElementById("btnOpenViewer").addEventListener("click", openViewer);

    shadow.getElementById("btnSpin").addEventListener("click", (e) => {
      if (!viewer) return;
      const next = !viewer.autoRotate;
      viewer.setAutoRotate(next);
      e.currentTarget.classList.toggle("active", next);
    });

    shadow.getElementById("btnMode").addEventListener("click", (e) => {
      if (!viewer) return;
      previewModeIdx = (previewModeIdx + 1) % previewModes.length;
      const m = previewModes[previewModeIdx];
      viewer.setRenderMode(m);
      const labels = { textured: "Textured", clay: "Clay", wire_overlay: "Wire+", normals: "Normals" };
      e.currentTarget.textContent = labels[m] || m;
    });

    shadow.getElementById("modelSelect").addEventListener("change", (e) => {
      const url = e.target.value;
      const found = detectedModels.find(m => m.url === url);
      if (!found) return;
      currentModelUrl = found.url;
      currentModelName = found.name;
      userEditedFilename = false;
      chrome.runtime.sendMessage({ type: "SELECT_MODEL", url: found.url, name: found.name });
      renderWidgetState();
      loadMiniPreview();
    });

    shadow.getElementById("btnDownload").addEventListener("click", async () => {
      if (!currentModelUrl) return;
      const btn = shadow.getElementById("btnDownload");
      const meta = window.TripoGlbTools.getFormatMeta(selectedFormat);
      btn.disabled = true;
      showToast(`Exporting ${meta.label}...`, "ok", 6000);
      try {
        const res = await performDownload(selectedFormat, nameInput.value, targetSize);
        showToast(`Saved ${res.filename} (${window.TripoGlbTools.formatBytes(res.size)})`, "ok", 5000);
      } catch (err) {
        showToast("Export failed: " + err.message, "err", 7000);
      } finally {
        btn.disabled = !currentModelUrl;
      }
    });

    syncStateFromBg();
  }

  function buildFormatButtons() {
    const grid = shadow.getElementById("fmtGrid");
    const tools = window.TripoGlbTools;
    if (!grid || !tools) return;
    grid.innerHTML = "";
    tools.FORMATS.forEach((fmt) => {
      const btn = document.createElement("button");
      btn.className = "fmt-btn" + (fmt.id === selectedFormat ? " selected" : "");
      btn.dataset.fmt = fmt.id;
      btn.title = fmt.note;
      const badgeClass = fmt.id === "blender" ? "blender" : (fmt.id === "3mf" ? "print" : "");
      btn.innerHTML = `
        <div class="fmt-top">
          <span class="fmt-name">${fmt.label}</span>
          ${fmt.badge ? `<span class="fmt-badge ${badgeClass}">${fmt.badge}</span>` : ""}
        </div>
        <span class="fmt-sub">${fmt.sub}</span>
      `;
      btn.addEventListener("click", () => {
        selectedFormat = fmt.id;
        chrome.runtime.sendMessage({ type: "SAVE_PREFS", preferredFormat: selectedFormat });
        updateActionLabels();
      });
      grid.appendChild(btn);
    });
  }

  function updateActionLabels() {
    if (!shadow || !window.TripoGlbTools) return;
    const tools = window.TripoGlbTools;
    const meta = tools.getFormatMeta(selectedFormat);
    shadow.querySelectorAll(".fmt-btn").forEach(b => {
      b.classList.toggle("selected", b.dataset.fmt === selectedFormat);
    });
    shadow.getElementById("extTag").textContent = meta.ext;
    shadow.getElementById("fmtHint").textContent = meta.id === "blender" ? "ZIP w/ .blend builder" : (meta.usesScale ? `${targetSize}mm scale` : "Full PBR");
    const btn = shadow.getElementById("btnDownload");
    btn.textContent = `Download ${meta.short}`;
    btn.disabled = !currentModelUrl;
  }

  function setExpanded(exp) {
    isExpanded = !!exp;
    if (!shadow) return;
    shadow.getElementById("txFab").classList.toggle("hidden", isExpanded);
    shadow.getElementById("txPanel").classList.toggle("hidden", !isExpanded);
    if (isExpanded) {
      if (viewer) {
        viewer.setPaused(false);
        viewer.resize();
      }
      loadMiniPreview();
    } else if (viewer) {
      viewer.setPaused(true);
    }
  }

  async function loadMiniPreview() {
    if (!isExpanded || !shadow) return;
    const emptyEl = shadow.getElementById("pvEmpty");
    const statsEl = shadow.getElementById("pvStats");
    if (!currentModelUrl) {
      emptyEl.classList.remove("hidden");
      emptyEl.textContent = "Scanning Tripo page for a 3D model...";
      statsEl.textContent = "Waiting for model";
      return;
    }

    if (viewer && cachedUrl === currentModelUrl && cachedParsed) {
      emptyEl.classList.add("hidden");
      return;
    }

    emptyEl.classList.remove("hidden");
    emptyEl.textContent = "Loading live 3D preview...";
    statsEl.textContent = "Fetching GLB...";
    try {
      const buf = await fetchModelBuffer(currentModelUrl);
      const parsed = await window.TripoGlbTools.parseAnyModel(buf, currentModelUrl);
      cachedParsed = parsed;
      if (!viewer) {
        viewer = new window.TripoViewer3D(shadow.getElementById("pvCanvas"), {
          autoRotate: true,
          showGrid: true
        });
      }
      viewer.loadParsedModel(parsed);
      viewer.setPaused(!isExpanded);
      viewer.resize();
      emptyEl.classList.add("hidden");
      statsEl.textContent = `${parsed.stats.sourceFormat || '3D'} · ${window.TripoGlbTools.formatCount(parsed.stats.triangles)} tris · ${window.TripoGlbTools.formatBytes(parsed.stats.byteLength)}`;
    } catch (e) {
      emptyEl.classList.remove("hidden");
      emptyEl.textContent = "Preview unavailable: " + e.message;
      statsEl.textContent = "Preview notice";
    }
  }

  function showToast(text, kind, ms) {
    if (!shadow) return;
    const el = shadow.getElementById("txToast");
    el.className = "toast " + (kind === "err" ? "err" : "ok");
    el.textContent = text;
    clearTimeout(el._timer);
    el._timer = setTimeout(() => { el.className = "toast"; el.textContent = ""; }, ms || 4000);
  }

  function renderWidgetState() {
    if (!shadow) return;
    const has = !!currentModelUrl;
    shadow.getElementById("fabDot").className = "dot" + (has ? " ready" : "");
    shadow.getElementById("hdrDot").className = "dot" + (has ? " ready" : "");
    const fabStatus = shadow.getElementById("fabStatus");
    fabStatus.className = "fab-pill" + (has ? " ready" : "");
    fabStatus.textContent = has ? "Ready" : "Scan";

    const nameInput = shadow.getElementById("filenameInput");
    if (!userEditedFilename && has) {
      nameInput.value = currentModelName || "tripo_model";
    }

    const row = shadow.getElementById("modelRow");
    const sel = shadow.getElementById("modelSelect");
    if (detectedModels.length > 1) {
      row.classList.remove("hidden");
      sel.innerHTML = "";
      detectedModels.forEach((m, idx) => {
        const opt = document.createElement("option");
        opt.value = m.url;
        opt.textContent = `${idx + 1}. ${m.name}`;
        if (m.url === currentModelUrl) opt.selected = true;
        sel.appendChild(opt);
      });
    } else {
      row.classList.add("hidden");
    }

    updateActionLabels();
    if (isExpanded && has && cachedUrl !== currentModelUrl) {
      loadMiniPreview();
    }
  }

  function syncStateFromBg() {
    chrome.runtime.sendMessage({ type: "GET_STATE" }, (state) => {
      if (chrome.runtime.lastError || !state) return;
      if (state.preferredFormat) selectedFormat = state.preferredFormat;
      if (state.targetSize) targetSize = state.targetSize;
      detectedModels = state.models || [];
      if (state.modelUrl && state.modelUrl !== currentModelUrl) {
        currentModelUrl = state.modelUrl;
        currentModelName = state.modelName || "tripo_model";
        currentPriority = state.modelPriority || 0;
        userEditedFilename = false;
      }
      renderWidgetState();
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", mountWidget);
  } else {
    mountWidget();
  }
  setInterval(syncStateFromBg, 3500);
})();
