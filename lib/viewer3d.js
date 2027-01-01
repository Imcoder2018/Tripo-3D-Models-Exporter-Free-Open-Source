// Tripo 3D Studio - Free & Open-Source 3D Model Viewer & Exporter
// Author: Muhammad Waqar Sikandar (https://github.com/Imcoder2018)
// License: MIT - 100% local in-browser processing, zero backend servers or telemetry.

// Tripo 3D Studio - Self-Contained Zero-Dependency WebGL 3D Viewer Engine
(function (root) {
  if (root.TripoViewer3D) return;

  const MESH_VS = `
    precision highp float;
    attribute vec3 aPosition;
    attribute vec3 aNormal;
    attribute vec2 aUV;
    attribute vec4 aColor;
    uniform mat4 uModel;
    uniform mat4 uViewProj;
    varying vec3 vWorldPos;
    varying vec3 vNormal;
    varying vec2 vUV;
    varying vec4 vColor;
    void main() {
      vec4 wp = uModel * vec4(aPosition, 1.0);
      vWorldPos = wp.xyz;
      vNormal = normalize(aNormal);
      vUV = aUV;
      vColor = aColor;
      gl_Position = uViewProj * wp;
    }
  `;

  const MESH_FS = `
    precision highp float;
    varying vec3 vWorldPos;
    varying vec3 vNormal;
    varying vec2 vUV;
    varying vec4 vColor;
    uniform vec3 uCameraPos;
    uniform vec3 uLightDir;
    uniform vec4 uBaseColor;
    uniform float uMetallic;
    uniform float uRoughness;
    uniform float uHasTex;
    uniform sampler2D uTex;
    uniform int uMode; // 0=textured, 1=clay, 2=normals

    void main() {
      vec3 N = normalize(vNormal);
      if (!gl_FrontFacing) N = -N;

      if (uMode == 2) {
        gl_FragColor = vec4(N * 0.5 + 0.5, 1.0);
        return;
      }

      vec3 V = normalize(uCameraPos - vWorldPos);
      vec3 L1 = normalize(uLightDir);
      vec3 L2 = normalize(vec3(-L1.z, 0.5, L1.x));
      vec3 L3 = normalize(vec3(-L1.x, 0.7, -L1.z));

      vec3 albedo = uBaseColor.rgb * vColor.rgb;
      if (uHasTex > 0.5) {
        vec4 tex = texture2D(uTex, vUV);
        albedo *= pow(tex.rgb, vec3(2.2));
      }
      if (uMode == 1) {
        albedo = vec3(0.62, 0.58, 0.53);
      }

      float ndl1 = max(dot(N, L1), 0.0);
      float ndl2 = max(dot(N, L2), 0.0);
      float ndl3 = max(dot(N, L3), 0.0);

      float rough = clamp(uMode == 1 ? 0.52 : uRoughness, 0.08, 0.98);
      float metal = uMode == 1 ? 0.04 : clamp(uMetallic, 0.0, 1.0);

      vec3 H1 = normalize(L1 + V);
      vec3 H2 = normalize(L2 + V);
      float shininess = mix(120.0, 10.0, rough * rough);
      float spec1 = pow(max(dot(N, H1), 0.0), shininess) * mix(0.65, 0.06, rough);
      float spec2 = pow(max(dot(N, H2), 0.0), shininess * 0.5) * mix(0.25, 0.03, rough);

      vec3 R = reflect(-V, N);
      float envBand = smoothstep(-0.25, 0.75, R.y);
      vec3 envCol = mix(vec3(0.11, 0.12, 0.16), vec3(0.68, 0.74, 0.84), envBand);
      vec3 hemi = mix(vec3(0.14, 0.15, 0.19), vec3(0.38, 0.41, 0.47), N.y * 0.5 + 0.5);
      float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.0);

      vec3 diffCol = albedo * (1.0 - metal * 0.72);
      vec3 specTint = mix(vec3(1.0), albedo, metal);

      vec3 col = diffCol * (
        hemi +
        vec3(1.05, 1.00, 0.94) * ndl1 * 0.92 +
        vec3(0.62, 0.76, 0.98) * ndl2 * 0.42 +
        vec3(0.96, 0.86, 0.70) * ndl3 * 0.28
      );
      col += specTint * (spec1 * vec3(1.0, 0.97, 0.92) + spec2 * vec3(0.70, 0.82, 1.0));
      col += specTint * envCol * (metal * 0.52 + fresnel * mix(0.16, 0.50, 1.0 - rough));

      // Gentle filmic tone mapping + sRGB gamma
      col = col / (col + vec3(0.85));
      col = pow(clamp(col, 0.0, 1.0), vec3(1.0 / 2.2));
      gl_FragColor = vec4(col, 1.0);
    }
  `;

  const LINE_VS = `
    precision highp float;
    attribute vec3 aPosition;
    uniform mat4 uMVP;
    void main() {
      gl_Position = uMVP * vec4(aPosition, 1.0);
    }
  `;

  const LINE_FS = `
    precision highp float;
    uniform vec4 uColor;
    void main() {
      gl_FragColor = uColor;
    }
  `;

  function compileShader(gl, type, src) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      const err = gl.getShaderInfoLog(s);
      gl.deleteShader(s);
      throw new Error("WebGL shader error: " + err);
    }
    return s;
  }

  function createProgram(gl, vsSrc, fsSrc) {
    const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      throw new Error("WebGL link error: " + gl.getProgramInfoLog(prog));
    }
    return prog;
  }

  function mat4Perspective(fovRad, aspect, near, far) {
    const f = 1.0 / Math.tan(fovRad * 0.5);
    const nf = 1.0 / (near - far);
    return new Float32Array([
      f / aspect, 0, 0, 0,
      0, f, 0, 0,
      0, 0, (far + near) * nf, -1,
      0, 0, (2 * far * near) * nf, 0
    ]);
  }

  function mat4LookAt(eye, target, up) {
    let zx = eye[0] - target[0], zy = eye[1] - target[1], zz = eye[2] - target[2];
    let len = Math.hypot(zx, zy, zz) || 1;
    zx /= len; zy /= len; zz /= len;

    let xx = up[1] * zz - up[2] * zy;
    let xy = up[2] * zx - up[0] * zz;
    let xz = up[0] * zy - up[1] * zx;
    len = Math.hypot(xx, xy, xz);
    if (len < 1e-6) { xx = 1; xy = 0; xz = 0; } else { xx /= len; xy /= len; xz /= len; }

    const yx = zy * xz - zz * xy;
    const yy = zz * xx - zx * xz;
    const yz = zx * xy - zy * xx;

    return new Float32Array([
      xx, yx, zx, 0,
      xy, yy, zy, 0,
      xz, yz, zz, 0,
      -(xx * eye[0] + xy * eye[1] + xz * eye[2]),
      -(yx * eye[0] + yy * eye[1] + yz * eye[2]),
      -(zx * eye[0] + zy * eye[1] + zz * eye[2]),
      1
    ]);
  }

  function mat4Mul(a, b) {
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

  function isPowerOf2(v) { return (v & (v - 1)) === 0; }

  const BG_THEMES = {
    dark:  [0.055, 0.070, 0.098, 1.0],
    slate: [0.135, 0.160, 0.205, 1.0],
    light: [0.875, 0.890, 0.915, 1.0],
    void:  [0.015, 0.018, 0.025, 1.0]
  };

  class TripoViewer3D {
    constructor(canvas, opts = {}) {
      this.canvas = canvas;
      const ctxOpts = { antialias: true, alpha: false, preserveDrawingBuffer: true };
      this.gl = canvas.getContext("webgl2", ctxOpts);
      this.isWebGL2 = !!this.gl;
      if (!this.gl) {
        this.gl = canvas.getContext("webgl", ctxOpts) || canvas.getContext("experimental-webgl", ctxOpts);
      }
      if (!this.gl) throw new Error("WebGL is not available in this browser.");

      const gl = this.gl;
      this.hasUint32 = this.isWebGL2 || !!gl.getExtension("OES_element_index_uint");

      this.meshProg = createProgram(gl, MESH_VS, MESH_FS);
      this.lineProg = createProgram(gl, LINE_VS, LINE_FS);

      this.meshLoc = {
        aPosition: gl.getAttribLocation(this.meshProg, "aPosition"),
        aNormal:   gl.getAttribLocation(this.meshProg, "aNormal"),
        aUV:       gl.getAttribLocation(this.meshProg, "aUV"),
        aColor:    gl.getAttribLocation(this.meshProg, "aColor"),
        uModel:    gl.getUniformLocation(this.meshProg, "uModel"),
        uViewProj: gl.getUniformLocation(this.meshProg, "uViewProj"),
        uCameraPos: gl.getUniformLocation(this.meshProg, "uCameraPos"),
        uLightDir: gl.getUniformLocation(this.meshProg, "uLightDir"),
        uBaseColor: gl.getUniformLocation(this.meshProg, "uBaseColor"),
        uMetallic: gl.getUniformLocation(this.meshProg, "uMetallic"),
        uRoughness: gl.getUniformLocation(this.meshProg, "uRoughness"),
        uHasTex:   gl.getUniformLocation(this.meshProg, "uHasTex"),
        uTex:      gl.getUniformLocation(this.meshProg, "uTex"),
        uMode:     gl.getUniformLocation(this.meshProg, "uMode")
      };

      this.lineLoc = {
        aPosition: gl.getAttribLocation(this.lineProg, "aPosition"),
        uMVP:      gl.getUniformLocation(this.lineProg, "uMVP"),
        uColor:    gl.getUniformLocation(this.lineProg, "uColor")
      };

      // State
      this.renderMode = opts.renderMode || "textured"; // textured | clay | wire_overlay | wireframe | normals
      this.autoRotate = opts.autoRotate !== false;
      this.showGrid = opts.showGrid !== false;
      this.showBBox = !!opts.showBBox;
      this.bgTheme = opts.bgTheme || "dark";
      this.lightAngleDeg = 42;
      this.paused = false;

      // Camera spherical coords (current + smoothed target)
      this.theta = 0.65;      this.tTheta = 0.65;
      this.phi = 1.24;        this.tPhi = 1.24;
      this.radius = 3.15;     this.tRadius = 3.15;
      this.target = [0, 0, 0]; this.tTarget = [0, 0, 0];

      this.modelMat = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
      this.floorY = -1.0;
      this.gpuPrims = [];
      this.gpuTextures = new Map();
      this.gridBuf = null;
      this.gridVertCount = 0;
      this.axisBuf = null;
      this.bboxBuf = null;

      this._buildGrid(-1.0);
      this._bindEvents();

      this._resizeObs = new ResizeObserver(() => this.resize());
      this._resizeObs.observe(canvas);
      this.resize();

      this._lastTime = performance.now();
      this._rafId = null;
      this._loop = this._loop.bind(this);
      this._startLoop();
    }

    _buildGrid(y) {
      const gl = this.gl;
      if (this.gridBuf) gl.deleteBuffer(this.gridBuf);
      if (this.axisBuf) gl.deleteBuffer(this.axisBuf);
      const lines = [];
      const half = 2.0, steps = 10, step = (half * 2) / steps;
      for (let i = 0; i <= steps; i++) {
        const p = -half + i * step;
        if (Math.abs(p) < 1e-4) continue;
        lines.push(-half, y, p, half, y, p);
        lines.push(p, y, -half, p, y, half);
      }
      this.gridBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.gridBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(lines), gl.STATIC_DRAW);
      this.gridVertCount = lines.length / 3;

      const axes = new Float32Array([
        -half, y + 0.001, 0, half, y + 0.001, 0,
        0, y + 0.001, -half, 0, y + 0.001, half
      ]);
      this.axisBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.axisBuf);
      gl.bufferData(gl.ARRAY_BUFFER, axes, gl.STATIC_DRAW);
    }

    _buildBBox(min, max) {
      const gl = this.gl;
      if (this.bboxBuf) gl.deleteBuffer(this.bboxBuf);
      const [x0, y0, z0] = min;
      const [x1, y1, z1] = max;
      const verts = new Float32Array([
        x0, y0, z0, x1, y0, z0,  x1, y0, z0, x1, y0, z1,  x1, y0, z1, x0, y0, z1,  x0, y0, z1, x0, y0, z0,
        x0, y1, z0, x1, y1, z0,  x1, y1, z0, x1, y1, z1,  x1, y1, z1, x0, y1, z1,  x0, y1, z1, x0, y1, z0,
        x0, y0, z0, x0, y1, z0,  x1, y0, z0, x1, y1, z0,  x1, y0, z1, x1, y1, z1,  x0, y0, z1, x0, y1, z1
      ]);
      this.bboxBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.bboxBuf);
      gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);
    }

    _clearModelGPU() {
      const gl = this.gl;
      for (const p of this.gpuPrims) {
        if (p.posBuf) gl.deleteBuffer(p.posBuf);
        if (p.normBuf) gl.deleteBuffer(p.normBuf);
        if (p.uvBuf) gl.deleteBuffer(p.uvBuf);
        if (p.colBuf) gl.deleteBuffer(p.colBuf);
        if (p.idxBuf) gl.deleteBuffer(p.idxBuf);
        if (p.edgeBuf) gl.deleteBuffer(p.edgeBuf);
      }
      this.gpuPrims = [];
      for (const tex of this.gpuTextures.values()) gl.deleteTexture(tex);
      this.gpuTextures.clear();
    }

    _loadTextureFromBlob(blob, texKey) {
      if (!blob) return;
      const gl = this.gl;
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => {
        try {
          if (this._disposed) return;
          const tex = gl.createTexture();
          gl.bindTexture(gl.TEXTURE_2D, tex);
          gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
          const canMip = this.isWebGL2 || (isPowerOf2(img.width) && isPowerOf2(img.height));
          if (canMip) {
            gl.generateMipmap(gl.TEXTURE_2D);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
          } else {
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          }
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          this.gpuTextures.set(texKey, tex);
        } finally {
          URL.revokeObjectURL(url);
        }
      };
      img.onerror = () => URL.revokeObjectURL(url);
      img.src = url;
    }

    loadParsedModel(parsed) {
      this._clearModelGPU();
      const gl = this.gl;

      // Normalize model to fit nicely inside [-1, 1] centered at origin
      const scale = 2.0 / Math.max(parsed.bounds.maxDim, 1e-6);
      const [cx, cy, cz] = parsed.bounds.center;
      this.modelMat = new Float32Array([
        scale, 0, 0, 0,
        0, scale, 0, 0,
        0, 0, scale, 0,
        -cx * scale, -cy * scale, -cz * scale, 1
      ]);

      const normMin = [
        (parsed.bounds.min[0] - cx) * scale,
        (parsed.bounds.min[1] - cy) * scale,
        (parsed.bounds.min[2] - cz) * scale
      ];
      const normMax = [
        (parsed.bounds.max[0] - cx) * scale,
        (parsed.bounds.max[1] - cy) * scale,
        (parsed.bounds.max[2] - cz) * scale
      ];
      this.floorY = normMin[1];
      this._buildGrid(this.floorY);
      this._buildBBox(normMin, normMax);

      // Load unique textures asynchronously
      const loadedKeys = new Set();
      for (let i = 0; i < parsed.primitives.length; i++) {
        const prim = parsed.primitives[i];
        const texKey = prim.material.textureIndex;
        if (texKey >= 0 && prim.material.textureBlob && !loadedKeys.has(texKey)) {
          loadedKeys.add(texKey);
          this._loadTextureFromBlob(prim.material.textureBlob, texKey);
        }

        const posBuf = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
        gl.bufferData(gl.ARRAY_BUFFER, prim.positions, gl.STATIC_DRAW);

        const normBuf = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, normBuf);
        gl.bufferData(gl.ARRAY_BUFFER, prim.normals, gl.STATIC_DRAW);

        let uvBuf = null;
        if (prim.uvs) {
          uvBuf = gl.createBuffer();
          gl.bindBuffer(gl.ARRAY_BUFFER, uvBuf);
          gl.bufferData(gl.ARRAY_BUFFER, prim.uvs, gl.STATIC_DRAW);
        }

        let colBuf = null;
        if (prim.colors) {
          colBuf = gl.createBuffer();
          gl.bindBuffer(gl.ARRAY_BUFFER, colBuf);
          gl.bufferData(gl.ARRAY_BUFFER, prim.colors, gl.STATIC_DRAW);
        }

        const idxBuf = gl.createBuffer();
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
        let idxType = gl.UNSIGNED_INT;
        let idxData = prim.indices;
        if (!this.hasUint32 && prim.positions.length / 3 <= 65535) {
          idxType = gl.UNSIGNED_SHORT;
          idxData = new Uint16Array(prim.indices);
        }
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idxData, gl.STATIC_DRAW);

        this.gpuPrims.push({
          posBuf, normBuf, uvBuf, colBuf, idxBuf,
          idxType,
          idxCount: idxData.length,
          rawIndices: prim.indices,
          edgeBuf: null,
          edgeCount: 0,
          edgeType: idxType,
          material: prim.material
        });
      }

      this.setView("iso", true);
    }

    _ensureEdgeBuffer(p) {
      if (p.edgeBuf) return;
      const gl = this.gl;
      const src = p.rawIndices;
      const triCount = Math.floor(src.length / 3);
      const use16 = !this.hasUint32 && p.idxType === gl.UNSIGNED_SHORT;
      const edges = use16 ? new Uint16Array(triCount * 6) : new Uint32Array(triCount * 6);
      let j = 0;
      for (let i = 0; i < triCount * 3; i += 3) {
        const a = src[i], b = src[i + 1], c = src[i + 2];
        edges[j++] = a; edges[j++] = b;
        edges[j++] = b; edges[j++] = c;
        edges[j++] = c; edges[j++] = a;
      }
      p.edgeBuf = gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, p.edgeBuf);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, edges, gl.STATIC_DRAW);
      p.edgeCount = edges.length;
      p.edgeType = use16 ? gl.UNSIGNED_SHORT : gl.UNSIGNED_INT;
    }

    setRenderMode(mode) { this.renderMode = mode; }
    setAutoRotate(v) { this.autoRotate = !!v; }
    setShowGrid(v) { this.showGrid = !!v; }
    setShowBBox(v) { this.showBBox = !!v; }
    setBgTheme(t) { if (BG_THEMES[t]) this.bgTheme = t; }
    setLightAngle(deg) { this.lightAngleDeg = Number(deg) || 0; }
    setPaused(p) {
      this.paused = !!p;
      if (!this.paused && !this._rafId && !this._disposed) {
        this._lastTime = performance.now();
        this._startLoop();
      }
    }

    setView(preset, immediate = false) {
      const views = {
        iso:    { theta: 0.65,            phi: 1.22, radius: 3.15 },
        front:  { theta: 0.0,             phi: Math.PI * 0.5, radius: 3.05 },
        back:   { theta: Math.PI,         phi: Math.PI * 0.5, radius: 3.05 },
        right:  { theta: Math.PI * 0.5,   phi: Math.PI * 0.5, radius: 3.05 },
        left:   { theta: -Math.PI * 0.5,  phi: Math.PI * 0.5, radius: 3.05 },
        top:    { theta: 0.0,             phi: 0.06, radius: 3.15 },
        bottom: { theta: 0.0,             phi: Math.PI - 0.06, radius: 3.15 }
      };
      const v = views[preset] || views.iso;
      this.tTheta = v.theta;
      this.tPhi = v.phi;
      this.tRadius = v.radius;
      this.tTarget = [0, 0, 0];
      if (immediate) {
        this.theta = this.tTheta;
        this.phi = this.tPhi;
        this.radius = this.tRadius;
        this.target = [0, 0, 0];
      }
    }

    resize() {
      const rect = this.canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(1, Math.floor(rect.width * dpr));
      const h = Math.max(1, Math.floor(rect.height * dpr));
      if (this.canvas.width !== w || this.canvas.height !== h) {
        this.canvas.width = w;
        this.canvas.height = h;
      }
    }

    captureScreenshot() {
      this._renderFrame(0);
      return this.canvas.toDataURL("image/png");
    }

    _bindEvents() {
      const el = this.canvas;
      let dragging = false;
      let mode = "orbit";
      let lastX = 0, lastY = 0;

      this._onPointerDown = (e) => {
        dragging = true;
        mode = (e.button === 2 || e.shiftKey) ? "pan" : "orbit";
        lastX = e.clientX; lastY = e.clientY;
        try { el.setPointerCapture(e.pointerId); } catch (err) {}
      };
      this._onPointerMove = (e) => {
        if (!dragging) return;
        const dx = e.clientX - lastX;
        const dy = e.clientY - lastY;
        lastX = e.clientX; lastY = e.clientY;
        if (mode === "orbit") {
          this.tTheta -= dx * 0.0085;
          this.tPhi = Math.max(0.05, Math.min(Math.PI - 0.05, this.tPhi - dy * 0.0085));
        } else {
          const panScale = this.tRadius * 0.0022;
          const sinT = Math.sin(this.theta), cosT = Math.cos(this.theta);
          this.tTarget[0] -= (dx * cosT) * panScale;
          this.tTarget[2] += (dx * sinT) * panScale;
          this.tTarget[1] += dy * panScale;
        }
      };
      this._onPointerUp = (e) => {
        dragging = false;
        try { el.releasePointerCapture(e.pointerId); } catch (err) {}
      };
      this._onWheel = (e) => {
        e.preventDefault();
        const factor = Math.exp(e.deltaY * 0.0012);
        this.tRadius = Math.max(0.85, Math.min(12.0, this.tRadius * factor));
      };
      this._onDblClick = () => this.setView("iso");
      this._onContext = (e) => e.preventDefault();

      el.addEventListener("pointerdown", this._onPointerDown);
      el.addEventListener("pointermove", this._onPointerMove);
      el.addEventListener("pointerup", this._onPointerUp);
      el.addEventListener("pointercancel", this._onPointerUp);
      el.addEventListener("wheel", this._onWheel, { passive: false });
      el.addEventListener("dblclick", this._onDblClick);
      el.addEventListener("contextmenu", this._onContext);
    }

    _startLoop() {
      this._rafId = requestAnimationFrame(this._loop);
    }

    _loop(now) {
      if (this._disposed || this.paused) {
        this._rafId = null;
        return;
      }
      const dt = Math.min(0.05, (now - this._lastTime) * 0.001);
      this._lastTime = now;
      this._renderFrame(dt);
      this._rafId = requestAnimationFrame(this._loop);
    }

    _renderFrame(dt) {
      const gl = this.gl;
      const w = this.canvas.width, h = this.canvas.height;
      if (w < 2 || h < 2) return;

      if (this.autoRotate && dt > 0) this.tTheta += dt * 0.42;

      const damp = 1.0 - Math.exp(-12.0 * (dt || 0.016));
      this.theta += (this.tTheta - this.theta) * damp;
      this.phi += (this.tPhi - this.phi) * damp;
      this.radius += (this.tRadius - this.radius) * damp;
      this.target[0] += (this.tTarget[0] - this.target[0]) * damp;
      this.target[1] += (this.tTarget[1] - this.target[1]) * damp;
      this.target[2] += (this.tTarget[2] - this.target[2]) * damp;

      const sinPhi = Math.sin(this.phi);
      const eye = [
        this.target[0] + this.radius * sinPhi * Math.sin(this.theta),
        this.target[1] + this.radius * Math.cos(this.phi),
        this.target[2] + this.radius * sinPhi * Math.cos(this.theta)
      ];

      const proj = mat4Perspective(40 * Math.PI / 180, w / h, 0.05, 80.0);
      const view = mat4LookAt(eye, this.target, [0, 1, 0]);
      const viewProj = mat4Mul(proj, view);

      const bg = BG_THEMES[this.bgTheme] || BG_THEMES.dark;
      gl.viewport(0, 0, w, h);
      gl.clearColor(bg[0], bg[1], bg[2], bg[3]);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

      // Grid & Axes
      if (this.showGrid && this.gridBuf) {
        gl.useProgram(this.lineProg);
        gl.uniformMatrix4fv(this.lineLoc.uMVP, false, viewProj);
        gl.enableVertexAttribArray(this.lineLoc.aPosition);

        gl.bindBuffer(gl.ARRAY_BUFFER, this.gridBuf);
        gl.vertexAttribPointer(this.lineLoc.aPosition, 3, gl.FLOAT, false, 0, 0);
        const gridAlpha = this.bgTheme === "light" ? [0.15, 0.18, 0.24, 0.25] : [1.0, 1.0, 1.0, 0.08];
        gl.uniform4fv(this.lineLoc.uColor, gridAlpha);
        gl.drawArrays(gl.LINES, 0, this.gridVertCount);

        gl.bindBuffer(gl.ARRAY_BUFFER, this.axisBuf);
        gl.vertexAttribPointer(this.lineLoc.aPosition, 3, gl.FLOAT, false, 0, 0);
        gl.uniform4fv(this.lineLoc.uColor, [0.90, 0.35, 0.35, 0.45]);
        gl.drawArrays(gl.LINES, 0, 2);
        gl.uniform4fv(this.lineLoc.uColor, [0.35, 0.60, 0.95, 0.45]);
        gl.drawArrays(gl.LINES, 2, 2);
      }

      // Draw Solid Mesh
      const drawSolid = this.renderMode !== "wireframe";
      const drawWire = this.renderMode === "wireframe" || this.renderMode === "wire_overlay";

      if (drawSolid && this.gpuPrims.length) {
        gl.useProgram(this.meshProg);
        gl.uniformMatrix4fv(this.meshLoc.uModel, false, this.modelMat);
        gl.uniformMatrix4fv(this.meshLoc.uViewProj, false, viewProj);
        gl.uniform3fv(this.meshLoc.uCameraPos, eye);

        const la = this.lightAngleDeg * Math.PI / 180;
        gl.uniform3f(this.meshLoc.uLightDir, Math.sin(la) * 0.85, 0.88, Math.cos(la) * 0.85);

        const shaderMode = this.renderMode === "clay" ? 1 : (this.renderMode === "normals" ? 2 : 0);
        gl.uniform1i(this.meshLoc.uMode, shaderMode);

        if (drawWire) {
          gl.enable(gl.POLYGON_OFFSET_FILL);
          gl.polygonOffset(1.0, 1.0);
        } else {
          gl.disable(gl.POLYGON_OFFSET_FILL);
        }

        for (let i = 0; i < this.gpuPrims.length; i++) {
          const p = this.gpuPrims[i];
          const mat = p.material;

          gl.bindBuffer(gl.ARRAY_BUFFER, p.posBuf);
          gl.enableVertexAttribArray(this.meshLoc.aPosition);
          gl.vertexAttribPointer(this.meshLoc.aPosition, 3, gl.FLOAT, false, 0, 0);

          gl.bindBuffer(gl.ARRAY_BUFFER, p.normBuf);
          gl.enableVertexAttribArray(this.meshLoc.aNormal);
          gl.vertexAttribPointer(this.meshLoc.aNormal, 3, gl.FLOAT, false, 0, 0);

          if (p.uvBuf) {
            gl.bindBuffer(gl.ARRAY_BUFFER, p.uvBuf);
            gl.enableVertexAttribArray(this.meshLoc.aUV);
            gl.vertexAttribPointer(this.meshLoc.aUV, 2, gl.FLOAT, false, 0, 0);
          } else {
            gl.disableVertexAttribArray(this.meshLoc.aUV);
            gl.vertexAttrib2f(this.meshLoc.aUV, 0, 0);
          }

          if (p.colBuf) {
            gl.bindBuffer(gl.ARRAY_BUFFER, p.colBuf);
            gl.enableVertexAttribArray(this.meshLoc.aColor);
            gl.vertexAttribPointer(this.meshLoc.aColor, 4, gl.FLOAT, false, 0, 0);
          } else {
            gl.disableVertexAttribArray(this.meshLoc.aColor);
            gl.vertexAttrib4f(this.meshLoc.aColor, 1, 1, 1, 1);
          }

          gl.uniform4fv(this.meshLoc.uBaseColor, mat.baseColorFactor);
          gl.uniform1f(this.meshLoc.uMetallic, mat.metallicFactor);
          gl.uniform1f(this.meshLoc.uRoughness, mat.roughnessFactor);

          const tex = mat.textureIndex >= 0 ? this.gpuTextures.get(mat.textureIndex) : null;
          if (tex && shaderMode === 0) {
            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D, tex);
            gl.uniform1i(this.meshLoc.uTex, 0);
            gl.uniform1f(this.meshLoc.uHasTex, 1.0);
          } else {
            gl.uniform1f(this.meshLoc.uHasTex, 0.0);
          }

          gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, p.idxBuf);
          gl.drawElements(gl.TRIANGLES, p.idxCount, p.idxType, 0);
        }
        gl.disable(gl.POLYGON_OFFSET_FILL);
      }

      // Draw Wireframe Lines
      if (drawWire && this.gpuPrims.length) {
        const mvp = mat4Mul(viewProj, this.modelMat);
        gl.useProgram(this.lineProg);
        gl.uniformMatrix4fv(this.lineLoc.uMVP, false, mvp);
        const wireCol = this.renderMode === "wireframe"
          ? [0.91, 0.78, 0.47, 0.85]
          : [0.91, 0.78, 0.47, 0.35];
        gl.uniform4fv(this.lineLoc.uColor, wireCol);
        gl.enableVertexAttribArray(this.lineLoc.aPosition);

        for (let i = 0; i < this.gpuPrims.length; i++) {
          const p = this.gpuPrims[i];
          this._ensureEdgeBuffer(p);
          gl.bindBuffer(gl.ARRAY_BUFFER, p.posBuf);
          gl.vertexAttribPointer(this.lineLoc.aPosition, 3, gl.FLOAT, false, 0, 0);
          gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, p.edgeBuf);
          gl.drawElements(gl.LINES, p.edgeCount, p.edgeType, 0);
        }
      }

      // Draw Bounding Box
      if (this.showBBox && this.bboxBuf) {
        gl.useProgram(this.lineProg);
        gl.uniformMatrix4fv(this.lineLoc.uMVP, false, viewProj);
        gl.uniform4fv(this.lineLoc.uColor, [0.25, 0.78, 0.45, 0.75]);
        gl.enableVertexAttribArray(this.lineLoc.aPosition);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.bboxBuf);
        gl.vertexAttribPointer(this.lineLoc.aPosition, 3, gl.FLOAT, false, 0, 0);
        gl.drawArrays(gl.LINES, 0, 24);
      }
    }

    dispose() {
      this._disposed = true;
      if (this._rafId) cancelAnimationFrame(this._rafId);
      if (this._resizeObs) this._resizeObs.disconnect();
      const el = this.canvas;
      el.removeEventListener("pointerdown", this._onPointerDown);
      el.removeEventListener("pointermove", this._onPointerMove);
      el.removeEventListener("pointerup", this._onPointerUp);
      el.removeEventListener("pointercancel", this._onPointerUp);
      el.removeEventListener("wheel", this._onWheel);
      el.removeEventListener("dblclick", this._onDblClick);
      el.removeEventListener("contextmenu", this._onContext);
      this._clearModelGPU();
      const gl = this.gl;
      if (this.gridBuf) gl.deleteBuffer(this.gridBuf);
      if (this.axisBuf) gl.deleteBuffer(this.axisBuf);
      if (this.bboxBuf) gl.deleteBuffer(this.bboxBuf);
    }
  }

  root.TripoViewer3D = TripoViewer3D;
})(typeof window !== "undefined" ? window : globalThis);
