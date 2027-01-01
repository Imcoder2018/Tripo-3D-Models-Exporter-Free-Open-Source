// Tripo 3D Studio - Free & Open-Source 3D Model Viewer & Exporter
// Author: Muhammad Waqar Sikandar (https://github.com/Imcoder2018)
// License: MIT - 100% local in-browser processing, zero backend servers or telemetry.

// Tripo 3D Studio v3.0.1 - GLB 2.0 + Meshopt Decoder, Unpacker, ZIP Writer & Exporters
(function (root) {
  const DEFAULT_FORMAT = "glb";

  const FORMATS = [
    {
      id: "glb",
      label: "GLB (PBR)",
      short: "GLB",
      sub: "Best · Universal PBR",
      ext: ".glb",
      badge: "BEST",
      recommended: true,
      usesScale: false,
      note: "Lossless PBR GLB 2.0 (automatically unpacked from Meshopt for universal compatibility with Blender 3.x/4.x/5.x, Windows 3D Viewer, Unity & slicers)."
    },
    {
      id: "3mf",
      label: "Bambu 3MF",
      short: "3MF",
      sub: "Native Slicer Mesh",
      ext: ".3mf",
      badge: "PRINT",
      recommended: false,
      usesScale: true,
      note: "Scaled native 3MF mesh ready for Bambu Studio, OrcaSlicer & PrusaSlicer."
    },
    {
      id: "blender",
      label: "Blender Kit",
      short: "BLEND",
      sub: ".blend Builder + GLB",
      ext: "_blender_kit.zip",
      badge: "BLENDER",
      recommended: false,
      usesScale: false,
      note: "Unpacked universal PBR .glb + Blender Python script + 1-click converter (.bat / .sh) that builds a texture-packed native .blend file in any Blender version."
    },
    {
      id: "stl_high",
      label: "STL High",
      short: "STL HD",
      sub: "Full 3D Print Mesh",
      ext: ".stl",
      badge: "",
      recommended: false,
      usesScale: true,
      note: "High-resolution binary STL scaled to your chosen target size (mm) for 3D printing."
    },
    {
      id: "stl_low",
      label: "STL Low",
      short: "STL LO",
      sub: "Lightweight Print",
      ext: "_low.stl",
      badge: "",
      recommended: false,
      usesScale: true,
      note: "Decimated lightweight binary STL for fast slicing and quick previews."
    },
    {
      id: "obj",
      label: "OBJ Mesh",
      short: "OBJ",
      sub: "Mesh + Normals & UVs",
      ext: ".obj",
      badge: "",
      recommended: false,
      usesScale: true,
      note: "Universal Wavefront OBJ with vertex normals (vn) and UV texture coordinates (vt)."
    },
    {
      id: "ply",
      label: "Binary PLY",
      short: "PLY",
      sub: "MeshLab / Sculpt",
      ext: ".ply",
      badge: "",
      recommended: false,
      usesScale: false,
      note: "Fast binary little-endian Stanford PLY with positions, normals & vertex colors."
    },
    {
      id: "dae",
      label: "Collada DAE",
      short: "DAE",
      sub: "CAD / Godot / Maya",
      ext: ".dae",
      badge: "",
      recommended: false,
      usesScale: false,
      note: "Standard COLLADA 1.4.1 XML asset compatible with Blender, SketchUp, Maya, Cinema4D & Godot."
    }
  ];

  function getFormatMeta(id) {
    return FORMATS.find(f => f.id === id) || FORMATS[0];
  }

  function sanitizeFilename(rawName, formatId) {
    const meta = getFormatMeta(formatId);
    let base = (rawName || "").trim();
    base = base.replace(/(_blender_kit\.zip|_low\.stl|\.(glb|gltf|3mf|stl|obj|ply|dae|zip|blend))$/i, "");
    base = base.replace(/[<>:"/\\|?*\x00-\x1F]+/g, "_").replace(/\s+/g, "_").replace(/_+/g, "_").replace(/^[._-]+|[._-]+$/g, "");
    if (!base) base = "tripo_model";
    if (base.length > 80) base = base.substring(0, 80);
    return { base, ext: meta.ext, full: base + meta.ext };
  }

  function formatBytes(bytes) {
    if (!bytes || bytes <= 0) return "0 B";
    if (bytes < 1024) return bytes + " B";
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
    return (bytes / (1024 * 1024)).toFixed(2) + " MB";
  }

  function formatCount(n) {
    if (!n) return "0";
    if (n >= 1000000) return (n / 1000000).toFixed(2) + "M";
    if (n >= 1000) return (n / 1000).toFixed(1) + "K";
    return String(n);
  }

  // ---- Column-major 4x4 Matrix Math ----
  function mat4Identity() {
    return new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  }

  function mat4Multiply(a, b) {
    const o = new Float32Array(16);
    for (let c = 0; c < 4; c++) {
      const c4 = c * 4;
      const b0 = b[c4], b1 = b[c4 + 1], b2 = b[c4 + 2], b3 = b[c4 + 3];
      o[c4]     = a[0] * b0 + a[4] * b1 + a[8]  * b2 + a[12] * b3;
      o[c4 + 1] = a[1] * b0 + a[5] * b1 + a[9]  * b2 + a[13] * b3;
      o[c4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
      o[c4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
    }
    return o;
  }

  function mat4FromTRS(t, r, s) {
    const tx = t ? t[0] : 0, ty = t ? t[1] : 0, tz = t ? t[2] : 0;
    const x = r ? r[0] : 0, y = r ? r[1] : 0, z = r ? r[2] : 0, w = r ? r[3] : 1;
    const sx = s ? s[0] : 1, sy = s ? s[1] : 1, sz = s ? s[2] : 1;
    const x2 = x + x, y2 = y + y, z2 = z + z;
    const xx = x * x2, xy = x * y2, xz = x * z2;
    const yy = y * y2, yz = y * z2, zz = z * z2;
    const wx = w * x2, wy = w * y2, wz = w * z2;
    return new Float32Array([
      (1 - (yy + zz)) * sx, (xy + wz) * sx, (xz - wy) * sx, 0,
      (xy - wz) * sy, (1 - (xx + zz)) * sy, (yz + wx) * sy, 0,
      (xz + wy) * sz, (yz - wx) * sz, (1 - (xx + yy)) * sz, 0,
      tx, ty, tz, 1
    ]);
  }

  function mat3NormalFromMat4(m) {
    const a00 = m[0], a01 = m[1], a02 = m[2];
    const a10 = m[4], a11 = m[5], a12 = m[6];
    const a20 = m[8], a21 = m[9], a22 = m[10];
    const b01 = a22 * a11 - a12 * a21;
    const b11 = -a22 * a10 + a12 * a20;
    const b21 = a21 * a10 - a11 * a20;
    let det = a00 * b01 + a01 * b11 + a02 * b21;
    if (Math.abs(det) < 1e-12) return new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);
    det = 1.0 / det;
    return new Float32Array([
      b01 * det, b11 * det, b21 * det,
      (-a22 * a01 + a02 * a21) * det, (a22 * a00 - a02 * a20) * det, (-a21 * a00 + a01 * a20) * det,
      (a12 * a01 - a02 * a11) * det, (-a12 * a00 + a02 * a10) * det, (a11 * a00 - a01 * a10) * det
    ]);
  }

  function mat4Det3(m) {
    return (
      m[0] * (m[5] * m[10] - m[6] * m[9]) -
      m[4] * (m[1] * m[10] - m[2] * m[9]) +
      m[8] * (m[1] * m[6] - m[2] * m[5])
    );
  }

  // ---- GLB Container & EXT_meshopt_compression Decoding ----
  const COMP_SIZES = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
  const TYPE_COUNTS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };

  function readComp(dv, off, compType, normalized) {
    let v = 0;
    switch (compType) {
      case 5120: v = dv.getInt8(off); return normalized ? Math.max(v / 127, -1) : v;
      case 5121: v = dv.getUint8(off); return normalized ? v / 255 : v;
      case 5122: v = dv.getInt16(off, true); return normalized ? Math.max(v / 32767, -1) : v;
      case 5123: v = dv.getUint16(off, true); return normalized ? v / 65535 : v;
      case 5125: return dv.getUint32(off, true);
      case 5126: return dv.getFloat32(off, true);
      default: return 0;
    }
  }

  function decodeBase64Bytes(uri) {
    const comma = uri.indexOf(",");
    if (comma < 0) return new Uint8Array(0);
    const binStr = atob(uri.substring(comma + 1));
    const arr = new Uint8Array(binStr.length);
    for (let i = 0; i < binStr.length; i++) arr[i] = binStr.charCodeAt(i);
    return arr;
  }

  function decodeBase64DataUrl(uri) {
    const comma = uri.indexOf(",");
    if (comma < 0) return null;
    const header = uri.substring(0, comma);
    const mimeMatch = header.match(/data:([^;]+)/i);
    const mime = mimeMatch ? mimeMatch[1] : "image/png";
    return new Blob([decodeBase64Bytes(uri)], { type: mime });
  }

  function parseGlbContainer(arrayBuffer) {
    if (!arrayBuffer || arrayBuffer.byteLength < 12) {
      throw new Error("File is too small to be a valid GLB.");
    }
    const dv = new DataView(arrayBuffer);
    const magic = dv.getUint32(0, true);
    if (magic !== 0x46546C67) {
      throw new Error(`Not a valid GLB binary (header magic 0x${magic.toString(16)}).`);
    }
    const version = dv.getUint32(4, true);
    if (version !== 2) throw new Error(`Unsupported glTF version: ${version}`);

    let gltf = null;
    let binChunk = null;
    let offset = 12;
    while (offset + 8 <= arrayBuffer.byteLength) {
      const chunkLen = dv.getUint32(offset, true);
      const chunkType = dv.getUint32(offset + 4, true);
      offset += 8;
      if (offset + chunkLen > arrayBuffer.byteLength) break;
      if (chunkType === 0x4E4F534A) {
        const text = new TextDecoder("utf-8").decode(new Uint8Array(arrayBuffer, offset, chunkLen));
        gltf = JSON.parse(text);
      } else if (chunkType === 0x004E4942) {
        binChunk = new Uint8Array(arrayBuffer, offset, chunkLen);
      }
      offset += chunkLen;
    }
    if (!gltf) throw new Error("GLB is missing its JSON chunk.");
    return { gltf, binChunk };
  }

  function getMeshoptExt(bv) {
    if (!bv || !bv.extensions) return null;
    return bv.extensions.EXT_meshopt_compression || bv.extensions.KHR_meshopt_compression || null;
  }

  function getMeshoptDecoder() {
    if (root.MeshoptDecoder) return root.MeshoptDecoder;
    if (typeof MeshoptDecoder !== "undefined") return MeshoptDecoder;
    return null;
  }

  function decodeMeshoptBlock(decoder, target, count, size, source, mode, filter) {
    const f = filter || "NONE";
    if (typeof decoder.decodeGltfBuffer === "function") {
      decoder.decodeGltfBuffer(target, count, size, source, mode, f);
    } else if (mode === "ATTRIBUTES") {
      decoder.decodeVertexBuffer(target, count, size, source, f === "NONE" ? undefined : f);
    } else if (mode === "TRIANGLES") {
      decoder.decodeIndexBuffer(target, count, size, source);
    } else if (mode === "INDICES") {
      decoder.decodeIndexSequence(target, count, size, source);
    } else {
      throw new Error("Unsupported Meshopt mode: " + mode);
    }
  }

  async function resolveAllBufferViews(gltf, binChunk) {
    const bufferViews = gltf.bufferViews || [];
    const buffers = gltf.buffers || [];

    // Resolve raw buffers (buffer 0 is GLB binChunk; others may be data URIs or virtual meshopt fallbacks)
    const rawBuffers = buffers.map((b, idx) => {
      if (idx === 0 && binChunk && !b.uri) return binChunk;
      if (b.uri && b.uri.startsWith("data:")) return decodeBase64Bytes(b.uri);
      return null;
    });

    const hasMeshopt = bufferViews.some(bv => !!getMeshoptExt(bv));
    let decoder = null;
    if (hasMeshopt) {
      decoder = getMeshoptDecoder();
      if (!decoder) {
        throw new Error("Model uses EXT_meshopt_compression but lib/meshopt_decoder.js is not loaded. Re-run fix_meshopt_and_csp.py and reload extension.");
      }
      if (decoder.ready) await decoder.ready;
    }

    const resolved = new Array(bufferViews.length);
    for (let i = 0; i < bufferViews.length; i++) {
      const bv = bufferViews[i];
      const ext = getMeshoptExt(bv);
      if (ext) {
        const srcBuf = rawBuffers[ext.buffer || 0] || binChunk;
        if (!srcBuf) throw new Error(`Meshopt source buffer ${ext.buffer || 0} missing.`);
        const srcOff = ext.byteOffset || 0;
        const srcLen = ext.byteLength || 0;
        if (srcOff + srcLen > srcBuf.byteLength) {
          throw new Error(`Meshopt compressed slice [${srcOff}..${srcOff + srcLen}] exceeds BIN size ${srcBuf.byteLength}.`);
        }
        const source = srcBuf.subarray(srcOff, srcOff + srcLen);
        const targetLen = (ext.count || 0) * (ext.byteStride || 0);
        const target = new Uint8Array(targetLen);
        decodeMeshoptBlock(decoder, target, ext.count, ext.byteStride, source, ext.mode, ext.filter);
        resolved[i] = target;
      } else {
        const srcBuf = rawBuffers[bv.buffer || 0];
        const start = bv.byteOffset || 0;
        const len = bv.byteLength || 0;
        if (srcBuf && start < srcBuf.byteLength) {
          const end = Math.min(srcBuf.byteLength, start + len);
          resolved[i] = srcBuf.subarray(start, end);
        } else {
          resolved[i] = new Uint8Array(len);
        }
      }
    }
    return { resolved, hasMeshopt };
  }

  // ---- Lossless Meshopt GLB Unpacker (Produces Universal Standard GLB 2.0) ----
  async function unpackMeshoptGlb(arrayBuffer) {
    const { gltf, binChunk } = parseGlbContainer(arrayBuffer);
    const bufferViews = gltf.bufferViews || [];
    if (!bufferViews.some(bv => !!getMeshoptExt(bv))) {
      return arrayBuffer; // Already standard uncompressed GLB
    }

    const { resolved } = await resolveAllBufferViews(gltf, binChunk);
    const outGltf = JSON.parse(JSON.stringify(gltf));

    let cursor = 0;
    const offsets = new Array(resolved.length);
    for (let i = 0; i < resolved.length; i++) {
      cursor = (cursor + 3) & ~3; // 4-byte align every bufferView
      offsets[i] = cursor;
      const bv = outGltf.bufferViews[i];
      bv.buffer = 0;
      bv.byteOffset = cursor;
      bv.byteLength = resolved[i].byteLength;
      if (bv.extensions) {
        delete bv.extensions.EXT_meshopt_compression;
        delete bv.extensions.KHR_meshopt_compression;
        if (Object.keys(bv.extensions).length === 0) delete bv.extensions;
      }
      cursor += resolved[i].byteLength;
    }

    const paddedBinLen = (cursor + 3) & ~3;
    const outBin = new Uint8Array(paddedBinLen);
    for (let i = 0; i < resolved.length; i++) {
      outBin.set(resolved[i], offsets[i]);
    }

    outGltf.buffers = [{ byteLength: paddedBinLen }];
    const stripExt = (arr) => arr.filter(e => e !== "EXT_meshopt_compression" && e !== "KHR_meshopt_compression");
    if (Array.isArray(outGltf.extensionsUsed)) {
      outGltf.extensionsUsed = stripExt(outGltf.extensionsUsed);
      if (!outGltf.extensionsUsed.length) delete outGltf.extensionsUsed;
    }
    if (Array.isArray(outGltf.extensionsRequired)) {
      outGltf.extensionsRequired = stripExt(outGltf.extensionsRequired);
      if (!outGltf.extensionsRequired.length) delete outGltf.extensionsRequired;
    }

    const rawJsonBytes = new TextEncoder().encode(JSON.stringify(outGltf));
    const paddedJsonLen = (rawJsonBytes.byteLength + 3) & ~3;
    const totalLen = 12 + 8 + paddedJsonLen + 8 + paddedBinLen;
    const outBuf = new ArrayBuffer(totalLen);
    const outView = new DataView(outBuf);
    const outBytes = new Uint8Array(outBuf);

    // GLB Header
    outView.setUint32(0, 0x46546C67, true);
    outView.setUint32(4, 2, true);
    outView.setUint32(8, totalLen, true);

    // JSON Chunk (0x20 space padded per glTF 2.0 spec)
    outView.setUint32(12, paddedJsonLen, true);
    outView.setUint32(16, 0x4E4F534A, true);
    outBytes.set(rawJsonBytes, 20);
    for (let i = rawJsonBytes.byteLength; i < paddedJsonLen; i++) outBytes[20 + i] = 0x20;

    // BIN Chunk (0x00 zero padded per glTF 2.0 spec)
    const binHdrOff = 20 + paddedJsonLen;
    outView.setUint32(binHdrOff, paddedBinLen, true);
    outView.setUint32(binHdrOff + 4, 0x004E4942, true);
    outBytes.set(outBin, binHdrOff + 8);

    return outBuf;
  }

  function computeSmoothNormals(positions, indices) {
    const normals = new Float32Array(positions.length);
    for (let i = 0; i < indices.length; i += 3) {
      const i0 = indices[i] * 3;
      const i1 = indices[i + 1] * 3;
      const i2 = indices[i + 2] * 3;
      const ax = positions[i0], ay = positions[i0 + 1], az = positions[i0 + 2];
      const bx = positions[i1] - ax, by = positions[i1 + 1] - ay, bz = positions[i1 + 2] - az;
      const cx = positions[i2] - ax, cy = positions[i2 + 1] - ay, cz = positions[i2 + 2] - az;
      const nx = by * cz - bz * cy;
      const ny = bz * cx - bx * cz;
      const nz = bx * cy - by * cx;
      normals[i0] += nx; normals[i0 + 1] += ny; normals[i0 + 2] += nz;
      normals[i1] += nx; normals[i1 + 1] += ny; normals[i1 + 2] += nz;
      normals[i2] += nx; normals[i2 + 1] += ny; normals[i2 + 2] += nz;
    }
    for (let i = 0; i < normals.length; i += 3) {
      const len = Math.hypot(normals[i], normals[i + 1], normals[i + 2]);
      if (len > 1e-8) {
        normals[i] /= len; normals[i + 1] /= len; normals[i + 2] /= len;
      } else {
        normals[i] = 0; normals[i + 1] = 1; normals[i + 2] = 0;
      }
    }
    return normals;
  }

  async function parseGlbDetailed(arrayBuffer) {
    const { gltf, binChunk } = parseGlbContainer(arrayBuffer);
    const bufferViews = gltf.bufferViews || [];
    const accessors = gltf.accessors || [];
    const { resolved: bvBytesList, hasMeshopt } = await resolveAllBufferViews(gltf, binChunk);

    function readAccessor(accIdx, asUint32 = false) {
      const acc = accessors[accIdx];
      if (!acc) return null;
      const comps = TYPE_COUNTS[acc.type] || 1;
      const count = acc.count || 0;
      const total = count * comps;
      const out = asUint32 ? new Uint32Array(total) : new Float32Array(total);

      if (acc.bufferView != null && bvBytesList[acc.bufferView]) {
        const bv = bufferViews[acc.bufferView] || {};
        const bytes = bvBytesList[acc.bufferView];
        const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        const compSize = COMP_SIZES[acc.componentType] || 4;
        const baseOff = acc.byteOffset || 0;
        const stride = bv.byteStride || (comps * compSize);
        const norm = !!acc.normalized;
        const maxByte = bytes.byteLength;

        for (let i = 0; i < count; i++) {
          const rowOff = baseOff + i * stride;
          if (rowOff + (comps - 1) * compSize + compSize > maxByte) break;
          for (let c = 0; c < comps; c++) {
            out[i * comps + c] = readComp(dv, rowOff + c * compSize, acc.componentType, norm);
          }
        }
      }

      if (acc.sparse) {
        const sp = acc.sparse;
        const spCount = sp.count || 0;
        const idxBytes = bvBytesList[sp.indices.bufferView];
        const valBytes = bvBytesList[sp.values.bufferView];
        if (idxBytes && valBytes) {
          const idxDv = new DataView(idxBytes.buffer, idxBytes.byteOffset, idxBytes.byteLength);
          const valDv = new DataView(valBytes.buffer, valBytes.byteOffset, valBytes.byteLength);
          const idxOff = sp.indices.byteOffset || 0;
          const idxCompSize = COMP_SIZES[sp.indices.componentType] || 2;
          const valOff = sp.values.byteOffset || 0;
          const valCompSize = COMP_SIZES[acc.componentType] || 4;
          const norm = !!acc.normalized;
          for (let i = 0; i < spCount; i++) {
            if (idxOff + (i + 1) * idxCompSize > idxBytes.byteLength) break;
            const targetIdx = readComp(idxDv, idxOff + i * idxCompSize, sp.indices.componentType, false);
            for (let c = 0; c < comps; c++) {
              const vo = valOff + (i * comps + c) * valCompSize;
              if (vo + valCompSize <= valBytes.byteLength) {
                out[targetIdx * comps + c] = readComp(valDv, vo, acc.componentType, norm);
              }
            }
          }
        }
      }

      return out;
    }

    // Extract embedded images (supports PNG, JPEG, WebP via bufferView or data URI)
    const imageBlobs = (gltf.images || []).map((img) => {
      try {
        if (img.bufferView != null && bvBytesList[img.bufferView]) {
          return new Blob([bvBytesList[img.bufferView]], { type: img.mimeType || "image/png" });
        }
        if (img.uri && img.uri.startsWith("data:")) {
          return decodeBase64DataUrl(img.uri);
        }
      } catch (e) {}
      return null;
    });

    // Compute world transforms for all scene nodes
    const nodes = gltf.nodes || [];
    const nodeInstances = [];

    function visitNode(nodeIdx, parentMat) {
      const node = nodes[nodeIdx];
      if (!node) return;
      const localMat = (node.matrix && node.matrix.length === 16)
        ? new Float32Array(node.matrix)
        : mat4FromTRS(node.translation, node.rotation, node.scale);
      const worldMat = mat4Multiply(parentMat, localMat);
      if (node.mesh != null) nodeInstances.push({ meshIdx: node.mesh, worldMat });
      if (node.children) {
        for (let i = 0; i < node.children.length; i++) visitNode(node.children[i], worldMat);
      }
    }

    const scene = (gltf.scenes && gltf.scenes[gltf.scene || 0]) || null;
    if (scene && scene.nodes && scene.nodes.length) {
      for (let i = 0; i < scene.nodes.length; i++) visitNode(scene.nodes[i], mat4Identity());
    } else if (nodes.length) {
      const childSet = new Set();
      nodes.forEach(n => (n.children || []).forEach(c => childSet.add(c)));
      nodes.forEach((_, idx) => { if (!childSet.has(idx)) visitNode(idx, mat4Identity()); });
    } else if (gltf.meshes && gltf.meshes.length) {
      gltf.meshes.forEach((_, idx) => nodeInstances.push({ meshIdx: idx, worldMat: mat4Identity() }));
    }

    const primitives = [];
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    let totalVertices = 0;
    let totalTriangles = 0;
    let hasTextures = false;
    let hasNormals = false;
    let hasUVs = false;
    let hasColors = false;
    let isDraco = false;

    const meshes = gltf.meshes || [];
    const materials = gltf.materials || [];
    const textures = gltf.textures || [];

    for (let ni = 0; ni < nodeInstances.length; ni++) {
      const { meshIdx, worldMat } = nodeInstances[ni];
      const mesh = meshes[meshIdx];
      if (!mesh || !mesh.primitives) continue;

      const normalMat = mat3NormalFromMat4(worldMat);
      const flipWinding = mat4Det3(worldMat) < 0;

      for (let pi = 0; pi < mesh.primitives.length; pi++) {
        const prim = mesh.primitives[pi];
        if (prim.extensions && prim.extensions.KHR_draco_mesh_compression && prim.attributes && prim.attributes.POSITION != null) {
          const posAcc = accessors[prim.attributes.POSITION];
          if (!posAcc || posAcc.bufferView == null) { isDraco = true; continue; }
        }
        const attrs = prim.attributes || {};
        if (attrs.POSITION == null) continue;

        const rawPos = readAccessor(attrs.POSITION, false);
        if (!rawPos || rawPos.length < 3) continue;
        const vCount = rawPos.length / 3;

        const positions = new Float32Array(rawPos.length);
        const m0 = worldMat[0], m1 = worldMat[1], m2 = worldMat[2];
        const m4 = worldMat[4], m5 = worldMat[5], m6 = worldMat[6];
        const m8 = worldMat[8], m9 = worldMat[9], m10 = worldMat[10];
        const m12 = worldMat[12], m13 = worldMat[13], m14 = worldMat[14];

        for (let i = 0; i < vCount; i++) {
          const i3 = i * 3;
          const x = rawPos[i3], y = rawPos[i3 + 1], z = rawPos[i3 + 2];
          const wx = m0 * x + m4 * y + m8 * z + m12;
          const wy = m1 * x + m5 * y + m9 * z + m13;
          const wz = m2 * x + m6 * y + m10 * z + m14;
          positions[i3] = wx; positions[i3 + 1] = wy; positions[i3 + 2] = wz;
          if (wx < minX) minX = wx; if (wx > maxX) maxX = wx;
          if (wy < minY) minY = wy; if (wy > maxY) maxY = wy;
          if (wz < minZ) minZ = wz; if (wz > maxZ) maxZ = wz;
        }

        const mode = prim.mode != null ? prim.mode : 4;
        if (mode !== 4 && mode !== 5 && mode !== 6) continue;

        let rawIndices;
        if (prim.indices != null) {
          rawIndices = readAccessor(prim.indices, true);
        } else {
          rawIndices = new Uint32Array(vCount);
          for (let i = 0; i < vCount; i++) rawIndices[i] = i;
        }

        let indices;
        if (mode === 4) {
          const triLen = Math.floor(rawIndices.length / 3) * 3;
          indices = triLen === rawIndices.length ? rawIndices : rawIndices.subarray(0, triLen);
        } else if (mode === 5) {
          const tris = Math.max(0, rawIndices.length - 2);
          indices = new Uint32Array(tris * 3);
          for (let i = 0; i < tris; i++) {
            if (i % 2 === 0) {
              indices[i * 3] = rawIndices[i]; indices[i * 3 + 1] = rawIndices[i + 1]; indices[i * 3 + 2] = rawIndices[i + 2];
            } else {
              indices[i * 3] = rawIndices[i + 1]; indices[i * 3 + 1] = rawIndices[i]; indices[i * 3 + 2] = rawIndices[i + 2];
            }
          }
        } else {
          const tris = Math.max(0, rawIndices.length - 2);
          indices = new Uint32Array(tris * 3);
          for (let i = 0; i < tris; i++) {
            indices[i * 3] = rawIndices[0]; indices[i * 3 + 1] = rawIndices[i + 1]; indices[i * 3 + 2] = rawIndices[i + 2];
          }
        }

        if (flipWinding) {
          const flipped = new Uint32Array(indices.length);
          for (let i = 0; i < indices.length; i += 3) {
            flipped[i] = indices[i]; flipped[i + 1] = indices[i + 2]; flipped[i + 2] = indices[i + 1];
          }
          indices = flipped;
        }

        let normals;
        if (attrs.NORMAL != null) {
          hasNormals = true;
          const rawNorm = readAccessor(attrs.NORMAL, false);
          normals = new Float32Array(rawNorm.length);
          const n0 = normalMat[0], n1 = normalMat[1], n2 = normalMat[2];
          const n3 = normalMat[3], n4 = normalMat[4], n5 = normalMat[5];
          const n6 = normalMat[6], n7 = normalMat[7], n8 = normalMat[8];
          for (let i = 0; i < vCount; i++) {
            const i3 = i * 3;
            const nx = rawNorm[i3], ny = rawNorm[i3 + 1], nz = rawNorm[i3 + 2];
            const wx = n0 * nx + n3 * ny + n6 * nz;
            const wy = n1 * nx + n4 * ny + n7 * nz;
            const wz = n2 * nx + n5 * ny + n8 * nz;
            const len = Math.hypot(wx, wy, wz) || 1;
            normals[i3] = wx / len; normals[i3 + 1] = wy / len; normals[i3 + 2] = wz / len;
          }
        } else {
          normals = computeSmoothNormals(positions, indices);
        }

        // Material + EXT_texture_webp + KHR_texture_transform
        const matDef = prim.material != null ? materials[prim.material] : null;
        const pbr = (matDef && matDef.pbrMetallicRoughness) || {};
        const bct = pbr.baseColorTexture || null;
        const texTransform = (bct && bct.extensions && bct.extensions.KHR_texture_transform) || null;
        const uvSetIdx = (texTransform && texTransform.texCoord != null)
          ? texTransform.texCoord
          : (bct && bct.texCoord != null ? bct.texCoord : 0);
        const uvAttrKey = "TEXCOORD_" + uvSetIdx;

        let uvs = null;
        const uvAccIdx = attrs[uvAttrKey] != null ? attrs[uvAttrKey] : attrs.TEXCOORD_0;
        if (uvAccIdx != null) {
          uvs = readAccessor(uvAccIdx, false);
          if (uvs) {
            hasUVs = true;
            if (texTransform) {
              const ox = texTransform.offset ? texTransform.offset[0] : 0;
              const oy = texTransform.offset ? texTransform.offset[1] : 0;
              const sx = texTransform.scale ? texTransform.scale[0] : 1;
              const sy = texTransform.scale ? texTransform.scale[1] : 1;
              const rot = texTransform.rotation || 0;
              const cos = Math.cos(rot), sin = Math.sin(rot);
              for (let i = 0; i < uvs.length; i += 2) {
                const su = uvs[i] * sx;
                const sv = uvs[i + 1] * sy;
                uvs[i] = su * cos + sv * sin + ox;
                uvs[i + 1] = -su * sin + sv * cos + oy;
              }
            }
          }
        }

        let colors = null;
        if (attrs.COLOR_0 != null) {
          const acc = accessors[attrs.COLOR_0];
          const rawCol = readAccessor(attrs.COLOR_0, false);
          if (rawCol) {
            hasColors = true;
            if (acc.type === "VEC4") {
              colors = rawCol;
            } else if (acc.type === "VEC3") {
              colors = new Float32Array(vCount * 4);
              for (let i = 0; i < vCount; i++) {
                colors[i * 4] = rawCol[i * 3];
                colors[i * 4 + 1] = rawCol[i * 3 + 1];
                colors[i * 4 + 2] = rawCol[i * 3 + 2];
                colors[i * 4 + 3] = 1.0;
              }
            }
          }
        }

        let textureBlob = null;
        let textureIndex = -1;
        if (bct && bct.index != null) {
          const texDef = textures[bct.index];
          if (texDef) {
            const imgIdx = texDef.source != null
              ? texDef.source
              : (texDef.extensions && texDef.extensions.EXT_texture_webp && texDef.extensions.EXT_texture_webp.source != null
                  ? texDef.extensions.EXT_texture_webp.source
                  : null);
            if (imgIdx != null && imageBlobs[imgIdx]) {
              textureBlob = imageBlobs[imgIdx];
              textureIndex = imgIdx;
              hasTextures = true;
            }
          }
        }

        const material = {
          baseColorFactor: pbr.baseColorFactor ? pbr.baseColorFactor.slice(0, 4) : [1, 1, 1, 1],
          metallicFactor: pbr.metallicFactor != null ? pbr.metallicFactor : 0.08,
          roughnessFactor: pbr.roughnessFactor != null ? pbr.roughnessFactor : 0.65,
          doubleSided: !!(matDef && matDef.doubleSided),
          textureBlob,
          textureIndex
        };

        totalVertices += vCount;
        totalTriangles += Math.floor(indices.length / 3);
        primitives.push({ positions, normals, uvs, colors, indices, material });
      }
    }

    if (!primitives.length) {
      if (isDraco) throw new Error("This GLB uses Draco mesh compression which cannot be previewed directly.");
      throw new Error("No 3D triangle meshes found inside this GLB file.");
    }

    const sizeX = Math.max(maxX - minX, 1e-6);
    const sizeY = Math.max(maxY - minY, 1e-6);
    const sizeZ = Math.max(maxZ - minZ, 1e-6);
    const bounds = {
      min: [minX, minY, minZ],
      max: [maxX, maxY, maxZ],
      center: [(minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5],
      size: [sizeX, sizeY, sizeZ],
      maxDim: Math.max(sizeX, sizeY, sizeZ)
    };

    return {
      primitives,
      imageBlobs,
      bounds,
      stats: {
        vertices: totalVertices,
        triangles: totalTriangles,
        primitives: primitives.length,
        meshes: nodeInstances.length,
        hasTextures,
        hasNormals,
        hasUVs,
        hasColors,
        hasMeshopt,
        byteLength: arrayBuffer.byteLength
      }
    };
  }

  // ---- Zero-Dependency Pure-JS ZIP Archiver (CRC32 + STORE) ----
  const CRC_TABLE = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    CRC_TABLE[i] = c >>> 0;
  }

  function crc32(bytes) {
    let c = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  function createZipBlob(entries) {
    const encoder = new TextEncoder();
    const localParts = [];
    const centralParts = [];
    let offset = 0;

    const now = new Date();
    const dosTime = ((now.getHours() & 31) << 11) | ((now.getMinutes() & 63) << 5) | ((now.getSeconds() >> 1) & 31);
    const dosDate = (((Math.max(1980, now.getFullYear()) - 1980) & 127) << 9) | (((now.getMonth() + 1) & 15) << 5) | (now.getDate() & 31);

    for (let i = 0; i < entries.length; i++) {
      const nameBytes = encoder.encode(entries[i].name);
      const dataBytes = entries[i].data instanceof Uint8Array
        ? entries[i].data
        : (entries[i].data instanceof ArrayBuffer
            ? new Uint8Array(entries[i].data)
            : encoder.encode(String(entries[i].data)));
      const crc = crc32(dataBytes);
      const size = dataBytes.byteLength;

      const lh = new Uint8Array(30 + nameBytes.length);
      const ldv = new DataView(lh.buffer);
      ldv.setUint32(0, 0x04034B50, true);
      ldv.setUint16(4, 20, true);
      ldv.setUint16(6, 0x0800, true);
      ldv.setUint16(8, 0, true);
      ldv.setUint16(10, dosTime, true);
      ldv.setUint16(12, dosDate, true);
      ldv.setUint32(14, crc, true);
      ldv.setUint32(18, size, true);
      ldv.setUint32(22, size, true);
      ldv.setUint16(26, nameBytes.length, true);
      ldv.setUint16(28, 0, true);
      lh.set(nameBytes, 30);
      localParts.push(lh, dataBytes);

      const ch = new Uint8Array(46 + nameBytes.length);
      const cdv = new DataView(ch.buffer);
      cdv.setUint32(0, 0x02014B50, true);
      cdv.setUint16(4, 20, true);
      cdv.setUint16(6, 20, true);
      cdv.setUint16(8, 0x0800, true);
      cdv.setUint16(10, 0, true);
      cdv.setUint16(12, dosTime, true);
      cdv.setUint16(14, dosDate, true);
      cdv.setUint32(16, crc, true);
      cdv.setUint32(20, size, true);
      cdv.setUint32(24, size, true);
      cdv.setUint16(28, nameBytes.length, true);
      cdv.setUint32(42, offset, true);
      ch.set(nameBytes, 46);
      centralParts.push(ch);

      offset += lh.byteLength + size;
    }

    let centralSize = 0;
    for (let i = 0; i < centralParts.length; i++) centralSize += centralParts[i].byteLength;

    const eocd = new Uint8Array(22);
    const edv = new DataView(eocd.buffer);
    edv.setUint32(0, 0x06054B50, true);
    edv.setUint16(8, entries.length, true);
    edv.setUint16(10, entries.length, true);
    edv.setUint32(12, centralSize, true);
    edv.setUint32(16, offset, true);

    return new Blob([...localParts, ...centralParts, eocd], { type: "application/zip" });
  }

  // ---- Blender (.blend Kit) Exporter ----
  async function buildBlenderKitZip(arrayBuffer, baseName) {
    const safeBase = baseName.replace(/[^a-zA-Z0-9_-]/g, "_") || "tripo_model";
    const glbFile = safeBase + ".glb";
    const blendFile = safeBase + ".blend";

    // Automatically unpack EXT_meshopt_compression so Blender 3.x / 4.x / 5.x all import it cleanly!
    let universalGlb = arrayBuffer;
    try {
      universalGlb = await unpackMeshoptGlb(arrayBuffer);
    } catch (e) {
      console.warn("[TripoGlbTools] Meshopt unpack skipped for Blender Kit:", e);
    }

    const buildPy = [
      "# Auto-generated by Tripo 3D Studio Extension",
      "# Imports the unpacked universal PBR .glb, packs textures, sets up lighting & saves .blend",
      "import os",
      "import bpy",
      "from mathutils import Vector",
      "",
      "SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))",
      "GLB_PATH = os.path.join(SCRIPT_DIR, " + JSON.stringify(glbFile) + ")",
      "BLEND_PATH = os.path.join(SCRIPT_DIR, " + JSON.stringify(blendFile) + ")",
      "",
      "bpy.ops.wm.read_factory_settings(use_empty=True)",
      "bpy.ops.import_scene.gltf(filepath=GLB_PATH)",
      "",
      "mesh_objs = [o for o in bpy.context.scene.objects if o.type == 'MESH']",
      "if mesh_objs:",
      "    min_v = Vector((1e9, 1e9, 1e9))",
      "    max_v = Vector((-1e9, -1e9, -1e9))",
      "    for obj in mesh_objs:",
      "        for corner in obj.bound_box:",
      "            wc = obj.matrix_world @ Vector(corner)",
      "            min_v.x = min(min_v.x, wc.x); min_v.y = min(min_v.y, wc.y); min_v.z = min(min_v.z, wc.z)",
      "            max_v.x = max(max_v.x, wc.x); max_v.y = max(max_v.y, wc.y); max_v.z = max(max_v.z, wc.z)",
      "        if obj.data and len(obj.data.polygons) > 0:",
      "            obj.data.polygons.foreach_set('use_smooth', [True] * len(obj.data.polygons))",
      "            obj.data.update()",
      "    center = (min_v + max_v) * 0.5",
      "    size = max_v - min_v",
      "    max_dim = max(size.x, size.y, size.z, 0.001)",
      "    roots = [o for o in bpy.context.scene.objects if o.parent is None]",
      "    offset = Vector((-center.x, -center.y, -min_v.z))",
      "    for r in roots:",
      "        r.location += offset",
      "    model_mid_z = size.z * 0.5",
      "else:",
      "    max_dim = 2.0",
      "    model_mid_z = 0.5",
      "",
      "def add_light(name, ltype, loc, energy, color):",
      "    ldata = bpy.data.lights.new(name=name, type=ltype)",
      "    ldata.energy = energy",
      "    ldata.color = color",
      "    if ltype == 'AREA':",
      "        ldata.size = max_dim * 1.4",
      "    lobj = bpy.data.objects.new(name=name, object_data=ldata)",
      "    bpy.context.collection.objects.link(lobj)",
      "    lobj.location = loc",
      "    direction = Vector((0.0, 0.0, model_mid_z)) - lobj.location",
      "    lobj.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()",
      "    return lobj",
      "",
      "add_light('Studio_Key', 'AREA', (max_dim * 1.8, -max_dim * 1.6, max_dim * 2.0), 120 * (max_dim ** 2), (1.0, 0.96, 0.90))",
      "add_light('Studio_Fill', 'AREA', (-max_dim * 1.8, -max_dim * 1.0, max_dim * 1.1), 50 * (max_dim ** 2), (0.78, 0.87, 1.0))",
      "add_light('Studio_Rim', 'AREA', (0.0, max_dim * 2.0, max_dim * 1.5), 75 * (max_dim ** 2), (1.0, 0.94, 0.82))",
      "",
      "cam_data = bpy.data.cameras.new('Studio_Camera')",
      "cam_data.lens = 50",
      "cam_obj = bpy.data.objects.new('Studio_Camera', cam_data)",
      "bpy.context.collection.objects.link(cam_obj)",
      "cam_obj.location = (max_dim * 1.55, -max_dim * 1.85, model_mid_z + max_dim * 0.55)",
      "cam_dir = Vector((0.0, 0.0, model_mid_z)) - cam_obj.location",
      "cam_obj.rotation_euler = cam_dir.to_track_quat('-Z', 'Y').to_euler()",
      "bpy.context.scene.camera = cam_obj",
      "",
      "try:",
      "    bpy.ops.file.pack_all()",
      "except Exception as ex:",
      "    print('Pack warning:', ex)",
      "",
      "bpy.ops.wm.save_as_mainfile(filepath=BLEND_PATH, compress=True)",
      "print('SUCCESS: Saved native Blender file ->', BLEND_PATH)",
      ""
    ].join("\n");

    const winBat = [
      "@echo off",
      "setlocal enabledelayedexpansion",
      "cd /d \"%~dp0\"",
      "set \"BLENDER_EXE=\"",
      "where blender >nul 2>nul && set \"BLENDER_EXE=blender\"",
      "if not defined BLENDER_EXE (",
      "  for /d %%D in (\"%ProgramFiles%\\Blender Foundation\\Blender*\") do (",
      "    if exist \"%%D\\blender.exe\" set \"BLENDER_EXE=%%D\\blender.exe\"",
      "  )",
      ")",
      "if not defined BLENDER_EXE (",
      "  echo Could not find Blender automatically.",
      "  echo Open Blender manually and import " + glbFile + " via File ^> Import ^> glTF 2.0.",
      "  pause",
      "  exit /b 1",
      ")",
      "echo Using Blender: %BLENDER_EXE%",
      "echo Building native " + blendFile + " with packed PBR textures...",
      "\"%BLENDER_EXE%\" --background --python build_blend.py",
      "if exist \"" + blendFile + "\" (",
      "  echo DONE! Created " + blendFile,
      "  start \"\" \"%BLENDER_EXE%\" \"" + blendFile + "\"",
      ") else (",
      "  echo Conversion failed. Check output above.",
      "  pause",
      ")",
      ""
    ].join("\r\n");

    const unixSh = [
      "#!/usr/bin/env bash",
      "set -e",
      "cd \"$(dirname \"$0\")\"",
      "BLENDER=\"\"",
      "if command -v blender >/dev/null 2>&1; then",
      "  BLENDER=\"blender\"",
      "elif [ -x \"/Applications/Blender.app/Contents/MacOS/Blender\" ]; then",
      "  BLENDER=\"/Applications/Blender.app/Contents/MacOS/Blender\"",
      "fi",
      "if [ -z \"$BLENDER\" ]; then",
      "  echo \"Blender not found. Import " + glbFile + " in Blender via File > Import > glTF 2.0.\"",
      "  exit 1",
      "fi",
      "\"$BLENDER\" --background --python build_blend.py",
      "echo \"Created " + blendFile + " successfully!\"",
      ""
    ].join("\n");

    const readme = [
      "Tripo 3D Studio - Blender (.blend) Ready Kit",
      "============================================",
      "1. " + glbFile + " (Universal unpacked PBR .glb - compatible with Blender 3.x / 4.x / 5.x)",
      "2. build_blend.py (Auto-imports, centers on floor, packs textures, adds 3-point lighting & saves .blend)",
      "3. Convert_to_Blend_Windows.bat / convert_to_blend_mac_linux.sh (1-click native .blend builder)",
      ""
    ].join("\n");

    return createZipBlob([
      { name: glbFile, data: new Uint8Array(universalGlb) },
      { name: "build_blend.py", data: buildPy },
      { name: "Convert_to_Blend_Windows.bat", data: winBat },
      { name: "convert_to_blend_mac_linux.sh", data: unixSh },
      { name: "README.txt", data: readme }
    ]);
  }

  // ---- Wavefront OBJ (Positions + Normals + UVs) ----
  function generateObjEnhanced(parsed, targetSize) {
    const scale = targetSize > 0 ? (targetSize / parsed.bounds.maxDim) : 1.0;
    const cx = parsed.bounds.center[0], minY = parsed.bounds.min[1], cz = parsed.bounds.center[2];

    const parts = [];
    let lines = ["# Exported by Tripo 3D Studio v3.0.1", `# Triangles: ${parsed.stats.triangles}`, ""];
    let vOffset = 1, vtOffset = 1, vnOffset = 1;
    function flush() { if (lines.length >= 16000) { parts.push(lines.join("\n") + "\n"); lines = []; } }

    for (let pi = 0; pi < parsed.primitives.length; pi++) {
      const p = parsed.primitives[pi];
      const vCount = p.positions.length / 3;
      const hasUV = !!(p.uvs && p.uvs.length >= vCount * 2);
      const hasN = !!(p.normals && p.normals.length >= vCount * 3);

      lines.push(`o mesh_${pi}`);
      for (let i = 0; i < vCount; i++) {
        const i3 = i * 3;
        lines.push(`v ${((p.positions[i3] - cx) * scale).toFixed(5)} ${((p.positions[i3 + 1] - minY) * scale).toFixed(5)} ${((p.positions[i3 + 2] - cz) * scale).toFixed(5)}`);
        flush();
      }
      if (hasUV) {
        for (let i = 0; i < vCount; i++) {
          lines.push(`vt ${p.uvs[i * 2].toFixed(5)} ${(1.0 - p.uvs[i * 2 + 1]).toFixed(5)}`);
          flush();
        }
      }
      if (hasN) {
        for (let i = 0; i < vCount; i++) {
          const i3 = i * 3;
          lines.push(`vn ${p.normals[i3].toFixed(5)} ${p.normals[i3 + 1].toFixed(5)} ${p.normals[i3 + 2].toFixed(5)}`);
          flush();
        }
      }
      const idx = p.indices;
      for (let i = 0; i < idx.length; i += 3) {
        const a = idx[i], b = idx[i + 1], c = idx[i + 2];
        if (hasUV && hasN) {
          lines.push(`f ${a + vOffset}/${a + vtOffset}/${a + vnOffset} ${b + vOffset}/${b + vtOffset}/${b + vnOffset} ${c + vOffset}/${c + vtOffset}/${c + vnOffset}`);
        } else if (hasN) {
          lines.push(`f ${a + vOffset}//${a + vnOffset} ${b + vOffset}//${b + vnOffset} ${c + vOffset}//${c + vnOffset}`);
        } else if (hasUV) {
          lines.push(`f ${a + vOffset}/${a + vtOffset} ${b + vOffset}/${b + vtOffset} ${c + vOffset}/${c + vtOffset}`);
        } else {
          lines.push(`f ${a + vOffset} ${b + vOffset} ${c + vOffset}`);
        }
        flush();
      }
      vOffset += vCount;
      if (hasUV) vtOffset += vCount;
      if (hasN) vnOffset += vCount;
    }
    if (lines.length) parts.push(lines.join("\n") + "\n");
    return new Blob(parts, { type: "text/plain;charset=utf-8" });
  }

  // ---- Binary PLY ----
  function generateBinaryPly(parsed) {
    const totalV = parsed.stats.vertices, totalF = parsed.stats.triangles;
    const includeColors = parsed.stats.hasColors;
    const headerLines = [
      "ply", "format binary_little_endian 1.0", "comment Exported by Tripo 3D Studio v3.0.1",
      `element vertex ${totalV}`,
      "property float x", "property float y", "property float z",
      "property float nx", "property float ny", "property float nz"
    ];
    if (includeColors) headerLines.push("property uchar red", "property uchar green", "property uchar blue");
    headerLines.push(`element face ${totalF}`, "property list uchar int vertex_indices", "end_header\n");

    const headerBytes = new TextEncoder().encode(headerLines.join("\n"));
    const vStride = includeColors ? 27 : 24;
    const body = new ArrayBuffer(totalV * vStride + totalF * 13);
    const dv = new DataView(body);

    let off = 0;
    for (let pi = 0; pi < parsed.primitives.length; pi++) {
      const p = parsed.primitives[pi];
      const vc = p.positions.length / 3;
      const bc = p.material.baseColorFactor;
      for (let i = 0; i < vc; i++) {
        const i3 = i * 3;
        dv.setFloat32(off, p.positions[i3], true); off += 4;
        dv.setFloat32(off, p.positions[i3 + 1], true); off += 4;
        dv.setFloat32(off, p.positions[i3 + 2], true); off += 4;
        dv.setFloat32(off, p.normals[i3], true); off += 4;
        dv.setFloat32(off, p.normals[i3 + 1], true); off += 4;
        dv.setFloat32(off, p.normals[i3 + 2], true); off += 4;
        if (includeColors) {
          const r = p.colors ? p.colors[i * 4] : bc[0];
          const g = p.colors ? p.colors[i * 4 + 1] : bc[1];
          const b = p.colors ? p.colors[i * 4 + 2] : bc[2];
          dv.setUint8(off++, Math.max(0, Math.min(255, Math.round(r * 255))));
          dv.setUint8(off++, Math.max(0, Math.min(255, Math.round(g * 255))));
          dv.setUint8(off++, Math.max(0, Math.min(255, Math.round(b * 255))));
        }
      }
    }
    let baseV = 0;
    for (let pi = 0; pi < parsed.primitives.length; pi++) {
      const p = parsed.primitives[pi];
      for (let i = 0; i < p.indices.length; i += 3) {
        dv.setUint8(off++, 3);
        dv.setInt32(off, p.indices[i] + baseV, true); off += 4;
        dv.setInt32(off, p.indices[i + 1] + baseV, true); off += 4;
        dv.setInt32(off, p.indices[i + 2] + baseV, true); off += 4;
      }
      baseV += p.positions.length / 3;
    }
    return new Blob([headerBytes, body], { type: "application/octet-stream" });
  }

  // ---- COLLADA 1.4.1 (.dae) ----
  function generateColladaDae(parsed, name) {
    const safeName = (name || "tripo_model").replace(/[^a-zA-Z0-9_-]/g, "_");
    const totalV = parsed.stats.vertices, totalT = parsed.stats.triangles;
    const posChunks = [], normChunks = [], idxChunks = [];
    let pBuf = [], nBuf = [], iBuf = [], baseV = 0;

    for (let pi = 0; pi < parsed.primitives.length; pi++) {
      const p = parsed.primitives[pi];
      const vc = p.positions.length / 3;
      for (let i = 0; i < vc; i++) {
        const i3 = i * 3;
        pBuf.push(`${p.positions[i3].toFixed(5)} ${p.positions[i3 + 1].toFixed(5)} ${p.positions[i3 + 2].toFixed(5)}`);
        nBuf.push(`${p.normals[i3].toFixed(5)} ${p.normals[i3 + 1].toFixed(5)} ${p.normals[i3 + 2].toFixed(5)}`);
        if (pBuf.length >= 12000) { posChunks.push(pBuf.join(" ") + " "); normChunks.push(nBuf.join(" ") + " "); pBuf = []; nBuf = []; }
      }
      for (let i = 0; i < p.indices.length; i += 3) {
        const a = p.indices[i] + baseV, b = p.indices[i + 1] + baseV, c = p.indices[i + 2] + baseV;
        iBuf.push(`${a} ${a} ${b} ${b} ${c} ${c}`);
        if (iBuf.length >= 12000) { idxChunks.push(iBuf.join(" ") + " "); iBuf = []; }
      }
      baseV += vc;
    }
    if (pBuf.length) posChunks.push(pBuf.join(" "));
    if (nBuf.length) normChunks.push(nBuf.join(" "));
    if (iBuf.length) idxChunks.push(iBuf.join(" "));

    const nowIso = new Date().toISOString();
    return new Blob([
      '<?xml version="1.0" encoding="utf-8"?>\n',
      '<COLLADA xmlns="http://www.collada.org/2005/11/COLLADASchema" version="1.4.1">\n',
      `  <asset><contributor><authoring_tool>Tripo 3D Studio v3.0.1</authoring_tool></contributor><created>${nowIso}</created><modified>${nowIso}</modified><up_axis>Y_UP</up_axis></asset>\n`,
      `  <library_geometries><geometry id="${safeName}_mesh" name="${safeName}"><mesh>\n`,
      `    <source id="${safeName}_pos"><float_array id="${safeName}_pos_arr" count="${totalV * 3}">`, ...posChunks,
      `</float_array><technique_common><accessor source="#${safeName}_pos_arr" count="${totalV}" stride="3"><param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/></accessor></technique_common></source>\n`,
      `    <source id="${safeName}_norm"><float_array id="${safeName}_norm_arr" count="${totalV * 3}">`, ...normChunks,
      `</float_array><technique_common><accessor source="#${safeName}_norm_arr" count="${totalV}" stride="3"><param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/></accessor></technique_common></source>\n`,
      `    <vertices id="${safeName}_verts"><input semantic="POSITION" source="#${safeName}_pos"/></vertices>\n`,
      `    <triangles count="${totalT}"><input semantic="VERTEX" source="#${safeName}_verts" offset="0"/><input semantic="NORMAL" source="#${safeName}_norm" offset="1"/><p>`,
      ...idxChunks, '</p></triangles>\n  </mesh></geometry></library_geometries>\n',
      `  <library_visual_scenes><visual_scene id="Scene" name="Scene"><node id="${safeName}_node" name="${safeName}" type="NODE"><instance_geometry url="#${safeName}_mesh"/></node></visual_scene></library_visual_scenes>\n`,
      '  <scene><instance_visual_scene url="#Scene"/></scene>\n</COLLADA>\n'
    ], { type: "model/vnd.collada+xml" });
  }

  // ---- Pure-JS Binary STL & 3MF Fallbacks (Z-up slicer aligned) ----
  function generateBinaryStlFallback(parsed, targetSize) {
    const scale = (targetSize || 120) / parsed.bounds.maxDim;
    const cx = parsed.bounds.center[0], minY = parsed.bounds.min[1], cz = parsed.bounds.center[2];
    const triCount = parsed.stats.triangles;
    const buf = new ArrayBuffer(84 + triCount * 50);
    const dv = new DataView(buf);
    new Uint8Array(buf, 0, 32).set(new TextEncoder().encode("Binary STL - Tripo 3D Studio v3 "));
    dv.setUint32(80, triCount, true);

    let off = 84;
    for (let pi = 0; pi < parsed.primitives.length; pi++) {
      const p = parsed.primitives[pi];
      const pos = p.positions, idx = p.indices;
      for (let i = 0; i < idx.length; i += 3) {
        const a = idx[i] * 3, b = idx[i + 1] * 3, c = idx[i + 2] * 3;
        const ax = (pos[a] - cx) * scale, ay = -(pos[a + 2] - cz) * scale, az = (pos[a + 1] - minY) * scale;
        const bx = (pos[b] - cx) * scale, by = -(pos[b + 2] - cz) * scale, bz = (pos[b + 1] - minY) * scale;
        const cx2 = (pos[c] - cx) * scale, cy2 = -(pos[c + 2] - cz) * scale, cz2 = (pos[c + 1] - minY) * scale;
        const ux = bx - ax, uy = by - ay, uz = bz - az;
        const vx = cx2 - ax, vy = cy2 - ay, vz = cz2 - az;
        let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        const l = Math.hypot(nx, ny, nz) || 1;
        dv.setFloat32(off, nx / l, true); off += 4;
        dv.setFloat32(off, ny / l, true); off += 4;
        dv.setFloat32(off, nz / l, true); off += 4;
        dv.setFloat32(off, ax, true); off += 4; dv.setFloat32(off, ay, true); off += 4; dv.setFloat32(off, az, true); off += 4;
        dv.setFloat32(off, bx, true); off += 4; dv.setFloat32(off, by, true); off += 4; dv.setFloat32(off, bz, true); off += 4;
        dv.setFloat32(off, cx2, true); off += 4; dv.setFloat32(off, cy2, true); off += 4; dv.setFloat32(off, cz2, true); off += 4;
        dv.setUint16(off, 0, true); off += 2;
      }
    }
    return new Blob([buf], { type: "model/stl" });
  }

  function generate3mfFallback(parsed, title, targetSize) {
    const scale = (targetSize || 120) / parsed.bounds.maxDim;
    const cx = parsed.bounds.center[0], minY = parsed.bounds.min[1], cz = parsed.bounds.center[2];
    const vLines = [], tLines = [];
    let baseV = 0;
    for (let pi = 0; pi < parsed.primitives.length; pi++) {
      const p = parsed.primitives[pi];
      const pos = p.positions, vc = pos.length / 3;
      for (let i = 0; i < vc; i++) {
        const i3 = i * 3;
        vLines.push(`<vertex x="${((pos[i3] - cx) * scale).toFixed(4)}" y="${(-(pos[i3 + 2] - cz) * scale).toFixed(4)}" z="${((pos[i3 + 1] - minY) * scale).toFixed(4)}"/>`);
      }
      for (let i = 0; i < p.indices.length; i += 3) {
        tLines.push(`<triangle v1="${p.indices[i] + baseV}" v2="${p.indices[i + 1] + baseV}" v3="${p.indices[i + 2] + baseV}"/>`);
      }
      baseV += vc;
    }
    const safeTitle = String(title || "tripo_model").replace(/[<>&"']/g, "");
    return createZipBlob([
      {
        name: "[Content_Types].xml",
        data: '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>'
      },
      {
        name: "_rels/.rels",
        data: '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>'
      },
      {
        name: "3D/3dmodel.model",
        data: `<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><metadata name="Title">${safeTitle}</metadata><resources><object id="1" type="model"><mesh><vertices>\n${vLines.join("\n")}\n</vertices><triangles>\n${tLines.join("\n")}\n</triangles></mesh></object></resources><build><item objectid="1"/></build></model>`
      }
    ]);
  }


  // ---- Pure-JS Voxel-Grid Vertex Clustering Decimator (for Lightweight STL Low) ----
  function decimateParsedForLowStl(parsed, gridRes) {
    if (!parsed || !parsed.stats || parsed.stats.triangles <= 4000) return parsed;
    const res = gridRes || 68;
    const minX = parsed.bounds.min[0], minY = parsed.bounds.min[1], minZ = parsed.bounds.min[2];
    const maxDim = Math.max(parsed.bounds.maxDim, 1e-6);
    const invCell = res / maxDim;
    const cellMap = new Map();
    const sumX = [], sumY = [], sumZ = [], cnt = [];
    const newTris = [];

    for (let pi = 0; pi < parsed.primitives.length; pi++) {
      const p = parsed.primitives[pi];
      const pos = p.positions, idx = p.indices;
      const vc = pos.length / 3;
      const remap = new Uint32Array(vc);
      for (let i = 0; i < vc; i++) {
        const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
        const gx = Math.floor((x - minX) * invCell);
        const gy = Math.floor((y - minY) * invCell);
        const gz = Math.floor((z - minZ) * invCell);
        const key = gx + "," + gy + "," + gz;
        let cid = cellMap.get(key);
        if (cid === undefined) {
          cid = sumX.length;
          cellMap.set(key, cid);
          sumX.push(x); sumY.push(y); sumZ.push(z); cnt.push(1);
        } else {
          sumX[cid] += x; sumY[cid] += y; sumZ[cid] += z; cnt[cid] += 1;
        }
        remap[i] = cid;
      }
      for (let i = 0; i < idx.length; i += 3) {
        const a = remap[idx[i]], b = remap[idx[i + 1]], c = remap[idx[i + 2]];
        if (a !== b && b !== c && a !== c) newTris.push(a, b, c);
      }
    }
    if (newTris.length < 12) return parsed;
    const outPos = new Float32Array(sumX.length * 3);
    for (let i = 0; i < sumX.length; i++) {
      const inv = 1.0 / cnt[i];
      outPos[i * 3] = sumX[i] * inv;
      outPos[i * 3 + 1] = sumY[i] * inv;
      outPos[i * 3 + 2] = sumZ[i] * inv;
    }
    return {
      primitives: [{ positions: outPos, indices: new Uint32Array(newTris) }],
      bounds: parsed.bounds,
      stats: { triangles: newTris.length / 3 }
    };
  }

  // ---- Unified Export Pipeline ----
  async function exportModel(arrayBuffer, options) {
    const format = (options && options.format) || DEFAULT_FORMAT;
    const targetSize = Math.max(5, Math.min(2000, Number(options && options.targetSize) || 120));
    const { base, full } = sanitizeFilename(options && options.filename, format);

    if (format === "glb") {
      let outBuf = arrayBuffer;
      try { outBuf = await unpackMeshoptGlb(arrayBuffer); } catch (e) {}
      const blob = new Blob([outBuf], { type: "model/gltf-binary" });
      return { blob, filename: full, size: blob.size, format };
    }

    if (format === "blender") {
      const blob = await buildBlenderKitZip(arrayBuffer, base);
      return { blob, filename: full, size: blob.size, format };
    }

    const parsed = (options && options.parsed) || (await parseGlbDetailed(arrayBuffer));

    if (format === "3mf") {
      let blob = null;
      if (root.TripoConverter && root.TripoConverter.parseGlb && root.TripoConverter.generate3mf) {
        try {
          const mesh = await root.TripoConverter.parseGlb(arrayBuffer);
          blob = await root.TripoConverter.generate3mf(mesh, { title: base, targetSize });
        } catch (e) {}
      }
      if (!blob) blob = generate3mfFallback(parsed, base, targetSize);
      return { blob, filename: full, size: blob.size, format };
    }

    if (format === "stl_high" || format === "stl_low") {
      const quality = format === "stl_low" ? "low" : "high";
      let blob = null;
      if (root.TripoConverter && root.TripoConverter.parseGlb && root.TripoConverter.generateBinaryStl) {
        try {
          const mesh = await root.TripoConverter.parseGlb(arrayBuffer);
          blob = root.TripoConverter.generateBinaryStl(mesh, { quality, targetSize });
        } catch (e) {}
      }
      if (!blob) {
        const meshForStl = quality === "low" ? decimateParsedForLowStl(parsed, 68) : parsed;
        blob = generateBinaryStlFallback(meshForStl, targetSize);
      }
      return { blob, filename: full, size: blob.size, format };
    }

    if (format === "obj") {
      const blob = generateObjEnhanced(parsed, targetSize);
      return { blob, filename: full, size: blob.size, format };
    }

    if (format === "ply") {
      const blob = generateBinaryPly(parsed);
      return { blob, filename: full, size: blob.size, format };
    }

    if (format === "dae") {
      const blob = generateColladaDae(parsed, base);
      return { blob, filename: full, size: blob.size, format };
    }

    throw new Error("Unsupported export format: " + format);
  }

  root.TripoGlbTools = {
    DEFAULT_FORMAT,
    FORMATS,
    getFormatMeta,
    sanitizeFilename,
    formatBytes,
    formatCount,
    unpackMeshoptGlb,
    parseGlbDetailed,
    createZipBlob,
    buildBlenderKitZip,
    exportModel
  };
})(typeof window !== "undefined" ? window : globalThis);
