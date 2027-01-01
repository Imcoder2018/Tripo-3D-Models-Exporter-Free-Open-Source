# Privacy Policy - 3D Model Viewer & Exporter for Tripo3D

**Effective Date:** January 1, 2027  
**Developer:** Muhammad Waqar Sikandar ([GitHub](https://github.com/Imcoder2018))

## Overview
**3D Model Viewer & Exporter for Tripo3D** is a free, open-source browser extension that operates **100% locally** inside your web browser.

## Data Collection
We do **NOT** collect, store, transmit, sell, or share any personal data, browsing history, 3D models, URLs, filenames, analytics, or telemetry of any kind.

- **Zero Backend Servers:** The extension does not communicate with any developer-operated server or third-party analytics service.
- **Local Processing Only:** All 3D model parsing, WebGL rendering, folder thumbnail generation, and file format conversions (GLB, 3MF, STL, OBJ, PLY, DAE, Blender Kit) run completely offline inside your browser.
- **Local Storage (`chrome.storage.local`):** Used strictly on your own device to remember your preferred export format, target scale (`mm`), Save As toggle, and active tab model state.

## Permissions Used
- **`storage`:** Saves your local export preferences and active tab model reference.
- **`downloads`:** Saves exported 3D model files and preview PNG snapshots to your computer when you click Export/Download.
- **`webRequest` (read-only) & Host Permissions (`https://*.tripo3d.ai/*`, `https://*.tripo3d.com/*`):** Passively detects the active 3D model asset loaded in your Tripo3D Studio workspace tab so you can preview and export it locally.

## Independent Project Notice
This extension is an independent open-source tool and is not affiliated with, sponsored by, or endorsed by Tripo3D.

## Contact
For questions or source code inspection, please visit: https://github.com/Imcoder2018
