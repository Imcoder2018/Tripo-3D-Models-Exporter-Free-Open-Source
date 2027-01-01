# Tripo 3D Studio - Free & Open-Source 3D Model Inspector & Exporter

A **100% free, open-source, privacy-first** Chrome / Edge / Brave browser extension (Manifest V3) to preview, inspect in 3D, and export 3D models directly inside your browser - with **zero backend servers, zero license keys, and zero tracking**.

Developed by **[Muhammad Waqar Sikandar](https://github.com/Imcoder2018)**

---

## Features

- **100% Local In-Browser Processing** - No external backend servers, no accounts, no analytics, and no usage limits.
- **Collapsible Floating Widget** - Starts collapsed by default in the bottom-right corner on Tripo3D Studio and expands only when clicked.
- **Live Interactive WebGL 3D Preview** - Preview textured models right in the extension popup and floating widget before exporting.
- **Dedicated Full-Page 3D Inspector Studio (`viewer.html`)** - Full-screen 3D workspace with Orbit/Pan/Zoom, camera angle presets, Textured/Clay/Wire+/Wireframe/Normals shading, Grid & Bounding Box overlays, Light Rotation, Background themes & PNG Snapshot.
- **Universal Multi-Format Viewer & Local Folder Gallery** - Open or drag-and-drop single files or an **entire local folder** (`GLB`, `GLTF`, `FBX` Binary & ASCII, `OBJ`, `STL`, `PLY`, `3MF`, `DAE`) with automatic live 3D thumbnail previews.
- **Multi-Format Export & Blender Kit** - Export to universal unpacked **GLB (PBR)**, **Blender Kit (`_blender_kit.zip`)**, **Bambu 3MF**, **STL High/Low**, **OBJ**, **Binary PLY**, **COLLADA DAE**, or untouched original source.
- **Custom Filename & Save Controls** - Auto-sanitized custom filenames, live extension badge, print size (`mm`), and optional Save As dialog.

---

## Privacy & Zero-Backend Guarantee

- **No Backend Servers:** All parsing, WebGL rendering, Meshopt decompression, ZIP packaging, and conversion run 100% locally in your browser.
- **No Telemetry:** Zero analytics, zero license calls, zero third-party data collection.

---

## Installation (Chrome / Edge / Brave)

1. Clone or download this repository:
   ```bash
   git clone https://github.com/Imcoder2018/tripo-3d-studio.git
   ```
2. Open `chrome://extensions` (or `edge://extensions` / `brave://extensions`).
3. Enable **Developer mode**.
4. Click **Load unpacked** and select this extension folder.
5. Open [studio.tripo3d.ai](https://studio.tripo3d.ai) or click the extension icon to launch the **3D Viewer & Folder Gallery**.

---

## Developer & Credits

- **Developer:** Muhammad Waqar Sikandar
- **GitHub:** [https://github.com/Imcoder2018](https://github.com/Imcoder2018)
- **License:** [MIT License](./LICENSE)
