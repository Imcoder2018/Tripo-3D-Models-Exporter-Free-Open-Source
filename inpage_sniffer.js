// Tripo 3D Studio - Free & Open-Source 3D Model Viewer & Exporter
// Author: Muhammad Waqar Sikandar (https://github.com/Imcoder2018)
// License: MIT - 100% local in-browser processing, zero backend servers or telemetry.

// In-page Sniffer v3.2 - Tripo 3D Studio (GLB, Meshopt, FBX, OBJ, STL, PLY + SPA aware)
(function () {
  if (window.__TRIPO_SNIFFER_V32__) return;
  window.__TRIPO_SNIFFER_V32__ = true;
  console.log("%c[Tripo Sniffer v3.2]%c installed", "color:#e8c678;font-weight:bold", "color:inherit");

  const BLACKLIST_HOSTS = [
    "tripo-webapp-assets.tripo3d.ai",
    "tripo-public.tripo3d.ai",
    "tripo-public-test.tripo3d.ai"
  ];

  const BLACKLIST_PARTS = [
    "loading-model-preset", "loading_model", "loading-logo", "tripo-logo",
    "/_nuxt/", "placeholder", "favicon",
    "point_cloud", "pointcloud", "vecset", "latent", "voxel",
    "rendered_image", "preview_image", "thumbnail", "thumb_", "poster",
    "tripo_texture", "normal_map", "roughness", "metallic", "albedo", "depth_map"
  ];

  const NON_MODEL_EXT = /\.(png|jpe?g|webp|gif|svg|ico|bmp|tga|tiff?|css|js|mjs|woff2?|ttf|eot|mp4|webm|mp3|wav|ogg|wasm|json|txt|xml|html)(\?|#|$)/i;
  const MODEL_EXT_RE = /\.(glb|gltf|fbx|obj|stl|ply|3mf|dae)(\?|#|$)/i;

  function toUrlString(input) {
    if (!input) return "";
    if (typeof input === "string") return input;
    if (typeof input.url === "string") return input.url;
    if (typeof input.href === "string") return input.href;
    try { return String(input); } catch (e) { return ""; }
  }

  function isBlacklisted(url) {
    try {
      const u = new URL(url, location.href);
      if (BLACKLIST_HOSTS.includes(u.hostname.toLowerCase())) return true;
      if (NON_MODEL_EXT.test(u.pathname)) return true;
      const pq = (u.pathname + u.search).toLowerCase();
      return BLACKLIST_PARTS.some(p => pq.includes(p));
    } catch (e) {
      return true;
    }
  }

  function scoreModelUrl(url) {
    if (!url || isBlacklisted(url)) return 0;
    if (/tripo_pbr_model/i.test(url)) return 125;
    if (/tripo_(?:base_)?model|pbr_model|base_model/i.test(url)) return 118;
    if (/output_mesh|retopo|rigged|model_mesh/i.test(url) && MODEL_EXT_RE.test(url)) return 115;
    if (MODEL_EXT_RE.test(url)) return 110;
    if (/\/tripo-studio\/[^/]+\/[^/]+\/[^/]*(?:model|mesh|output)/i.test(url)) return 95;
    if (/tripo-data\.|data\.tripo3d\.com/i.test(url)) return 88;
    if (/cloudfront\.net/i.test(url)) return 65;
    return 0;
  }

  function extractNiceName(url) {
    let name = "tripo_model";
    try {
      const u = new URL(url, location.href);
      const parts = u.pathname.split("/").filter(Boolean);
      const seg = parts[parts.length - 1] || "";
      const pbrMatch = seg.match(/tripo_(pbr|base)?_?model[_-]?([a-f0-9-]+)/i);
      if (pbrMatch) {
        const kind = pbrMatch[1] ? pbrMatch[1].toLowerCase() + "_" : "";
        return "tripo_" + kind + pbrMatch[2].substring(0, 8);
      }
      const meshMatch = seg.match(/output_mesh[_-]?([a-f0-9-]+)/i);
      if (meshMatch) return "tripo_mesh_" + meshMatch[1].substring(0, 8);
      const clean = seg.replace(MODEL_EXT_RE, "").replace(/_meshopt$/i, "").replace(/[^a-zA-Z0-9_-]/g, "_");
      if (clean.length >= 3) name = clean.substring(0, 40);
      else if (parts.length >= 2) name = "tripo_" + parts[parts.length - 2].substring(0, 8);
    } catch (e) {}
    return name;
  }

  // Short-TTL dedupe (2.5s) instead of permanent block so switching back to an earlier model works!
  const recentUrls = new Map();

  function notify(url, source, basePriority, directLoad) {
    if (!url || typeof url !== "string") return;
    if (!/^https?:\/\//i.test(url) && !url.startsWith("blob:")) return;
    if (url.startsWith("http") && isBlacklisted(url)) return;

    const urlScore = scoreModelUrl(url);
    const isBinarySource = source.includes("gltf-binary") || source.includes("model/") || source.includes("octet") || source.includes("fbx");
    if (urlScore === 0 && !isBinarySource) return;

    const priority = Math.max(urlScore, basePriority || 50) + (directLoad ? 15 : 0);
    const now = Date.now();
    const prev = recentUrls.get(url);
    if (prev && (now - prev.ts) < 2500 && prev.priority >= priority) return;
    recentUrls.set(url, { priority, ts: now });

    const name = extractNiceName(url);
    console.log(`%c[Tripo Sniffer v3.2]%c [p=${priority}][${source}] ${name}`, "color:#e8c678", "color:#3fb950", url);
    window.postMessage({
      type: "TRIPO_MODEL_SNIFFED",
      payload: { url, name, source, priority, directLoad: !!directLoad, ts: now }
    }, "*");
  }

  // Skip sidebar list endpoints that contain 20 unrelated models; only inspect detail/task JSONs
  function shouldInspectJsonUrl(url) {
    const low = (url || "").toLowerCase();
    if (/\/assets\/v\d|\/community|\/explore|\/gallery|\/feed|\/recommend|\/list\b/.test(low)) return false;
    return /project\/detail|task|model|workspace|studio|generate|retopo|texture|rig/i.test(low);
  }

  function inspectJson(text, sourceUrl) {
    if (!shouldInspectJsonUrl(sourceUrl)) return;
    let data;
    try { data = JSON.parse(text); } catch (e) { return; }
    const found = new Set();
    const walk = (o, depth = 0, key = "") => {
      if (depth > 14 || o == null) return;
      if (typeof o === "string") {
        if (/^https?:\/\//i.test(o) && !isBlacklisted(o)) {
          const keyHint = /^(pbr_?model|base_?model|model|download_?url|model_?url|asset_?url|mesh_?url|glb_?url|fbx_?url|output_?mesh|retopo_?model|rendered_?model)$/i.test(key);
          if (keyHint || scoreModelUrl(o) >= 95) found.add(o);
        }
        return;
      }
      if (Array.isArray(o)) { for (let i = 0; i < o.length; i++) walk(o[i], depth + 1, key); return; }
      if (typeof o === "object") {
        const keys = Object.keys(o);
        for (let i = 0; i < keys.length; i++) walk(o[keys[i]], depth + 1, keys[i]);
      }
    };
    walk(data);
    for (const u of found) notify(u, "project-json", 95, false);
  }

  // Hook SPA navigation (clicking another asset in Tripo Studio)
  let lastPath = location.pathname;
  function onRouteChange() {
    if (location.pathname !== lastPath) {
      lastPath = location.pathname;
      recentUrls.clear();
      window.postMessage({ type: "TRIPO_ROUTE_CHANGED", payload: { path: lastPath } }, "*");
    }
  }
  const origPush = history.pushState;
  history.pushState = function (...args) { const r = origPush.apply(this, args); onRouteChange(); return r; };
  const origReplace = history.replaceState;
  history.replaceState = function (...args) { const r = origReplace.apply(this, args); onRouteChange(); return r; };
  window.addEventListener("popstate", onRouteChange);

  // Hook fetch (handles string, Request, and URL objects safely)
  const origFetch = window.fetch;
  window.fetch = async function (...args) {
    const reqUrl = toUrlString(args[0]);
    if (scoreModelUrl(reqUrl) >= 88) notify(reqUrl, "fetch-model", 110, true);
    const resp = await origFetch.apply(this, args);
    try {
      const ct = (resp.headers && resp.headers.get("content-type") || "").toLowerCase();
      const finalUrl = resp.url || reqUrl;
      if (ct.includes("json")) {
        if (shouldInspectJsonUrl(finalUrl)) {
          resp.clone().text().then(t => { if (t && t.length < 5e6) inspectJson(t, finalUrl); }).catch(() => {});
        }
      } else if (ct.includes("gltf-binary") || ct.includes("model/") || ct.includes("fbx")) {
        notify(finalUrl, "fetch-gltf-binary", 115, true);
      } else if ((ct.includes("octet-stream") || ct === "") && !isBlacklisted(finalUrl)) {
        if (scoreModelUrl(finalUrl) >= 80) notify(finalUrl, "fetch-octet", 100, true);
      }
    } catch (e) {}
    return resp;
  };

  // Hook XHR
  const origOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    const reqUrl = toUrlString(url);
    if (scoreModelUrl(reqUrl) >= 88) notify(reqUrl, "xhr-model", 110, true);
    this.addEventListener("load", () => {
      try {
        const ct = (this.getResponseHeader("content-type") || "").toLowerCase();
        const finalUrl = this.responseURL || reqUrl;
        if (ct.includes("json") && this.responseText && this.responseText.length < 5e6) {
          inspectJson(this.responseText, finalUrl);
        } else if (ct.includes("gltf-binary") || ct.includes("model/") || ct.includes("fbx")) {
          notify(finalUrl, "xhr-gltf-binary", 115, true);
        } else if (ct.includes("octet-stream") && !isBlacklisted(finalUrl) && scoreModelUrl(finalUrl) >= 80) {
          notify(finalUrl, "xhr-octet", 100, true);
        }
      } catch (e) {}
    });
    return origOpen.call(this, method, url, ...rest);
  };

  // Hook WebSocket
  const OrigWS = window.WebSocket;
  window.WebSocket = new Proxy(OrigWS, {
    construct(Target, args) {
      const ws = new Target(...args);
      ws.addEventListener("message", (ev) => {
        try {
          if (typeof ev.data === "string" && ev.data.length > 20 && ev.data.length < 5e6) {
            if (ev.data[0] === "{" || ev.data[0] === "[") inspectJson(ev.data, "ws/project/detail");
            const m1 = ev.data.match(/https?:\/\/[^\s"'<>]+\.(?:glb|gltf|fbx|obj|stl|ply)[^\s"'<>]*/gi);
            if (m1) m1.forEach(u => notify(u, "ws-model", 105, false));
          }
        } catch (e) {}
      });
      return ws;
    }
  });

  function scanPerf() {
    try {
      const entries = performance.getEntriesByType("resource");
      // Walk newest entries first
      for (let i = entries.length - 1; i >= 0; i--) {
        const n = entries[i].name;
        if (scoreModelUrl(n) >= 88) notify(n, "perf", 45, false);
      }
    } catch (e) {}
  }

  async function scanCache() {
    try {
      for (const k of await caches.keys()) {
        const cache = await caches.open(k);
        for (const req of await cache.keys()) {
          if (scoreModelUrl(req.url) >= 88) notify(req.url, "cache", 45, false);
        }
      }
    } catch (e) {}
  }

  window.addEventListener("message", (ev) => {
    if (ev.data && ev.data.type === "TRIPO_TRIGGER_RESCAN") {
      recentUrls.clear();
      scanPerf();
      scanCache();
    }
  });

  setTimeout(scanCache, 2500);
  setInterval(scanPerf, 3000);
  scanPerf();
})();
