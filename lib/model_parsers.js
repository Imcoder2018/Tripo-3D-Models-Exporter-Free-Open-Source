// Tripo 3D Studio - Free & Open-Source 3D Model Viewer & Exporter
// Author: Muhammad Waqar Sikandar (https://github.com/Imcoder2018)
// License: MIT - 100% local in-browser processing, zero backend servers or telemetry.

// Tripo 3D Studio v3.2 - Universal Multi-Format 3D Parser & GLB 2.0 Serializer
// Supports: GLB (incl. Meshopt), GLTF, FBX (Binary 7.1-7.7 + ASCII), OBJ, STL, PLY, 3MF, DAE
(function (root) {
  const tools = root.TripoGlbTools;
  if (!tools) return;

  const SUPPORTED_EXTS = ["glb", "gltf", "fbx", "obj", "stl", "ply", "3mf", "dae"];

  function getExtFromName(nameOrUrl) {
    if (!nameOrUrl) return "";
    const clean = String(nameOrUrl).split(/[?#]/)[0].toLowerCase();
    const m = clean.match(/\.([a-z0-9]+)$/);
    return m ? m[1] : "";
  }

  async function inflateBytes(u8, format) {
    const stream = new Blob([u8]).stream().pipeThrough(new DecompressionStream(format));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  function computeSmoothNormals(positions, indices) {
    const normals = new Float32Array(positions.length);
    for (let i = 0; i < indices.length; i += 3) {
      const i0 = indices[i] * 3, i1 = indices[i + 1] * 3, i2 = indices[i + 2] * 3;
      const ax = positions[i0], ay = positions[i0 + 1], az = positions[i0 + 2];
      const bx = positions[i1] - ax, by = positions[i1 + 1] - ay, bz = positions[i1 + 2] - az;
      const cx = positions[i2] - ax, cy = positions[i2 + 1] - ay, cz = positions[i2 + 2] - az;
      const nx = by * cz - bz * cy, ny = bz * cx - bx * cz, nz = bx * cy - by * cx;
      normals[i0] += nx; normals[i0 + 1] += ny; normals[i0 + 2] += nz;
      normals[i1] += nx; normals[i1 + 1] += ny; normals[i1 + 2] += nz;
      normals[i2] += nx; normals[i2 + 1] += ny; normals[i2 + 2] += nz;
    }
    for (let i = 0; i < normals.length; i += 3) {
      const l = Math.hypot(normals[i], normals[i + 1], normals[i + 2]);
      if (l > 1e-8) { normals[i] /= l; normals[i + 1] /= l; normals[i + 2] /= l; }
      else { normals[i] = 0; normals[i + 1] = 1; normals[i + 2] = 0; }
    }
    return normals;
  }

  function finalizeParsedModel(primitives, byteLength, sourceFormat, imageBlobs = []) {
    if (!primitives || !primitives.length) {
      throw new Error(`No 3D triangle geometry found in this ${sourceFormat.toUpperCase()} file.`);
    }
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    let vertices = 0, triangles = 0;
    let hasTextures = false, hasNormals = false, hasUVs = false, hasColors = false;

    for (const p of primitives) {
      const pos = p.positions;
      const vc = pos.length / 3;
      vertices += vc;
      triangles += Math.floor(p.indices.length / 3);
      if (!p.normals || p.normals.length !== pos.length) {
        p.normals = computeSmoothNormals(pos, p.indices);
      } else {
        hasNormals = true;
      }
      if (p.uvs && p.uvs.length >= vc * 2) hasUVs = true;
      if (p.colors && p.colors.length >= vc * 4) hasColors = true;
      if (!p.material) {
        p.material = {
          baseColorFactor: [0.85, 0.85, 0.88, 1],
          metallicFactor: 0.08,
          roughnessFactor: 0.62,
          doubleSided: true,
          textureBlob: null,
          textureIndex: -1
        };
      }
      if (p.material.textureBlob) hasTextures = true;
      for (let i = 0; i < pos.length; i += 3) {
        const x = pos[i], y = pos[i + 1], z = pos[i + 2];
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
        if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
      }
    }

    const sx = Math.max(maxX - minX, 1e-6);
    const sy = Math.max(maxY - minY, 1e-6);
    const sz = Math.max(maxZ - minZ, 1e-6);

    return {
      primitives,
      imageBlobs,
      bounds: {
        min: [minX, minY, minZ],
        max: [maxX, maxY, maxZ],
        center: [(minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5],
        size: [sx, sy, sz],
        maxDim: Math.max(sx, sy, sz)
      },
      stats: {
        vertices,
        triangles,
        primitives: primitives.length,
        meshes: primitives.length,
        hasTextures,
        hasNormals,
        hasUVs,
        hasColors,
        byteLength,
        sourceFormat: sourceFormat.toUpperCase()
      }
    };
  }

  // ---- Magic-Byte & Content Format Detection ----
  function detectModelFormat(arrayBuffer, nameOrUrl) {
    if (!arrayBuffer || arrayBuffer.byteLength < 4) return getExtFromName(nameOrUrl) || "unknown";
    const dv = new DataView(arrayBuffer);
    const bytes = new Uint8Array(arrayBuffer);
    const magic = dv.getUint32(0, true);

    if (magic === 0x46546C67) return "glb"; // "glTF"
    if (arrayBuffer.byteLength >= 21) {
      const head18 = new TextDecoder("ascii").decode(bytes.subarray(0, 18));
      if (head18 === "Kaydara FBX Binary") return "fbx";
    }
    if (magic === 0x04034B50) return "3mf"; // ZIP ("PK\x03\x04")

    const sampleLen = Math.min(arrayBuffer.byteLength, 1024);
    const headTxt = new TextDecoder("utf-8", { fatal: false }).decode(bytes.subarray(0, sampleLen));
    const trimmed = headTxt.trimStart();

    if (/^ply[\r\n]/i.test(trimmed)) return "ply";
    if (trimmed.startsWith("{") && /"asset"|"meshes"|"nodes"/.test(headTxt)) return "gltf";
    if (/<COLLADA\b/i.test(headTxt)) return "dae";
    if (/;\s*FBX\b|FBXHeaderExtension:/i.test(headTxt)) return "fbx_ascii";
    if (/^solid\b/i.test(trimmed) && /facet\s+normal/i.test(headTxt)) return "stl_ascii";

    const ext = getExtFromName(nameOrUrl);
    if (ext === "stl") return "stl";
    if (ext === "obj") return "obj";
    if (ext === "ply") return "ply";
    if (ext === "dae") return "dae";
    if (ext === "gltf") return "gltf";
    if (ext === "fbx") return "fbx";
    if (ext === "3mf") return "3mf";

    // Binary STL size check: 84 + triCount * 50 === byteLength
    if (arrayBuffer.byteLength >= 84) {
      const triCount = dv.getUint32(80, true);
      if (triCount > 0 && 84 + triCount * 50 === arrayBuffer.byteLength) return "stl";
    }
    if (/(^|\n)v\s+[-+\d.]+\s+[-+\d.]+\s+[-+\d.]+/.test(headTxt)) return "obj";
    return ext || "unknown";
  }

  // ---- Pure-JS ZIP Reader (Central Directory / EOCD, supports STORE & DEFLATE) ----
  async function readZipEntries(arrayBuffer) {
    const dv = new DataView(arrayBuffer);
    const bytes = new Uint8Array(arrayBuffer);
    let eocdOff = -1;
    const minOff = Math.max(0, bytes.byteLength - 65557);
    for (let i = bytes.byteLength - 22; i >= minOff; i--) {
      if (dv.getUint32(i, true) === 0x06054B50) { eocdOff = i; break; }
    }
    if (eocdOff < 0) throw new Error("Invalid ZIP/3MF container (EOCD not found).");

    const entryCount = dv.getUint16(eocdOff + 10, true);
    let cdOff = dv.getUint32(eocdOff + 16, true);
    const dec = new TextDecoder("utf-8");
    const out = [];

    for (let i = 0; i < entryCount; i++) {
      if (cdOff + 46 > bytes.byteLength || dv.getUint32(cdOff, true) !== 0x02014B50) break;
      const method = dv.getUint16(cdOff + 10, true);
      const compSize = dv.getUint32(cdOff + 20, true);
      const nameLen = dv.getUint16(cdOff + 28, true);
      const extraLen = dv.getUint16(cdOff + 30, true);
      const cmtLen = dv.getUint16(cdOff + 32, true);
      const localOff = dv.getUint32(cdOff + 42, true);
      const name = dec.decode(bytes.subarray(cdOff + 46, cdOff + 46 + nameLen));
      cdOff += 46 + nameLen + extraLen + cmtLen;

      if (localOff + 30 > bytes.byteLength) continue;
      const lNameLen = dv.getUint16(localOff + 26, true);
      const lExtraLen = dv.getUint16(localOff + 28, true);
      const dataStart = localOff + 30 + lNameLen + lExtraLen;
      if (dataStart + compSize > bytes.byteLength) continue;
      const raw = bytes.subarray(dataStart, dataStart + compSize);

      out.push({
        name,
        method,
        async getBytes() {
          if (method === 0) return raw;
          if (method === 8) return await inflateBytes(raw, "deflate-raw");
          throw new Error("Unsupported ZIP compression method: " + method);
        }
      });
    }
    return out;
  }

  // ---- 1. Binary & ASCII FBX Parser ----
  function readU64(dv, off) {
    return dv.getUint32(off + 4, true) * 4294967296 + dv.getUint32(off, true);
  }

  async function resolveFbxArray(prop) {
    if (!prop) return null;
    if (prop instanceof Float64Array || prop instanceof Float32Array || prop instanceof Int32Array || Array.isArray(prop)) return prop;
    if (!prop.__fbxArr) return null;
    let raw = prop.bytes;
    if (prop.encoding === 1) raw = await inflateBytes(raw, "deflate");
    const ab = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
    switch (prop.typeCode) {
      case "d": return new Float64Array(ab, 0, Math.min(prop.length, Math.floor(ab.byteLength / 8)));
      case "f": return new Float32Array(ab, 0, Math.min(prop.length, Math.floor(ab.byteLength / 4)));
      case "i": return new Int32Array(ab, 0, Math.min(prop.length, Math.floor(ab.byteLength / 4)));
      case "b": return new Uint8Array(ab, 0, Math.min(prop.length, ab.byteLength));
      default: return new Uint8Array(ab);
    }
  }

  function eulerXYZMatrix(tx, ty, tz, rxDeg, ryDeg, rzDeg, sx, sy, sz) {
    const rx = rxDeg * Math.PI / 180, ry = ryDeg * Math.PI / 180, rz = rzDeg * Math.PI / 180;
    const cx = Math.cos(rx), snx = Math.sin(rx);
    const cy = Math.cos(ry), sny = Math.sin(ry);
    const cz = Math.cos(rz), snz = Math.sin(rz);
    // R = Rz * Ry * Rx
    const m00 = (cy * cz) * sx;
    const m01 = (snx * sny * cz - cx * snz) * sy;
    const m02 = (cx * sny * cz + snx * snz) * sz;
    const m10 = (cy * snz) * sx;
    const m11 = (snx * sny * snz + cx * cz) * sy;
    const m12 = (cx * sny * snz - snx * cz) * sz;
    const m20 = (-sny) * sx;
    const m21 = (snx * cy) * sy;
    const m22 = (cx * cy) * sz;
    return [m00, m01, m02, tx, m10, m11, m12, ty, m20, m21, m22, tz];
  }

  function applyRowMat(m, x, y, z) {
    return [
      m[0] * x + m[1] * y + m[2] * z + m[3],
      m[4] * x + m[5] * y + m[6] * z + m[7],
      m[8] * x + m[9] * y + m[10] * z + m[11]
    ];
  }

  function detectImageMime(u8) {
    if (!u8 || u8.length < 4) return "image/png";
    if (u8[0] === 0x89 && u8[1] === 0x50) return "image/png";
    if (u8[0] === 0xFF && u8[1] === 0xD8) return "image/jpeg";
    if (u8[0] === 0x52 && u8[1] === 0x49 && u8[2] === 0x46 && u8[3] === 0x46) return "image/webp";
    return "image/png";
  }

  async function parseBinaryFbx(arrayBuffer) {
    const dv = new DataView(arrayBuffer);
    const bytes = new Uint8Array(arrayBuffer);
    const dec = new TextDecoder("utf-8");
    const version = dv.getUint32(23, true);
    const is64 = version >= 7500;
    const nullSize = is64 ? 25 : 13;

    let pos = 27;

    function readProp() {
      const code = String.fromCharCode(bytes[pos++]);
      switch (code) {
        case "Y": { const v = dv.getInt16(pos, true); pos += 2; return v; }
        case "C": return bytes[pos++] !== 0;
        case "I": { const v = dv.getInt32(pos, true); pos += 4; return v; }
        case "F": { const v = dv.getFloat32(pos, true); pos += 4; return v; }
        case "D": { const v = dv.getFloat64(pos, true); pos += 8; return v; }
        case "L": {
          const lo = dv.getUint32(pos, true), hi = dv.getInt32(pos + 4, true);
          pos += 8;
          return `${hi}:${lo}`;
        }
        case "S": {
          const len = dv.getUint32(pos, true); pos += 4;
          const s = dec.decode(bytes.subarray(pos, pos + len)); pos += len;
          return s;
        }
        case "R": {
          const len = dv.getUint32(pos, true); pos += 4;
          const raw = bytes.subarray(pos, pos + len); pos += len;
          return raw;
        }
        case "f": case "d": case "l": case "i": case "b": {
          const length = dv.getUint32(pos, true);
          const encoding = dv.getUint32(pos + 4, true);
          const compLen = dv.getUint32(pos + 8, true);
          pos += 12;
          const slice = bytes.subarray(pos, pos + compLen);
          pos += compLen;
          return { __fbxArr: true, typeCode: code, length, encoding, bytes: slice };
        }
        default:
          throw new Error("Unknown FBX property type: " + code);
      }
    }

    function readNode() {
      if (pos + nullSize > bytes.byteLength) return null;
      const endOffset = is64 ? readU64(dv, pos) : dv.getUint32(pos, true);
      pos += is64 ? 8 : 4;
      const numProps = is64 ? readU64(dv, pos) : dv.getUint32(pos, true);
      pos += is64 ? 8 : 4;
      const propListLen = is64 ? readU64(dv, pos) : dv.getUint32(pos, true);
      pos += is64 ? 8 : 4;
      const nameLen = bytes[pos++];
      if (endOffset === 0 && numProps === 0 && propListLen === 0 && nameLen === 0) return null;

      const name = dec.decode(bytes.subarray(pos, pos + nameLen));
      pos += nameLen;

      const propEnd = pos + propListLen;
      const props = [];
      for (let i = 0; i < numProps && pos < propEnd; i++) props.push(readProp());
      pos = propEnd;

      const children = [];
      if (pos < endOffset) {
        while (pos < endOffset - nullSize) {
          const child = readNode();
          if (!child) break;
          children.push(child);
        }
        pos = endOffset;
      }
      return { name, props, children };
    }

    const topNodes = [];
    while (pos < bytes.byteLength - nullSize) {
      const n = readNode();
      if (!n) break;
      topNodes.push(n);
    }

    const findChild = (node, name) => node && node.children ? node.children.find(c => c.name === name) : null;
    const findChildren = (node, name) => node && node.children ? node.children.filter(c => c.name === name) : [];

    // Check GlobalSettings UpAxis (2 = Z-up)
    let upAxis = 1;
    const globalSettings = topNodes.find(n => n.name === "GlobalSettings");
    const gsProps = findChild(globalSettings, "Properties70");
    if (gsProps) {
      for (const p of findChildren(gsProps, "P")) {
        if (p.props[0] === "UpAxis" && typeof p.props[4] === "number") upAxis = p.props[4];
      }
    }

    const objectsNode = topNodes.find(n => n.name === "Objects");
    const connsNode = topNodes.find(n => n.name === "Connections");

    // Build connection graph: child -> parents & parent -> children
    const childToParents = new Map();
    const parentToChildren = new Map();
    if (connsNode) {
      for (const c of findChildren(connsNode, "C")) {
        const childId = String(c.props[1]);
        const parentId = String(c.props[2]);
        if (!childToParents.has(childId)) childToParents.set(childId, []);
        childToParents.get(childId).push(parentId);
        if (!parentToChildren.has(parentId)) parentToChildren.set(parentId, []);
        parentToChildren.get(parentId).push(childId);
      }
    }

    // Collect Model transforms, Materials, Textures, Videos
    const modelTransforms = new Map();
    const videoBlobs = new Map();
    const textureToVideo = new Map();
    const materialColor = new Map();
    const imageBlobs = [];
    const blobToIdx = new Map();

    for (const m of findChildren(objectsNode, "Model")) {
      const id = String(m.props[0]);
      let tx = 0, ty = 0, tz = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1;
      const p70 = findChild(m, "Properties70");
      if (p70) {
        for (const p of findChildren(p70, "P")) {
          const k = p.props[0];
          if (k === "Lcl Translation") { tx = p.props[4] || 0; ty = p.props[5] || 0; tz = p.props[6] || 0; }
          else if (k === "Lcl Rotation") { rx = p.props[4] || 0; ry = p.props[5] || 0; rz = p.props[6] || 0; }
          else if (k === "Lcl Scaling") { sx = p.props[4] ?? 1; sy = p.props[5] ?? 1; sz = p.props[6] ?? 1; }
        }
      }
      modelTransforms.set(id, eulerXYZMatrix(tx, ty, tz, rx, ry, rz, sx, sy, sz));
    }

    for (const v of findChildren(objectsNode, "Video")) {
      const id = String(v.props[0]);
      const content = findChild(v, "Content");
      if (content && content.props[0] instanceof Uint8Array && content.props[0].byteLength > 32) {
        const u8 = content.props[0];
        const blob = new Blob([u8], { type: detectImageMime(u8) });
        const idx = imageBlobs.length;
        imageBlobs.push(blob);
        blobToIdx.set(blob, idx);
        videoBlobs.set(id, blob);
      }
    }

    for (const t of findChildren(objectsNode, "Texture")) {
      const tid = String(t.props[0]);
      for (const cid of (parentToChildren.get(tid) || [])) {
        if (videoBlobs.has(cid)) { textureToVideo.set(tid, videoBlobs.get(cid)); break; }
      }
    }

    for (const mat of findChildren(objectsNode, "Material")) {
      const mid = String(mat.props[0]);
      let col = [0.85, 0.85, 0.88, 1];
      const p70 = findChild(mat, "Properties70");
      if (p70) {
        for (const p of findChildren(p70, "P")) {
          if (p.props[0] === "DiffuseColor" || p.props[0] === "Diffuse") {
            col = [p.props[4] ?? 0.85, p.props[5] ?? 0.85, p.props[6] ?? 0.88, 1];
          }
        }
      }
      let texBlob = null;
      for (const cid of (parentToChildren.get(mid) || [])) {
        if (textureToVideo.has(cid)) { texBlob = textureToVideo.get(cid); break; }
      }
      materialColor.set(mid, { col, texBlob });
    }

    const primitives = [];
    const geometries = findChildren(objectsNode, "Geometry");

    for (const g of geometries) {
      const gid = String(g.props[0]);
      const vNode = findChild(g, "Vertices");
      const iNode = findChild(g, "PolygonVertexIndex");
      if (!vNode || !iNode) continue;

      const rawVerts = await resolveFbxArray(vNode.props[0]);
      const rawPolyIdx = await resolveFbxArray(iNode.props[0]);
      if (!rawVerts || !rawPolyIdx || rawVerts.length < 9) continue;

      // Optional Normals & UVs
      let normData = null, normIdx = null, normMap = "", normRef = "";
      const leNorm = findChild(g, "LayerElementNormal");
      if (leNorm) {
        normMap = (findChild(leNorm, "MappingInformationType")?.props[0] || "").trim();
        normRef = (findChild(leNorm, "ReferenceInformationType")?.props[0] || "").trim();
        normData = await resolveFbxArray(findChild(leNorm, "Normals")?.props[0]);
        normIdx = await resolveFbxArray(findChild(leNorm, "NormalsIndex")?.props[0]);
      }

      let uvData = null, uvIdx = null, uvMap = "", uvRef = "";
      const leUV = findChild(g, "LayerElementUV");
      if (leUV) {
        uvMap = (findChild(leUV, "MappingInformationType")?.props[0] || "").trim();
        uvRef = (findChild(leUV, "ReferenceInformationType")?.props[0] || "").trim();
        uvData = await resolveFbxArray(findChild(leUV, "UV")?.props[0]);
        uvIdx = await resolveFbxArray(findChild(leUV, "UVIndex")?.props[0]);
      }

      // Find parent Model transform & Material
      const parentModels = (childToParents.get(gid) || []).filter(pid => modelTransforms.has(pid));
      const matRow = parentModels.length ? modelTransforms.get(parentModels[0]) : null;

      let matInfo = { col: [0.85, 0.85, 0.88, 1], texBlob: null };
      if (parentModels.length) {
        for (const cid of (parentToChildren.get(parentModels[0]) || [])) {
          if (materialColor.has(cid)) { matInfo = materialColor.get(cid); break; }
        }
      }
      if (!matInfo.texBlob && imageBlobs.length === 1 && geometries.length === 1) {
        matInfo.texBlob = imageBlobs[0];
      }

      // Triangulate polygons (Triangles, Quads, N-gons)
      const triVerts = [];
      const triPvIdx = [];
      const triPolyIdx = [];
      let polyV = [], polyPv = [], polyIndex = 0;

      for (let i = 0; i < rawPolyIdx.length; i++) {
        const raw = rawPolyIdx[i];
        const isEnd = raw < 0;
        const vi = isEnd ? (~raw) : raw;
        polyV.push(vi);
        polyPv.push(i);
        if (isEnd) {
          if (polyV.length >= 3) {
            for (let k = 1; k < polyV.length - 1; k++) {
              triVerts.push(polyV[0], polyV[k], polyV[k + 1]);
              triPvIdx.push(polyPv[0], polyPv[k], polyPv[k + 1]);
              triPolyIdx.push(polyIndex, polyIndex, polyIndex);
            }
          }
          polyV = [];
          polyPv = [];
          polyIndex++;
        }
      }

      const cornerCount = triVerts.length;
      if (cornerCount < 3) continue;

      const positions = new Float32Array(cornerCount * 3);
      const normals = normData ? new Float32Array(cornerCount * 3) : null;
      const uvs = uvData ? new Float32Array(cornerCount * 2) : null;
      const indices = new Uint32Array(cornerCount);

      function lookupIdx(mapType, refType, idxArr, vIdx, pvIdx, pIdx) {
        let mi = 0;
        if (mapType === "ByPolygonVertex") mi = pvIdx;
        else if (mapType === "ByVertice" || mapType === "ByVertex") mi = vIdx;
        else if (mapType === "ByPolygon") mi = pIdx;
        else mi = 0;
        if ((refType === "IndexToDirect" || refType === "Index") && idxArr) {
          const r = idxArr[mi];
          return (r == null || r < 0) ? 0 : r;
        }
        return mi;
      }

      for (let c = 0; c < cornerCount; c++) {
        indices[c] = c;
        const vi = triVerts[c];
        let x = rawVerts[vi * 3] || 0;
        let y = rawVerts[vi * 3 + 1] || 0;
        let z = rawVerts[vi * 3 + 2] || 0;
        if (matRow) {
          const t = applyRowMat(matRow, x, y, z);
          x = t[0]; y = t[1]; z = t[2];
        }
        if (upAxis === 2) { const tmp = y; y = z; z = -tmp; }
        positions[c * 3] = x; positions[c * 3 + 1] = y; positions[c * 3 + 2] = z;

        if (normals) {
          const ni = lookupIdx(normMap, normRef, normIdx, vi, triPvIdx[c], triPolyIdx[c]) * 3;
          let nx = normData[ni] || 0, ny = normData[ni + 1] || 1, nz = normData[ni + 2] || 0;
          if (upAxis === 2) { const tmp = ny; ny = nz; nz = -tmp; }
          const l = Math.hypot(nx, ny, nz) || 1;
          normals[c * 3] = nx / l; normals[c * 3 + 1] = ny / l; normals[c * 3 + 2] = nz / l;
        }

        if (uvs) {
          const ui = lookupIdx(uvMap, uvRef, uvIdx, vi, triPvIdx[c], triPolyIdx[c]) * 2;
          uvs[c * 2] = uvData[ui] || 0;
          uvs[c * 2 + 1] = 1.0 - (uvData[ui + 1] || 0); // FBX bottom-left -> glTF top-left
        }
      }

      primitives.push({
        positions,
        normals,
        uvs,
        colors: null,
        indices,
        material: {
          baseColorFactor: matInfo.col,
          metallicFactor: 0.08,
          roughnessFactor: 0.60,
          doubleSided: true,
          textureBlob: matInfo.texBlob,
          textureIndex: matInfo.texBlob ? (blobToIdx.get(matInfo.texBlob) ?? -1) : -1
        }
      });
    }

    return finalizeParsedModel(primitives, arrayBuffer.byteLength, "fbx", imageBlobs);
  }

  function parseAsciiFbx(arrayBuffer) {
    const text = new TextDecoder("utf-8").decode(arrayBuffer);
    const vMatch = text.match(/Vertices:\s*\*\d+\s*\{\s*a:\s*([^}]+)\}/);
    const iMatch = text.match(/PolygonVertexIndex:\s*\*\d+\s*\{\s*a:\s*([^}]+)\}/);
    if (!vMatch || !iMatch) throw new Error("Could not extract geometry from ASCII FBX.");
    const rawV = vMatch[1].trim().split(/[\s,]+/).map(Number);
    const rawI = iMatch[1].trim().split(/[\s,]+/).map(Number);
    const indicesList = [];
    let poly = [];
    for (let i = 0; i < rawI.length; i++) {
      const r = rawI[i];
      poly.push(r < 0 ? (~r) : r);
      if (r < 0) {
        for (let k = 1; k < poly.length - 1; k++) indicesList.push(poly[0], poly[k], poly[k + 1]);
        poly = [];
      }
    }
    return finalizeParsedModel([{
      positions: new Float32Array(rawV),
      normals: null, uvs: null, colors: null,
      indices: new Uint32Array(indicesList)
    }], arrayBuffer.byteLength, "fbx");
  }

  // ---- 2. Wavefront OBJ Parser (with Quads/N-gons, Normals, UVs & optional sibling textures) ----
  async function parseObj(arrayBuffer, siblingMap) {
    const text = new TextDecoder("utf-8").decode(arrayBuffer);
    const rawV = [], rawVT = [], rawVN = [];
    const outPos = [], outUV = [], outNorm = [];
    let hasUV = false, hasN = false;
    let mtlName = null;

    const lines = text.split(/\r?\n/);
    for (let li = 0; li < lines.length; li++) {
      const line = lines[li].trim();
      if (!line || line[0] === "#") continue;
      if (line.startsWith("mtllib ")) { mtlName = line.substring(7).trim(); continue; }
      const parts = line.split(/\s+/);
      const tag = parts[0];
      if (tag === "v" && parts.length >= 4) {
        rawV.push(parseFloat(parts[1]), parseFloat(parts[2]), parseFloat(parts[3]));
      } else if (tag === "vt" && parts.length >= 3) {
        rawVT.push(parseFloat(parts[1]), 1.0 - parseFloat(parts[2]));
      } else if (tag === "vn" && parts.length >= 4) {
        rawVN.push(parseFloat(parts[1]), parseFloat(parts[2]), parseFloat(parts[3]));
      } else if (tag === "f" && parts.length >= 4) {
        const vCount = rawV.length / 3, vtCount = rawVT.length / 2, vnCount = rawVN.length / 3;
        const corners = [];
        for (let k = 1; k < parts.length; k++) {
          const segs = parts[k].split("/");
          let vi = parseInt(segs[0], 10);
          let ti = segs[1] ? parseInt(segs[1], 10) : 0;
          let ni = segs[2] ? parseInt(segs[2], 10) : 0;
          vi = vi < 0 ? vCount + vi : vi - 1;
          ti = ti < 0 ? vtCount + ti : ti - 1;
          ni = ni < 0 ? vnCount + ni : ni - 1;
          corners.push([vi, ti, ni]);
        }
        for (let k = 1; k < corners.length - 1; k++) {
          const tri = [corners[0], corners[k], corners[k + 1]];
          for (let c = 0; c < 3; c++) {
            const [vi, ti, ni] = tri[c];
            outPos.push(rawV[vi * 3] || 0, rawV[vi * 3 + 1] || 0, rawV[vi * 3 + 2] || 0);
            if (ti >= 0 && ti * 2 + 1 < rawVT.length) { hasUV = true; outUV.push(rawVT[ti * 2], rawVT[ti * 2 + 1]); }
            else outUV.push(0, 0);
            if (ni >= 0 && ni * 3 + 2 < rawVN.length) { hasN = true; outNorm.push(rawVN[ni * 3], rawVN[ni * 3 + 1], rawVN[ni * 3 + 2]); }
            else outNorm.push(0, 0, 0);
          }
        }
      }
    }

    const vc = outPos.length / 3;
    const indices = new Uint32Array(vc);
    for (let i = 0; i < vc; i++) indices[i] = i;

    // Optional sibling .mtl texture lookup (when uploaded via folder)
    let texBlob = null;
    const imageBlobs = [];
    if (mtlName && siblingMap && siblingMap.size) {
      const mtlFile = findSibling(siblingMap, mtlName);
      if (mtlFile) {
        const mtlTxt = await mtlFile.text();
        const m = mtlTxt.match(/map_Kd\s+(.+)/i);
        if (m) {
          const imgFile = findSibling(siblingMap, m[1].trim());
          if (imgFile) { texBlob = imgFile; imageBlobs.push(imgFile); }
        }
      }
    }

    return finalizeParsedModel([{
      positions: new Float32Array(outPos),
      normals: hasN ? new Float32Array(outNorm) : null,
      uvs: hasUV ? new Float32Array(outUV) : null,
      colors: null,
      indices,
      material: {
        baseColorFactor: [0.85, 0.85, 0.88, 1],
        metallicFactor: 0.08,
        roughnessFactor: 0.62,
        doubleSided: true,
        textureBlob: texBlob,
        textureIndex: texBlob ? 0 : -1
      }
    }], arrayBuffer.byteLength, "obj", imageBlobs);
  }

  // ---- 3. Binary & ASCII STL Parser (Z-up -> Y-up for viewer) ----
  function parseStl(arrayBuffer, isAscii) {
    if (isAscii) {
      const text = new TextDecoder("utf-8").decode(arrayBuffer);
      const pos = [];
      const re = /vertex\s+([-+\deE.]+)\s+([-+\deE.]+)\s+([-+\deE.]+)/gi;
      let m;
      while ((m = re.exec(text)) !== null) {
        const x = parseFloat(m[1]), y = parseFloat(m[2]), z = parseFloat(m[3]);
        pos.push(x, z, -y); // Z-up slicer STL -> Y-up viewer
      }
      const vc = Math.floor(pos.length / 9) * 3;
      const positions = new Float32Array(pos.slice(0, vc * 3));
      const indices = new Uint32Array(vc);
      for (let i = 0; i < vc; i++) indices[i] = i;
      return finalizeParsedModel([{ positions, normals: null, uvs: null, colors: null, indices }], arrayBuffer.byteLength, "stl");
    }

    const dv = new DataView(arrayBuffer);
    if (arrayBuffer.byteLength < 84) throw new Error("STL file too short.");
    const triCount = dv.getUint32(80, true);
    const maxTris = Math.min(triCount, Math.floor((arrayBuffer.byteLength - 84) / 50));
    const positions = new Float32Array(maxTris * 9);
    const normals = new Float32Array(maxTris * 9);
    const indices = new Uint32Array(maxTris * 3);

    let off = 84;
    for (let t = 0; t < maxTris; t++) {
      let nx = dv.getFloat32(off, true), ny = dv.getFloat32(off + 4, true), nz = dv.getFloat32(off + 8, true);
      off += 12;
      for (let v = 0; v < 3; v++) {
        const x = dv.getFloat32(off, true), y = dv.getFloat32(off + 4, true), z = dv.getFloat32(off + 8, true);
        off += 12;
        const idx = t * 3 + v;
        indices[idx] = idx;
        positions[idx * 3] = x; positions[idx * 3 + 1] = z; positions[idx * 3 + 2] = -y;
        normals[idx * 3] = nx; normals[idx * 3 + 1] = nz; normals[idx * 3 + 2] = -ny;
      }
      off += 2;
    }
    const useStoredNorm = normals.some(v => Math.abs(v) > 1e-4);
    return finalizeParsedModel([{
      positions, normals: useStoredNorm ? normals : null, uvs: null, colors: null, indices
    }], arrayBuffer.byteLength, "stl");
  }

  // ---- 4. ASCII & Binary PLY Parser ----
  function parsePly(arrayBuffer) {
    const bytes = new Uint8Array(arrayBuffer);
    const headSearchLen = Math.min(bytes.byteLength, 16384);
    const headStr = new TextDecoder("ascii").decode(bytes.subarray(0, headSearchLen));
    const endMarker = headStr.indexOf("end_header");
    if (endMarker < 0) throw new Error("Invalid PLY header.");
    let bodyStart = endMarker + "end_header".length;
    if (bytes[bodyStart] === 13) bodyStart++;
    if (bytes[bodyStart] === 10) bodyStart++;

    const headerLines = headStr.substring(0, endMarker).split(/\r?\n/);
    let format = "ascii";
    let vCount = 0, fCount = 0, curEl = "";
    const vProps = [];
    let faceCountType = "uchar", faceIdxType = "int";

    for (const rawLine of headerLines) {
      const p = rawLine.trim().split(/\s+/);
      if (p[0] === "format") format = p[1];
      else if (p[0] === "element") {
        curEl = p[1];
        if (curEl === "vertex") vCount = parseInt(p[2], 10) || 0;
        else if (curEl === "face") fCount = parseInt(p[2], 10) || 0;
      } else if (p[0] === "property") {
        if (curEl === "vertex") vProps.push({ type: p[1], name: p[2] });
        else if (curEl === "face" && p[1] === "list") { faceCountType = p[2]; faceIdxType = p[3]; }
      }
    }

    const typeSize = (t) => ({ char: 1, int8: 1, uchar: 1, uint8: 1, short: 2, int16: 2, ushort: 2, uint16: 2, int: 4, int32: 4, uint: 4, uint32: 4, float: 4, float32: 4, double: 8, float64: 8 }[t] || 4);
    const readVal = (dv, off, t, le) => {
      switch (t) {
        case "char": case "int8": return dv.getInt8(off);
        case "uchar": case "uint8": return dv.getUint8(off);
        case "short": case "int16": return dv.getInt16(off, le);
        case "ushort": case "uint16": return dv.getUint16(off, le);
        case "int": case "int32": return dv.getInt32(off, le);
        case "uint": case "uint32": return dv.getUint32(off, le);
        case "float": case "float32": return dv.getFloat32(off, le);
        case "double": case "float64": return dv.getFloat64(off, le);
        default: return 0;
      }
    };

    const positions = new Float32Array(vCount * 3);
    const hasN = vProps.some(p => p.name === "nx");
    const hasC = vProps.some(p => p.name === "red" || p.name === "r");
    const normals = hasN ? new Float32Array(vCount * 3) : null;
    const colors = hasC ? new Float32Array(vCount * 4) : null;
    const indicesList = [];

    if (format === "ascii") {
      const lines = new TextDecoder("utf-8").decode(bytes.subarray(bodyStart)).split(/\r?\n/);
      let li = 0;
      for (let i = 0; i < vCount && li < lines.length; ) {
        const line = lines[li++].trim();
        if (!line) continue;
        const vals = line.split(/\s+/).map(Number);
        let r = 1, g = 1, b = 1;
        for (let k = 0; k < vProps.length; k++) {
          const nm = vProps[k].name, val = vals[k] || 0;
          if (nm === "x") positions[i * 3] = val;
          else if (nm === "y") positions[i * 3 + 1] = val;
          else if (nm === "z") positions[i * 3 + 2] = val;
          else if (nm === "nx" && normals) normals[i * 3] = val;
          else if (nm === "ny" && normals) normals[i * 3 + 1] = val;
          else if (nm === "nz" && normals) normals[i * 3 + 2] = val;
          else if (nm === "red" || nm === "r") r = val > 1 ? val / 255 : val;
          else if (nm === "green" || nm === "g") g = val > 1 ? val / 255 : val;
          else if (nm === "blue" || nm === "b") b = val > 1 ? val / 255 : val;
        }
        if (colors) { colors[i * 4] = r; colors[i * 4 + 1] = g; colors[i * 4 + 2] = b; colors[i * 4 + 3] = 1; }
        i++;
      }
      for (let f = 0; f < fCount && li < lines.length; ) {
        const line = lines[li++].trim();
        if (!line) continue;
        const vals = line.split(/\s+/).map(v => parseInt(v, 10));
        const cnt = vals[0] || 0;
        for (let k = 1; k < cnt - 1; k++) indicesList.push(vals[1], vals[1 + k], vals[2 + k]);
        f++;
      }
    } else {
      const le = format === "binary_little_endian";
      const dv = new DataView(arrayBuffer);
      let off = bodyStart;
      for (let i = 0; i < vCount; i++) {
        let r = 1, g = 1, b = 1;
        for (let k = 0; k < vProps.length; k++) {
          const pr = vProps[k];
          const val = readVal(dv, off, pr.type, le);
          off += typeSize(pr.type);
          if (pr.name === "x") positions[i * 3] = val;
          else if (pr.name === "y") positions[i * 3 + 1] = val;
          else if (pr.name === "z") positions[i * 3 + 2] = val;
          else if (pr.name === "nx" && normals) normals[i * 3] = val;
          else if (pr.name === "ny" && normals) normals[i * 3 + 1] = val;
          else if (pr.name === "nz" && normals) normals[i * 3 + 2] = val;
          else if (pr.name === "red" || pr.name === "r") r = (pr.type === "uchar" || pr.type === "uint8") ? val / 255 : val;
          else if (pr.name === "green" || pr.name === "g") g = (pr.type === "uchar" || pr.type === "uint8") ? val / 255 : val;
          else if (pr.name === "blue" || pr.name === "b") b = (pr.type === "uchar" || pr.type === "uint8") ? val / 255 : val;
        }
        if (colors) { colors[i * 4] = r; colors[i * 4 + 1] = g; colors[i * 4 + 2] = b; colors[i * 4 + 3] = 1; }
      }
      const cSize = typeSize(faceCountType), iSize = typeSize(faceIdxType);
      for (let f = 0; f < fCount && off + cSize <= bytes.byteLength; f++) {
        const cnt = readVal(dv, off, faceCountType, le); off += cSize;
        const poly = [];
        for (let k = 0; k < cnt; k++) { poly.push(readVal(dv, off, faceIdxType, le)); off += iSize; }
        for (let k = 1; k < poly.length - 1; k++) indicesList.push(poly[0], poly[k], poly[k + 1]);
      }
    }

    return finalizeParsedModel([{
      positions, normals, uvs: null, colors, indices: new Uint32Array(indicesList)
    }], arrayBuffer.byteLength, "ply");
  }

  // ---- 5. 3MF Parser (ZIP + 3D/3dmodel.model XML, Z-up -> Y-up) ----
  async function parse3mf(arrayBuffer) {
    const entries = await readZipEntries(arrayBuffer);
    const modelEntries = entries.filter(e => /\.model$/i.test(e.name));
    if (!modelEntries.length) {
      // Bonus: if user opened a ZIP archive containing a .glb/.fbx/.obj, extract it!
      const embedded = entries.find(e => SUPPORTED_EXTS.includes(getExtFromName(e.name)));
      if (embedded) {
        const subBytes = await embedded.getBytes();
        return await parseAnyModel(subBytes.buffer.slice(subBytes.byteOffset, subBytes.byteOffset + subBytes.byteLength), embedded.name);
      }
      throw new Error("No 3D .model file found inside this 3MF archive.");
    }

    const primitives = [];
    const parser = new DOMParser();
    for (const entry of modelEntries) {
      const xmlText = new TextDecoder("utf-8").decode(await entry.getBytes());
      const doc = parser.parseFromString(xmlText, "application/xml");
      const meshes = doc.getElementsByTagName("mesh");
      for (let mi = 0; mi < meshes.length; mi++) {
        const vertsEl = meshes[mi].getElementsByTagName("vertex");
        const trisEl = meshes[mi].getElementsByTagName("triangle");
        if (!vertsEl.length || !trisEl.length) continue;
        const positions = new Float32Array(vertsEl.length * 3);
        for (let i = 0; i < vertsEl.length; i++) {
          const x = parseFloat(vertsEl[i].getAttribute("x")) || 0;
          const y = parseFloat(vertsEl[i].getAttribute("y")) || 0;
          const z = parseFloat(vertsEl[i].getAttribute("z")) || 0;
          positions[i * 3] = x; positions[i * 3 + 1] = z; positions[i * 3 + 2] = -y;
        }
        const indices = new Uint32Array(trisEl.length * 3);
        for (let i = 0; i < trisEl.length; i++) {
          indices[i * 3] = parseInt(trisEl[i].getAttribute("v1"), 10) || 0;
          indices[i * 3 + 1] = parseInt(trisEl[i].getAttribute("v2"), 10) || 0;
          indices[i * 3 + 2] = parseInt(trisEl[i].getAttribute("v3"), 10) || 0;
        }
        primitives.push({ positions, normals: null, uvs: null, colors: null, indices });
      }
    }
    return finalizeParsedModel(primitives, arrayBuffer.byteLength, "3mf");
  }

  // ---- 6. COLLADA (.dae) Parser ----
  function parseDae(arrayBuffer) {
    const xmlText = new TextDecoder("utf-8").decode(arrayBuffer);
    const doc = new DOMParser().parseFromString(xmlText, "application/xml");
    const upEl = doc.getElementsByTagName("up_axis")[0];
    const zUp = upEl && upEl.textContent.trim().toUpperCase() === "Z_UP";

    const sources = new Map();
    const srcEls = doc.getElementsByTagName("source");
    for (let i = 0; i < srcEls.length; i++) {
      const id = srcEls[i].getAttribute("id");
      const fa = srcEls[i].getElementsByTagName("float_array")[0];
      if (id && fa) sources.set("#" + id, fa.textContent.trim().split(/\s+/).map(Number));
    }
    const vertMap = new Map();
    const vEls = doc.getElementsByTagName("vertices");
    for (let i = 0; i < vEls.length; i++) {
      const id = vEls[i].getAttribute("id");
      const inp = vEls[i].getElementsByTagName("input")[0];
      if (id && inp) vertMap.set("#" + id, inp.getAttribute("source"));
    }

    const primitives = [];
    const meshes = doc.getElementsByTagName("mesh");
    for (let mi = 0; mi < meshes.length; mi++) {
      const groups = [
        ...meshes[mi].getElementsByTagName("triangles"),
        ...meshes[mi].getElementsByTagName("polylist"),
        ...meshes[mi].getElementsByTagName("polygons")
      ];
      for (const grp of groups) {
        const inputs = grp.getElementsByTagName("input");
        let vOff = -1, vSrc = null, nOff = -1, nSrc = null, stride = 0;
        for (let k = 0; k < inputs.length; k++) {
          const sem = inputs[k].getAttribute("semantic");
          const off = parseInt(inputs[k].getAttribute("offset"), 10) || 0;
          stride = Math.max(stride, off + 1);
          const src = inputs[k].getAttribute("source");
          if (sem === "VERTEX") { vOff = off; vSrc = vertMap.get(src) || src; }
          else if (sem === "NORMAL") { nOff = off; nSrc = src; }
        }
        const posArr = sources.get(vSrc);
        const normArr = nSrc ? sources.get(nSrc) : null;
        if (!posArr || vOff < 0) continue;

        const pEl = grp.getElementsByTagName("p")[0];
        if (!pEl) continue;
        const pVals = pEl.textContent.trim().split(/\s+/).map(v => parseInt(v, 10));
        const vcEl = grp.getElementsByTagName("vcount")[0];
        const vcounts = vcEl ? vcEl.textContent.trim().split(/\s+/).map(v => parseInt(v, 10)) : null;

        const outPos = [], outNorm = [];
        const emitCorner = (base) => {
          const vi = pVals[base + vOff] * 3;
          let x = posArr[vi] || 0, y = posArr[vi + 1] || 0, z = posArr[vi + 2] || 0;
          if (zUp) { const tmp = y; y = z; z = -tmp; }
          outPos.push(x, y, z);
          if (normArr && nOff >= 0) {
            const ni = pVals[base + nOff] * 3;
            let nx = normArr[ni] || 0, ny = normArr[ni + 1] || 1, nz = normArr[ni + 2] || 0;
            if (zUp) { const tmp = ny; ny = nz; nz = -tmp; }
            outNorm.push(nx, ny, nz);
          }
        };

        if (vcounts) {
          let cursor = 0;
          for (const cnt of vcounts) {
            for (let k = 1; k < cnt - 1; k++) {
              emitCorner(cursor);
              emitCorner(cursor + k * stride);
              emitCorner(cursor + (k + 1) * stride);
            }
            cursor += cnt * stride;
          }
        } else {
          const cornerCount = Math.floor(pVals.length / stride);
          for (let c = 0; c + 2 < cornerCount; c += 3) {
            emitCorner(c * stride);
            emitCorner((c + 1) * stride);
            emitCorner((c + 2) * stride);
          }
        }

        const vc = outPos.length / 3;
        if (vc < 3) continue;
        const indices = new Uint32Array(vc);
        for (let i = 0; i < vc; i++) indices[i] = i;
        primitives.push({
          positions: new Float32Array(outPos),
          normals: outNorm.length === outPos.length ? new Float32Array(outNorm) : null,
          uvs: null, colors: null, indices
        });
      }
    }
    return finalizeParsedModel(primitives, arrayBuffer.byteLength, "dae");
  }

  // ---- 7. JSON .glTF Parser (packs sibling .bin / textures into GLB & delegates to parseGlbDetailed) ----
  function findSibling(siblingMap, relUri) {
    if (!siblingMap || !relUri) return null;
    const clean = decodeURIComponent(relUri).replace(/\\/g, "/").replace(/^\.\//, "").toLowerCase();
    if (siblingMap.has(clean)) return siblingMap.get(clean);
    const base = clean.split("/").pop();
    for (const [k, f] of siblingMap.entries()) {
      if (k.endsWith("/" + clean) || k.endsWith("/" + base) || k === base) return f;
    }
    return null;
  }

  async function parseJsonGltf(arrayBuffer, siblingMap) {
    const gltf = JSON.parse(new TextDecoder("utf-8").decode(arrayBuffer));
    // Inline external buffers & images if provided via folder upload
    if (Array.isArray(gltf.buffers)) {
      for (const b of gltf.buffers) {
        if (b.uri && !b.uri.startsWith("data:")) {
          const f = findSibling(siblingMap, b.uri);
          if (f) {
            const ab = await f.arrayBuffer();
            const u8 = new Uint8Array(ab);
            let bin = "";
            for (let i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
            b.uri = "data:application/octet-stream;base64," + btoa(bin);
          }
        }
      }
    }
    if (Array.isArray(gltf.images)) {
      for (const img of gltf.images) {
        if (img.uri && !img.uri.startsWith("data:")) {
          const f = findSibling(siblingMap, img.uri);
          if (f) {
            const ab = await f.arrayBuffer();
            const u8 = new Uint8Array(ab);
            let bin = "";
            for (let i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
            img.uri = `data:${f.type || detectImageMime(u8)};base64,` + btoa(bin);
          }
        }
      }
    }

    // Wrap into a minimal GLB container and reuse our full GLB/Meshopt parser!
    const rawJson = new TextEncoder().encode(JSON.stringify(gltf));
    const padJson = (rawJson.byteLength + 3) & ~3;
    const total = 12 + 8 + padJson;
    const glb = new ArrayBuffer(total);
    const dv = new DataView(glb);
    const u8 = new Uint8Array(glb);
    dv.setUint32(0, 0x46546C67, true);
    dv.setUint32(4, 2, true);
    dv.setUint32(8, total, true);
    dv.setUint32(12, padJson, true);
    dv.setUint32(16, 0x4E4F534A, true);
    u8.set(rawJson, 20);
    for (let i = rawJson.byteLength; i < padJson; i++) u8[20 + i] = 0x20;

    const parsed = await tools.parseGlbDetailed(glb);
    parsed.stats.sourceFormat = "GLTF";
    parsed.stats.byteLength = arrayBuffer.byteLength;
    return parsed;
  }

  // ---- Pure-JS GLB 2.0 Serializer (Converts FBX/OBJ/STL/PLY/3MF/DAE -> Genuine Binary .GLB) ----
  async function generateGlbFromParsed(parsed) {
    const binParts = [];
    let binCursor = 0;
    const bufferViews = [];
    const accessors = [];
    const materials = [];
    const textures = [];
    const images = [];
    const meshPrimitives = [];

    function appendBytes(u8, target) {
      const pad = (4 - (binCursor & 3)) & 3;
      if (pad) { binParts.push(new Uint8Array(pad)); binCursor += pad; }
      const bvIdx = bufferViews.length;
      const bv = { buffer: 0, byteOffset: binCursor, byteLength: u8.byteLength };
      if (target) bv.target = target;
      bufferViews.push(bv);
      binParts.push(u8);
      binCursor += u8.byteLength;
      return bvIdx;
    }

    const blobToTexIdx = new Map();
    for (const p of parsed.primitives) {
      const vc = p.positions.length / 3;
      // Compute min/max for POSITION accessor (required by glTF 2.0 spec)
      let minX = Infinity, minY = Infinity, minZ = Infinity;
      let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
      for (let i = 0; i < p.positions.length; i += 3) {
        const x = p.positions[i], y = p.positions[i + 1], z = p.positions[i + 2];
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
        if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
      }

      const posBv = appendBytes(new Uint8Array(p.positions.buffer, p.positions.byteOffset, p.positions.byteLength), 34962);
      const posAcc = accessors.length;
      accessors.push({ bufferView: posBv, componentType: 5126, count: vc, type: "VEC3", min: [minX, minY, minZ], max: [maxX, maxY, maxZ] });

      const attrs = { POSITION: posAcc };

      if (p.normals && p.normals.length === p.positions.length) {
        const nBv = appendBytes(new Uint8Array(p.normals.buffer, p.normals.byteOffset, p.normals.byteLength), 34962);
        attrs.NORMAL = accessors.length;
        accessors.push({ bufferView: nBv, componentType: 5126, count: vc, type: "VEC3" });
      }
      if (p.uvs && p.uvs.length >= vc * 2) {
        const uvSlice = p.uvs.subarray(0, vc * 2);
        const uvBv = appendBytes(new Uint8Array(uvSlice.buffer, uvSlice.byteOffset, uvSlice.byteLength), 34962);
        attrs.TEXCOORD_0 = accessors.length;
        accessors.push({ bufferView: uvBv, componentType: 5126, count: vc, type: "VEC2" });
      }
      if (p.colors && p.colors.length >= vc * 4) {
        const colSlice = p.colors.subarray(0, vc * 4);
        const colBv = appendBytes(new Uint8Array(colSlice.buffer, colSlice.byteOffset, colSlice.byteLength), 34962);
        attrs.COLOR_0 = accessors.length;
        accessors.push({ bufferView: colBv, componentType: 5126, count: vc, type: "VEC4" });
      }

      const idxBv = appendBytes(new Uint8Array(p.indices.buffer, p.indices.byteOffset, p.indices.byteLength), 34963);
      const idxAcc = accessors.length;
      accessors.push({ bufferView: idxBv, componentType: 5125, count: p.indices.length, type: "SCALAR" });

      const m = p.material || {};
      const pbr = {
        baseColorFactor: m.baseColorFactor || [0.85, 0.85, 0.88, 1],
        metallicFactor: m.metallicFactor ?? 0.08,
        roughnessFactor: m.roughnessFactor ?? 0.62
      };

      if (m.textureBlob) {
        let texIdx = blobToTexIdx.get(m.textureBlob);
        if (texIdx == null) {
          const imgBuf = new Uint8Array(await m.textureBlob.arrayBuffer());
          const imgBv = appendBytes(imgBuf, 0);
          const imgIdx = images.length;
          images.push({ bufferView: imgBv, mimeType: m.textureBlob.type || detectImageMime(imgBuf) });
          texIdx = textures.length;
          textures.push({ source: imgIdx });
          blobToTexIdx.set(m.textureBlob, texIdx);
        }
        pbr.baseColorTexture = { index: texIdx };
      }

      const matIdx = materials.length;
      materials.push({ pbrMetallicRoughness: pbr, doubleSided: true });
      meshPrimitives.push({ attributes: attrs, indices: idxAcc, material: matIdx, mode: 4 });
    }

    const binPad = (4 - (binCursor & 3)) & 3;
    if (binPad) { binParts.push(new Uint8Array(binPad)); binCursor += binPad; }

    const gltf = {
      asset: { version: "2.0", generator: "Tripo 3D Studio v3.2" },
      scene: 0,
      scenes: [{ nodes: [0] }],
      nodes: [{ mesh: 0, name: "TripoModel" }],
      meshes: [{ name: "TripoMesh", primitives: meshPrimitives }],
      materials,
      accessors,
      bufferViews,
      buffers: [{ byteLength: binCursor }]
    };
    if (textures.length) gltf.textures = textures;
    if (images.length) gltf.images = images;

    const jsonRaw = new TextEncoder().encode(JSON.stringify(gltf));
    const jsonPadLen = (jsonRaw.byteLength + 3) & ~3;
    const totalLen = 12 + 8 + jsonPadLen + 8 + binCursor;
    const out = new ArrayBuffer(totalLen);
    const dv = new DataView(out);
    const u8 = new Uint8Array(out);

    dv.setUint32(0, 0x46546C67, true);
    dv.setUint32(4, 2, true);
    dv.setUint32(8, totalLen, true);

    dv.setUint32(12, jsonPadLen, true);
    dv.setUint32(16, 0x4E4F534A, true);
    u8.set(jsonRaw, 20);
    for (let i = jsonRaw.byteLength; i < jsonPadLen; i++) u8[20 + i] = 0x20;

    let off = 20 + jsonPadLen;
    dv.setUint32(off, binCursor, true);
    dv.setUint32(off + 4, 0x004E4942, true);
    off += 8;
    for (const part of binParts) { u8.set(part, off); off += part.byteLength; }
    return out;
  }

  // ---- Universal Entry Point: parseAnyModel(arrayBuffer, nameOrUrl, siblingMap) ----
  async function parseAnyModel(arrayBuffer, nameOrUrl, siblingMap) {
    const fmt = detectModelFormat(arrayBuffer, nameOrUrl);
    if (fmt === "glb") {
      const p = await tools.parseGlbDetailed(arrayBuffer);
      p.stats.sourceFormat = p.stats.hasMeshopt ? "GLB (Meshopt)" : "GLB";
      return p;
    }
    if (fmt === "gltf") return await parseJsonGltf(arrayBuffer, siblingMap);
    if (fmt === "fbx") return await parseBinaryFbx(arrayBuffer);
    if (fmt === "fbx_ascii") return parseAsciiFbx(arrayBuffer);
    if (fmt === "obj") return await parseObj(arrayBuffer, siblingMap);
    if (fmt === "stl" || fmt === "stl_ascii") return parseStl(arrayBuffer, fmt === "stl_ascii");
    if (fmt === "ply") return parsePly(arrayBuffer);
    if (fmt === "3mf") return await parse3mf(arrayBuffer);
    if (fmt === "dae") return parseDae(arrayBuffer);
    throw new Error(`Unsupported 3D file format "${fmt}". Supported: GLB, GLTF, FBX, OBJ, STL, PLY, 3MF, DAE.`);
  }

  // ---- Upgrade Blender Kit & exportModel to work seamlessly with ANY source format (including Quad FBX!) ----
  const origExportModel = tools.exportModel;

  async function buildUniversalBlenderKit(arrayBuffer, baseName, srcFmt, parsed) {
    // If source is already GLB, use original unpack+kit builder
    if (srcFmt === "glb") return await tools.buildBlenderKitZip(arrayBuffer, baseName);

    const safeBase = baseName.replace(/[^a-zA-Z0-9_-]/g, "_") || "tripo_model";
    const useFbx = (srcFmt === "fbx" || srcFmt === "fbx_ascii");
    const assetFile = useFbx ? (safeBase + ".fbx") : (safeBase + ".glb");
    const blendFile = safeBase + ".blend";
    const assetBytes = useFbx
      ? new Uint8Array(arrayBuffer)
      : new Uint8Array(await generateGlbFromParsed(parsed));

    const importLine = useFbx
      ? "bpy.ops.import_scene.fbx(filepath=ASSET_PATH)"
      : "bpy.ops.import_scene.gltf(filepath=ASSET_PATH)";

    const buildPy = [
      "# Auto-generated by Tripo 3D Studio v3.2",
      "import os, bpy",
      "from mathutils import Vector",
      "SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))",
      "ASSET_PATH = os.path.join(SCRIPT_DIR, " + JSON.stringify(assetFile) + ")",
      "BLEND_PATH = os.path.join(SCRIPT_DIR, " + JSON.stringify(blendFile) + ")",
      "bpy.ops.wm.read_factory_settings(use_empty=True)",
      importLine,
      "mesh_objs = [o for o in bpy.context.scene.objects if o.type == 'MESH']",
      "if mesh_objs:",
      "    min_v = Vector((1e9, 1e9, 1e9)); max_v = Vector((-1e9, -1e9, -1e9))",
      "    for obj in mesh_objs:",
      "        for corner in obj.bound_box:",
      "            wc = obj.matrix_world @ Vector(corner)",
      "            min_v.x = min(min_v.x, wc.x); min_v.y = min(min_v.y, wc.y); min_v.z = min(min_v.z, wc.z)",
      "            max_v.x = max(max_v.x, wc.x); max_v.y = max(max_v.y, wc.y); max_v.z = max(max_v.z, wc.z)",
      "    center = (min_v + max_v) * 0.5; size = max_v - min_v; max_dim = max(size.x, size.y, size.z, 0.001)",
      "    for r in [o for o in bpy.context.scene.objects if o.parent is None]:",
      "        r.location += Vector((-center.x, -center.y, -min_v.z))",
      "    mid_z = size.z * 0.5",
      "else:",
      "    max_dim = 2.0; mid_z = 0.5",
      "cam_data = bpy.data.cameras.new('Studio_Camera')",
      "cam_obj = bpy.data.objects.new('Studio_Camera', cam_data)",
      "bpy.context.collection.objects.link(cam_obj)",
      "cam_obj.location = (max_dim * 1.6, -max_dim * 1.9, mid_z + max_dim * 0.55)",
      "cam_obj.rotation_euler = (Vector((0, 0, mid_z)) - cam_obj.location).to_track_quat('-Z', 'Y').to_euler()",
      "bpy.context.scene.camera = cam_obj",
      "try: bpy.ops.file.pack_all()",
      "except Exception: pass",
      "bpy.ops.wm.save_as_mainfile(filepath=BLEND_PATH, compress=True)",
      "print('Saved:', BLEND_PATH)",
      ""
    ].join("\n");

    const winBat = [
      "@echo off",
      "cd /d \"%~dp0\"",
      "set \"BLENDER_EXE=\"",
      "where blender >nul 2>nul && set \"BLENDER_EXE=blender\"",
      "if not defined BLENDER_EXE (for /d %%D in (\"%ProgramFiles%\\Blender Foundation\\Blender*\") do if exist \"%%D\\blender.exe\" set \"BLENDER_EXE=%%D\\blender.exe\")",
      "if not defined BLENDER_EXE (echo Blender not found. Import " + assetFile + " manually. & pause & exit /b 1)",
      "\"%BLENDER_EXE%\" --background --python build_blend.py",
      "if exist \"" + blendFile + "\" start \"\" \"%BLENDER_EXE%\" \"" + blendFile + "\"",
      ""
    ].join("\r\n");

    const unixSh = [
      "#!/usr/bin/env bash",
      "set -e",
      "cd \"$(dirname \"$0\")\"",
      "B=\"$(command -v blender || echo /Applications/Blender.app/Contents/MacOS/Blender)\"",
      "\"$B\" --background --python build_blend.py",
      ""
    ].join("\n");

    return tools.createZipBlob([
      { name: assetFile, data: assetBytes },
      { name: "build_blend.py", data: buildPy },
      { name: "Convert_to_Blend_Windows.bat", data: winBat },
      { name: "convert_to_blend_mac_linux.sh", data: unixSh },
      { name: "README.txt", data: `Tripo 3D Studio Blender Kit\nIncludes ${assetFile} (preserves original topology) + 1-click native .blend builder.\n` }
    ]);
  }

  tools.exportModel = async function (arrayBuffer, options) {
    const format = (options && options.format) || tools.DEFAULT_FORMAT;
    const srcName = (options && (options.sourceName || options.filename)) || "";
    const srcFmt = detectModelFormat(arrayBuffer, srcName);

    // Raw original source download (e.g., exact Quad .fbx straight from Tripo)
    if (format === "original") {
      const ext = srcFmt === "fbx_ascii" ? "fbx" : (srcFmt === "stl_ascii" ? "stl" : (SUPPORTED_EXTS.includes(srcFmt) ? srcFmt : "glb"));
      const { base } = tools.sanitizeFilename(options && options.filename, "glb");
      const blob = new Blob([arrayBuffer], { type: "application/octet-stream" });
      return { blob, filename: `${base}.${ext}`, size: blob.size, format: "original" };
    }

    // If source is already GLB, original exporter handles it directly
    if (srcFmt === "glb") {
      return await origExportModel(arrayBuffer, options);
    }

    // Non-GLB source (FBX, OBJ, STL, PLY, 3MF, DAE, GLTF)
    const parsed = (options && options.parsed) || (await parseAnyModel(arrayBuffer, srcName, options && options.siblingMap));
    const { base, full } = tools.sanitizeFilename(options && options.filename, format);

    if (format === "glb") {
      const glbBuf = await generateGlbFromParsed(parsed);
      const blob = new Blob([glbBuf], { type: "model/gltf-binary" });
      return { blob, filename: full, size: blob.size, format };
    }
    if (format === "blender") {
      const blob = await buildUniversalBlenderKit(arrayBuffer, base, srcFmt, parsed);
      return { blob, filename: full, size: blob.size, format };
    }

    // For 3MF / STL / OBJ / PLY / DAE, pass parsed + a converted GLB buffer so TripoConverter also works!
    let glbForConv = arrayBuffer;
    if (format === "3mf" || format === "stl_high" || format === "stl_low") {
      try { glbForConv = await generateGlbFromParsed(parsed); } catch (e) {}
    }
    return await origExportModel(glbForConv, Object.assign({}, options, { parsed }));
  };

  tools.SUPPORTED_EXTS = SUPPORTED_EXTS;
  tools.detectModelFormat = detectModelFormat;
  tools.parseAnyModel = parseAnyModel;
  tools.generateGlbFromParsed = generateGlbFromParsed;
})(typeof window !== "undefined" ? window : globalThis);
