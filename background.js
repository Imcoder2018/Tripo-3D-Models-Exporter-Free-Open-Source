// Tripo 3D Studio - Free & Open-Source 3D Model Viewer & Exporter
// Author: Muhammad Waqar Sikandar (https://github.com/Imcoder2018)
// License: MIT - 100% local in-browser processing, zero backend servers or telemetry.

// Background Service Worker v3.2.0 - Tripo 3D Studio
const EXT_VERSION = "3.2.0";
const MAX_MODELS_PER_TAB = 12;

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

function isBlacklisted(url) {
  try {
    const u = new URL(url);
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
  if (/tripo3d\.com\/tripo-studio\/[^/]+\/[^/]+\/[^/]*(?:model|mesh|output)/i.test(url)) return 95;
  if (/tripo-data\.|data\.tripo3d\.com/i.test(url)) return 88;
  if (/cloudfront\.net/i.test(url)) return 65;
  return 0;
}

function extractNameFromUrl(url) {
  try {
    const u = new URL(url);
    const seg = u.pathname.split("/").filter(Boolean).pop() || "";
    const m = seg.match(/tripo_(pbr|base)?_?model[_-]?([a-f0-9-]+)/i);
    if (m) return "tripo_" + (m[1] ? m[1].toLowerCase() + "_" : "") + m[2].substring(0, 8);
    const m2 = seg.match(/output_mesh[_-]?([a-f0-9-]+)/i);
    if (m2) return "tripo_mesh_" + m2[1].substring(0, 8);
    const clean = seg.replace(MODEL_EXT_RE, "").replace(/_meshopt$/i, "").replace(/[^a-zA-Z0-9_-]/g, "_");
    if (clean.length >= 3) return clean.substring(0, 40);
  } catch (e) {}
  return "tripo_model";
}

function setTabBadge(tabId, ready) {
  if (tabId == null || tabId < 0 || !chrome.action) return;
  try {
    chrome.action.setBadgeText({ tabId, text: ready ? "3D" : "" });
    if (ready) chrome.action.setBadgeBackgroundColor({ tabId, color: "#3fb950" });
  } catch (e) {}
}

function notifyTabStateChanged(tabId) {
  if (tabId == null || tabId < 0) return;
  try {
    chrome.tabs.sendMessage(tabId, { type: "STATE_UPDATED" }, () => { void chrome.runtime.lastError; });
  } catch (e) {}
}

async function recordDetectedModel(tabId, url, name, priority, forceSelect = false, directLoad = false) {
  if (!url || isBlacklisted(url)) return null;
  const cleanName = name || extractNameFromUrl(url);
  const prio = Math.max(priority || 50, scoreModelUrl(url));
  const now = Date.now();

  const keys = ["latest_model_url", "latest_model_name", "latest_models"];
  if (tabId != null && tabId >= 0) {
    keys.push(`model_tab_${tabId}`, `model_name_${tabId}`, `model_prio_${tabId}`, `model_ts_${tabId}`, `models_tab_${tabId}`);
  }
  const store = await chrome.storage.local.get(keys);

  const existingList = (tabId != null && tabId >= 0 ? store[`models_tab_${tabId}`] : store.latest_models) || [];
  const filtered = existingList.filter(item => item && item.url && item.url !== url && !isBlacklisted(item.url));
  const entry = { url, name: cleanName, priority: prio, ts: now };
  filtered.unshift(entry);
  const nextList = filtered.slice(0, MAX_MODELS_PER_TAB);

  const curUrl = tabId != null && tabId >= 0 ? store[`model_tab_${tabId}`] : store.latest_model_url;
  const curPrio = (tabId != null && tabId >= 0 ? store[`model_prio_${tabId}`] : 0) || 0;
  const curTs = (tabId != null && tabId >= 0 ? store[`model_ts_${tabId}`] : 0) || 0;

  // Activate immediately when:
  // - Forced by user / manual selection
  // - No valid active model yet
  // - Direct 3D file download (viewport actually fetched this model!) when it's a different URL
  // - Higher or equal priority
  const shouldActivate =
    forceSelect ||
    !curUrl ||
    isBlacklisted(curUrl) ||
    (directLoad && url !== curUrl && prio >= 90) ||
    prio >= curPrio ||
    (url !== curUrl && prio >= 90 && (now - curTs) > 2500);

  const updates = { latest_models: nextList };
  if (tabId != null && tabId >= 0) updates[`models_tab_${tabId}`] = nextList;

  if (shouldActivate) {
    updates.latest_model_url = url;
    updates.latest_model_name = cleanName;
    if (tabId != null && tabId >= 0) {
      updates[`model_tab_${tabId}`] = url;
      updates[`model_name_${tabId}`] = cleanName;
      updates[`model_prio_${tabId}`] = prio;
      updates[`model_ts_${tabId}`] = now;
    }
    setTabBadge(tabId, true);
  }

  await chrome.storage.local.set(updates);
  if (shouldActivate && tabId != null && tabId >= 0) {
    notifyTabStateChanged(tabId);
  }
  return { activated: shouldActivate, entry, models: nextList };
}

// webRequest catches WebWorker / background fetches (including high-poly GLB & FBX!)
if (chrome.webRequest && chrome.webRequest.onCompleted) {
  chrome.webRequest.onCompleted.addListener(
    (details) => {
      if (!details.url || details.tabId == null || details.tabId < 0) return;
      const score = scoreModelUrl(details.url);
      if (score < 88) return;
      recordDetectedModel(details.tabId, details.url, extractNameFromUrl(details.url), score + 15, false, true);
    },
    {
      urls: [
        "*://*.tripo3d.ai/*",
        "*://*.tripo3d.com/*",
        "*://*.cloudfront.net/*",
        "*://*.amazonaws.com/*",
        "*://*.googleapis.com/*",
        "*://*.r2.cloudflarestorage.com/*",
        "*://*.aliyuncs.com/*"
      ]
    }
  );
}

if (chrome.tabs && chrome.tabs.onRemoved) {
  chrome.tabs.onRemoved.addListener((tabId) => {
    chrome.storage.local.remove([
      `model_tab_${tabId}`, `model_name_${tabId}`, `model_prio_${tabId}`,
      `model_ts_${tabId}`, `models_tab_${tabId}`
    ]);
  });
}

chrome.runtime.onMessage.addListener((msg, sender, respond) => {
  const tabId = msg.tabId != null ? msg.tabId : (sender.tab ? sender.tab.id : null);

  if (msg.type === "MODEL_DETECTED") {
    recordDetectedModel(tabId, msg.url, msg.name, msg.priority, !!msg.forceSelect, !!msg.directLoad)
      .then((res) => respond({ received: !!res, activated: res ? res.activated : false }))
      .catch(() => respond({ received: false }));
    return true;
  }

  if (msg.type === "SELECT_MODEL") {
    recordDetectedModel(tabId, msg.url, msg.name, 999, true, true)
      .then((res) => respond({ ok: !!res }))
      .catch(() => respond({ ok: false }));
    return true;
  }

  if (msg.type === "CLEAR_MODEL") {
    (async () => {
      const toRemove = ["latest_model_url", "latest_model_name", "latest_models"];
      if (tabId != null && tabId >= 0) {
        toRemove.push(
          `model_tab_${tabId}`, `model_name_${tabId}`, `model_prio_${tabId}`,
          `model_ts_${tabId}`, `models_tab_${tabId}`
        );
        setTabBadge(tabId, false);
      }
      await chrome.storage.local.remove(toRemove);
      respond({ cleared: true });
    })();
    return true;
  }

  if (msg.type === "GET_STATE") {
    (async () => {
      const keys = [
        "latest_model_url", "latest_model_name", "latest_models",
        "pref_format", "pref_target_size", "pref_save_as"
      ];
      if (tabId != null && tabId >= 0) {
        keys.push(`model_tab_${tabId}`, `model_name_${tabId}`, `model_prio_${tabId}`, `models_tab_${tabId}`);
      }
      const store = await chrome.storage.local.get(keys);
      let url = (tabId != null && tabId >= 0 && store[`model_tab_${tabId}`])
        ? store[`model_tab_${tabId}`]
        : (store.latest_model_url || null);
      let name = (tabId != null && tabId >= 0 && store[`model_name_${tabId}`])
        ? store[`model_name_${tabId}`]
        : (store.latest_model_name || "tripo_model");
      let prio = (tabId != null && tabId >= 0 ? store[`model_prio_${tabId}`] : 0) || 0;
      let models = (tabId != null && tabId >= 0 && store[`models_tab_${tabId}`])
        ? store[`models_tab_${tabId}`]
        : (store.latest_models || []);

      models = models.filter(m => m && m.url && !isBlacklisted(m.url));
      if (url && isBlacklisted(url)) {
        url = models.length ? models[0].url : null;
        name = models.length ? models[0].name : "tripo_model";
        prio = models.length ? models[0].priority : 0;
      }

      respond({
        version: EXT_VERSION,
        openSource: true,
        modelUrl: url,
        modelName: name,
        modelPriority: prio,
        models,
        preferredFormat: store.pref_format || "glb",
        targetSize: store.pref_target_size || 120,
        saveAs: !!store.pref_save_as
      });
    })();
    return true;
  }

  if (msg.type === "SAVE_PREFS") {
    const upd = {};
    if (msg.preferredFormat) upd.pref_format = msg.preferredFormat;
    if (msg.targetSize != null) upd.pref_target_size = Number(msg.targetSize) || 120;
    if (msg.saveAs != null) upd.pref_save_as = !!msg.saveAs;
    chrome.storage.local.set(upd, () => respond({ ok: true }));
    return true;
  }

  if (msg.type === "OPEN_VIEWER") {
    (async () => {
      await chrome.storage.local.set({
        viewer_target: {
          url: msg.url || null,
          name: msg.name || "tripo_model",
          models: msg.models || [],
          tabId: tabId,
          ts: Date.now()
        }
      });
      chrome.tabs.create({ url: chrome.runtime.getURL("viewer.html") }, (tab) => {
        respond({ ok: true, tabId: tab ? tab.id : null });
      });
    })();
    return true;
  }

  if (msg.type === "SAVE_DOWNLOAD") {
    try {
      chrome.downloads.download(
        { url: msg.url, filename: msg.filename || "tripo_model.glb", saveAs: !!msg.saveAs },
        (downloadId) => {
          if (chrome.runtime.lastError) respond({ ok: false, error: chrome.runtime.lastError.message });
          else respond({ ok: true, downloadId });
        }
      );
    } catch (e) {
      respond({ ok: false, error: e.message });
    }
    return true;
  }
});
