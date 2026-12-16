import * as THREE from './three.module.js';
import { GLTFLoader } from './GLTFLoader.js';
import { EffectComposer } from './postprocessing/EffectComposer.js';
import { RenderPass } from './postprocessing/RenderPass.js';
import { UnrealBloomPass } from './postprocessing/UnrealBloomPass.js';
import { OutputPass } from './postprocessing/OutputPass.js';
import { BokehPass } from './postprocessing/BokehPass.js';
import { ShaderPass } from './postprocessing/ShaderPass.js';

const Q = new URLSearchParams(location.search);
const REEL = Q.get('mode') === 'reel';
const TAU = Math.PI * 2;

/* ============================== stadium params ============================== */
const S = {
  A: 68, B: 51,              // bowl inner edge (first row)
  track: { a: 66, b: 49 },   // athletics track outer edge
  lower: { rows: 26, depth: 0.85, rise: 0.52 },
  conc:  { depth: 2.6 },
  upper: { rows: 26, depth: 0.85, rise: 0.62 },
  facadeH: 27,
};

function ellPt(a, b, th) { return [a * Math.cos(th), b * Math.sin(th)]; }
function ellNrm(a, b, th) {
  const x = a * Math.cos(th), z = b * Math.sin(th);
  const nx = x / (a * a), nz = z / (b * b);
  const l = Math.hypot(nx, nz) || 1;
  return [nx / l, nz / l];
}
function ellOff(a, b, d, th) {
  const [x, z] = ellPt(a, b, th); const [nx, nz] = ellNrm(a, b, th);
  return [x + nx * d, z + nz * d, nx, nz];
}

/* --------- stepped ring (concrete terraces) ---------- */
function terraceGeometry(a, b, d0, h0, rows, depth, rise, seg = 320) {
  const pos = [], nor = [], idx = [];
  let v = 0;
  for (let r = 0; r <= rows; r++) {
    const d = d0 + r * depth, h = h0 + r * rise;
    for (let i = 0; i <= seg; i++) {
      const th = (i / seg) * TAU;
      const [x, z, nx, nz] = ellOff(a, b, d, th);
      pos.push(x, h, z); nor.push(0, 1, 0); v++;
    }
  }
  for (let r = 0; r < rows; r++) {
    const dA = r * (seg + 1), dB = (r + 1) * (seg + 1);
    for (let i = 0; i < seg; i++) {
      // tread
      idx.push(dA + i, dA + i + 1, dB + i, dA + i + 1, dB + i + 1, dB + i);
    }
  }
  // risers between rows
  for (let r = 0; r < rows; r++) {
    const d = d0 + (r + 1) * depth, hA = h0 + r * rise, hB = h0 + (r + 1) * rise;
    const base = pos.length / 3;
    for (let i = 0; i <= seg; i++) {
      const th = (i / seg) * TAU;
      const [x, z, nx, nz] = ellOff(a, b, d, th);
      pos.push(x, hA, z); nor.push(-nx, 0, -nz);
      pos.push(x, hB, z); nor.push(-nx, 0, -nz);
    }
    for (let i = 0; i < seg; i++) {
      const p = base + i * 2;
      idx.push(p, p + 2, p + 1, p + 1, p + 2, p + 3);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/* --------- seat placement ---------- */
function rowSeats(a, b, d, h, spacing, aisleEvery, aisleWide, seg = 1400) {
  const pts = [], cum = [0];
  for (let i = 0; i <= seg; i++) pts.push(ellOff(a, b, d, (i / seg) * TAU));
  for (let i = 1; i <= seg; i++) {
    cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  }
  const total = cum[seg], out = [];
  let s = 0.3, n = 0;
  while (s < total) {
    // binary search
    let lo = 0, hi = seg;
    while (lo < hi - 1) { const mid = (lo + hi) >> 1; if (cum[mid] <= s) lo = mid; else hi = mid; }
    const f = (s - cum[lo]) / Math.max(1e-6, cum[lo + 1] - cum[lo]);
    const p = pts[lo], q = pts[lo + 1];
    out.push({ x: p[0] + (q[0] - p[0]) * f, z: p[1] + (q[1] - p[1]) * f, nx: p[2], nz: p[3], y: h, th: (lo / seg) * TAU });
    n++;
    s += spacing;
    if (n % aisleEvery === 0) s += aisleWide;
  }
  return out;
}

/* --------- pitch texture ---------- */
/* ---- pitch macro layer: uneven tone + wear, no lines (lines are drawn in the
   shader at true 12 cm width so they stay crisp at the seated view) ---- */
function pitchMacro() {
  const w = 1024, h = 683;
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const x = c.getContext('2d');
  x.fillStyle = '#d8d8d8'; x.fillRect(0, 0, w, h);
  const blob = (cx, cy, r, a, col) => {
    const g = x.createRadialGradient(cx * w, cy * h, 0, cx * w, cy * h, r * w);
    g.addColorStop(0, 'rgba(' + col + ',' + a + ')'); g.addColorStop(1, 'rgba(' + col + ',0)');
    x.fillStyle = g; x.fillRect(0, 0, w, h);
  };
  for (let i = 0; i < 26; i++) blob(Math.random(), Math.random(), 0.06 + Math.random() * 0.16, 0.05 + Math.random() * 0.06, Math.random() > 0.5 ? '255,255,255' : '70,70,70');
  for (const sx of [0, 1]) {
    blob(sx ? 0.985 : 0.015, 0.5, 0.055, 0.30, '60,60,60');
    blob(sx ? 0.94 : 0.06, 0.42, 0.035, 0.16, '60,60,60');
    blob(sx ? 0.94 : 0.06, 0.58, 0.035, 0.16, '60,60,60');
  }
  for (const sy of [0, 1]) for (let i = 0; i < 14; i++) blob(0.06 + Math.random() * 0.88, sy ? 0.975 : 0.025, 0.02, 0.12, '60,60,60');
  const g2 = x.createLinearGradient(0, 0, 0, h);
  g2.addColorStop(0, 'rgba(40,40,40,.12)'); g2.addColorStop(0.5, 'rgba(255,255,255,.06)'); g2.addColorStop(1, 'rgba(40,40,40,.12)');
  x.fillStyle = g2; x.fillRect(0, 0, w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}
const _texLoader = new THREE.TextureLoader();
function grassTex(url, srgb) {
  const t = _texLoader.load(url);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const GRASS_COL = grassTex('grass_color.jpg', true);
const GRASS_NRM = grassTex('grass_normal.jpg', false);
const GRASS_MACRO = pitchMacro();

function pitchTexture() {
  const w = 2048, h = 1365, c = document.createElement('canvas');
  c.width = w; c.height = h;
  const x = c.getContext('2d');
  const m = 42;                       // touchline inset in px
  const gw = w * 0.055, gh = h * 0.24; // goal area size
  const bw = w * 0.145, bh = h * 0.52; // penalty area size

  // 1. base green
  x.fillStyle = '#235c37'; x.fillRect(0, 0, w, h);

  // 2. mowing stripes: soft-edged bands with their own tone
  const stripes = 26, band = w / stripes;
  for (let i = 0; i < stripes; i++) {
    const light = i % 2 === 0;
    const a = light ? '#38754f' : '#295c40';
    const b = light ? '#3d7d55' : '#2c6244';
    const g = x.createLinearGradient(i * band, 0, (i + 1) * band, 0);
    g.addColorStop(0, a); g.addColorStop(0.5, b); g.addColorStop(1, a);
    x.fillStyle = g; x.fillRect(i * band - 1, 0, band + 2, h);
  }

  // 2b. soften the band edges without killing the contrast
  {
    const tmp = document.createElement('canvas');
    tmp.width = Math.round(w / 6); tmp.height = Math.round(h / 6);
    tmp.getContext('2d').drawImage(c, 0, 0, tmp.width, tmp.height);
    x.globalAlpha = 0.85;
    x.imageSmoothingEnabled = true;
    x.drawImage(tmp, 0, 0, w, h);
    x.globalAlpha = 1;
  }

  // 3. large tonal variation so no area is one flat green
  const blobs = [
    [0.18, 0.30, 0.42, 'rgba(72,140,80,.16)'], [0.62, 0.22, 0.34, 'rgba(24,62,40,.20)'],
    [0.78, 0.66, 0.40, 'rgba(66,132,76,.14)'], [0.34, 0.74, 0.38, 'rgba(20,54,34,.22)'],
    [0.50, 0.48, 0.30, 'rgba(96,158,92,.10)'], [0.08, 0.82, 0.26, 'rgba(18,48,30,.20)'],
    [0.92, 0.14, 0.24, 'rgba(20,52,32,.18)']
  ];
  for (const [cx, cy, r, col] of blobs) {
    const g = x.createRadialGradient(cx * w, cy * h, 0, cx * w, cy * h, r * w);
    g.addColorStop(0, col); g.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = g; x.fillRect(0, 0, w, h);
  }

  // 4. grass grain: fine directional speckle
  for (let i = 0; i < 26000; i++) {
    const px = Math.random() * w, py = Math.random() * h;
    const t = Math.random();
    x.fillStyle = t < 0.45 ? 'rgba(120,180,110,' + (0.03 + Math.random() * 0.07) + ')'
                           : 'rgba(10,38,24,' + (0.03 + Math.random() * 0.08) + ')';
    x.fillRect(px, py, 1 + Math.random() * 2, 2 + Math.random() * 5);
  }

  // 5. wear: goalmouths, touchlines, centre
  function wear(cx, cy, rx, ry, alpha) {
    const g = x.createRadialGradient(cx, cy, 0, cx, cy, Math.max(rx, ry));
    g.addColorStop(0, 'rgba(126,116,74,' + alpha + ')');
    g.addColorStop(0.55, 'rgba(104,102,64,' + alpha * 0.5 + ')');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    x.save(); x.translate(cx, cy); x.scale(1, ry / Math.max(rx, ry));
    x.fillStyle = g; x.beginPath(); x.arc(0, 0, Math.max(rx, ry), 0, TAU); x.fill(); x.restore();
  }
  wear(m + gw * 0.9, h / 2, 150, 190, 0.34);
  wear(w - m - gw * 0.9, h / 2, 150, 190, 0.34);
  wear(w * 0.5, h * 0.5, 120, 110, 0.16);
  wear(m + 26, h * 0.22, 90, 60, 0.16);
  wear(m + 26, h * 0.78, 90, 60, 0.16);
  wear(w - m - 26, h * 0.22, 90, 60, 0.16);
  wear(w - m - 26, h * 0.78, 90, 60, 0.16);
  for (let i = 0; i < 2200; i++) {          // bare patches in the worn zones
    const zone = Math.random() < 0.5 ? [m + gw * 0.9, h / 2] : [w - m - gw * 0.9, h / 2];
    const px = zone[0] + (Math.random() - 0.5) * 300, py = zone[1] + (Math.random() - 0.5) * 360;
    x.fillStyle = 'rgba(150,138,96,' + (0.05 + Math.random() * 0.12) + ')';
    x.fillRect(px, py, 2 + Math.random() * 5, 2 + Math.random() * 6);
  }

  // 6. floodlight sheen pools
  for (const [cx, cy, r] of [[0.3, 0.36, 0.5], [0.72, 0.62, 0.46], [0.5, 0.12, 0.3]]) {
    const g = x.createRadialGradient(cx * w, cy * h, 0, cx * w, cy * h, r * w);
    g.addColorStop(0, 'rgba(196,236,206,.10)'); g.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = g; x.fillRect(0, 0, w, h);
  }

  // 7. off-white line paint, soft edged and slightly worn
  function paint(fn) {
    x.lineCap = 'butt';
    x.strokeStyle = 'rgba(232,231,214,.28)'; x.lineWidth = 11; fn();   // bleed
    x.strokeStyle = 'rgba(238,237,224,.92)'; x.lineWidth = 6;  fn();   // paint
  }
  const rect = (a, b, cc, d) => { x.beginPath(); x.rect(a, b, cc, d); x.stroke(); };
  paint(() => {
    rect(m, m, w - m * 2, h - m * 2);
    x.beginPath(); x.moveTo(w / 2, m); x.lineTo(w / 2, h - m); x.stroke();
    x.beginPath(); x.arc(w / 2, h / 2, h * 0.155, 0, TAU); x.stroke();
    rect(m, h / 2 - bh / 2, bw, bh);
    rect(w - m - bw, h / 2 - bh / 2, bw, bh);
    rect(m, h / 2 - gh / 2, gw, gh);
    rect(w - m - gw, h / 2 - gh / 2, gw, gh);
    x.beginPath(); x.arc(w / 2, h / 2, 9, 0, TAU); x.stroke();
    for (const sgn of [-1, 1]) {          // corner arcs
      const cx = sgn < 0 ? m : w - m;
      x.beginPath(); x.arc(cx, m, 26, 0, TAU); x.stroke();
      x.beginPath(); x.arc(cx, h - m, 26, 0, TAU); x.stroke();
    }
  });
  // 8. scuff the paint with grass speckle so it is not a clean vector line
  for (let i = 0; i < 5000; i++) {
    const px = Math.random() * w, py = Math.random() * h;
    x.fillStyle = 'rgba(35,92,55,' + (0.05 + Math.random() * 0.18) + ')';
    x.fillRect(px, py, 2 + Math.random() * 4, 1 + Math.random() * 3);
  }

  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}



function noiseMaps(size, scale, strength) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const x = c.getContext('2d');
  const img = x.createImageData(size, size);
  const h = new Float32Array(size * size);
  const rnd = (a, b) => { let s2 = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453; return s2 - Math.floor(s2); };
  for (let i = 0; i < size * size; i++) {
    const px = i % size, py = (i / size) | 0;
    let v = 0, amp = 0.5, f = scale;
    for (let o = 0; o < 3; o++) { v += amp * rnd(Math.floor(px / f), Math.floor(py / f)); amp *= 0.5; f = Math.max(1, f / 2); }
    h[i] = v;
  }
  for (let i = 0; i < size * size; i++) {
    const px = i % size, py = (i / size) | 0;
    const xl = h[py * size + ((px - 1 + size) % size)], xr = h[py * size + ((px + 1) % size)];
    const yu = h[((py - 1 + size) % size) * size + px], yd = h[((py + 1) % size) * size + px];
    const nx = (xl - xr) * strength, ny = (yu - yd) * strength;
    const l = Math.hypot(nx, ny, 1);
    const j = i * 4;
    img.data[j] = ((nx / l) * 0.5 + 0.5) * 255;
    img.data[j + 1] = ((ny / l) * 0.5 + 0.5) * 255;
    img.data[j + 2] = ((1 / l) * 0.5 + 0.5) * 255;
    img.data[j + 3] = 255;
  }
  x.putImageData(img, 0, 0);
  const nrm = new THREE.CanvasTexture(c);
  nrm.wrapS = nrm.wrapT = THREE.RepeatWrapping; nrm.repeat.set(6, 6);

  const rc = document.createElement('canvas'); rc.width = rc.height = size;
  const rx = rc.getContext('2d');
  const rimg = rx.createImageData(size, size);
  for (let i = 0; i < size * size; i++) {
    const v = 150 + (h[i] - 0.5) * 150;
    const j = i * 4;
    rimg.data[j] = rimg.data[j + 1] = rimg.data[j + 2] = Math.max(0, Math.min(255, v));
    rimg.data[j + 3] = 255;
  }
  rx.putImageData(rimg, 0, 0);
  const rgh = new THREE.CanvasTexture(rc);
  rgh.wrapS = rgh.wrapT = THREE.RepeatWrapping; rgh.repeat.set(6, 6);
  return { nrm, rgh };
}
const _noiseMaps = noiseMaps(256, 16, 2.2);

/* --------- surface grain: world-space speckle so no surface is a flat colour field ---------- */
function applyGrain(m, amp, freq) {
  if (!m || m.userData.grain) return;
  try { if (m.customProgramCacheKey && String(m.customProgramCacheKey()).indexOf('grasspitch') === 0) return; } catch (e) {}
  m.userData.grain = true;
  const key = 'grain' + amp + '_' + freq;
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vGW3;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGW3 = (modelMatrix * vec4(transformed,1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>',
        '#include <common>\nvarying vec3 vGW3;\n' +
        'float ghash(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233))) * 43758.5453); }')
      .replace('#include <color_fragment>',
        '#include <color_fragment>\n' +
        'float gn1 = ghash(floor(vGW3.xz * ' + freq + '));\n' +
        'float gn2 = ghash(floor(vGW3.xz * ' + (freq * 4.3) + '));\n' +
        'float gn3 = ghash(floor(vGW3.xy * ' + (freq * 11.0) + '));\n' +
        'float gn = 0.5 * gn1 + 0.3 * gn2 + 0.2 * gn3;\n' +
        'diffuseColor.rgb *= mix(1.0 - ' + amp + ' * 0.5, 1.0 + ' + amp + ' * 0.5, gn);');
  };
  m.customProgramCacheKey = () => key;
  m.needsUpdate = true;
}

function grainScene(root) {
  const seen = new Set();
  root.traverse((o) => {
    if (!o.isMesh) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of mats) {
      if (!m || seen.has(m) || !m.isMeshStandardMaterial) continue;
      seen.add(m);
      if (m.customProgramCacheKey && m.customProgramCacheKey() === 'grasspitch') continue;
      if (m.emissiveIntensity > 1) continue;
      const nm = (o.name || '').toLowerCase();
      if (nm.includes('concrete') || nm.includes('tier') || nm.includes('step') || nm.includes('steel')) {
        m.normalMap = _noiseMaps.nrm;
        m.roughnessMap = _noiseMaps.rgh;
        m.normalScale = new THREE.Vector2(0.9, 0.9);
        m.roughness = 0.86;
        m.needsUpdate = true;
      }
      let amp = 0.10, freq = 1.6;
      if (nm.includes('seat')) { amp = 0.07; freq = 6.0; }
      else if (nm.includes('board') || nm.includes('advert')) { amp = 0.09; freq = 2.4; }
      else if (nm.includes('concrete') || nm.includes('tier') || nm.includes('step')) { amp = 0.13; freq = 1.1; }
      applyGrain(m, amp, freq);
    }
  });
}

/* --------- canopy over the main stand ---------- */
function buildCanopy(scene) {
  const grp = new THREE.Group();
  const thA = Math.PI * 0.06, thB = Math.PI * 0.94;   // main stand arc (z > 0)
  const N = 90, M = 24;
  const inner = S.lower.rows * S.lower.depth + S.conc.depth + S.upper.rows * S.upper.depth - 20;
  const depthM = 54;
  const yEdge = 41.5, yBack = 50;
  const pos = [], idx = [], uv = [];
  for (let i = 0; i <= N; i++) {
    const th = thA + (thB - thA) * (i / N);
    for (let j = 0; j <= M; j++) {
      const v = j / M;
      const d = inner + depthM * v;
      const [x, z] = ellOff(S.A, S.B, d, th);
      // curve: rises toward the back, slight sag across
      const across = Math.sin(Math.PI * (i / N));
      const y = yEdge + (yBack - yEdge) * Math.pow(v, 1.25) - 2.6 * (1 - across) * v;
      pos.push(x, y, z); uv.push(i / N, v);
    }
  }
  for (let i = 0; i < N; i++) for (let j = 0; j < M; j++) {
    const a = i * (M + 1) + j, b = a + M + 1;
    idx.push(a, b, a + 1, a + 1, b, b + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  const topMat = new THREE.MeshStandardMaterial({ color: 0x3c4a5c, roughness: 0.7, metalness: 0.25, side: THREE.FrontSide });
  const roof = new THREE.Mesh(g, topMat);
  grp.add(roof);
  const underG = g.clone();
  const underMat = new THREE.MeshStandardMaterial({ color: 0xe8eef6, roughness: 0.55, metalness: 0.08, side: THREE.BackSide,
    emissive: 0x9fb6cc, emissiveIntensity: 0.35 });
  const under = new THREE.Mesh(underG, underMat);
  under.position.y = -0.06;
  grp.add(under);

  // ribs under the roof
  const ribMat = new THREE.MeshStandardMaterial({ color: 0xb9c4d0, roughness: 0.6, metalness: 0.2 });
  for (let i = 0; i <= N; i += 3) {
    const th = thA + (thB - thA) * (i / N);
    const across = Math.sin(Math.PI * (i / N));

    /* Far tiers: real seat geometry only for the nearest rows. Beyond that the
       bowl is painted with a generated seat-field ribbon (row structure, seat
       shape, block colours), which is both cheaper and steadier at distance. */
    const pts = [];
    for (let j = 0; j <= M; j++) {
      const v = j / M, d = inner + depthM * v;
      const [x, z] = ellOff(S.A, S.B, d, th);
      const y = yEdge + (yBack - yEdge) * Math.pow(v, 1.25) - 2.6 * (1 - across) * v - 0.55;
      pts.push(new THREE.Vector3(x, y, z));
    }
    const curve = new THREE.CatmullRomCurve3(pts);
    const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 16, 0.32, 5, false), ribMat);
    grp.add(tube);
  }
  // fascia along leading edge
  const fasciaMat = new THREE.MeshStandardMaterial({ color: 0xdfe8f2, roughness: 0.4, metalness: 0.2, emissive: 0x8fb0cc, emissiveIntensity: 0.45 });
  const fpts = [];
  for (let i = 0; i <= N; i++) {
    const th = thA + (thB - thA) * (i / N);
    const [x, z] = ellOff(S.A, S.B, inner, th);
    fpts.push(new THREE.Vector3(x, yEdge + 0.1, z));
  }
  const fc = new THREE.CatmullRomCurve3(fpts);
  const fascia = new THREE.Mesh(new THREE.TubeGeometry(fc, 120, 1.1, 6, false), fasciaMat);
  grp.add(fascia);

  // lotus columns at the back edge
  const colMat = new THREE.MeshStandardMaterial({ color: 0x9aa6b3, roughness: 0.7, metalness: 0.15 });
  for (let k = 0; k < 18; k++) {
    const th = thA + (thB - thA) * ((k + 0.5) / 18);
    const [x, z] = ellOff(S.A, S.B, inner + depthM - 1.5, th);
    const h = yBack + 0.6;
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 1.5, h, 10), colMat);
    col.position.set(x, h / 2, z); grp.add(col);
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 1.05, 3.2, 12), colMat);
    cap.position.set(x, h - 1.4, z); grp.add(cap);
  }
  // rear wall + struts so the canopy connects to the stand it covers
  {
    const wallPos = [], wallIdx = [];
    for (let i = 0; i <= N; i++) {
      const th = thA + (thB - thA) * (i / N);
      const [x, z] = ellOff(S.A, S.B, inner + depthM, th);
      wallPos.push(x, 0, z, x, yBack - 0.4, z);
    }
    for (let i = 0; i < N; i++) {
      const a = i * 2;
      wallIdx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
    const wg = new THREE.BufferGeometry();
    wg.setAttribute('position', new THREE.Float32BufferAttribute(wallPos, 3));
    wg.setIndex(wallIdx); wg.computeVertexNormals();
    const rearWall = new THREE.Mesh(wg, new THREE.MeshStandardMaterial({ color: 0x1b2431, roughness: 0.9, side: THREE.DoubleSide }));
    scene.add(rearWall);
    grp.userData.rearWall = rearWall;

    const strutMat = new THREE.MeshStandardMaterial({ color: 0x2b3646, roughness: 0.7, metalness: 0.3 });
    for (let i = 2; i <= N - 2; i += 6) {
      const th = thA + (thB - thA) * (i / N);
      const [x0, z0] = ellOff(S.A, S.B, inner + depthM, th);
      const [x1, z1] = ellOff(S.A, S.B, inner + depthM * 0.42, th);
      const across = Math.sin(Math.PI * (i / N));
      const yTop = yEdge + (yBack - yEdge) * Math.pow(0.42, 1.25) - 2.6 * (1 - across) * 0.42 - 0.6;
      const a = new THREE.Vector3(x0, 20, z0), b = new THREE.Vector3(x1, yTop, z1);
      const mid = a.clone().add(b).multiplyScalar(0.5);
      const len = a.distanceTo(b);
      const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, len, 6), strutMat);
      strut.position.copy(mid);
      strut.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
      grp.add(strut);
    }
  }
  scene.add(grp);
  return grp;
}

/* ============================== build stadium ============================== */
const SECTIONS = [
  { id: 'vip',   name: 'المقصورة الرئيسية', sub: 'تحت المظلة · منتصف الملعب', tier: 'vip',   price: 1200, color: 0xd8b25e, a0: 0.34, a1: 0.66 },
  { id: 'first', name: 'الدرجة الأولى',     sub: 'تحت المظلة · على خط التماس', tier: 'first', price: 450,  color: 0x3f8fd6, a0: 0.12, a1: 0.34 },
  { id: 'first2',name: 'الدرجة الأولى',     sub: 'تحت المظلة · الجهة التانية', tier: 'first', price: 450,  color: 0x3f8fd6, a0: 0.66, a1: 0.88 },
  { id: 'upper', name: 'المدرج العلوي',     sub: 'الدور التاني · منظر كامل للملعب', tier: 'upper', price: 250, color: 0x2f6ea8, a0: 0, a1: 1 },
  { id: 'lower', name: 'المدرج السفلي',     sub: 'قريب من الملعب · قدام المضمار', tier: 'lower', price: 150, color: 0x27537d, a0: 0, a1: 1 },
];

const BOWL_POLY = [[-66.6, -97.92], [-64.82, -100.56], [-54.44, -89.86], [-48.12, -93.15], [-40.64, -96.87], [-32.49, -99.29], [-24.71, -100.35], [-16.67, -100.08], [-7.8, -100.03], [-6.34, -107.73], [-0.93, -107.02], [-2.05, -99.36], [3.32, -97.77], [10.84, -94.53], [17.43, -90.6], [24.25, -85.86], [30.0, -80.4], [34.44, -75.19], [49.81, -79.45], [52.02, -72.85], [37.44, -67.54], [38.67, -57.4], [39.44, -47.13], [39.61, -37.77], [39.38, -24.35], [38.68, -14.64], [37.53, -4.11], [35.79, 5.25], [33.95, 13.92], [31.4, 23.41], [27.93, 33.35], [23.23, 45.61], [15.44, 62.6], [27.14, 73.09], [22.28, 78.64], [10.15, 69.22], [-1.69, 74.06], [-7.44, 76.23], [-13.46, 77.82], [-20.45, 78.85], [-27.32, 79.05], [-35.05, 79.21], [-36.93, 86.86], [-41.13, 86.45], [-39.56, 78.15], [-47.08, 75.66], [-54.21, 72.9], [-60.36, 69.5], [-65.53, 66.09], [-70.3, 62.2], [-74.31, 57.96], [-79.04, 52.9], [-92.77, 58.17], [-94.51, 52.76], [-122.23, 65.05], [-117.14, 73.34], [-109.88, 83.45], [-101.56, 92.72], [-92.29, 101.03], [-82.17, 108.29], [-71.32, 114.4], [-59.87, 119.3], [-47.96, 122.93], [-35.72, 125.24], [-23.3, 126.21], [-10.86, 125.82], [1.47, 124.09], [13.54, 121.03], [25.21, 116.68], [36.34, 111.08], [46.79, 104.31], [56.48, 96.49], [66.57, 87.1], [73.67, 76.81], [81.81, 65.7], [88.88, 53.87], [94.8, 41.43], [99.51, 28.48], [103.0, 15.16], [105.2, 1.55], [106.12, -12.2], [105.74, -25.97], [104.06, -39.65], [100.75, -57.78], [94.94, -75.37], [87.65, -91.31], [76.54, -106.04], [63.37, -118.95], [48.43, -129.77], [33.85, -138.28], [16.39, -144.25], [-1.75, -147.59], [-20.18, -148.22], [-38.51, -146.1], [-58.88, -138.74], [-75.4, -131.11], [-88.93, -120.4], [-66.6, -97.92]];

/* radial sampling of the real OSM seating footprint */
function bowlRadial(poly, seg) {
  const n = poly.length, out = [];
  for (let i = 0; i <= seg; i++) {
    const th = (i / seg) * TAU;
    const dx = Math.cos(th), dz = Math.sin(th);
    let rmin = Infinity, rmax = -Infinity;
    for (let k = 0; k < n; k++) {
      const a = poly[k], b = poly[(k + 1) % n];
      const ex = b[0] - a[0], ez = b[1] - a[1];
      const den = dx * ez - dz * ex;
      if (Math.abs(den) < 1e-9) continue;
      const t = (a[0] * ez - a[1] * ex) / den;
      const u = (a[0] * dz - a[1] * dx) / den;
      if (t > 0 && u >= -0.001 && u <= 1.001) {
        if (t < rmin) rmin = t;
        if (t > rmax) rmax = t;
      }
    }
    if (!isFinite(rmin) || !isFinite(rmax)) { out.push(null); continue; }
    out.push({ th, rin: rmin, rout: rmax, depth: rmax - rmin });
  }
  return out;
}

function applyGrass(m) {
        m.color = new THREE.Color(0xffffff);
        m.emissive = new THREE.Color(0x000000); m.emissiveIntensity = 0.0;
        m.roughness = 0.68; m.metalness = 0.04;
        m.onBeforeCompile = (sh) => {
          sh.uniforms.uPitch = { value: GRASS_MACRO };
          sh.uniforms.uGrass = { value: GRASS_COL };
          sh.uniforms.uGrassN = { value: GRASS_NRM };
          sh.uniforms.uNStr = { value: 1.0 };
          sh.uniforms.uTile = { value: 2.6 };
          sh.uniforms.uBandM = { value: 5.2 };
          sh.vertexShader = sh.vertexShader
            .replace('#include <common>', '#include <common>\nvarying vec3 vGW;')
            .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGW = (modelMatrix * vec4(transformed,1.0)).xyz;');
          sh.fragmentShader = sh.fragmentShader
            .replace('#include <common>', '#include <common>\n' +
              'varying vec3 vGW;\n' +
              'uniform sampler2D uPitch, uGrass, uGrassN;\n' +
              'uniform float uNStr, uTile, uBandM;\n' +
              'vec2 gPr; float gBand;\n' +
              'float segD(vec2 p, vec2 a, vec2 b){ vec2 pa=p-a, ba=b-a; float h=clamp(dot(pa,ba)/max(dot(ba,ba),1e-6),0.0,1.0); return length(pa-ba*h); }\n' +
              'float band1(float d, float hw){ return 1.0 - smoothstep(hw, hw+0.022, abs(d)); }\n' +
              'float pitchLine(vec2 p){ float hw=0.062; float L=0.0;\n' +
              '  L=max(L, band1(abs(p.y)-34.94, hw) * step(abs(p.x),52.44));\n' +
              '  L=max(L, band1(abs(p.x)-52.44, hw) * step(abs(p.y),34.94));\n' +
              '  L=max(L, band1(p.x, hw) * step(abs(p.y),34.94));\n' +
              '  L=max(L, band1(length(p)-9.15, hw));\n' +
              '  L=max(L, band1(length(p), 0.13));\n' +
              '  for(int s=0;s<2;s++){ float sx = s==0 ? -1.0 : 1.0;\n' +
              '    L=max(L, band1(segD(p, vec2(sx*36.0,-20.16), vec2(sx*36.0,20.16)), hw));\n' +
              '    L=max(L, band1(segD(p, vec2(sx*36.0, 20.16), vec2(sx*52.44,20.16)), hw));\n' +
              '    L=max(L, band1(segD(p, vec2(sx*36.0,-20.16), vec2(sx*52.44,-20.16)), hw));\n' +
              '    L=max(L, band1(segD(p, vec2(sx*47.0,-9.16), vec2(sx*47.0,9.16)), hw));\n' +
              '    L=max(L, band1(segD(p, vec2(sx*47.0, 9.16), vec2(sx*52.44,9.16)), hw));\n' +
              '    L=max(L, band1(segD(p, vec2(sx*47.0,-9.16), vec2(sx*52.44,-9.16)), hw));\n' +
              '    L=max(L, band1(length(p-vec2(sx*41.5,0.0)), 0.12));\n' +
              '    L=max(L, band1(length(p-vec2(sx*41.5,0.0))-9.15, hw) * step(abs(p.x),36.0));\n' +
              '    L=max(L, band1(length(p-vec2(sx*52.44, 34.94))-1.0, hw));\n' +
              '    L=max(L, band1(length(p-vec2(sx*52.44,-34.94))-1.0, hw));\n' +
              '  }\n' +
              '  return clamp(L,0.0,1.0); }\n')
            .replace('#include <clipping_planes_fragment>',
              '#include <clipping_planes_fragment>\n' +
              '{\n' +
              '  vec2 pw0 = vec2(vGW.x, vGW.z);\n' +
              '  float ca0 = cos(0.17), sa0 = sin(0.17);\n' +
              '  gPr = vec2(pw0.x*ca0 - pw0.y*sa0, pw0.x*sa0 + pw0.y*ca0);\n' +
              '  gBand = step(0.5, fract((gPr.y + sin(gPr.x*0.021)*1.1 + sin(gPr.x*0.007+1.7)*2.3) / uBandM));\n' +
              '}\n')
            .replace('#include <normal_fragment_begin>',
              '#include <normal_fragment_begin>\n' +
              '{\n' +
              '  vec2 g2 = gPr / uTile;\n' +
              '  g2.y *= (gBand > 0.5) ? -1.0 : 1.0;\n' +
              '  vec3 gN = texture2D(uGrassN, g2).xyz * 2.0 - 1.0;\n' +
              '  vec3 wn = normalize(vec3(gN.x*uNStr, 1.0, -gN.y*uNStr));\n' +
              '  normal = normalize((viewMatrix * vec4(wn, 0.0)).xyz);\n' +
              '}\n')
            .replace('#include <color_fragment>',
              '#include <color_fragment>\n' +
              'vec2 puv = vec2((gPr.x + 52.5) / 105.0, (gPr.y + 35.0) / 70.0);\n' +
              'float onPitch = step(0.0,puv.x)*step(puv.x,1.0)*step(0.0,puv.y)*step(puv.y,1.0);\n' +
              'vec2 guv = gPr / uTile;\n' +
              'vec3 det = texture2D(uGrass, guv).rgb;\n' +
              'vec3 det2 = texture2D(uGrass, guv*0.41 + vec2(0.37,0.71)).rgb;\n' +
              'det = det*0.74 + det2*0.26;\n' +
              'vec3 macro = texture2D(uPitch, puv).rgb;\n' +
              'float tone = mix(0.86, 1.14, gBand);\n' +
              'vec3 grass = det * macro * tone * 0.86;\n' +
              'grass = mix(vec3(dot(grass, vec3(0.299,0.587,0.114))), grass, 0.78);\n' +
              'grass *= vec3(0.82, 1.02, 0.92);\n' +
              'float L = pitchLine(gPr) * onPitch;\n' +
              'float nl = dot(det, vec3(0.333));\n' +
              'L *= 0.55 + 0.75*smoothstep(0.02,0.30,nl);\n' +
              'vec3 paint = vec3(0.90, 0.885, 0.79);\n' +
              'grass = mix(grass, paint, clamp(L,0.0,1.0));\n' +
              'diffuseColor.rgb = mix(vec3(0.030,0.042,0.036), grass, onPitch);\n');
        };
        m.customProgramCacheKey = () => 'grasspitch2';
}

function buildStadium(scene) {
  const out = { seatData: [], sectionOf: [] };
  const SEG = 720;
  const rad = bowlRadial(BOWL_POLY, SEG);
  const isGap = i => !rad[i] || rad[i].depth < 2.5;

  /* ---------- ground, pitch, track ---------- */
  const ground = new THREE.Mesh(new THREE.CircleGeometry(560, 64),
    new THREE.MeshStandardMaterial({ color: 0x0a1017, roughness: 0.95 }));
  ground.rotation.x = -Math.PI / 2; ground.position.y = -0.4; scene.add(ground);
  const apron = new THREE.Mesh(new THREE.CircleGeometry(300, 64),
    new THREE.MeshStandardMaterial({ color: 0x241f18, roughness: 0.95 }));
  apron.rotation.x = -Math.PI / 2; apron.position.y = -0.37; scene.add(apron);

  const PITCH_ROT = -0.17;
  const _pm = new THREE.MeshStandardMaterial({ roughness: 0.62, metalness: 0.03 });
  applyGrass(_pm);
  const pitch = new THREE.Mesh(new THREE.PlaneGeometry(105, 70), _pm);
  pitch.rotation.x = -Math.PI / 2; pitch.rotation.z = PITCH_ROT; pitch.position.y = 0.02; scene.add(pitch);

  {
    const trackMat = new THREE.MeshStandardMaterial({ color: NIGHT ? 0x1a2028 : 0xb43a8a, roughness: 0.86, metalness: 0.02,
      emissive: 0x6a1449, emissiveIntensity: 0.95, side: THREE.DoubleSide });
    const pos = [], nor = [], idx = [];
    const rx = 57.5, rz = 39.5, r2x = 68, r2z = 51;
    for (let i = 0; i <= 240; i++) {
      const th = (i / 240) * TAU;
      const c = Math.cos(th), s = Math.sin(th);
      const u = Math.pow(Math.abs(c), 0.35), v = Math.pow(Math.abs(s), 0.35);
      const ix = Math.sign(c) * rx * u, iz = Math.sign(s) * rz * v;
      const ox = Math.sign(c) * r2x * u, oz = Math.sign(s) * r2z * v;
      const cr = Math.cos(PITCH_ROT), sr = Math.sin(PITCH_ROT);
      pos.push(ix * cr - iz * sr, 0.06, ix * sr + iz * cr, ox * cr - oz * sr, 0.06, ox * sr + oz * cr);
      nor.push(0, 1, 0, 0, 1, 0);
    }
    for (let i = 0; i < 240; i++) { const a2 = i * 2; idx.push(a2, a2 + 2, a2 + 1, a2 + 1, a2 + 2, a2 + 3); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setIndex(idx);
    scene.add(new THREE.Mesh(g, trackMat));
  }
  buildPerimeter(scene);

  /* ---------- terraces from the real footprint ---------- */
  const ROWS_L = 22, ROWS_U = 26, ROWS = ROWS_L + ROWS_U;
  const RISE_L = 0.50, RISE_U = 0.60, DEPTH = 0.85, BAND = 4.0;
  const TOT = ROWS * DEPTH + BAND;
  const concMat = new THREE.MeshStandardMaterial({ color: 0x2a3444, roughness: 0.9, metalness: 0.02 });
  const heightAt = (row) => row < ROWS_L ? 0.4 + row * RISE_L : 11.4 + 0.1 + (row - ROWS_L) * RISE_U;
  const ringAt = (f) => {
    const pts = [];
    for (let i = 0; i <= SEG; i++) {
      const r = rad[i];
      if (!r) { pts.push(null); continue; }
      const rr = r.rin + f * TOT;
      pts.push([Math.cos(r.th) * rr, -Math.sin(r.th) * rr, r.th]);
    }
    return pts;
  };
  function buildTerrace(row, mat) {
    const A2 = ringAt((row * DEPTH) / TOT), B2 = ringAt(((row + 1) * DEPTH) / TOT);
    const hA = heightAt(row), hB = heightAt(row + 1);
    const pos = [], idx = [];
    for (let i = 0; i < SEG; i++) {
      if (!A2[i] || !A2[i + 1] || !B2[i] || !B2[i + 1] || isGap(i) || isGap(i + 1)) continue;
      const a0 = A2[i], a1 = A2[i + 1], b0 = B2[i], b1 = B2[i + 1];
      const o = pos.length / 3;
      pos.push(a0[0], hA, a0[1], a1[0], hA, a1[1], b0[0], hB, b0[1], b1[0], hB, b1[1]);
      idx.push(o, o + 1, o + 2, o + 1, o + 3, o + 2);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx); g.computeVertexNormals();
    scene.add(new THREE.Mesh(g, mat));
  }
  for (let r = 0; r < ROWS; r++) buildTerrace(r, concMat);

  /* dark band + suite boxes between the tiers */
  {
    const bandMat = new THREE.MeshStandardMaterial({ color: 0x0e131a, roughness: 0.95, side: THREE.DoubleSide });
    const A2 = ringAt((ROWS_L * DEPTH) / TOT), B2 = ringAt((ROWS_L * DEPTH + BAND) / TOT);
    const pos = [], idx = [];
    for (let i = 0; i < SEG; i++) {
      if (!A2[i] || !A2[i + 1] || !B2[i] || !B2[i + 1] || isGap(i) || isGap(i + 1)) continue;
      const o = pos.length / 3;
      pos.push(A2[i][0], 11.4, A2[i][1], A2[i + 1][0], 11.4, A2[i + 1][1],
               B2[i][0], 11.4, B2[i][1], B2[i + 1][0], 11.4, B2[i + 1][1]);
      idx.push(o, o + 1, o + 2, o + 1, o + 3, o + 2);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx); g.computeVertexNormals();
    scene.add(new THREE.Mesh(g, bandMat));
    // glass-fronted boxes with depth
    const boxMat = new THREE.MeshStandardMaterial({ color: 0x121a24, roughness: 0.5, metalness: 0.2, emissive: 0x1b2c3d, emissiveIntensity: 0.5 });
    const glassMat = new THREE.MeshStandardMaterial({ color: 0x2a4a63, roughness: 0.25, metalness: 0.4, emissive: 0x2e5f80, emissiveIntensity: 0.7 });
    for (let i = 0; i < SEG; i += 12) {
      const p = A2[i];
      if (!p || isGap(i)) continue;
      const q = A2[Math.min(SEG, i + 6)];
      if (!q) continue;
      const dx = q[0] - p[0], dz = q[1] - p[1], l = Math.hypot(dx, dz) || 1;
      const bx = new THREE.Mesh(new THREE.BoxGeometry(l, 2.6, 3.2), boxMat);
      bx.position.set((p[0] + q[0]) / 2, 12.0, (p[1] + q[1]) / 2);
      bx.rotation.y = Math.atan2(dx, dz);
      scene.add(bx);
      const gl = new THREE.Mesh(new THREE.PlaneGeometry(l * 0.92, 1.8), glassMat);
      gl.position.set((p[0] + q[0]) / 2 - dx / l * 0.1, 12.1, (p[1] + q[1]) / 2 - dz / l * 0.1);
      gl.rotation.y = Math.atan2(dx, dz) + Math.PI / 2;
      scene.add(gl);
    }
  }

  /* ---------- seats: every seat its own instance ---------- */
  const seatMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.62, metalness: 0.04, emissive: 0x0a0d14, emissiveIntensity: 0.35 });
  const seatBackG = new THREE.BoxGeometry(0.5, 0.56, 0.09);
  const seatPanG = new THREE.BoxGeometry(0.5, 0.09, 0.44);
  const YEL = new THREE.Color(0xd8ad33), WHT = new THREE.Color(0xdedbd0), ORG = new THREE.Color(0xd06a2a);
  const allSeats = [];
  const AISLE_EVERY = 26, AISLE_W = 2.2;
  for (let r = 0; r < ROWS; r++) {
    const ring = ringAt((r * DEPTH) / TOT);
    const h = heightAt(r) + 0.44;
    let k = 0;
    for (let i = 0; i < SEG; i++) {
      const p = ring[i], q = ring[i + 1];
      if (!p || !q || isGap(i) || isGap(i + 1)) continue;
      const dx = q[0] - p[0], dz = q[1] - p[1], len = Math.hypot(dx, dz);
      if (len < 1e-6) continue;
      let s = 0;
      while (s < len) {
        const t = s / len;
        allSeats.push({
          x: p[0] + dx * t, z: p[1] + dz * t,
          nx: -dz / len, nz: dx / len,
          y: h, th: p[2], tier: r < ROWS_L ? 'lower' : 'upper', rr: r,
        });
        k++;
        s += 0.56;
        if (k % AISLE_EVERY === 0) s += AISLE_W;
      }
    }
  }
  const N = allSeats.length;
  const backs = new THREE.InstancedMesh(seatBackG, seatMat, N);
  const pans = new THREE.InstancedMesh(seatPanG, seatMat, N);
  const col = new THREE.Color();
  const m4 = new THREE.Matrix4(), qt = new THREE.Quaternion(), upv = new THREE.Vector3(0, 1, 0);
  allSeats.forEach((p, i) => {
    const yaw = Math.atan2(-p.nx, -p.nz);
    qt.setFromAxisAngle(upv, yaw);
    m4.compose(new THREE.Vector3(p.x, p.y + 0.24, p.z), qt, new THREE.Vector3(1, 1, 1));
    backs.setMatrixAt(i, m4);
    m4.compose(new THREE.Vector3(p.x - p.nx * 0.13, p.y, p.z - p.nz * 0.13), qt, new THREE.Vector3(1, 1, 1));
    pans.setMatrixAt(i, m4);
    let base = (Math.floor(p.rr / 4) % 2 === 0) ? YEL : WHT;
    if (p.tier === 'upper') base = (p.rr % 6 < 3) ? YEL : WHT;
    if (p.tier === 'lower' && p.rr >= 4 && p.rr <= 9 && Math.abs(p.z) > 40 && p.z > 0) base = ORG;  // VIP block
    col.copy(base).multiplyScalar(0.97 + 0.04 * Math.random());
    backs.setColorAt(i, col); pans.setColorAt(i, col);
    p.section = sectionFor(p);
    out.sectionOf.push(p.section);
  });
  scene.add(backs); scene.add(pans);
  out.seats = { backs, pans };
  out.allSeats = allSeats;
  out.seatCount = N;

  /* ---------- sponsor boards around the pitch ---------- */
  {
    const cv = document.createElement('canvas'); cv.width = 2048; cv.height = 96;
    const cx = cv.getContext('2d');
    cx.fillStyle = '#1f6bb8'; cx.fillRect(0, 0, 2048, 96);
    const words = ['CAIRO BANK', 'NILE TELECOM', 'AL MASRY STEEL', 'DELTA AIR', 'EGYPTAIR', 'PETROJET', 'ORASCOM', 'TOTAL'];
    cx.font = 'bold 52px sans-serif'; cx.textBaseline = 'middle';
    for (let i = 0; i < 8; i++) {
      cx.fillStyle = i % 2 ? '#e8eef6' : '#ffd34d';
      cx.fillText(words[i], i * 256 + 18, 50);
    }
    /* chalk is never clean: chip it with small dark specks */
  for (let i = 0; i < 900; i++) {
    g.fillStyle = 'rgba(24,44,18,' + (0.25 + Math.random() * 0.5) + ')';
    g.fillRect(Math.random() * W, Math.random() * H, 1 + Math.random() * 3, 1 + Math.random() * 3);
  }
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
    const bMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.55, metalness: 0.02,
      emissive: 0x2f5c96, emissiveIntensity: 1.5, side: THREE.DoubleSide });
    const n = 72, inst = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), bMat, n);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion();
    const WALL_RX = 59.0, WALL_RZ = 41.5, WALL_H = 0.78, WALL_T = 0.45, BASE = 0.34;
    for (let i = 0; i < n; i++) {
      const th = (i / n) * TAU;
      const u = Math.pow(Math.abs(Math.cos(th)), 0.35), v = Math.pow(Math.abs(Math.sin(th)), 0.35);
      const x0 = Math.sign(Math.cos(th)) * (WALL_RX - 0.07) * u, z0 = Math.sign(Math.sin(th)) * (WALL_RZ - 0.07) * v;
      const cr = Math.cos(PITCH_ROT), sr = Math.sin(PITCH_ROT);
      const x = x0 * cr - z0 * sr, z = x0 * sr + z0 * cr;
      q.setFromAxisAngle(upv, Math.atan2(x, z) + Math.PI);
      m.compose(new THREE.Vector3(x, BASE + WALL_H + 0.62, z), q, new THREE.Vector3(3.9, 1.24, 1));
      inst.setMatrixAt(i, m);
    }
    scene.add(inst);
    /* its own light so the board ring reads blue at night */
    for (let i = 0; i < 6; i++) {
      const th = (i / 6) * TAU + 0.3;
      const u = Math.pow(Math.abs(Math.cos(th)), 0.35), v = Math.pow(Math.abs(Math.sin(th)), 0.35);
      const bx = Math.sign(Math.cos(th)) * 50 * u, bz = Math.sign(Math.sin(th)) * 33 * v;
      const bl = new THREE.PointLight(0xdfeaff, NIGHT ? 200 : 0, 34, 1.6);   /* six pitch-edge lamps: they were the two blown-out pools in daylight */
      bl.position.set(bx, BASE + 2.6, bz);
      scene.add(bl);
    }

    /* low concrete wall the boards stand on: pitch grass ends here */
    {
      const N2 = 240, pos = [], idx = [];
      const cr = Math.cos(PITCH_ROT), sr = Math.sin(PITCH_ROT);
      for (let i = 0; i <= N2; i++) {
        const th = (i / N2) * TAU, c = Math.cos(th), sn = Math.sin(th);
        const u = Math.pow(Math.abs(c), 0.35), v = Math.pow(Math.abs(sn), 0.35);
        const ix0 = Math.sign(c) * WALL_RX * u, iz0 = Math.sign(sn) * WALL_RZ * v;
        const ox0 = Math.sign(c) * (WALL_RX + WALL_T) * u, oz0 = Math.sign(sn) * (WALL_RZ + WALL_T) * v;
        const ix = ix0 * cr - iz0 * sr, iz = ix0 * sr + iz0 * cr;
        const ox = ox0 * cr - oz0 * sr, oz = ox0 * sr + oz0 * cr;
        pos.push(ix, BASE, iz, ix, BASE + WALL_H, iz, ox, BASE, oz, ox, BASE + WALL_H, oz);
      }
      for (let i = 0; i < N2; i++) {
        const a = i * 4, b = (i + 1) * 4;
        idx.push(a, a + 1, b, a + 1, b + 1, b);
        idx.push(a + 2, b + 2, a + 3, a + 3, b + 2, b + 3);
        idx.push(a + 1, a + 3, b + 1, a + 3, b + 3, b + 1);
      }
      const wg = new THREE.BufferGeometry();
      wg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      wg.setIndex(idx); wg.computeVertexNormals();
      const wm = new THREE.MeshStandardMaterial({ color: 0x6f7276, roughness: 0.94, metalness: 0.0, side: THREE.DoubleSide,
        emissive: 0x14181c, emissiveIntensity: 0.35 });
      const wall = new THREE.Mesh(wg, wm);
      wall.receiveShadow = true; wall.castShadow = true;
      scene.add(wall);
    }
  }

  /* ---------- back wall ---------- */
  {
    const ring = ringAt(1.0);
    const pos = [], idx = [];
    for (let i = 0; i < SEG; i++) {
      const p = ring[i], q = ring[i + 1];
      if (!p || !q || isGap(i) || isGap(i + 1)) continue;
      const o = pos.length / 3;
      pos.push(p[0], 0, p[1], q[0], 0, q[1], p[0], 29, p[1], q[0], 29, q[1]);
      idx.push(o, o + 1, o + 2, o + 1, o + 3, o + 2);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx); g.computeVertexNormals();
    scene.add(new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0x8d9095, roughness: 0.85, metalness: 0.05, side: THREE.DoubleSide })));
  }

  /* ---------- canopy plate on inclined struts ---------- */
  {
    const hOut = heightAt(ROWS - 1);
    const ringIn = ringAt((ROWS_L * DEPTH + BAND + 6 * DEPTH) / TOT), ringOut = ringAt(1.0);
    const roofMat = new THREE.MeshStandardMaterial({ color: 0xd5d6cf, roughness: 0.8, metalness: 0.06, side: THREE.DoubleSide });
    const underMat = new THREE.MeshStandardMaterial({ color: 0xe6e6dd, roughness: 0.7, metalness: 0.04, side: THREE.DoubleSide, emissive: 0x6a7078, emissiveIntensity: 0.22 });
    const yIn = hOut + 4.2, yOut = hOut + 7.2;
    const pos = [], idx = [];
    for (let i = 0; i < SEG; i++) {
      const a0 = ringIn[i], a1 = ringIn[i + 1], b0 = ringOut[i], b1 = ringOut[i + 1];
      if (!a0 || !a1 || !b0 || !b1 || isGap(i) || isGap(i + 1)) continue;
      const tab = (Math.floor(i / 8) % 2 === 0) ? 1.6 : 0;
      const dx = a0[0] - b0[0], dz = a0[1] - b0[1], l = Math.hypot(dx, dz) || 1;
      const o = pos.length / 3;
      pos.push(a0[0] + dx / l * tab, yIn, a0[1] + dz / l * tab,
               a1[0] + dx / l * tab, yIn, a1[1] + dz / l * tab,
               b0[0], yOut, b0[1], b1[0], yOut, b1[1]);
      idx.push(o, o + 1, o + 2, o + 1, o + 3, o + 2);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx); g.computeVertexNormals();
    scene.add(new THREE.Mesh(g, roofMat));
    const ug = g.clone(); ug.translate(0, -0.4, 0);
    scene.add(new THREE.Mesh(ug, underMat));
    const fp = [], fi = [];
    for (let i = 0; i < SEG; i++) {
      const a0 = ringIn[i], a1 = ringIn[i + 1];
      if (!a0 || !a1 || isGap(i) || isGap(i + 1)) continue;
      const o = fp.length / 3;
      fp.push(a0[0], yIn, a0[1], a1[0], yIn, a1[1], a0[0], yIn - 1.2, a0[1], a1[0], yIn - 1.2, a1[1]);
      fi.push(o, o + 1, o + 2, o + 1, o + 3, o + 2);
    }
    const fg = new THREE.BufferGeometry();
    fg.setAttribute('position', new THREE.Float32BufferAttribute(fp, 3));
    fg.setIndex(fi); fg.computeVertexNormals();
    scene.add(new THREE.Mesh(fg, new THREE.MeshStandardMaterial({ color: 0xbfc1ba, roughness: 0.8, side: THREE.DoubleSide })));
    const strutMat = new THREE.MeshStandardMaterial({ color: 0xc9cac3, roughness: 0.85, metalness: 0.05 });
    for (let i = 0; i < SEG; i += 16) {
      const b0 = ringOut[i];
      if (!b0 || isGap(i)) continue;
      const a = new THREE.Vector3(b0[0] * 1.07, 0, b0[1] * 1.07);
      const b = new THREE.Vector3(b0[0], yOut - 0.4, b0[1]);
      const len = a.distanceTo(b);
      const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.85, len, 6), strutMat);
      strut.position.copy(a.clone().add(b).multiplyScalar(0.5));
      strut.quaternion.setFromUnitVectors(upv, b.clone().sub(a).normalize());
      scene.add(strut);
    }
  }

  /* ---------- floodlight masts with glow ---------- */
  {
    const mastMat = new THREE.MeshStandardMaterial({ color: 0xbfc3c8, roughness: 0.7, metalness: 0.2 });
    const lampTex = LAMP_TEX;
    const lampMat = new THREE.MeshBasicMaterial({ map: lampTex });
    const gc = document.createElement('canvas'); gc.width = gc.height = 128;
    const gx = gc.getContext('2d');
    const grd = gx.createRadialGradient(64, 64, 2, 64, 64, 64);
    grd.addColorStop(0, 'rgba(255,250,235,1)'); grd.addColorStop(0.3, 'rgba(255,240,200,.45)'); grd.addColorStop(1, 'rgba(160,220,255,0)');
    gx.fillStyle = grd; gx.fillRect(0, 0, 128, 128);
    const glowTex = new THREE.CanvasTexture(gc);
    const glowMat = new THREE.SpriteMaterial({ map: glowTex, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false });
    for (let k = 0; k < 4; k++) {
      const th = Math.PI * 0.25 + k * Math.PI * 0.5;
      const i = Math.round(((th + TAU) % TAU) / TAU * SEG);
      const rr = (rad[i] ? rad[i].rout : 130) + 24;
      const x = Math.cos(th) * rr, z = -Math.sin(th) * rr;
      const H = 70;
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 1.5, H, 8), mastMat);
      pole.position.set(x, H / 2, z); scene.add(pole);
      const rig = new THREE.Mesh(new THREE.BoxGeometry(9, 6.5, 1.2), new THREE.MeshBasicMaterial({ color: 0x22282f }));
      rig.position.set(x, H + 2.6, z); rig.lookAt(0, 0, 0); scene.add(rig);
      const face = new THREE.Mesh(new THREE.PlaneGeometry(8.4, 6), lampMat);
      face.position.copy(rig.position); face.lookAt(0, 0, 0); face.translateZ(0.7); scene.add(face);
      const sp = new THREE.Sprite(glowMat.clone()); sp.scale.set(4, 4, 1); sp.position.set(x, H + 2.6, z); scene.add(sp);
      const pl = new THREE.PointLight(0xfff4dd, NIGHT ? 65 : 0, 380, 2);   /* lamp fill is a night device: it drew specular pools on the pitch in daylight */ pl.position.set(x, H + 2.6, z); scene.add(pl);
    }
  }

  out.hOut = heightAt(ROWS - 1);
  return out;
}

function sectionFor(p) {
  const th = Math.atan2(p.z, p.x);
  const a = (th + TAU) % TAU;            // 0..2pi
  const f = a / TAU;
  if (p.tier === 'upper') return 'upper';
  if (p.tier === 'lower') {
    // main stand = around 0.25 (positive z)
    if (f > 0.215 && f < 0.285) return 'vip';
    if (f > 0.09 && f < 0.215) return 'first';
    if (f > 0.285 && f < 0.41) return 'first2';
    return 'lower';
  }
  return 'lower';
}

/* ============================== renderer / scene ============================== */
const canvas = document.getElementById('gl');
const NARROW = Math.min(window.innerWidth, window.innerHeight) < 760;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: !NARROW, alpha: false, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(NARROW ? 1.5 : 2, window.devicePixelRatio || 1));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
const NIGHT = Q.get('night') === '1';
renderer.toneMappingExposure = NIGHT ? 1.55 : 1.30;
renderer.shadowMap.enabled = !NARROW;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
(() => {
  const c = document.createElement('canvas'); c.width = 8; c.height = 256;
  const x = c.getContext('2d');
  const g = x.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, '#1a2130'); g.addColorStop(0.12, '#242b37'); g.addColorStop(0.22, '#3a3530');
  g.addColorStop(0.34, '#2a2b2c'); g.addColorStop(0.5, '#1a2130'); g.addColorStop(0.8, '#0a1a2c'); g.addColorStop(1, '#12283c');
  x.fillStyle = g; x.fillRect(0, 0, 8, 256);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  scene.background = t;
  if (NIGHT) scene.background = new THREE.Color(0x03070f);
})();
scene.fog = NIGHT ? new THREE.FogExp2(0x08131f, 0.0026) : new THREE.FogExp2(0x16293e, 0.0033);

const camera = new THREE.PerspectiveCamera(38, 1.6, 0.5, 2000);
const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bokehPass = new BokehPass(scene, camera, { focus: 130, aperture: 0.000018, maxblur: 0.0018 });
if (Q.get('bokeh') === '1') composer.addPass(bokehPass);
const bloomPass = new UnrealBloomPass(new THREE.Vector2(NARROW ? 256 : 512, NARROW ? 256 : 512), NIGHT ? 0.66 : 0.20, NIGHT ? 0.80 : 0.70, NIGHT ? 0.52 : 0.90);
composer.addPass(bloomPass);
composer.addPass(new OutputPass());
const vgPass = new ShaderPass({
  uniforms: { tDiffuse: { value: null }, uTime: { value: 0 }, uVig: { value: 1.0 }, uGrain: { value: 0.030 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float uTime, uVig, uGrain; varying vec2 vUv;
    float rnd(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233)) + uTime * 0.9) * 43758.5453); }
    void main(){
      vec4 c = texture2D(tDiffuse, vUv);
      float d = distance(vUv, vec2(0.5));
      float v = smoothstep(0.92, 0.30, d * uVig * 1.45);
      c.rgb *= mix(0.52, 1.0, v);
      c.rgb += (rnd(vUv * vec2(1600.0, 2400.0)) - 0.5) * uGrain;
      gl_FragColor = c;
    }`,
});
composer.addPass(vgPass);
camera.position.set(120, 78, 168);

const hemi = NIGHT ? new THREE.HemisphereLight(0x24507f, 0x0c1420, 0.95) : new THREE.HemisphereLight(0xb8c4cf, 0x9c8a6e, 0.24); scene.add(hemi);
const amb = NIGHT ? new THREE.AmbientLight(0x1a2f46, 0.17) : new THREE.AmbientLight(0x554a38, 0.07); scene.add(amb);
const key = new THREE.DirectionalLight(NIGHT ? 0x9ec8ff : 0xffeecf, NIGHT ? 0.10 : 4.70);
key.position.set(-80, 330, 205); scene.add(key);
key.castShadow = true;
key.shadow.mapSize.set(4096, 4096);
key.shadow.camera.left = -190; key.shadow.camera.right = 190;
key.shadow.camera.top = 190; key.shadow.camera.bottom = -190;
key.shadow.camera.near = 40; key.shadow.camera.far = 620;
key.shadow.bias = -0.0004; key.shadow.normalBias = 0.25;
const fill = new THREE.DirectionalLight(NIGHT ? 0x2f6fae : 0x3f6f9e, NIGHT ? 0.12 : 0.045);
fill.position.set(160, 120, -180); scene.add(fill);
const pitchLight = new THREE.PointLight(0xe8f4ff, NIGHT ? 1500 : 620, 220, 1.6);   /* was the two specular pools on the pitch in daylight */ pitchLight.position.set(0, 26, 0); scene.add(pitchLight);
const pitchFillDir = new THREE.DirectionalLight(0xcfe8ff, NIGHT ? 1.15 : 0.18);
pitchFillDir.position.set(8, 70, 26); pitchFillDir.target.position.set(0, 0, 0);
scene.add(pitchFillDir); scene.add(pitchFillDir.target);
const pitchFill = new THREE.PointLight(0xe8f2ff, 12, 380, 1.9); pitchFill.position.set(0, 44, 0); scene.add(pitchFill);
/* three overlapping floodlight pools on the pitch instead of one central fill */
for (const [px, py, pz, tx, tz, it] of [[-46, 40, -18, -30, -8, 0], [44, 42, 8, 28, 2, 0], [0, 44, 40, 0, 26, 0]]   /* flood pools are a night device: in daylight they drew straight-edged wedges across the pitch */) {
  const sp = new THREE.SpotLight(0xeaf4ff, it, 220, 0.62, 0.75, 1.5);
  sp.position.set(px, py, pz);
  sp.target.position.set(tx, 0, tz);
  scene.add(sp); scene.add(sp.target);
}
/* faint light shafts under the floodlight heads: soft at the silhouette,
   fading top and bottom, so they read as haze and not as geometry */
const hazeMat = new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, side: THREE.DoubleSide,
  blending: THREE.AdditiveBlending,
  vertexShader: `
    varying vec3 vN; varying vec3 vV; varying vec2 vUvv;
    void main(){
      vN = normalize(normalMatrix * normal);
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      vV = normalize(-mv.xyz);
      vUvv = uv;
      gl_Position = projectionMatrix * mv;
    }`,
  fragmentShader: `
    varying vec3 vN; varying vec3 vV; varying vec2 vUvv;
    void main(){
      float rim = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 1.7);
      float fall = smoothstep(0.02, 0.30, vUvv.y) * (1.0 - smoothstep(0.55, 1.0, vUvv.y));
      float a = rim * fall * 0.08;
      gl_FragColor = vec4(vec3(0.78, 0.87, 1.0) * a, a);
    }`,
});
/* the old hard-edged haze cones are gone: the soft beam shader carries the shafts */
/* visible floodlight beams: cones from the roof rig down to the pitch */
const BEAM_R = 7.0, BEAM_H = 60.0;
const beamMat = new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, side: THREE.DoubleSide,
  blending: THREE.AdditiveBlending,
  uniforms: { uTint: { value: new THREE.Color(0xdce9ff) }, uR: { value: BEAM_R }, uH: { value: BEAM_H }, uK: { value: NIGHT ? 0.17 : 0.06 }, uShift: { value: 0 } },
  vertexShader: `
    varying vec3 vLocal; varying vec3 vN; varying vec3 vV;
    void main(){
      vLocal = position;
      vN = normalize(normalMatrix * normal);
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      vV = normalize(-mv.xyz);
      gl_Position = projectionMatrix * mv;
    }`,
  fragmentShader: `
    varying vec3 vLocal; varying vec3 vN; varying vec3 vV;
    uniform vec3 uTint; uniform float uR, uH, uK, uShift;
    void main(){
      /* the cone is an open shell, so every fragment sits ON the surface: the old
         "radial fraction" was always ~1 and killed the beam. Use the view/normal
         angle instead, which is what makes a haze cone read as light. */
      float t = clamp(vLocal.y / uH + 0.5, 0.0, 1.0);   // 1 at the lamp, 0 at the pitch
      /* brightest at the lamp, dying out well before the cone reaches the pitch */
      float tt = clamp(t - uShift, 0.0, 1.0);
      float fall = smoothstep(0.16, 0.62, tt) * (1.0 - smoothstep(0.94, 1.0, tt));
      float edge = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 1.15);
      float a = edge * fall * uK;
      gl_FragColor = vec4(uTint * a, a);
    }`,
});
/* people on the pitch: silhouettes at true scale, for nothing but scale. A 1.85 m
   figure on a 105 m pitch is a few pixels in the aerial and reads properly inside
   the bowl, which is exactly what the reference does with its one tiny figure. */
{
  const c = document.createElement('canvas'); c.width = 48; c.height = 128;
  const g = c.getContext('2d');
  g.filter = 'blur(1.2px)';
  const grd = g.createLinearGradient(0, 0, 0, 128);
  grd.addColorStop(0.00, 'rgba(30,40,52,0.0)');
  grd.addColorStop(0.16, 'rgba(18,24,33,0.90)');
  grd.addColorStop(0.60, 'rgba(11,15,21,0.90)');
  grd.addColorStop(1.00, 'rgba(8,10,14,0.55)');
  g.fillStyle = grd;
  g.beginPath(); g.arc(24, 20, 9, 0, 7); g.fill();
  g.beginPath(); g.moveTo(24, 28); g.lineTo(34, 52); g.lineTo(31, 128); g.lineTo(17, 128); g.lineTo(14, 52); g.closePath(); g.fill();
  const ptex = new THREE.CanvasTexture(c);
  const pmat = new THREE.SpriteMaterial({ map: ptex, transparent: true, depthWrite: false, opacity: 0.78 });
  let seed = 20261216;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  window.__people = [];
  /* small clusters where people actually stand: technical areas and a warm-up
     group on the touchline, not scattered over the playing surface */
  const GROUPS = [[-44, 40, 4], [8, 41, 3], [46, -40, 3], [-10, -42, 2]];
  for (const [gx, gz, n] of GROUPS) {
    for (let i = 0; i < n; i++) {
      const sp = new THREE.Sprite(pmat);
      sp.position.set(gx + (rnd() * 2 - 1) * 5, 0.9, gz + (rnd() * 2 - 1) * 4);
      sp.scale.set(0.52, 1.78, 1);
      scene.add(sp); window.__people.push(sp);
    }
  }
}
const LAMP_TEX = (() => {
  const c = document.createElement('canvas'); c.width = 256; c.height = 192;
  const x = c.getContext('2d'); x.fillStyle = '#1b2026'; x.fillRect(0, 0, 256, 192);
  for (let j = 0; j < 6; j++) for (let i = 0; i < 8; i++) {
    const cx = 16 + i * 32, cy = 16 + j * 30;
    const g = x.createRadialGradient(cx, cy, 1, cx, cy, 12);
    g.addColorStop(0, '#fffdf4'); g.addColorStop(0.55, '#ffeab4'); g.addColorStop(1, '#2c333a');
    x.fillStyle = g; x.beginPath(); x.arc(cx, cy, 11, 0, 7); x.fill();
  }
  return new THREE.CanvasTexture(c);
})();
const lampBankMat = new THREE.MeshBasicMaterial({ map: LAMP_TEX });
const LAMP_BANKS = [];
const lampGlowC = document.createElement('canvas'); lampGlowC.width = lampGlowC.height = 128;
{
  const gx = lampGlowC.getContext('2d');
  const gr = gx.createRadialGradient(64, 64, 1, 64, 64, 64);
  gr.addColorStop(0, 'rgba(255,252,240,1)'); gr.addColorStop(0.25, 'rgba(255,240,205,.55)'); gr.addColorStop(1, 'rgba(150,210,255,0)');
  gx.fillStyle = gr; gx.fillRect(0, 0, 128, 128);
}
const lampGlowTex = new THREE.CanvasTexture(lampGlowC);
for (let k = 0; k < 6; k++) {
  const a = (k / 6) * Math.PI * 2 + 0.4;
  const top = new THREE.Vector3(Math.sin(a) * 96, 46, Math.cos(a) * 96);
  {  // lamp bank on the roof rig: a bright strip + a soft halo so the roof edge glows
    const bank = new THREE.Mesh(new THREE.PlaneGeometry(7, 1.6), lampBankMat);
    bank.position.copy(top); bank.lookAt(0, 8, 0); scene.add(bank);
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: lampGlowTex, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, opacity: 0.10 }));
    halo.scale.set(6, 4, 1); halo.position.copy(top); halo.position.y -= 0.4; scene.add(halo);
    LAMP_BANKS.push({ g: bank, s: halo, p: top.clone() });
    const hl = new THREE.PointLight(0xfff2d8, NIGHT ? 78 : 0, 190, 2); hl.position.copy(top); hl.position.y -= 1; scene.add(hl);
  }
  const bot = new THREE.Vector3(Math.sin(a) * 26, 0.5, Math.cos(a) * 26);
  const dir = bot.clone().sub(top);
  const len = dir.length();
  const mk = (rad, kk, sh) => {
    const m = beamMat.clone(); m.uniforms.uH.value = len; m.uniforms.uR.value = rad;
    m.uniforms.uK.value = kk; m.uniforms.uShift.value = sh || 0;
    const c2 = new THREE.Mesh(new THREE.ConeGeometry(rad, len, 32, 1, true), m);
    c2.position.copy(top.clone().add(bot).multiplyScalar(0.5));
    c2.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir.clone().normalize());
    c2.renderOrder = 3; scene.add(c2); return c2;
  };
  if (Q.get('beamflat') === '1') {
    const fm = new THREE.MeshBasicMaterial({ color: 0xff2fd0, transparent: true, opacity: 1.0,
      side: THREE.DoubleSide, depthWrite: false });
    const c2 = new THREE.Mesh(new THREE.ConeGeometry(BEAM_R, len, 32, 1, true), fm);
    c2.position.copy(top.clone().add(bot).multiplyScalar(0.5));
    c2.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir.clone().normalize());
    scene.add(c2);
  } else {
    /* two shells: a tight core and a wide soft halo, so the beam fills instead of
       reading as a hollow tube. Same per-shell alpha as before, no alpha raise. */
    mk(BEAM_R, NIGHT ? 0.17 : 0.06, 0.0);
    mk(BEAM_R * 2.9, NIGHT ? 0.055 : 0.02, -0.20);
  }
}
/* two low warm fills on the near apron and the front of the lower tier. Ambient
   alone flattens the tiers, so these are narrow and aimed at the concrete, well
   short of the pitch centre, to keep the mow bands intact. */
if (NIGHT) {
  [[72, 30, 52, 40, 1, 30], [52, 30, 72, 30, 1, 40]].forEach((f) => {
    const l = new THREE.SpotLight(0xffd2a0, 62, 130, 0.40, 0.88, 2);
    l.position.set(f[0], f[1], f[2]);
    l.target.position.set(f[3], f[4], f[5]);
    scene.add(l); scene.add(l.target);
  });
}
[0, Math.PI/2, Math.PI, -Math.PI/2].forEach((a) => {
  const l = new THREE.SpotLight(0xffd7a6, NIGHT ? 150 : 0, 260, 0.6, 0.85, 1.0);
  l.position.set(Math.sin(a) * 12, 46, Math.cos(a) * 12);
  l.target.position.set(Math.sin(a) * 92, 26, Math.cos(a) * 92);
  scene.add(l); scene.add(l.target);
});

const seatMeshes = [];
function seatNormalTexture() {
  const c = document.createElement('canvas'); c.width = 64; c.height = 64;
  const x = c.getContext('2d'); const img = x.createImageData(64, 64);
  for (let j = 0; j < 64; j++) {
    const v = Math.sin((j / 64) * Math.PI * 2 * 8);
    for (let i = 0; i < 64; i++) {
      const k = (j * 64 + i) * 4;
      img.data[k] = 128;
      img.data[k + 1] = Math.round(128 + v * 90);
      img.data[k + 2] = Math.round(200 + Math.abs(v) * 40);
      img.data[k + 3] = 255;
    }
  }
  x.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(6, 6);
  return t;
}
const SEAT_NRM = seatNormalTexture();

const stadium = { allSeats: [], sectionOf: [], seatCount: 0 };

/* The GLB's seat rows are thin ribbons of 74 verts (one per row), so the stands
   read as a wall of dashes. Fit an ellipse to each row and instance a real seat
   back every SPACING metres: bands of yellow and white, the corduroy the
   reference has. */
const AISLES = 39, AISLE_OFF = 0.22, AISLE_HALF = 0.98;
window.__noRail = false;
const SEAT_W = 0.56;
window.__noRail = (new URLSearchParams(location.search).get('hr') === '0');
window.__noRail3d = (new URLSearchParams(location.search).get('nr') === '1');
window.__magFas = (new URLSearchParams(location.search).get('mag') === '1');
window.__noWalk = (new URLSearchParams(location.search).get('nw') === '1');
window.__noVom = (new URLSearchParams(location.search).get('nv') === '1');
function buildSeatBacks(meshes) {
  const HIDE = new Set((Q.get('hd') || '').split(',').filter(Boolean));   /* diagnostic only */
  const YELLOW = new THREE.Color(0xf5d400), WHITE = new THREE.Color(0xc3c9cf);
  const SPACING = SEAT_W + 0.008;
  meshes.forEach((o) => {
    const pos = o.geometry.attributes.position;
    o.updateWorldMatrix(true, false);
    const byY = new Map();
    const tmp = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      tmp.set(pos.getX(i), pos.getY(i), pos.getZ(i));
      o.localToWorld(tmp);
      const y = Math.round(tmp.y * 100) / 100;
      if (!byY.has(y)) byY.set(y, []);
      byY.get(y).push({ x: tmp.x, z: tmp.z });
    }
    const ys = [...byY.keys()].sort((a, b) => a - b);
    const rows = ys.map((y) => {
      let a = 0, b = 0;
      byY.get(y).forEach((p) => {
        a = Math.max(a, Math.abs(p.x));
        b = Math.max(b, Math.abs(p.z));
      });
      return { y, a, b };
    }).filter((r) => r.a > 20 && r.b > 20);
    if (!rows.length) return;
    /* price colouring: the upper tier carries the cool blue, the lower the warm
       yellow, so the bowl itself reads as a price map at night */
    const upTier = rows[0].y > 20;
    const YELc = NIGHT ? (upTier ? new THREE.Color(0x2f7fd8) : new THREE.Color(0xffc23a)) : YELLOW;
    const WHTc = NIGHT ? (upTier ? new THREE.Color(0x9fe4ff) : new THREE.Color(0x8fb6d8)) : WHITE;

    const rowH = (rows[rows.length - 1].y - rows[0].y) / Math.max(1, rows.length - 1);
    const h = Math.max(0.3, rowH * 1.55);
    const geo = bucketGeo(h);
    // bake the shadow the row above throws on the bottom of every seat back
    {
      const p = geo.attributes.position, cols = new Float32Array(p.count * 3);
      for (let i = 0; i < p.count; i++) {
        const f = Math.max(0, Math.min(1, p.getY(i) / h));
        const v = 0.07 + 0.95 * Math.pow(f, 0.85);
        cols[i * 3] = v; cols[i * 3 + 1] = v; cols[i * 3 + 2] = v;
      }
      geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    }

    const aisles = [];
    for (let k = 0; k < AISLES; k++) aisles.push(AISLE_OFF + k * Math.PI * 2 / AISLES);
    const adist = (t, c) => { let d = Math.abs(t - c) % (Math.PI * 2); return d > Math.PI ? Math.PI * 2 - d : d; };

    const NEAR_ROWS = 12;

    const pts = [];
    rows.forEach((r, ri) => {
      const per = Math.PI * (3 * (r.a + r.b) - Math.sqrt((3 * r.a + r.b) * (r.a + 3 * r.b)));
      const rad = (r.a + r.b) * 0.5;
      let t = 0;
      while (t < Math.PI * 2) {
        const x = r.a * Math.cos(t), z = r.b * Math.sin(t);
        let near = 9;
        for (let k = 0; k < aisles.length; k++) near = Math.min(near, adist(t, aisles[k]));
        /* the tier is split across meshes with few rows each, so a fixed NEAR_ROWS
           covered every row and the back rows merged into a band of top edges */
        const seatRowCut = Math.min(NEAR_ROWS, Math.max(1, Math.ceil(rows.length * 0.45)));
        if (near * rad > AISLE_HALF && ri < seatRowCut) pts.push({ x, y: r.y, z, row: ri });
        const ds = Math.hypot(r.a * Math.sin(t), r.b * Math.cos(t));
        t += SPACING / Math.max(1, ds);
      }
    });
    if (!pts.length) return;
    /* section anchors come from these points: the GLB path never fills
       stadium.allSeats, which is why the chip's anchor table was always empty */
    {
      const acc = window.__secAcc = window.__secAcc || { upper:{n:0,x:0,y:0,z:0}, lower:{n:0,x:0,y:0,z:0} };
      const a = acc[upTier ? 'upper' : 'lower'];
      pts.forEach((p) => { if (p.z > -35) return; a.n++; a.x += p.x; a.y += p.y; a.z += p.z; });
    }

    const mat = new THREE.MeshStandardMaterial({ roughness: 0.36, metalness: 0.06, vertexColors: true });
    const kept = pts.filter(() => Math.random() > 0.012);
    const inst = new THREE.InstancedMesh(geo, mat, kept.length);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
    const one = new THREE.Vector3(1, 1, 1), pv = new THREE.Vector3(), col = new THREE.Color();
    kept.forEach((p, i) => {
      const rl = Math.hypot(p.x, p.z) || 1;
      pv.set(p.x, p.y + 0.02, p.z);
      e.set(-0.10 + (Math.random() - 0.5) * 0.16, Math.atan2(-p.x / rl, -p.z / rl) + (Math.random() - 0.5) * 0.10, (Math.random() - 0.5) * 0.07, 'YXZ');
      q.setFromEuler(e);
      const sc = 0.985 + Math.random() * 0.03;
      one.set(sc, 0.995 + Math.random() * 0.01, sc);
      pv.y += (Math.random() - 0.5) * 0.012;
      m4.compose(pv, q, one);
      inst.setMatrixAt(i, m4);
      /* diagonal sweeps of yellow several rows tall, matching the skin */
      const ang = Math.atan2(p.z / 51, p.x / 68) + Math.PI;
      const sw2 = (ang / TAU) * 4.0 + p.row * 0.18;
      const fr2 = sw2 - Math.floor(sw2);
      col.copy(fr2 < 0.42 ? YELc : WHTc);
      col.multiplyScalar(1 - 0.26 * (p.row / Math.max(1, rows.length - 1)));
      /* the back rows are seen nearly edge-on and merge into one flat band: give
         every row its own tone and every seat its own shade so a row of them
         reads as seats the way the skin's row shading does */
      col.multiplyScalar(0.95 + 0.05 * ((p.row % 2) ? 1 : 0));
      col.multiplyScalar((Math.floor(p.row / 9) % 2) ? 1.10 : 0.90);
      const gu2 = ((ang / TAU) % 1 + 1) % 1, si2 = Math.floor(gu2 * AISLES), in2 = gu2 * AISLES - si2;
      col.multiplyScalar(0.80 + 0.34 * ((Math.abs(Math.sin(si2 * 91.7 + 3.1) * 43758.5453)) % 1));
      col.multiplyScalar(0.86 + 0.26 * Math.sin(Math.min(1, Math.max(0, in2)) * Math.PI));
      col.offsetHSL((Math.random() - 0.5) * 0.006, (Math.random() - 0.5) * 0.02, (Math.random() - 0.5) * 0.03);
      if (Math.random() < 0.012) col.multiplyScalar(0.80 + Math.random() * 0.10);   // the odd replaced seat
      inst.setColorAt(i, col);
    });
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    inst.frustumCulled = false;
    if (!HIDE.has('seats')) scene.add(inst);
    /* far rows: a single textured skin instead of per-seat instances. From the
       bowl camera a row of boxes draws its lit top face as an unbroken pale
       line - a venetian blind - and a surface cannot. Row structure is baked as
       thin dark lines, the blocks use the same boundaries and the same yellow
       and white as the real seats, and the tier darkens toward the back. */
    {
      /* every row goes into the skin: the rows left with real seats were the ones
         carrying treads and lips, and that is what drew the grey rails */
      const startRow = 0;
      const sr = rows.slice(startRow);
      const NR = sr.length;
      if (NR >= 2) {
        const NA = 720, TW = 4096, TH = 2048;
        const cv2 = document.createElement('canvas'); cv2.width = TW; cv2.height = TH;
        const q = cv2.getContext('2d');
        const BLK = 26;                      /* 2*PI / 0.24, matching the real rows */
        const YEL = NIGHT ? (upTier ? [58, 140, 226] : [250, 194, 58]) : [232, 194, 30];
        const WHT = NIGHT ? (upTier ? [150, 214, 246] : [140, 176, 208]) : [214, 208, 194];
        /* seats in one row, from the ellipse perimeter: a seat is ~0.568 m wide */
        const per = 2 * Math.PI * Math.sqrt((sr[0].a * sr[0].a + sr[0].b * sr[0].b) / 2);
        const NS = Math.max(200, Math.round(per / 0.568));
        q.fillStyle = '#2b2b26'; q.fillRect(0, 0, TW, TH);     /* the dark between seats */
        const perOf = (rr) => Math.PI * (3 * (rr.a + rr.b) - Math.sqrt((3 * rr.a + rr.b) * (rr.a + 3 * rr.b)));
        const aisleX = (k) => ((AISLE_OFF + k * TAU / AISLES) / TAU) * TW;
        for (let r = 0; r < NR; r++) {
          const yTop = TH - (r / (NR - 1)) * TH;
          const yBot = TH - ((r + 1) / (NR - 1)) * TH;
          const rh = yTop - yBot;
          const jit = (Math.abs(Math.sin((startRow + r) * 7.13) * 43758.5453) % 1 - 0.5) * 0.7;
          const sw = TW / NS;
          for (let j = 0; j < NS; j++) {
            const u = j / NS;
            /* the yellow runs as diagonal sweeps several rows tall across a white
               field, as it does in the real ground, not as random mottling */
            const sw = u * 4.0 + r * 0.18;
            const fr = sw - Math.floor(sw);
            let isY = fr < 0.42;
            if (Math.abs(fr - 0.42) < 0.02 && Math.random() < 0.4) isY = !isY;
            const c = isY ? YEL : WHT;
            const x = j * sw;
            /* the back rows are seen almost edge-on, so the dark gap between
               seats fills most of the pixel and the band went olive-brown
               instead of the bright yellow and white it is in the photograph */
            const farF = Math.max(0, r / (NR - 1) - 0.50) / 0.50;
            const bodyW = 0.86 + 0.10 * farF, bodyIn = 0.05;
            /* the shading, not the outline: body, lighter top third, darker bottom */
            /* per-seat brightness so a row never reads as one flat band */
            const j2 = (0.93 + ((Math.abs(Math.sin((r * 977 + j) * 12.9898) * 43758.5453)) % 1) * 0.12) * (1 + 0.14 * farF);
            /* block-scale value field: a soft diagonal that runs across the whole
               section, darker where the crowd reads thick and lighter at the
               edges, plus bands a few rows deep where the colour shifts. This is
               what stops a section reading as one flat paint fill. */
            const uu = j / NS, rr = r / Math.max(1, NR - 1);
            /* every section is its own block: give each one a value of its own and
               a soft gradient inside it, lighter in the middle where the crowd is
               thick and falling off at the edges by the aisles. This is what makes
               the bowl read as blocks of people rather than one painted band. */
            const secIdx = Math.floor(uu * AISLES);
            const secV = 0.80 + 0.34 * ((Math.abs(Math.sin(secIdx * 91.7 + 3.1) * 43758.5453)) % 1);
            const inSec = uu * AISLES - secIdx;
            const grad = 0.86 + 0.26 * Math.sin(Math.min(1, Math.max(0, inSec)) * Math.PI);
            const rowBand = (Math.floor((startRow + r) / 9) % 2) ? 1.10 : 0.90;
            const broken = ((Math.abs(Math.sin((r * 3571 + j * 17) * 12.9898) * 43758.5453)) % 1) < 0.02 ? 0.72 : 1.0;
            const jv = j2 * secV * grad * rowBand * broken;
            q.fillStyle = 'rgb(' + Math.round(c[0] * jv) + ',' + Math.round(c[1] * jv) + ',' + Math.round(c[2] * jv) + ')';
            q.fillRect(x + sw * bodyIn, yBot + rh * 0.09, sw * bodyW, rh * 0.82);
            q.fillStyle = 'rgba(255,255,255,' + (0.03 + ((Math.abs(Math.sin((r * 131 + j) * 7.7) * 43758.5453)) % 1) * 0.06).toFixed(3) + ')';
            q.fillRect(x + sw * 0.10, yBot + rh * 0.07, sw * 0.80, rh * 0.28);
            q.fillStyle = 'rgba(0,0,0,0.15)';
            q.fillRect(x + sw * 0.10, yBot + rh * 0.64, sw * 0.80, rh * 0.29);
          }
          /* the shadow the row above throws on the row below */
          q.fillStyle = 'rgba(6,8,10,0.12)';
          q.fillRect(0, yBot, TW, Math.max(2, rh * 0.18));
          /* concrete stairways. The aisle geometry is already built in 3D, but
             this skin is a continuous seat surface and was painting seats over
             every aisle, so the bowl read as one unbroken field of seats */
          const halfPx = (AISLE_HALF * 1.04 / perOf(sr[r])) * TW, awPx = halfPx * 2;
          const sh2 = 0.90 + ((Math.abs(Math.sin((r * 53 + 7) * 12.9898) * 43758.5453)) % 1) * 0.14;
          /* one pair of cut-shadow gradients per row, reused for every aisle by
             translating the context: 39 aisles times two gradients per row was
             thousands of gradient objects and stalled the page */
          const eW = halfPx * 0.30;
          const gL = q.createLinearGradient(0, 0, eW, 0);
          gL.addColorStop(0, 'rgba(8,10,12,0)'); gL.addColorStop(1, 'rgba(8,10,12,0.34)');
          const gR = q.createLinearGradient(0, 0, eW, 0);
          gR.addColorStop(0, 'rgba(8,10,12,0.34)'); gR.addColorStop(1, 'rgba(8,10,12,0)');
          /* at aerial distance the concrete stairways are the only thing that
             breaks a section into blocks, so they are deliberately darker than
             the photograph: a concrete step in shadow, not a pale stripe */
          const cStep = 'rgb(' + Math.round(96 * sh2) + ',' + Math.round(94 * sh2) + ',' + Math.round(88 * sh2) + ')';
          for (let k = 0; k < AISLES; k++) {
            const xc = aisleX(k);
            for (const off of [-TW, 0, TW]) {
              const x0 = xc - halfPx + off;
              if (x0 > TW || x0 + awPx < 0) continue;
              q.fillStyle = cStep; q.fillRect(x0, yBot, awPx, rh + 1);
              /* the step: riser in shadow at the front edge, the nosing that
                 catches the light above it, and the line where the tread meets
                 the row behind. At phone width this is what makes a flight read
                 as stairs instead of a pale stripe, so it is deliberately a
                 little stronger than the photograph */
              q.fillStyle = 'rgba(0,0,0,0.82)';
              q.fillRect(x0, yBot, awPx, Math.max(3, rh * 0.34));
              q.fillStyle = 'rgba(255,255,255,0.16)';
              q.fillRect(x0, yBot + Math.max(2, rh * 0.26), awPx, Math.max(1, rh * 0.09));
              q.fillStyle = 'rgba(0,0,0,0.30)';
              q.fillRect(x0, yTop - Math.max(2, rh * 0.11), awPx, Math.max(2, rh * 0.11));
              /* the cut shadow: an even edge on both sides, the same weight all
                 the way down the flight, sized off this row so it does not swell
                 toward the front */
              q.save(); q.translate(x0 - eW, 0);
              q.fillStyle = gL; q.fillRect(0, yBot, eW, rh + 1); q.restore();
              q.save(); q.translate(x0 + awPx, 0);
              q.fillStyle = gR; q.fillRect(0, yBot, eW, rh + 1); q.restore();
            }
          }
        }
        /* coping at the back of the tier, with a shadow under it */
        q.fillStyle = 'rgba(198,202,205,0.95)'; q.fillRect(0, 0, TW, 11);
        q.fillStyle = 'rgba(0,0,0,0.45)'; q.fillRect(0, 11, TW, 9);
        /* the aisle cuts into the seats on both sides: a soft shadow down each
           edge, and the handrail line down the centre of the flight */
        {
          const halfPx = (AISLE_HALF * 1.04 / perOf(sr[Math.floor(NR / 2)])) * TW;
          for (let k = 0; k < AISLES; k++) {
            const xc = aisleX(k);
            for (const off of [-TW, 0, TW]) {
              const x0 = xc - halfPx + off;
              if (x0 > TW || x0 + halfPx * 2 < 0) continue;
              /* a narrow rail: at five pixels wide it covered most of the
                 stairway and squeezed the step lines out */
              if (!window.__noRail) {
                q.fillStyle = 'rgba(12,14,16,0.80)';
                q.fillRect(xc + off - 1.2, 26, 2.4, TH - 26);
                q.fillStyle = 'rgba(216,220,222,0.85)';
                q.fillRect(xc + off - 0.4, 26, 1.2, TH - 26);
              }
            }
          }
        }
        /* darkening toward the back of the tier */
        const vg2 = q.createLinearGradient(0, TH, 0, 0);
        vg2.addColorStop(0, 'rgba(0,0,0,0.00)');
        vg2.addColorStop(0.60, 'rgba(0,0,0,0.02)');
        vg2.addColorStop(1, 'rgba(0,0,0,0.05)');
        q.fillStyle = vg2; q.fillRect(0, 0, TW, TH);
        window.__skinTex = { w: TW, h: TH, seats: NS, rows: NR };
        const tex2 = new THREE.CanvasTexture(cv2);
        tex2.colorSpace = THREE.SRGBColorSpace;
        tex2.anisotropy = 4;
        /* the skin: one quad ring through the far rows, so there are no top faces */
        const sp = [], suv = [], si = [];
        for (let i = 0; i < NR; i++) {
          const r = sr[i];
          for (let j = 0; j <= NA; j++) {
            const t = j / NA * TAU;
            sp.push(r.a * Math.cos(t), r.y, r.b * Math.sin(t));
            suv.push(j / NA, i / (NR - 1));
          }
        }
        const W1 = NA + 1;
        for (let i = 0; i < NR - 1; i++) {
          for (let j = 0; j < NA; j++) {
            const a0 = i * W1 + j, a1 = a0 + 1, b0 = a0 + W1, b1 = b0 + 1;
            si.push(a0, b0, a1, a1, b0, b1);
          }
        }
        const sg = new THREE.BufferGeometry();
        sg.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3));
        sg.setAttribute('uv', new THREE.Float32BufferAttribute(suv, 2));
        sg.setIndex(si); sg.computeVertexNormals();
        const skin = new THREE.Mesh(sg, new THREE.MeshStandardMaterial({ map: tex2,
          roughness: 1.0, metalness: 0.0, side: THREE.DoubleSide }));
        skin.name = 'farSkin';
        skin.frustumCulled = false;
        if (!HIDE.has('skin')) scene.add(skin);
        window.__farSkin = { rows: NR, from: startRow, tris: si.length / 3 };
      }
    }
    (window.__tiers = window.__tiers || []).push({
      n: rows.length, y0: rows[0].y, y1: rows[rows.length - 1].y,
      a0: rows[0].a, b0: rows[0].b, a1: rows[rows.length - 1].a, b1: rows[rows.length - 1].b
    });
    stadium.seatCount += pts.length;

    /* roof edge truss above the top row: two chords with a zigzag of diagonals
       and verticals, so the roof reads as structure rather than a soffit */
    if (!stadium.trussDone) {
      stadium.trussDone = true;
      /* measured from the GLB: the upper tier tops out at y 37 on a 132.7 x 106.5
         footprint, so the roof edge sits just outside and above that */
      const RA = 95.0, RB = 68.0;
      const yB = 46.4, yT = 48.6;
      const segs = [];
      const N = 96;
      for (let k = 0; k < N; k++) {
        const t0 = k / N * TAU, t1 = (k + 1) / N * TAU;
        const x0 = RA * Math.cos(t0), z0 = RB * Math.sin(t0);
        const x1 = RA * Math.cos(t1), z1 = RB * Math.sin(t1);
        segs.push([x0, yT, z0, x1, yT, z1]);                 // top chord
        segs.push([x0, yB, z0, x1, yB, z1]);                 // bottom chord
        segs.push([x0, yB, z0, x1, yT, z1]);                 // diagonal one way
        segs.push([x0, yT, z0, x1, yB, z1]);                 // and the other: dense lattice
        if (k % 3 === 0) segs.push([x0, yB, z0, x0, yT, z0]); // verticals
      }
      const tg = new THREE.BoxGeometry(0.14, 0.14, 1);
      const tm = new THREE.MeshStandardMaterial({ color: 0xb9c0c7, roughness: 0.45, metalness: 0.6 });
      const ti = new THREE.InstancedMesh(tg, tm, segs.length);
      const m4t = new THREE.Matrix4(), qt = new THREE.Quaternion(), st = new THREE.Vector3(), uz = new THREE.Vector3(0, 0, 1), dt = new THREE.Vector3();
      segs.forEach((sg, i) => {
        dt.set(sg[3] - sg[0], sg[4] - sg[1], sg[5] - sg[2]);
        const len = dt.length() || 0.01;
        qt.setFromUnitVectors(uz, dt.clone().normalize());
        st.set(1, 1, len);
        m4t.compose(new THREE.Vector3((sg[0] + sg[3]) / 2, (sg[1] + sg[4]) / 2, (sg[2] + sg[5]) / 2), qt, st);
        ti.setMatrixAt(i, m4t);
      });
      ti.instanceMatrix.needsUpdate = true;
      /* pale fascia band under the truss, and a row of floodlight heads on top */
      {
        const fp = [], fi = [];
        const N2 = 140, y0 = 48.6, y1 = 49.9;
        for (let k = 0; k < N2; k++) {
          const t0 = k / N2 * TAU, t1 = (k + 1) / N2 * TAU;
          const FA = 96.5, FB = 69.5;
          const x0 = FA * Math.cos(t0), z0 = FB * Math.sin(t0);
          const x1 = FA * Math.cos(t1), z1 = FB * Math.sin(t1);
          const o = fp.length / 3;
          fp.push(x0, y0, z0, x1, y0, z1, x0, y1, z0, x1, y1, z1);
          fi.push(o, o + 1, o + 2, o + 1, o + 3, o + 2);
        }
        const fg = new THREE.BufferGeometry();
        fg.setAttribute('position', new THREE.Float32BufferAttribute(fp, 3));
        fg.setIndex(fi); fg.computeVertexNormals();
        scene.add(new THREE.Mesh(fg, new THREE.MeshStandardMaterial({ color: 0xd7dbde, roughness: 0.7,
          metalness: 0.1, side: THREE.DoubleSide, emissive: 0x2a3036, emissiveIntensity: 0.5 })));
      }
      {
        const NH = 24;
        const hg = new THREE.BoxGeometry(1.5, 0.45, 0.30);
        const hm = new THREE.MeshBasicMaterial({ color: 0xf4f8ff });
        const heads = new THREE.InstancedMesh(hg, hm, NH);
        const m4h = new THREE.Matrix4(), qh = new THREE.Quaternion(), sh = new THREE.Vector3(1, 1, 1);
        for (let i = 0; i < NH; i++) {
          const t = (i / NH) * TAU;
          const x = RA * Math.cos(t), z = RB * Math.sin(t);
          qh.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(x, z));
          m4h.compose(new THREE.Vector3(x * 1.018, 50.5, z * 1.018), qh, sh);
          heads.setMatrixAt(i, m4h);
        }
        heads.instanceMatrix.needsUpdate = true;
        heads.frustumCulled = false;
        scene.add(heads);
        /* a tight hot core with a short falloff on each head: at night the lamps
           are the brightest points in the ground, and bloom carries the rest */
        const fc = document.createElement('canvas'); fc.width = fc.height = 64;
        const fx = fc.getContext('2d');
        const rg2 = fx.createRadialGradient(32, 32, 0, 32, 32, 32);
        rg2.addColorStop(0, 'rgba(255,255,255,1)');
        rg2.addColorStop(0.16, 'rgba(238,246,255,0.90)');
        rg2.addColorStop(0.40, 'rgba(150,190,255,0.20)');
        rg2.addColorStop(1, 'rgba(80,120,200,0)');
        fx.fillStyle = rg2; fx.fillRect(0, 0, 64, 64);
        const ft = new THREE.CanvasTexture(fc); ft.colorSpace = THREE.SRGBColorSpace;
        for (let i = 0; i < NH; i++) {
          const t = (i / NH) * TAU;
          const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: ft, blending: THREE.AdditiveBlending,
            depthWrite: false, transparent: true, opacity: 0.95 }));
          sp.position.set(RA * Math.cos(t) * 1.018, 50.5, RB * Math.sin(t) * 1.018);
          sp.scale.set(2.4, 2.4, 1);
          scene.add(sp);
        }
      }

      /* thin canopy deck: a narrow ring above the fascia, so the roof reads as
         an edge with sky behind it rather than a slab */
      {
        const dp = [], di = [], N3 = 120, yD = 49.9;
        const inA = 96.5, inB = 69.5, ouA = 112.0, ouB = 81.0;
        for (let k = 0; k < N3; k++) {
          const t0 = k / N3 * TAU, t1 = (k + 1) / N3 * TAU;
          const o = dp.length / 3;
          dp.push(inA * Math.cos(t0), yD, inB * Math.sin(t0),
                  inA * Math.cos(t1), yD, inB * Math.sin(t1),
                  ouA * Math.cos(t0), yD, ouB * Math.sin(t0),
                  ouA * Math.cos(t1), yD, ouB * Math.sin(t1));
          di.push(o, o + 1, o + 2, o + 1, o + 3, o + 2);
        }
        const dgeo = new THREE.BufferGeometry();
        dgeo.setAttribute('position', new THREE.Float32BufferAttribute(dp, 3));
        dgeo.setIndex(di); dgeo.computeVertexNormals();
        const deck = new THREE.Mesh(dgeo, new THREE.MeshStandardMaterial({
          color: 0x3c434b, roughness: 0.85, metalness: 0.2, side: THREE.DoubleSide,
          emissive: 0x0e1319, emissiveIntensity: 1.0 }));
        deck.name = 'ownDeck';
        scene.add(deck);
      }
      /* a dim bounce up onto the canopy underside so it never goes to pure black */
      if (!window.__canopyGlow) {
        const cg = new THREE.PointLight(0xa9c4e0, NIGHT ? 120 : 90, 200, 1.4);
        cg.position.set(0, 41.5, 0);
        scene.add(cg); window.__canopyGlow = cg;
      }

      ti.frustumCulled = false;
      scene.add(ti);
    }

    /* aisle handrails: a rail on each side of every aisle, following the rows,
       with a stanchion every few rows, so the aisles read as real stairs */
    if (!stadium.railDone && !window.__noRail3d) {
      stadium.railDone = true;
      const segs = [];
      const H1 = 0.98, H2 = 0.60;
      for (const c of aisles) {
        for (const side of [-1, 1]) {
          const th = c + side * (AISLE_HALF + 0.10) / Math.max(1, (rows[0].a + rows[0].b) * 0.5);
          const cs = Math.cos(th), sn = Math.sin(th);
          for (let i = 0; i < rows.length - 1; i++) {
            const r0 = rows[i], r1 = rows[i + 1];
            for (const hh of [H1, H2]) {
              segs.push([r0.a * cs, r0.y + hh, r0.b * sn, r1.a * cs, r1.y + hh, r1.b * sn]);
            }
            if (i % 4 === 0) segs.push([r0.a * cs, r0.y + 0.02, r0.b * sn, r0.a * cs, r0.y + H1, r0.b * sn]);
          }
        }
      }
      const rg = new THREE.BoxGeometry(0.042, 0.042, 1);
      const rm = new THREE.MeshStandardMaterial({ color: 0xa8afb6, roughness: 0.4, metalness: 0.7 });
      const railInst = new THREE.InstancedMesh(rg, rm, segs.length);
      const m4r = new THREE.Matrix4(), qr = new THREE.Quaternion(), sc3 = new THREE.Vector3(), up3 = new THREE.Vector3(0, 0, 1), dir3 = new THREE.Vector3();
      segs.forEach((sg, i) => {
        dir3.set(sg[3] - sg[0], sg[4] - sg[1], sg[5] - sg[2]);
        const len = dir3.length() || 0.01;
        qr.setFromUnitVectors(up3, dir3.clone().normalize());
        sc3.set(1, 1, len);
        m4r.compose(new THREE.Vector3((sg[0] + sg[3]) / 2, (sg[1] + sg[4]) / 2, (sg[2] + sg[5]) / 2), qr, sc3);
        railInst.setMatrixAt(i, m4r);
      });
      railInst.instanceMatrix.needsUpdate = true;
      railInst.frustumCulled = false;
      scene.add(railInst);
    }

    /* step nosings: a narrow VERTICAL lip on the front face of each tread, not a
       band across the tread. A horizontal strip is fully visible from the bowl
       camera and reads as a venetian blind; a lip is seen edge-on from above and
       only shows as a thin line, and the seat backs in front occlude it */
    {
      const np = [], ni = [];
      /* only the rows that still have real seat geometry: beyond that the baked
         skin covers the tier, and a lip standing 0.6 m proud of it reads as a
         pale rail across the whole stand */
      rows.slice(0, 0).forEach((r) => {
        const N = 110;
        for (let k = 0; k < N; k++) {
          const t0 = k / N * TAU, t1 = (k + 1) / N * TAU;
          const RR = r.a + 0.05, RB2 = r.b + 0.05;
          const x0 = RR * Math.cos(t0), z0 = RB2 * Math.sin(t0);
          const x1 = RR * Math.cos(t1), z1 = RB2 * Math.sin(t1);
          const yT2 = r.y - 0.02, yB2 = r.y - 0.08;
          const o = np.length / 3;
          np.push(x0, yB2, z0, x1, yB2, z1, x0, yT2, z0, x1, yT2, z1);
          ni.push(o, o + 1, o + 2, o + 1, o + 3, o + 2);
        }
      });
      const ng = new THREE.BufferGeometry();
      ng.setAttribute('position', new THREE.Float32BufferAttribute(np, 3));
      ng.setIndex(ni); ng.computeVertexNormals();
      /* pale nosings read as a barcode at distance: keep them as a subtle light
         line on a dark edge so the rows read as structure, not stripes */
      scene.add(new THREE.Mesh(ng, new THREE.MeshStandardMaterial({ color: 0x767c82, roughness: 0.9,
        metalness: 0.02, side: THREE.DoubleSide })));
    }

    /* front barrier rail along the bottom of the stand: two rails and posts */
    if (!stadium.barrierDone) {
      stadium.barrierDone = true;
      const r0 = rows[0];
      const metal = new THREE.MeshStandardMaterial({ color: 0x9fa6ad, roughness: 0.42, metalness: 0.65,
        side: THREE.DoubleSide });
      const railGeo = (yR, half) => {
        const pos = [], idx = [], N = 180;
        for (let k = 0; k <= N; k++) {
          const t = k / N * TAU;
          const x = r0.a * Math.cos(t), z = r0.b * Math.sin(t);
          pos.push(x, yR - half, z, x, yR + half, z);
        }
        for (let k = 0; k < N; k++) { const a = k * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        g.setIndex(idx); g.computeVertexNormals();
        return g;
      };
      scene.add(new THREE.Mesh(railGeo(r0.y + 0.95, 0.035), metal));
      scene.add(new THREE.Mesh(railGeo(r0.y + 0.52, 0.025), metal));
      const nPosts = Math.round((r0.a + r0.b) * Math.PI / 2.1);
      const postGeo = new THREE.BoxGeometry(0.05, 1.02, 0.05);
      const posts = new THREE.InstancedMesh(postGeo, metal, nPosts);
      const m4p = new THREE.Matrix4(), qp = new THREE.Quaternion(), op = new THREE.Vector3(1, 1, 1);
      for (let i = 0; i < nPosts; i++) {
        const t = (i / nPosts) * TAU;
        const x = r0.a * Math.cos(t), z = r0.b * Math.sin(t);
        m4p.compose(new THREE.Vector3(x, r0.y + 0.48, z), qp, op);
        posts.setMatrixAt(i, m4p);
      }
      posts.instanceMatrix.needsUpdate = true;
      posts.frustumCulled = false;
      scene.add(posts);
    }

    /* tread between rows + riser behind them: without these the gaps between
       seats look through to nothing and the stand reads as brickwork */
    {
      const tp = [], ti = [], rp = [], ri2 = [];
      const rise0 = Math.max(0.18, (rows[rows.length - 1].y - rows[0].y) / Math.max(1, rows.length - 1));
      /* only where real seats stand: this tread is a 0.60 m deep shelf on every
         row, and over the baked skin it reads as a grey rail across the stand */
      rows.slice(0, 0).forEach((r) => {
        const NSEG = 96;
        for (let k = 0; k < NSEG; k++) {
          const t0 = k / NSEG * TAU, t1 = (k + 1) / NSEG * TAU;
          const ax0 = r.a * Math.cos(t0), az0 = r.b * Math.sin(t0);
          const ax1 = r.a * Math.cos(t1), az1 = r.b * Math.sin(t1);
          const bx0 = (r.a + 0.60) * Math.cos(t0), bz0 = (r.b + 0.60) * Math.sin(t0);
          const bx1 = (r.a + 0.60) * Math.cos(t1), bz1 = (r.b + 0.60) * Math.sin(t1);
          const yT = r.y - 0.10;
          let o = tp.length / 3;
          tp.push(ax0, yT, az0, ax1, yT, az1, bx0, yT, bz0, bx1, yT, bz1);
          ti.push(o, o + 1, o + 2, o + 1, o + 3, o + 2);
          const yB = r.y - rise0 - 0.10;
          o = rp.length / 3;
          rp.push(ax0, yB, az0, ax1, yB, az1, ax0, yT, az0, ax1, yT, az1);
          ri2.push(o, o + 1, o + 2, o + 1, o + 3, o + 2);
        }
      });
      const tg = new THREE.BufferGeometry();
      tg.setAttribute('position', new THREE.Float32BufferAttribute(tp, 3));
      tg.setIndex(ti); tg.computeVertexNormals();
      scene.add(new THREE.Mesh(tg, new THREE.MeshStandardMaterial({ color: 0x44494f, roughness: 0.96, side: THREE.DoubleSide })));
      const rg = new THREE.BufferGeometry();
      rg.setAttribute('position', new THREE.Float32BufferAttribute(rp, 3));
      rg.setIndex(ri2); rg.computeVertexNormals();
      scene.add(new THREE.Mesh(rg, new THREE.MeshStandardMaterial({ color: 0x31363c, roughness: 0.97, side: THREE.DoubleSide })));
    }

    /* aisles: stepped concrete channels between seat blocks, with a vomitory
       opening at the top of each one, so the bowl reads as architecture */
    const rise = Math.max(0.18, (rows[rows.length - 1].y - rows[0].y) / Math.max(1, rows.length - 1));
    const AW = AISLE_HALF * 2 * 1.02;
    const concStep = new THREE.MeshStandardMaterial({ color: 0x6d747d, roughness: 0.93, metalness: 0.0 });
    const concRiser = new THREE.MeshStandardMaterial({ color: 0x5d646c, roughness: 0.94, metalness: 0.0, emissive: 0x14181d, emissiveIntensity: 0.4 });
    const treads = [], risers = [];
    aisles.forEach((c) => {
      const cs = Math.cos(c), sn = Math.sin(c);
      for (let i2 = 0; i2 < rows.length - 1; i2++) {
        const r0 = rows[i2], r1 = rows[i2 + 1];
        const p0 = new THREE.Vector3(r0.a * cs, 0, r0.b * sn);
        const p1 = new THREE.Vector3(r1.a * cs, 0, r1.b * sn);
        const mid = p0.clone().add(p1).multiplyScalar(0.5);
        const tang = new THREE.Vector3(-r0.a * sn, 0, r0.b * cs).normalize();
        const yaw = Math.atan2(-tang.z, tang.x);
        const depth = p0.distanceTo(p1);
        treads.push({ pos: new THREE.Vector3(mid.x, Math.max(r0.y, r1.y) + 0.03, mid.z), yaw, depth: depth * 1.12 });
        const rad = new THREE.Vector3(cs, 0, sn).normalize();
        const rp = p0.clone();
        risers.push({ pos: new THREE.Vector3(rp.x, (r0.y + r1.y) * 0.5 + 0.03, rp.z), yaw, h: (r1.y - r0.y) + 0.08 });
      }
    });
    const box1 = new THREE.BoxGeometry(1, 1, 1);
    const put = (geo, mat, list, sx, syf, szf) => {
      if (!list.length) return;
      const im = new THREE.InstancedMesh(geo, mat, list.length);
      const m4c = new THREE.Matrix4(), qc = new THREE.Quaternion(), ec = new THREE.Euler(), sc = new THREE.Vector3();
      list.forEach((it, idx) => {
        ec.set(0, it.yaw, 0, 'YXZ'); qc.setFromEuler(ec);
        sc.set(sx, syf(it), szf(it));
        m4c.compose(it.pos, qc, sc);
        im.setMatrixAt(idx, m4c);
      });
      im.instanceMatrix.needsUpdate = true;
      im.frustumCulled = false;
      im.castShadow = true; im.receiveShadow = true;
      scene.add(im);
    };
    if (!window.__noWalk) {
      put(box1, concStep, treads, AW, () => 0.07, (it) => it.depth);
      put(box1, concRiser, risers, AW, (it) => it.h, () => 0.24);
    }
    const rT = rows[rows.length - 1];
    const vomGeo = new THREE.BoxGeometry(1, 1, 1);
    const vomMat = new THREE.MeshStandardMaterial({ color: 0x0a0d12, roughness: 0.97, metalness: 0.0 });
    /* the openings stay where they are - the photograph has them on the pale
       walkway - but a flat black rectangle reads as a hole cut in a card, so
       each gets a frame, an interior set back behind it, a floor line and the
       shadow under its lintel */
    const vomFrameMat = new THREE.MeshStandardMaterial({ color: 0x9c9a92, roughness: 0.9, metalness: 0.0, emissive: 0x181a1c, emissiveIntensity: 0.5 });
    const vomSillMat = new THREE.MeshStandardMaterial({ color: 0xb6b4ac, roughness: 0.85, metalness: 0.0, emissive: 0x202226, emissiveIntensity: 0.5 });
    const mkVom = (mat, n) => {
      const im = new THREE.InstancedMesh(vomGeo, mat, aisles.length * n);
      im.count = 0; im.frustumCulled = false;
      if (!window.__noVom) scene.add(im);
      return im;
    };
    const vi = mkVom(vomMat, 1), vs = mkVom(vomSillMat, 2);
    const m4v = new THREE.Matrix4(), qv = new THREE.Quaternion(), ev = new THREE.Euler(), vv = new THREE.Vector3();
    const VW = AISLE_HALF * 2 * 1.5;
    const place = (im, pos, yaw, sx, sy, sz) => {
      ev.set(0, yaw, 0, 'YXZ'); qv.setFromEuler(ev); vv.set(sx, sy, sz);
      m4v.compose(pos, qv, vv); im.setMatrixAt(im.count++, m4v);
    };
    aisles.forEach((c) => {
      const cs = Math.cos(c), sn = Math.sin(c);
      const tang = new THREE.Vector3(-rT.a * sn, 0, rT.b * cs).normalize();
      const rad = new THREE.Vector3(cs, 0, sn).normalize();
      const yaw = Math.atan2(-tang.z, tang.x);
      const base = new THREE.Vector3(rT.a * cs, rT.y, rT.b * sn);
      /* no surround: standing at the wall face it read as a white bracket
         hanging out into the seating. The opening, its floor line and the
         shadow under its lintel carry it. */
      place(vi, base.clone().addScaledVector(rad, 0.34).setY(rT.y + 1.24), yaw, VW, 2.34, 0.90);
      /* the floor line at the foot of the opening, and the shadow under the lintel */
      place(vs, base.clone().addScaledVector(rad, 0.86).setY(rT.y + 0.13), yaw, VW * 1.02, 0.13, 0.14);
      place(vs, base.clone().addScaledVector(rad, 0.84).setY(rT.y + 2.36), yaw, VW * 1.02, 0.11, 0.12);
    });
    [vi, vs].forEach((im) => { im.instanceMatrix.needsUpdate = true; });

    /* the divider between the tiers. In the photograph it is a pale concrete
       fascia about three percent of frame height, one dark shadow line under
       its lower edge and vertical piers at intervals, and nothing shows
       through it. It was a glass void: the gap between the tiers was open, so
       the far tier read through it. The whole gap is closed with one opaque
       wall now, standing behind the upper tier's first rows so only the thin
       part the photograph shows is left visible. */
    if (!stadium.concDone) {
      stadium.concDone = true;
      const SEGC = 220;
      const yTop = 21.62;                    /* just under the upper tier's first row */
      const yBot = rT.y - 0.20;
      const mkRing = (k, y0, y1, mat) => {
        const aA = rT.a * k, bA = rT.b * k, p = [], ix = [], uv = [];
        for (let i2 = 0; i2 < SEGC; i2++) {
          const t0 = i2 / SEGC * TAU, t1 = (i2 + 1) / SEGC * TAU;
          const o = p.length / 3;
          p.push(aA * Math.cos(t0), y0, bA * Math.sin(t0), aA * Math.cos(t1), y0, bA * Math.sin(t1),
                 aA * Math.cos(t0), y1, bA * Math.sin(t0), aA * Math.cos(t1), y1, bA * Math.sin(t1));
          uv.push(0, 0, 1, 0, 0, 1, 1, 1);
          ix.push(o, o + 1, o + 2, o + 1, o + 3, o + 2);
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
        g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
        g.setIndex(ix); g.computeVertexNormals();
        const m = new THREE.Mesh(g, mat);
        m.frustumCulled = false;
        scene.add(m);
        return m;
      };
      /* the wall itself: warm pale concrete, a little lighter than the shadow
         between the seats, and opaque */
      /* the pale fascia sits directly under the upper tier's first row, the way
         the photograph has it, and the space below it is the shadowed recess of
         the concourse - pale for the full gap made a light band twice the depth
         of the photograph's */
      const yFas = yBot + 5.25;
      mkRing(1.0135, yFas, yTop, new THREE.MeshStandardMaterial({
        color: window.__magFas ? 0xff00ff : 0xc8c8c2, roughness: 0.92, metalness: 0.02,
        emissive: window.__magFas ? 0xff00ff : 0x26282a, emissiveIntensity: window.__magFas ? 1.0 : 0.30,
        side: THREE.DoubleSide }));
      /* the shadow line under its lower edge, and the shadowed recess at the
         foot of the wall where the vomitory openings sit */
      mkRing(1.0144, yFas - 0.42, yFas, new THREE.MeshBasicMaterial({ color: 0x090b0e, side: THREE.DoubleSide }));
      /* the shadow under the walkway is not a flat black band: in the
         photograph it is near black just under the fascia and then recovers
         into the lit seating over its lower two thirds. Values sampled off the
         photograph, bottom of the band to top. */
      const gc = document.createElement('canvas'); gc.width = 4; gc.height = 256;
      const g2 = gc.getContext('2d');
      const grd = g2.createLinearGradient(0, 256, 0, 0);
      grd.addColorStop(0.00, 'rgb(167,150,127)');
      grd.addColorStop(0.15, 'rgb(140,122,100)');
      grd.addColorStop(0.45, 'rgb(96,78,61)');
      grd.addColorStop(0.70, 'rgb(46,38,32)');
      grd.addColorStop(1.00, 'rgb(64,58,53)');
      g2.fillStyle = grd; g2.fillRect(0, 0, 4, 256);
      const gtex = new THREE.CanvasTexture(gc);
      gtex.colorSpace = THREE.SRGBColorSpace;
      mkRing(1.0120, yBot, yFas - 0.42, new THREE.MeshBasicMaterial({ map: gtex, side: THREE.DoubleSide }));
      mkRing(1.0142, yTop - 0.30, yTop - 0.05, new THREE.MeshStandardMaterial({
        color: 0x8d8a82, roughness: 0.9, emissive: 0x1a1c1e, emissiveIntensity: 0.4, side: THREE.DoubleSide }));
      /* the piers, standing proud of the fascia and giving it a rhythm */
      const pierN = 76, pg = new THREE.BoxGeometry(1, 1, 1);
      const pim = new THREE.InstancedMesh(pg, new THREE.MeshStandardMaterial({
        color: 0x6e6c67, roughness: 0.92, metalness: 0.02, emissive: 0x131517, emissiveIntensity: 0.38 }), pierN);
      const m4p = new THREE.Matrix4(), qp = new THREE.Quaternion(), ep = new THREE.Euler(), vp = new THREE.Vector3(), sp2 = new THREE.Vector3();
      const aP = rT.a * 1.0165, bP = rT.b * 1.0165;
      for (let i2 = 0; i2 < pierN; i2++) {
        const t = (i2 + 0.5) / pierN * TAU;
        const tang = new THREE.Vector3(-aP * Math.sin(t), 0, bP * Math.cos(t)).normalize();
        ep.set(0, Math.atan2(-tang.z, tang.x), 0, 'YXZ'); qp.setFromEuler(ep);
        vp.set(aP * Math.cos(t), (yBot + yTop) * 0.5, bP * Math.sin(t));
        sp2.set(2.10, yTop - yBot, 0.52);
        m4p.compose(vp, qp, sp2);
        pim.setMatrixAt(i2, m4p);
      }
      pim.instanceMatrix.needsUpdate = true;
      pim.frustumCulled = false;
      scene.add(pim);
    }
  });
  window.__seatBacks = stadium.seatCount;

  /* section anchors for the floating price tooltip: centroid of the visible
     seat block per section, on the far side of the bowl */
  (function(){
    const acc = { upper:{n:0,x:0,y:0,z:0}, lower:{n:0,x:0,y:0,z:0} };
    stadium.allSeats.forEach(p=>{
      const k = p.tier; if (!acc[k]) return;      /* seats carry .tier, not .section */
      if (p.z > -35) return;
      const a = acc[k]; a.n++; a.x += p.x; a.y += p.y; a.z += p.z;
    });
    window.__secAnchor = {};
    for (const k in acc) { const a = acc[k];
      if (a.n) window.__secAnchor[k] = new THREE.Vector3(a.x/a.n, a.y/a.n + 1.2, a.z/a.n); }
  })();
}
function mergeGeos(list) {
  const pos = [], nor = [], uvs = [], idx = [];
  let off = 0;
  list.forEach((g) => {
    const p = g.attributes.position, n = g.attributes.normal, u = g.attributes.uv, ix = g.index;
    for (let i = 0; i < p.count; i++) { pos.push(p.getX(i), p.getY(i), p.getZ(i)); nor.push(n.getX(i), n.getY(i), n.getZ(i)); uvs.push(u.getX(i), u.getY(i)); }
    for (let i = 0; i < ix.count; i++) idx.push(ix.getX(i) + off);
    off += p.count;
  });
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  out.setIndex(idx);
  return out;
}
/* a real bucket seat: shell back with side wings, pan, and two armrests */
function bucketGeo(h) {
  const parts = [];
  const back = new THREE.BoxGeometry(SEAT_W - 0.02, h, 0.075);
  back.translate(0, h * 0.5, 0);
  parts.push(back);
  for (const sx of [-1, 1]) {
    const wing = new THREE.BoxGeometry(0.062, h * 0.90, 0.16);
    wing.translate(sx * (SEAT_W / 2 - 0.012), h * 0.47, 0.055);
    parts.push(wing);
    const arm = new THREE.BoxGeometry(0.055, 0.052, 0.30);
    arm.translate(sx * (SEAT_W / 2 - 0.022), h * 0.30, 0.20);
    parts.push(arm);
  }
  const pan = new THREE.BoxGeometry(SEAT_W - 0.10, 0.055, 0.36);
  pan.translate(0, h * 0.14, 0.24);
  parts.push(pan);
  const g = mergeGeos(parts);
  // curve the shell: sides pulled forward, top slightly narrower
  const p = g.attributes.position;
  const H = Math.max(h, 0.01);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const t = x / 0.30, f = y / H;
    let z2 = z + 0.052 * t * t;
    z2 += 0.085 * f * f;
    let y2 = y, x2 = x * (1 - 0.07 * f);
    if (f > 0.74) {
      const k = (x / 0.26), r0 = (f - 0.74) / 0.26;
      y2 -= 0.085 * k * k * r0;
      z2 += 0.055 * k * k * r0;
    }
    p.setX(i, x2); p.setY(i, y2); p.setZ(i, z2);
  }
  g.computeVertexNormals();
  return g;
}

/* ---------- pitch perimeter: low concrete wall + sponsor board ring on top ----------
   Built against the GLB pitch (105 x 70 m), which is the surface that actually renders. */
function buildPerimeter(scene) {
  const TAU2 = Math.PI * 2;
  const WALL_RX = 59.0, WALL_RZ = 41.5, WALL_H = 0.78, WALL_T = 0.45, BASE = 0.34;
  const upv2 = new THREE.Vector3(0, 1, 0);
  const rot = -0.17;
  const cr = Math.cos(rot), sr = Math.sin(rot);
  const place = (x0, z0) => [x0 * cr - z0 * sr, x0 * sr + z0 * cr];
  const cv = document.createElement('canvas'); cv.width = 2048; cv.height = 128;
  const cx = cv.getContext('2d');
  cx.fillStyle = '#0b1520'; cx.fillRect(0, 0, 2048, 128);
  /* generic repeating sponsor panels, invented names only */
  const words = ['NILE TELECOM', 'CAIRO STEEL', 'DELTA AIR', 'AL MASRY', 'PHAROS', 'SINAI CEMENT', 'ALEX PORT', 'NOVA BANK'];
  const panelCols = ['#2a6ea8', '#3f8ecb', '#1f5480', '#57a3d6'];
  cx.textBaseline = 'middle';
  for (let i = 0; i < 8; i++) {
    cx.fillStyle = panelCols[i % 4];
    cx.fillRect(i * 256 + 3, 12, 250, 96);
    cx.fillStyle = i % 3 === 1 ? 'rgba(240,206,110,0.55)' : 'rgba(226,236,246,0.50)';
    cx.font = 'bold 40px sans-serif';
    cx.fillText(words[i], i * 256 + 14, 62);
    cx.strokeStyle = 'rgba(255,255,255,0.22)'; cx.lineWidth = 2;
    cx.strokeRect(i * 256 + 3, 12, 250, 96);
    cx.strokeStyle = 'rgba(0,0,0,0.35)'; cx.lineWidth = 2;
    cx.beginPath(); cx.moveTo(i * 256 + 1, 8); cx.lineTo(i * 256 + 1, 116); cx.stroke();
  }
  cx.fillStyle = '#05080c'; cx.fillRect(0, 0, 2048, 11);       // top lip
  cx.fillStyle = '#2b3038'; cx.fillRect(0, 108, 2048, 20);      // plinth
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
  const bMat = new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide, toneMapped: true });
  bMat.color.setScalar(1.02);
  const n = 56;
  const inst = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), bMat, n);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion();
  /* place the panels by ARC LENGTH, not by angle: the superellipse spacing is
     uneven, which left a bare stretch of apron where the panels thinned out */
  const SP = 720, path = [], cum = [0];
  for (let i = 0; i <= SP; i++) {
    const th = (i / SP) * TAU2;
    const u = Math.pow(Math.abs(Math.cos(th)), 0.35), v = Math.pow(Math.abs(Math.sin(th)), 0.35);
    const x0 = Math.sign(Math.cos(th)) * (WALL_RX - 0.09) * u;
    const z0 = Math.sign(Math.sin(th)) * (WALL_RZ - 0.09) * v;
    path.push(place(x0, z0));
    if (i > 0) cum.push(cum[i - 1] + Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]));
  }
  const segLen = cum[cum.length - 1] / n;
  for (let i = 0; i < n; i++) {
    const target = (i + 0.5) * segLen;
    let k = 1; while (k < cum.length - 1 && cum[k] < target) k++;
    const p0 = path[k - 1], p1 = path[k];
    const t = (target - cum[k - 1]) / Math.max(1e-6, cum[k] - cum[k - 1]);
    const x = p0[0] + (p1[0] - p0[0]) * t, z = p0[1] + (p1[1] - p0[1]) * t;
    q.setFromAxisAngle(upv2, Math.atan2(x, z));
    m.compose(new THREE.Vector3(x, BASE + WALL_H + 0.62, z), q, new THREE.Vector3(segLen * 1.06, 1.24, 1));
    inst.setMatrixAt(i, m);
  }
  inst.frustumCulled = false;
  scene.add(inst);

  const N2 = 240, pos = [], idx = [];
  for (let i = 0; i <= N2; i++) {
    const th = (i / N2) * TAU2, c = Math.cos(th), sn = Math.sin(th);
    const u = Math.pow(Math.abs(c), 0.35), v = Math.pow(Math.abs(sn), 0.35);
    const [ix, iz] = place(Math.sign(c) * WALL_RX * u, Math.sign(sn) * WALL_RZ * v);
    const [ox, oz] = place(Math.sign(c) * (WALL_RX + WALL_T) * u, Math.sign(sn) * (WALL_RZ + WALL_T) * v);
    pos.push(ix, 0, iz, ix, WALL_H, iz, ox, 0, oz, ox, WALL_H, oz);
  }
  for (let i = 0; i < N2; i++) {
    const a = i * 4, b = (i + 1) * 4;
    idx.push(a, a + 1, b, a + 1, b + 1, b);
    idx.push(a + 2, b + 2, a + 3, a + 3, b + 2, b + 3);
    idx.push(a + 1, a + 3, b + 1, a + 3, b + 3, b + 1);
  }
  const wg = new THREE.BufferGeometry();
  wg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  wg.setIndex(idx); wg.computeVertexNormals();
  const wall = new THREE.Mesh(wg, new THREE.MeshStandardMaterial({ color: 0x6f7276, roughness: 0.94,
    side: THREE.DoubleSide, emissive: 0x2a2f34, emissiveIntensity: 0.55 }));
  wall.receiveShadow = true;
  scene.add(wall);

  for (let i = 0; i < 6; i++) {
    const th = (i / 6) * TAU2 + 0.3;
    const u = Math.pow(Math.abs(Math.cos(th)), 0.35), v = Math.pow(Math.abs(Math.sin(th)), 0.35);
    const [bx, bz] = place(Math.sign(Math.cos(th)) * 50 * u, Math.sign(Math.sin(th)) * 33 * v);
    const bl = new THREE.PointLight(0xdfeaff, 240, 34, 1.6);
    bl.position.set(bx, 2.6, bz);
    scene.add(bl);
  }
  window.__perimeter = { boards: inst, wall };
}


/* The apron and the advertising boards never rendered: they live inside
   buildStadium(), which nothing calls (the GLB supplies the bowl). Build just
   the pitch surround here, at module scope, where it actually runs. */
(function buildPitchSurround() {
  const PROT = -0.17, TAU2 = Math.PI * 2;
  const cr = Math.cos(PROT), sr = Math.sin(PROT);
  const rot = (x, z) => [x * cr - z * sr, x * sr + z * cr];
  const ring = (rx, rz, r2x, r2z, y, mat) => {
    const pos = [], nor = [], idx = [], N = 240;
    for (let i = 0; i <= N; i++) {
      const th = (i / N) * TAU2, c = Math.cos(th), sn = Math.sin(th);
      const u = Math.pow(Math.abs(c), 0.35), v = Math.pow(Math.abs(sn), 0.35);
      const [ix, iz] = rot(Math.sign(c) * rx * u, Math.sign(sn) * rz * v);
      const [ox, oz] = rot(Math.sign(c) * r2x * u, Math.sign(sn) * r2z * v);
      pos.push(ix, y, iz, ox, y, oz);
      nor.push(0, 1, 0, 0, 1, 0);
    }
    for (let i = 0; i < N; i++) { const a2 = i * 2; idx.push(a2, a2 + 2, a2 + 1, a2 + 1, a2 + 2, a2 + 3); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setIndex(idx);
    const m = new THREE.Mesh(g, mat);
    m.renderOrder = 1;
    scene.add(m);
    return m;
  };
  const apronMat = new THREE.MeshStandardMaterial({ color: 0x4b3138, roughness: 0.97, metalness: 0.0,
    side: THREE.DoubleSide });
  window.__trk = ring(56.0, 38.0, 68.5, 51.5, 0.34, apronMat);
  buildPerimeter(scene);
  const bb = (o) => { o.updateMatrixWorld(true); const b = new THREE.Box3().setFromObject(o);
    return { min: b.min.toArray().map(v => +v.toFixed(1)), max: b.max.toArray().map(v => +v.toFixed(1)) }; };
  window.__dbg = { apron: bb(window.__trk), boards: window.__perimeter ? bb(window.__perimeter.boards) : null,
    wall: window.__perimeter ? bb(window.__perimeter.wall) : null };
})();


/* ---- our own pitch: hide the GLB's and own the surface completely ---- */
function installOwnPitch(root) {
  /* hide the GLB pitch meshes BY NAME (Pitch_1, Pitch_2) and measure them in
     world space, so our plane matches their real footprint exactly */
  const hidden = [], boxes = [];
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    if (!o.isMesh || !o.geometry) return;
    if (!/^Pitch_\d+$/.test(o.name || '')) return;
    const bb = new THREE.Box3().setFromObject(o);
    boxes.push(bb);
    o.visible = false;
    hidden.push(o.name);
  });
  /* the GLB canopy slab is a solid soffit that fills the top of the frame:
     hide it BY EXACT NAME (Roof) and keep the translucent edge + trusses, so
     the canopy reads as a thin edge with sky behind it */
  const roofHidden = [];
  root.traverse((o) => {
    if (!o.isMesh) return;
    if ((o.name || '') !== 'Roof') return;
    o.visible = false; roofHidden.push(o.name);
  });
  window.__roofHidden = roofHidden;
  /* the GLB tier meshes carry their own painted seat-field ribbon, which showed
     through our skin as a pale fan across both tiers. Hide them by exact name:
     our own near-row seats and the baked far-tier skin are the tier now. */
  const tierHidden = [];
  root.traverse((o) => {
    if (!o.isMesh) return;
    if (!/^(Upper_tier_1|Lower_tier_1)$/.test(o.name || '')) return;
    o.visible = false; tierHidden.push(o.name);
  });
  window.__tierHidden = tierHidden;
  /* the canopy truss mass is the band that fills the top of the frame above the
     tier: give it its own darker copy of the material (never mutate the shared
     GLB material in place, and keep a handle so this can be reverted) */
  const soffitDark = [];
  root.traverse((o) => {
    if (!o.isMesh) return;
    if (!/^Roof_trusses_1$/.test(o.name || '')) return;
    const m = Array.isArray(o.material) ? o.material[0] : o.material;
    if (!m || !m.color) return;
    const c2 = m.clone();
    c2.color.multiplyScalar(0.55);
    if (c2.emissive) c2.emissive.setHex(0x000000);
    o.material = c2;
    soffitDark.push(o.name);
  });
  window.__soffitDark = soffitDark;
  /* diagnostic: ?hide=Name|Name2 turns named GLB meshes off, so a band can be
     identified by removing things instead of guessing at it */
  const hidByName = [];
  const HIDE_LIST = (Q.get('hide') || '').split('|').filter(Boolean);
  if (HIDE_LIST.length) {
    root.traverse((o) => {
      if (!o.isMesh) return;
      if (HIDE_LIST.indexOf(o.name || '') < 0) return;
      o.visible = false; hidByName.push(o.name);
    });
  }
  window.__hidByName = hidByName;
  window.__pitchHidden = hidden;
  window.__pitchHideOK = hidden.length >= 1 && hidden.length <= 2;
  if (!window.__pitchHideOK) { console.error('pitch hide matched: ' + JSON.stringify(hidden)); return; }
  const wb = boxes.reduce((a, b) => a.union(b), boxes[0].clone());
  const psz = wb.getSize(new THREE.Vector3()), pc = wb.getCenter(new THREE.Vector3());
  window.__pitchBox = { size: psz.toArray().map(v => +v.toFixed(1)), centre: pc.toArray().map(v => +v.toFixed(1)) };

  const W = 1024, H = 683;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const g = cv.getContext('2d');
  const G1 = '#1a3714', G2 = '#102509';   /* pulled toward the photograph's pitch green: 94,115,64 in the day frame */
  const bands = 13, bw = W / bands;
  for (let i = 0; i < bands; i++) { g.fillStyle = i % 2 ? G1 : G2; g.fillRect(i * bw, 0, bw + 1, H); }
  /* broad tonal patches first, then wear, then fine noise */
  /* broad tonal blobs were drowning the mow bands and reading as blotches, so
     they are cut right back: the stripes carry the pitch, not the noise */
  for (let i = 0; i < 5; i++) {
    const x = Math.random() * W, y = Math.random() * H, rr = 70 + Math.random() * 190;
    g.fillStyle = 'rgba(' + (Math.random() < 0.5 ? '150,175,110' : '20,45,16') + ',' + (0.04 + Math.random() * 0.07) + ')';
    g.beginPath(); g.arc(x, y, rr, 0, Math.PI * 2); g.fill();
  }
  /* wear and tonal patches */
  for (let i = 0; i < 60; i++) {
    const x = Math.random() * W, y = Math.random() * H, rr = 8 + Math.random() * 46;
    g.fillStyle = 'rgba(' + (Math.random() < 0.5 ? '120,140,80' : '40,70,30') + ',' + (0.03 + Math.random() * 0.06) + ')';
    g.beginPath(); g.arc(x, y, rr, 0, Math.PI * 2); g.fill();
  }
  /* tonal falloff across the pitch: darker toward the far touchline (canvas top
     is the far side after the -90 deg X rotation), lifted toward the near side,
     with a soft diagonal so it is not a ruled ramp */
  {
    const lg = g.createLinearGradient(W * 0.18, 0, W * 0.32, H);
    lg.addColorStop(0, 'rgba(5,14,6,0.34)');
    lg.addColorStop(0.42, 'rgba(8,20,8,0.16)');
    lg.addColorStop(0.78, 'rgba(30,50,24,0.06)');
    lg.addColorStop(1, 'rgba(150,175,110,0.12)');
    /* the diagonal tonal ramp drew a straight-edged wedge across the pitch: off */
    const rg = g.createRadialGradient(W * 0.5, H * 1.02, H * 0.12, W * 0.5, H * 0.6, H * 1.0);
    rg.addColorStop(0, 'rgba(168,192,120,0.16)');
    rg.addColorStop(1, 'rgba(0,0,0,0)');
    /* the radial lift was drawing the same wedge from the other side: off */
  }
  /* markings, in metres mapped to the canvas: 105 x 68 */
  const mx = W / psz.x, mz = H / psz.z;   /* metres -> pixels in the plane's own units */
  const X = (m) => W / 2 + m * mx, Z = (m) => H / 2 + m * mz;
  g.strokeStyle = 'rgba(198,204,202,0.85)'; g.lineWidth = 1.6;
  g.strokeRect(X(-52.5), Z(-34), 105 * mx, 68 * mz);
  g.beginPath(); g.moveTo(X(0), Z(-34)); g.lineTo(X(0), Z(34)); g.stroke();
  g.beginPath(); g.arc(X(0), Z(0), 9.15 * mx, 0, Math.PI * 2); g.stroke();
  g.beginPath(); g.arc(X(0), Z(0), 2.2, 0, Math.PI * 2); g.fillStyle = 'rgba(198,204,202,0.8)'; g.fill();
  for (const sx of [-1, 1]) {
    g.strokeRect(X(sx * 52.5 - (sx > 0 ? 16.5 * mx : 0)), Z(-20.16), 16.5 * mx, 40.32 * mz);
    g.strokeRect(X(sx * 52.5 - (sx > 0 ? 5.5 * mx : 0)), Z(-9.16), 5.5 * mx, 18.32 * mz);
    g.beginPath(); g.arc(X(sx * 41.5), Z(0), 9.15 * mx, sx > 0 ? Math.PI * 0.5 : -Math.PI * 0.5, sx > 0 ? Math.PI * 1.5 : Math.PI * 0.5); g.stroke();
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;

  const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.82, metalness: 0.0,
    emissive: 0x14320f, emissiveIntensity: 0.04 });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(psz.x, psz.z), mat);
  mesh.name = 'OwnPitch';
  mesh.receiveShadow = false;   /* the roof's shadow map lands as faceted wedges on the pitch: the mow stripes carry it instead */
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(pc.x, pc.y + 0.06, pc.z);
  scene.add(mesh);
  window.__ownPitch = mesh;
}

const GLB_URL = 'stadium.glb';
window.__glbReady = false;
new GLTFLoader().load(GLB_URL, (gltf) => {
  const root = gltf.scene;
  const box = new THREE.Box3().setFromObject(root);
  const size = box.getSize(new THREE.Vector3());
  const target = 274 / Math.max(size.x, size.z);
  root.scale.setScalar(target);
  const box2 = new THREE.Box3().setFromObject(root);
  const c = box2.getCenter(new THREE.Vector3());
  root.position.sub(c);
  const box3 = new THREE.Box3().setFromObject(root);
  root.position.y -= box3.min.y;
  root.traverse((o) => {
    if (!o.isMesh) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    mats.forEach((m) => {
      if (!m) return;
      const n = (m.name || '').toLowerCase();
      if (n.includes('seat')) { seatMeshes.push(o);
        m.color = new THREE.Color(0x0c1014);
        m.emissive = new THREE.Color(0x000000);
        m.emissiveIntensity = 0;
        m.roughness = 0.85; m.metalness = 0.0;
      }
      if (n.includes('white painted steel') || n.includes('profiled steel cladding') ||
          n.includes('dark grey painted steel') || n.includes('light grey painted steel')) {
        m.color = new THREE.Color(0x2b323b);
        m.roughness = 0.9; m.metalness = 0.05;
        m.emissive = new THREE.Color(0x000000); m.emissiveIntensity = 0;
      }
      if (n.includes('white lamp')) { m.emissive = new THREE.Color(0xffffff); m.emissiveIntensity = 6.0; }
      o.castShadow = true; o.receiveShadow = true;
      if ((o.name || '').toLowerCase().includes('surround')) {
        m.map = null; m.color = new THREE.Color(0x3d434a); m.roughness = 0.95; m.metalness = 0.0;
        m.emissive = new THREE.Color(0x000000); m.emissiveIntensity = 0; m.needsUpdate = true;
        o.receiveShadow = true;
        return;
      }
      if (n.includes('grass') || n.includes('pitch') || (o.name || '').toLowerCase().includes('pitch')) { o.castShadow = false;
        applyGrass(m);
      }
      m.needsUpdate = true;
    });
  });
  scene.add(root);
  window.__glb = root;
  buildSeatBacks(seatMeshes);
  seatMeshes.forEach((o) => { o.visible = false; });
  grainScene(scene);
  try { installOwnPitch(root); } catch (e) { console.error('pitch install failed', e); }
  /* the GLB's curtain-wall glass sits in the divider band and renders as a navy
     reflective slab, which is not what the photograph shows there: hide it so
     the warm recess reads */
  scene.traverse((o) => {
    if (!o.isMesh) return;
    const n = (o.name || '') + ' ' + ((o.material && o.material.name) || '');
    if (/glass/i.test(n)) o.visible = false;
  });
  /* sun shadows: every solid surface casts and receives, so the roof edge lands
     on the upper tier and the walkway shadows the lower tier */
  scene.traverse((o) => {
    if (!o.isMesh) return;
    const m = o.material;
    if (!m || Array.isArray(m)) return;
    if (m.isShaderMaterial || m.isSpriteMaterial) return;
    if (m.transparent) return;
    if (o.name && /sky|haze|beam|glow|lamp|sprite/i.test(o.name)) return;
    if (m.isMeshStandardMaterial) { o.castShadow = true; o.receiveShadow = true; }
    if (o.name === 'OwnPitch') o.receiveShadow = false;
  });
  /* the GLB's pitch surround is an unmapped flat plane: it shows as facets
     where it meets our own textured pitch */
  scene.traverse((o) => {
    if (!o.isMesh) return;
    if ((o.name || '') === 'Pitch_surround') o.visible = false;
  });
  /* diagnostic ?gdiag=1: hide the unnamed large ground meshes one signature at
     a time, to find which one draws the wedge pattern across the pitch */
  if (Q.get('gdiag')) {
    const T = THREE, hit = [];
    scene.traverse((o) => {
      if (!o.isMesh || !o.geometry) return;
      if ((o.name || '') !== '') return;
      const bb = new T.Box3().setFromObject(o);
      const sz = bb.getSize(new T.Vector3());
      if (bb.max.y > 1.2 || sz.x < 100 || sz.z < 90) return;
      const g = o.geometry;
      const tris = (g.index ? g.index.count : g.attributes.position.count) / 3;
      const mode = Q.get('gdiag');
      if (mode === 'track' && Math.round(tris) !== 1440) return;
      if (mode === 'boards' && Math.round(tris) !== 360) return;
      if (mode === 'apron' && Math.round(tris) !== 480) return;
      hit.push(o.name + ':' + Math.round(tris));
      o.visible = false;
    });
    window.__gdiagHidden = hit;
    console.log('gdiag hidden', JSON.stringify(hit));
  }
  /* the wedge pattern across the pitch: an unnamed 360-triangle surface in the
     GLB, 170 x 117 m, floating 2.4 m above the pitch, shading it with its own
     big triangles. Hiding it leaves the pitch clean and the apron and boards
     untouched (verified by hiding it alone). */
  {
    const T = THREE, killed = [];
    scene.traverse((o) => {
      if (!o.isMesh || !o.geometry) return;
      if ((o.name || '') !== '') return;
      const g = o.geometry;
      const tris = Math.round((g.index ? g.index.count : g.attributes.position.count) / 3);
      if (tris !== 360) return;
      const bb = new T.Box3().setFromObject(o);
      const sz = bb.getSize(new T.Vector3());
      if (bb.max.y > 3 || sz.x < 160 || sz.z < 100) return;
      o.visible = false; killed.push(tris + '@' + sz.x.toFixed(0) + 'x' + sz.z.toFixed(0));
    });
    window.__pitchCoverHidden = killed;
    if (killed.length) console.log('pitch cover hidden', JSON.stringify(killed));
  }
  if (window.__applyRoofHide) window.__applyRoofHide();
  if (window.__applyNightBand) window.__applyNightBand();
  if (window.__curveRoof) window.__curveRoof();
  window.__glbReady = true;
}, (e) => { if (e && e.total) window.__borgPct = Math.round(e.loaded / e.total * 100); }, (e) => { console.error('GLB load failed', e); });
window.__scene = scene; window.__stadium = stadium; window.__THREE = THREE; window.__cam = camera;
  window.__setCam = (p,q,f)=>{ camera.position.set(p[0],p[1],p[2]); camera.lookAt(q[0],q[1],q[2]); camera.fov=f; camera.updateProjectionMatrix(); };

/* film grain: a small noise tile generated once, laid over the canvas */
(() => {
  const nc = document.createElement('canvas'); nc.width = nc.height = 128;
  const nx = nc.getContext('2d'); const id = nx.createImageData(128, 128);
  for (let i = 0; i < id.data.length; i += 4) {
    const v = 112 + Math.random() * 32;
    id.data[i] = id.data[i + 1] = id.data[i + 2] = v; id.data[i + 3] = 255;
  }
  nx.putImageData(id, 0, 0);
  const st = document.createElement('style');
  st.textContent = '#lens:after{background-image:url(' + nc.toDataURL() + ')}';
  document.head.appendChild(st);
})();

/* ============================== camera timeline (reel) ============================== */
const KEYS = [
  { t: 0.0,  p: [30, 29, 86],   q: [0, 8, -22],   fov: 36 },
  { t: 2.6,  p: [34, 32, 92],   q: [-6, 14, -40], fov: 38 },
  { t: 4.6,  p: [4, 30, 86],    q: [-10, 17, -60],fov: 44 },
  { t: 6.4,  p: [-26, 33, 58],  q: [-4, 18, -86], fov: 48 },
  { t: 7.6,  p: [-45, 40, 35],  q: [0, 20, -100], fov: 50 },
  { t: 9.4,  p: [-23.3, 30.9, -94.6], q: [0, 1.2, 0], fov: 52 },
  { t: 12.4, p: [-4, 23, 78],   q: [0, 2, -20],   fov: 52 },
  { t: 14.2, p: [26, 25, 80],   q: [0, 2, -8],    fov: 52 },
  { t: 17.6, p: [0, 19, 58],    q: [0, 1, 0],     fov: 62 },
  { t: 20.8, p: [26, 28, 84],   q: [0, 5, -6],    fov: 44 },
  { t: 23.5, p: [46, 30, 98],   q: [0, 4, -4],    fov: 40 },
];
const T_END = 23.5;
function camAt(t) {
  const tc = Math.min(T_END, Math.max(0, t));
  let i = 0;
  for (let k = 0; k < KEYS.length - 1; k++) if (tc >= KEYS[k].t) i = k;
  const a = KEYS[i], b = KEYS[Math.min(i + 1, KEYS.length - 1)];
  const span = Math.max(1e-6, b.t - a.t);
  let k = Math.min(1, Math.max(0, (tc - a.t) / span));
  k = k * k * (3 - 2 * k);
  const p = new THREE.Vector3().lerpVectors(new THREE.Vector3(...a.p), new THREE.Vector3(...b.p), k);
  const q = new THREE.Vector3().lerpVectors(new THREE.Vector3(...a.q), new THREE.Vector3(...b.q), k);
  const fov = a.fov + (b.fov - a.fov) * k;
  return { p, q, fov };
}

/* ============================== app mode ============================== */
const STATES = {
  choose:  { p:[4,30,86], q:[-10,17,-60], fov:44, head:'اختار مقعدك',          hint:'اضغط على قسم في المدرج · اسحب للدوران' },
  bowl:    { p:[30,29,86], q:[0,8,-22],   fov:36, head:'الاستاد كامل',         hint:'اسحب للدوران · اسكرول للتقريب' },
  court:   { p:[34,32,92],  q:[-6,14,-40], fov:38, head:'منظر مقعدك',           hint:'اسحب للنظر حواليك · اسكرول للتقريب' },
  vip:     { p:[58,27,86],  q:[0,2,-4],    fov:52, head:'مقاعد VIP',            hint:'اسحب للنظر حواليك · اسكرول للتقريب' },
  vipview: { p:[0,19,58],   q:[0,1,0],     fov:62, head:'منظر مقعدك من VIP',    hint:'اسحب للنظر حواليك · اسكرول للتقريب' },
  ticket:  { p:[34,32,92],  q:[-6,14,-40], fov:38, head:'تذكرتك',               hint:'امسح الكود على البوابة' }
};
let appState = { name: 'court', section: null };
let camState = { pos: new THREE.Vector3(), tgt: new THREE.Vector3(), fov: 56 };
let fly = null, flyEnd = null;
function stepFly(dt) {
  if (!fly) return;
  if (fly.t0 && performance.now() - fly.t0 > 1600) {
    camera.position.copy(fly.to);
    camera.lookAt(fly.toT);
    fly = null;
    if (flyEnd) { flyEnd(); flyEnd = null; }
    return;
  }
  fly.k = Math.min(1, fly.k + dt / (fly.dur || 1.2));
  const e = fly.k * fly.k * (3 - 2 * fly.k);
  camera.position.lerpVectors(fly.from, fly.to, e);
  const tt = new THREE.Vector3().lerpVectors(fly.fromT, fly.toT, e);
  camera.lookAt(tt);
  if (fly.k >= 1) { fly = null; if (flyEnd) { flyEnd(); flyEnd = null; } }
}

function setCameraNow(p, q, fov) {
  camera.position.set(p[0], p[1], p[2]);
  camera.lookAt(q[0], q[1], q[2]);
  camera.fov = fov; camera.updateProjectionMatrix();
  camState.pos.copy(camera.position);
  camState.tgt.set(q[0], q[1], q[2]);
  camState.fov = fov;
}

function applyState(name, instant = true) {
  const s = STATES[name] || STATES.court;
  appState.name = name;
  document.getElementById('headline').textContent = s.head;
  document.getElementById('hint').textContent = s.hint;
  document.getElementById('card').classList.toggle('on', name === 'ticket' || !!appState.section && name !== 'bowl');
  setCameraNow(s.p, s.q, s.fov);
  document.querySelectorAll('.pip').forEach((el, i) => el.classList.toggle('on', i === ['choose','bowl','court','vip','vipview','ticket'].indexOf(name)));
  document.body.classList.toggle('choosing', name === 'choose');
  if (name === 'choose' && window.__tintSections) {
    window.__tintSections(appState.section || 'upper');
    document.querySelectorAll('.secrow').forEach(el =>
      el.classList.toggle('on', el.getAttribute('data-sec') === (appState.section || 'upper')));
  }
}

function resizeApp() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false);
  canvas.style.width = w + 'px'; canvas.style.height = h + 'px';
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  composer.setSize(w, h);
}

function buildPips() {
  const box = document.getElementById('pips'); box.innerHTML = '';
  for (let i = 0; i < 6; i++) {
    const b = document.createElement('button');
    b.className = 'pip'; b.dataset.i = i;
    b.onclick = () => applyState(['choose','bowl','court','vip','vipview','ticket'][i]);
    box.appendChild(b);
  }
}

function setPanel(sec) {
  const card = document.getElementById('card');
  if (!sec) { card.classList.remove('on'); return; }
  document.getElementById('pTag').textContent = sec.name;
  document.getElementById('pTitle').textContent = sec.id === 'vip' ? 'قسم 12 · صف 6' :
    sec.id === 'upper' ? 'قسم 49 · صف 18' : 'قسم 34 · صف 12';
  document.getElementById('pSub').textContent = sec.sub;
  document.getElementById('pPrice').textContent = sec.price.toLocaleString('en-US');
  const rows = document.getElementById('pRows');
  const seatInfo = sec.id === 'vip' ? ['المظلة','فوق المقصورة','المدخل|بوابة 7'] :
    sec.id === 'upper' ? ['الدور التاني','منظر كامل','المدخل|بوابة 12'] : ['تحت المظلة','على خط التماس','المدخل|بوابة 5'];
  rows.innerHTML = `<div class="row"><span>المكان</span><b>${seatInfo[0]}</b></div>
    <div class="row"><span>المنظر</span><b>${seatInfo[1]}</b></div>
    <div class="row"><span>${seatInfo[2].split('|')[0]}</span><b>${seatInfo[2].split('|')[1]}</b></div>`;
  document.getElementById('pGo').textContent = appState.name === 'court' ? 'أكمل الحجز' : 'شوف منظر المقعد';
  document.getElementById('cSection').textContent = 'قسم ' + (sec.id === 'upper' ? '49' : sec.id === 'vip' ? '12' : '34');
  card.classList.add('on');
}

function initApp() {
  resizeApp(); addEventListener('resize', resizeApp);
  buildPips();

  let drag = null;
  canvas.addEventListener('pointerdown', e => { drag = { x: e.clientX, y: e.clientY }; });
  addEventListener('pointerup', () => drag = null);
  addEventListener('pointermove', e => {
    if (!drag) return;
    const dx = (e.clientX - drag.x) * 0.004, dy = (e.clientY - drag.y) * 0.003;
    drag = { x: e.clientX, y: e.clientY };
    if (typeof seated !== 'undefined' && seated) {
      sYaw -= dx; sPitch = Math.max(-1.2, Math.min(1.2, sPitch - dy));
      camera.quaternion.setFromEuler(new THREE.Euler(sPitch, sYaw, 0, 'YXZ'));
      return;
    }
    const off = camera.position.clone().sub(camState.tgt);
    const sph = new THREE.Spherical().setFromVector3(off);
    sph.theta -= dx; sph.phi = Math.max(0.18, Math.min(1.5, sph.phi - dy));
    camera.position.copy(camState.tgt).add(new THREE.Vector3().setFromSpherical(sph));
    camera.lookAt(camState.tgt);
  });
  canvas.addEventListener('wheel', e => {
    const off = camera.position.clone().sub(camState.tgt);
    const d = Math.max(12, Math.min(420, off.length() * (1 + Math.sign(e.deltaY) * 0.08)));
    camera.position.copy(camState.tgt).add(off.setLength(d));
    camera.lookAt(camState.tgt);
  }, { passive: true });

  const ray = new THREE.Raycaster();
  const marker = new THREE.Group();
  const mCore = new THREE.Mesh(new THREE.SphereGeometry(1.5, 20, 16), new THREE.MeshBasicMaterial({ color: 0x7ae7ff }));
  const mBeam = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 34, 12, 1, true),
    new THREE.MeshBasicMaterial({ color: 0x7ae7ff, transparent: true, opacity: 0.5,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
  mBeam.position.y = 17;
  const mRing = new THREE.Mesh(new THREE.RingGeometry(2.0, 3.2, 40),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95,
      side: THREE.DoubleSide, depthWrite: false }));
  mRing.rotation.x = -Math.PI / 2; mRing.position.y = 0.08;
  const mHalo = new THREE.Mesh(new THREE.SphereGeometry(3.4, 20, 16),
    new THREE.MeshBasicMaterial({ color: 0x7ae7ff, transparent: true, opacity: 0.22,
      blending: THREE.AdditiveBlending, depthWrite: false }));
  marker.add(mHalo);
  marker.add(mCore, mBeam, mRing);
  marker.visible = false; scene.add(marker);
  let seated = false, sYaw = 0, sPitch = 0;

  function seatInfo(p) {
    const ang = (Math.atan2(p.z, p.x) + Math.PI * 2) % (Math.PI * 2);
    const SECS = 16, span = Math.PI * 2 / SECS;
    const sec = 1 + (Math.floor(ang / span) % SECS);
    const within = (ang % span) / span;
    const upper = p.y > 17;
    const row = upper ? Math.min(18, Math.max(1, Math.round((p.y - 21.7) / 0.76) + 1))
                      : Math.min(16, Math.max(1, Math.round((p.y - 1.8) / 0.74) + 1));
    const seat = Math.min(90, Math.max(1, Math.round(within * 88) + 1));
    return { sec, row, seat, upper };
  }

  function pickAt(p, doFly) {
    const pt = new THREE.Vector3(p.x, p.y, p.z);
    marker.position.copy(pt); marker.visible = true;
    const out = new THREE.Vector3(pt.x, 0, pt.z).normalize();
    const eye = pt.clone().add(out.multiplyScalar(0.2)); eye.y += 2.4;
    const look = new THREE.Vector3(0, 1.2, 0);
    if (doFly !== false) {
      fly = { from: camera.position.clone(), to: eye,
              fromT: camera.getWorldDirection(new THREE.Vector3()).multiplyScalar(60).add(camera.position),
              toT: look, k: 0, dur: 1.2 };
    }
    seated = false;
    document.body.classList.add('seatpick');
    const info = seatInfo(pt);
    document.getElementById('cSection').textContent = 'قسم ' + info.sec;
    document.getElementById('headline').textContent = 'منظر مقعدك';
    document.getElementById('hint').textContent = 'اسحب للنظر حواليك · اسكرول للتقريب';
    const card = document.getElementById('card');
    card.classList.add('on');
    document.getElementById('pTitle').textContent = `قسم ${info.sec} · صف ${info.row} · مقعد ${info.seat}`;
    document.getElementById('pSub').textContent = 'منظر مباشر على الملعب';
    document.getElementById('pTag').textContent = 'المدرج';
    document.getElementById('pRows').innerHTML =
      `<div class="row"><span>الصف</span><b>${info.row}</b></div>
       <div class="row"><span>المقعد</span><b>${info.seat}</b></div>
       <div class="row"><span>الدور</span><b>${info.upper ? 'التاني' : 'الأول'}</b></div>
       <div class="row"><span>المدخل</span><b>بوابة ${info.sec}</b></div>`;
    document.getElementById('pPrice').textContent = '250';
    document.getElementById('pGo').textContent = 'أكمل الحجز';
    if (doFly !== false) flyEnd = () => { seated = true; marker.visible = false; };
    setTimeout(() => {
      seated = true;
      const e = new THREE.Euler().setFromQuaternion(camera.quaternion, 'YXZ');
      sYaw = e.y; sPitch = e.x;
    }, 1250);
  }
  window.__pickAt = (x, y, z, f) => pickAt({ x, y, z }, f);
  /* seat rows are thin surfaces, a single ray slips between them: cast a small
     cone of rays and take the seat closest to the tap point */
  function pickNear(nx, ny) {
    const R = 5, STEP = 0.012;
    let best = null, bestD = 1e9;
    for (let i = -R; i <= R; i++) for (let j = -R; j <= R; j++) {
      const ox = nx + i * STEP, oy = ny + j * STEP;
      ray.setFromCamera(new THREE.Vector2(ox, oy), camera);
      const h = ray.intersectObjects(seatMeshes, false);
      if (!h.length) continue;
      const p = h[0].point.clone().project(camera);
      const d = (p.x - nx) * (p.x - nx) + (p.y - ny) * (p.y - ny);
      if (d < bestD) { bestD = d; best = h[0].point.clone(); }
    }
    return best;
  }
  window.__pickNear = (nx, ny) => { const p = pickNear(nx, ny); return p ? p.toArray().map(v => +v.toFixed(2)) : null; };
  window.__pickScreen = (nx, ny, doFly) => {
    const p = pickNear(nx, ny);
    if (!p) return null;
    pickAt(p, doFly);
    return p.toArray().map(v => +v.toFixed(2));
  };
  window.__advance = (secs) => {
    const n = Math.max(1, Math.round(secs * 60));
    for (let i = 0; i < n; i++) stepFly(1 / 60);
    composer.render();
    return camera.position.toArray().map(v => +v.toFixed(2));
  };
  window.__camInfo = () => {
    const d = camera.getWorldDirection(new THREE.Vector3());
    return { pos: camera.position.toArray().map(v => +v.toFixed(2)),
             dir: d.toArray().map(v => +v.toFixed(3)), fov: camera.fov, seated };
  };

  let liveMode = Q.get('photo') === '0';
  canvas.addEventListener('pointerdown', (e) => {
    if (!liveMode) return;
    const r = canvas.getBoundingClientRect();
    const nx = ((e.clientX - r.left) / r.width) * 2 - 1;
    const ny = -((e.clientY - r.top) / r.height) * 2 + 1;
    const p = pickNear(nx, ny);
    if (p) pickAt(p);
  });
  document.getElementById('ticketBtn').onclick = () => { startLoop(); applyState('ticket'); };
  document.getElementById('arrowBtn').onclick = () => { startLoop(); applyState('ticket'); };
  document.getElementById('tourBtn').onclick = () => {
    const el = document.getElementById('hero');
    if (el) el.style.display = 'none';
    canvas.style.display = 'block';
    liveMode = true;
    document.body.classList.add('live');
    startLoop();
    const toB = new THREE.Vector3(30, 29, 86), tgB = new THREE.Vector3(0, 8, 0);
    const fromB = new THREE.Vector3(0, 78, 168);
    fly = { from: fromB, to: toB,
            fromT: new THREE.Vector3(0, 30, 40), toT: tgB,
            k: 0, dur: 1.4, t0: performance.now() };
    camera.position.copy(fromB); camera.lookAt(0, 20, 30);
    camState.tgt.copy(tgB); camState.fov = 34;
    camera.fov = 34; camera.updateProjectionMatrix();
    document.getElementById('headline').textContent = 'اختار مقعدك';
    document.getElementById('hint').textContent = 'دوس على أي مقعد في المدرج';
    document.querySelectorAll('.pip').forEach((e, i) => e.classList.toggle('on', i === 1));
  };
  document.getElementById('pBack').onclick = () => {
    seated = false; marker.visible = false;
    document.body.classList.remove('seatpick');
    document.getElementById('card').classList.remove('on');
    document.getElementById('headline').textContent = 'شوف ملعبك';
    document.getElementById('hint').textContent = 'دوس على أي مقعد تشوفه من مكانه';
    document.getElementById('cSection').textContent = 'قسم 49';
    const to = new THREE.Vector3(30, 29, 86), tg = new THREE.Vector3(0, 8, -22);
    fly = { from: camera.position.clone(), to, t0: performance.now(),
            fromT: camera.getWorldDirection(new THREE.Vector3()).multiplyScalar(60).add(camera.position),
            toT: tg, k: 0, dur: 1.4 };
  };
  document.getElementById('pGo').onclick = () => {
    const sec = appState.section || SECTIONS[2];
    appState.section = sec; setPanel(sec);
    applyState(sec.id === 'vip' ? 'vipview' : 'court');
  };

  (function(){
    const tip = document.getElementById('tip');
    if (!tip) return;
    let lx = -1e9, ly = -1e9;
    window.__placeTip = function(){
      let A = window.__secAnchor;
      if (!A || !Object.keys(A).length) {
        const acc = window.__secAcc || {}; A = {};
        for (const k in acc) { const a = acc[k]; if (a.n) A[k] = new THREE.Vector3(a.x / a.n, a.y / a.n + 1.2, a.z / a.n); }
        window.__secAnchor = A;
      }
      const sec = Q.get('cam') ? 'lower' : (appState.section || 'lower');
      const a = A[sec === 'vip' ? 'lower' : sec] || A.lower || A.upper; if (!a) return;
      const v = a.clone().project(camera);
      if (v.z > 1) { tip.style.visibility = 'hidden'; return; }
      tip.style.visibility = '';
      const w = window.innerWidth, h = window.innerHeight;
      /* keep it inside the frame at any aspect: the section can project off-screen
         when the viewport is wide */
      const x = Math.max(w * 0.12, Math.min(w * 0.88, (v.x * 0.5 + 0.5) * w));
      const y = Math.max(h * 0.20, Math.min(h * 0.80, (-v.y * 0.5 + 0.5) * h));
      if (Math.abs(x - lx) < 0.4 && Math.abs(y - ly) < 0.4) return;
      lx = x; ly = y;
      tip.style.left = x.toFixed(1) + 'px';
      tip.style.top = y.toFixed(1) + 'px';
    };
  })();

  window.__tintSections = function(sel){
    const st = stadium && stadium.seats; if (!st || !st.backs) return;
    const { backs, pans } = st, col = new THREE.Color();
    const WARM = new THREE.Color(0xe0c24e), COOL = new THREE.Color(0xa8b9c9);
    stadium.allSeats.forEach((p, i) => {
      const on = p.section === sel;
      col.copy(on ? WARM : COOL).multiplyScalar(0.90 + 0.12 * (((i * 37) % 13) / 13));
      backs.setColorAt(i, col); pans.setColorAt(i, col);
    });
    if (backs.instanceColor) backs.instanceColor.needsUpdate = true;
    if (pans.instanceColor) pans.instanceColor.needsUpdate = true;
  };

  const clock = new THREE.Clock();
  function startLoop() {
    if (window.__loopOn) return;
    window.__loopOn = true;
    (function loop() {
      requestAnimationFrame(loop);
      window.__frames = (window.__frames || 0) + 1;
      const dt = Math.min(0.05, clock.getDelta());
      stepFly(dt);
      if (window.__placeTip) window.__placeTip();
      vgPass.uniforms.uTime.value += dt;
      for (const b of LAMP_BANKS) {
        const v = b.p.clone().project(camera);
        const hide = v.z < 1 && v.y > 0.66;
        b.g.visible = !hide; b.s.visible = !hide;
      }
      composer.render();
    })();
  }

  const photo = Q.get('photo') || '1';
  if (photo === '0') canvas.style.display = 'block';
  if (photo !== '0') {
    const el = document.getElementById('hero');
    el.style.display = 'block';
    el.style.backgroundImage = `url('hero${Q.get('p') || 1}.jpg')`;
    canvas.style.display = 'none';
    const st0 = Q.get('state') || 'court';
    const s0 = STATES[st0] || STATES.court;
    document.getElementById('headline').textContent = s0.head;
    document.getElementById('hint').textContent = s0.hint;
    document.querySelectorAll('.pip').forEach((el2, i) => el2.classList.toggle('on', i === ['choose','bowl','court','vip','vipview','ticket'].indexOf(st0)));
    return;
  }
  const st = Q.get('state');
  const camOverride = Q.get('cam');
  /* daylight pass: the additive floodlight glow sprites were drawn as bright pools
     on the pitch once the frame got wide enough to see them. Kill them unless asked. */
  if (!Q.get('glow') && !NIGHT) scene.traverse((o) => { if (o.isSprite) o.visible = false; });
  if (Q.get('nolamp')) scene.traverse((o) => { if (o.isPointLight || o.isSpotLight) o.intensity = 0; });
  /* open bowl: the roof is bigger than the thing it covers and hides it from every
     aerial angle. Hide it by name and by footprint - anything huge that sits high. */
  /* the roof is bigger than the bowl it covers: the parent named the exact mesh
     indices to hide for the aerial (see NOTES.md 20:15). Lamps 24/25 stay so the
     heads float over the bowl. */
  /* the pale band that cuts the in-bowl frame in half is the hospitality box /
     concourse ring: white and light-grey materials that read as a bright stripe
     at night. Darken that ring only - footprint 215-240 x 160-190 m, centre
     between y 13 and 23 - so the pitch, the tiers and their skins are untouched. */
  window.__applyNightBand = () => {
  if (!NIGHT) return;
    const bb2 = new THREE.Box3(), sz2 = new THREE.Vector3(), ct2 = new THREE.Vector3();
    let dk = 0;
    scene.traverse((o) => {
      if (!o.isMesh || !o.material || !o.material.color) return;
      bb2.setFromObject(o); bb2.getSize(sz2); bb2.getCenter(ct2);
      const fpx = sz2.x, fpz = sz2.z;
      if (fpx > 214 && fpx < 240 && fpz > 158 && fpz < 190 && ct2.y > 13 && ct2.y < 23) {
        o.material = o.material.clone();
        o.material.color.multiplyScalar(0.42);
        if (o.material.emissive) o.material.emissive.multiplyScalar(0.22);
        dk++;
      }
    });
    window.__bandDarkened = dk;
  };
  /* the parent named these meshes by index (NOTES.md 20:15). Match them by
     name + bbox signature so the list survives the day/night scene difference:
     at night the six lamp-bank planes are added, which shifts raw traversal
     indices by six. Roof = 40,41,42,52,53,54,55; building skin = 23,43,44,45,46,47. */
  /* the roof reads as a dead straight line across the sky at every scale. Lift its
     outer edge over the middle of each stand and let it dip at the corners, so the
     silhouette is a shallow arc instead of a ruled edge. */
  window.__curveRoof = () => {
    let done = 0;
    scene.traverse((o) => {
      if (!o.isMesh || !o.geometry) return;
      if (!/^Roof$/.test(o.name || '')) return;
      const pos = o.geometry.attributes.position;
      o.geometry.computeBoundingBox();
      const bb = o.geometry.boundingBox;
      const cx = (bb.max.x + bb.min.x) / 2, cz = (bb.max.z + bb.min.z) / 2;
      const hx = Math.max(0.001, (bb.max.x - bb.min.x) / 2), hz = Math.max(0.001, (bb.max.z - bb.min.z) / 2);
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
        const th = Math.atan2((z - cz) / hz, (x - cx) / hx);
        const rad = Math.max(Math.abs(x - cx) / hx, Math.abs(z - cz) / hz);
        const outer = Math.min(1, Math.max(0, (rad - 0.50) / 0.50));
        pos.setY(i, y + 3.4 * Math.abs(Math.cos(2 * th)) * outer * outer);
      }
      pos.needsUpdate = true;
      o.geometry.computeVertexNormals();
      done++;
    });
    window.__roofCurved = done;
  };
  window.__applyRoofHide = () => {
  if (!Q.get('noroof')) { window.__roofHidden = 0; return; }
  const HIDE_SIG = [
  ['Roof', 274, 3.6, 221.6, 0, 48, 0] /* 40 */,
  ['Roof_translucent_edge', 179.7, 0.8, 127.3, 0, 50, 0] /* 41 */,
  ['Roof_trusses_1', 269.7, 11.5, 217.3, 0, 44.6, 0] /* 42 */,
  ['(none)', 193, 1.3, 139, 0, 49.3, 0] /* 52 */,
  ['(none)', 193.7, 0.4, 138.7, 0, 50.5, 0] /* 53 */,
  ['ownDeck', 224, 0, 162, 0, 49.9, 0] /* 54 */,
  ['(none)', 190.2, 2.4, 136.2, 0, 47.5, 0] /* 55 */,
  ['Facade_screen', 272.1, 32.1, 219.7, 0, 22.6, 0] /* 23 */,
  ['Roof_trusses_2', 270.5, 39.1, 218.1, 0, 19.6, 0] /* 43 */,
  ['Screen_fins', 272.8, 38.7, 220.4, 0, 19.4, 0] /* 44 */,
  ['Stair_core_windows', 253, 30.6, 200.6, 0, 20.6, 0] /* 45 */,
  ['Stair_cores_1', 255.9, 40.6, 203.5, 0, 20.3, 0] /* 46 */,
  ['Stair_cores_2', 256.4, 0.5, 204, 0, 40.9, 0] /* 47 */,
  ];
  {
    const bb = new THREE.Box3(), sz = new THREE.Vector3(), ct = new THREE.Vector3();
    const near = (a, b) => Math.abs(a - b) < 0.8;
    const names = [];
    scene.traverse((o) => {
      if (!o.isMesh) return;
      const nm = o.name || '(none)';
      bb.setFromObject(o); bb.getSize(sz); bb.getCenter(ct);
      for (const s of HIDE_SIG) {
        if (s[0] !== nm) continue;
        if (near(s[1], sz.x) && near(s[2], sz.y) && near(s[3], sz.z) &&
            near(s[4], ct.x) && near(s[5], ct.y) && near(s[6], ct.z)) { o.visible = false; names.push(nm); break; }
      }
    });
    window.__roofHidden = names.length; window.__roofHiddenNames = names;
  }
  };
  if (window.__glbReady) { window.__applyRoofHide(); if (window.__applyNightBand) window.__applyNightBand(); }
  if (Q.get('noroof')) {
    const bb = new THREE.Box3(), sz = new THREE.Vector3(), ctr = new THREE.Vector3();
    let n = 0;
    scene.traverse((o) => {
      if (!o.isMesh) return;
      const nm = (o.name || '') + ' ' + ((o.material && o.material.name) || '');
      if (/roof|canopy|fascia|truss|soffit|lid|canal/i.test(nm)) { o.visible = false; n++; return; }
      bb.setFromObject(o); bb.getSize(sz); bb.getCenter(ctr);
      if (ctr.y > 40 && sz.x > 90 && sz.z > 90 && sz.y < 26) { o.visible = false; n++; }
    });
    window.__roofHidden = n;
  }
  const placeTipOnce = () => { if (window.__placeTip) { window.__placeTip(); setTimeout(window.__placeTip, 120); setTimeout(window.__placeTip, 600); } };
  if (camOverride) {
    const v = camOverride.split(',').map(Number);
    setCameraNow([v[0],v[1],v[2]], [v[3],v[4],v[5]], v[6] || 56);
    if (st && STATES[st]) {
      appState.name = st;
      document.getElementById('headline').textContent = STATES[st].head;
      document.getElementById('hint').textContent = STATES[st].hint;
      document.body.classList.toggle('choosing', st === 'choose');
      if (st === 'choose' && window.__tintSections) {
        window.__tintSections(appState.section || 'upper');
        document.querySelectorAll('.secrow').forEach(el => el.classList.toggle('on',
          el.getAttribute('data-sec') === (appState.section || 'upper')));
      }
    } else {
      document.getElementById('headline').textContent = STATES.court.head;
    }
    if (!camOverride && window.innerWidth / window.innerHeight > 1.2) {
      /* wide viewport: recompose for landscape instead of cropping the portrait framing */
      setCameraNow([0, 34, 96], [0, 12, -30], 30);
    }
    placeTipOnce();
  } else {
    applyState(st && STATES[st] ? st : 'court');
  }
  if (Q.get('card') === '1') setPanel(SECTIONS[2]);

  startLoop();
}

/* ============================== reel mode ============================== */
const W = 1440, H = 2560, RTW = 1280, RTH = 800;

function makeKeyboardTexture() {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 707;
  const x = c.getContext('2d');
  x.fillStyle = '#161a21'; x.fillRect(0, 0, 1024, 707);
  // deck gradient
  const g = x.createLinearGradient(0, 0, 0, 707);
  g.addColorStop(0, '#20262f'); g.addColorStop(1, '#0a0d12');
  x.fillStyle = g; x.fillRect(0, 0, 1024, 707);
  // key well
  x.fillStyle = '#05070b'; x.fillRect(52, 46, 920, 470);
  const rows = [
    { n: 14, y: 62, h: 56 }, { n: 14, y: 128, h: 56 }, { n: 13, y: 194, h: 56 },
    { n: 12, y: 260, h: 56 }, { n: 11, y: 326, h: 56 },
  ];
  rows.forEach((r, ri) => {
    const pad = 10, totalW = 920 - pad * 2;
    const kw = totalW / r.n - 6;
    for (let i = 0; i < r.n; i++) {
      const kx = 52 + pad + i * (kw + 9);
      x.fillStyle = '#0c1016';
      roundRect(x, kx, r.y, kw, r.h, 6); x.fill();
      x.fillStyle = 'rgba(150,200,240,.09)';
      roundRect(x, kx + 2, r.y + 2, kw - 4, r.h - 8, 5); x.fill();
    }
  });
  // space bar + modifiers
  x.fillStyle = '#1a2029';
  roundRect(x, 330, 396, 360, 56, 7); x.fill();
  roundRect(x, 52, 396, 200, 56, 7); x.fill();
  roundRect(x, 790, 396, 182, 56, 7); x.fill();
  // trackpad
  x.fillStyle = '#0e1218'; roundRect(x, 300, 520, 424, 160, 12); x.fill();
  x.strokeStyle = 'rgba(120,170,210,.10)'; x.lineWidth = 2; roundRect(x, 300, 520, 424, 160, 12); x.stroke();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}
function roundRect(x, a, b, w, h, r) {
  x.beginPath();
  x.moveTo(a + r, b); x.lineTo(a + w - r, b); x.quadraticCurveTo(a + w, b, a + w, b + r);
  x.lineTo(a + w, b + h - r); x.quadraticCurveTo(a + w, b + h, a + w - r, b + h);
  x.lineTo(a + r, b + h); x.quadraticCurveTo(a, b + h, a, b + h - r);
  x.lineTo(a, b + r); x.quadraticCurveTo(a, b, a + r, b); x.closePath();
}

function initReel() {
  document.body.classList.add('reel');
  renderer.setSize(W, H, false);
  canvas.style.width = W + 'px'; canvas.style.height = H + 'px';

  const rt = new THREE.WebGLRenderTarget(RTW, RTH, { samples: 1, colorSpace: THREE.SRGBColorSpace });
  const BEAT_T = [0.0, 0.75, 1.5, 2.25, 3.0, 3.75, 4.5, 5.25, 6.0, 6.75, 7.5, 8.25, 9.0, 9.75, 10.5, 11.25, 12.0, 12.75, 13.5, 14.25, 15.0, 15.75, 16.5, 17.25, 18.0, 18.75, 19.5, 20.25, 21.0, 21.75, 22.5, 23.25];
  const BEAT_TEX = [];
  const beatUrls = (Q.get('still') || '').split(',').filter(Boolean);
  camera.aspect = RTW / RTH; camera.updateProjectionMatrix();

  /* --- background (screen-space gradient) --- */
  const bgScene = new THREE.Scene();
  const bgCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const bgMat = new THREE.ShaderMaterial({
    uniforms: { uT: { value: 0 } },
    depthTest: false, depthWrite: false,
    vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }`,
    fragmentShader: `
      varying vec2 vUv;
      void main(){
        vec2 p = vUv;
        // vertical gradient: deep indigo top -> teal glow -> dark navy bottom
        vec3 top = vec3(0.075,0.115,0.34);
        vec3 mid = vec3(0.045,0.30,0.42);
        vec3 bot = vec3(0.035,0.045,0.12);
        float h = 0.515;                       // horizon height
        float d = p.y - h;
        vec3 col = mix(mid, top, smoothstep(0.0,0.62,p.y-h));
        col = mix(col, bot, smoothstep(0.0,0.42,h-p.y));
        // horizon glow
        float glowBand = exp(-pow(abs(d)*10.0,1.6));
        col += vec3(0.05,0.42,0.58)*glowBand*0.55;
        float core = exp(-pow(abs(d)*30.0,1.5));
        col += vec3(0.30,0.92,1.00)*core*1.35;
        // side glow, stronger at edges
        float edge = smoothstep(0.42,0.0,abs(p.x-0.5));
        col += vec3(0.02,0.35,0.42)*glowBand*(1.0-edge)*0.9;
        // soft central pool of light behind laptop
        float pool = exp(-pow(length((p-vec2(0.5,0.52))*vec2(1.5,1.0))*2.2,2.0));
        col += vec3(0.03,0.16,0.22)*pool;
        // vignette
        float v = smoothstep(1.25,0.35,length((p-vec2(0.5,0.5))*vec2(1.15,1.0)));
        col *= 0.55+0.45*v;
        // grain
        float n = fract(sin(dot(p*vec2(1234.5,5678.9),vec2(12.9898,78.233)))*43758.5453);
        col += (n-0.5)*0.012;
        gl_FragColor = vec4(col,1.0);
      }`,
  });
  bgScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), bgMat));

  /* --- stage scene --- */
  const stage = new THREE.Scene();
  const sc = new THREE.PerspectiveCamera(34, W / H, 0.01, 30);

  // environment for reflections
  const envScene = new THREE.Scene();
  const envMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    vertexShader: `varying vec3 vP; void main(){ vP=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
    fragmentShader: `varying vec3 vP; void main(){ vec3 n=normalize(vP);
      vec3 c = mix(vec3(0.02,0.05,0.12), vec3(0.06,0.35,0.45), smoothstep(-0.4,0.5,n.y));
      c += vec3(0.5,0.75,0.9)*pow(max(0.,dot(n,normalize(vec3(-0.6,0.7,0.4)))),8.0)*0.8;
      c += vec3(0.2,0.6,0.8)*pow(max(0.,dot(n,normalize(vec3(0.7,0.2,0.6)))),10.0)*0.5;
      gl_FragColor=vec4(c,1.0); }`,
  });
  envScene.add(new THREE.Mesh(new THREE.SphereGeometry(10, 32, 16), envMat));
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envTex = pmrem.fromScene(envScene, 0.02).texture;
  stage.environment = envTex;

  // floor
  const floorMat = new THREE.MeshStandardMaterial({ color: 0x06090f, roughness: 0.8, metalness: 0.04, envMapIntensity: 0.22 });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(8, 8), floorMat);
  floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; floor.visible = false; stage.add(floor);

  // laptop
  const lap = new THREE.Group();
  const alu = new THREE.MeshStandardMaterial({ color: 0x1b2029, roughness: 0.34, metalness: 0.85, envMapIntensity: 1.1 });
  const aluDark = new THREE.MeshStandardMaterial({ color: 0x0e1218, roughness: 0.5, metalness: 0.6, envMapIntensity: 0.8 });
  const baseW = 0.362, baseD = 0.25, baseH = 0.017;
  const base = new THREE.Mesh(new THREE.BoxGeometry(baseW, baseH, baseD), alu);
  base.position.set(0, baseH / 2, 0); base.castShadow = true; base.receiveShadow = true; lap.add(base);

  const kbMat = new THREE.MeshStandardMaterial({ map: makeKeyboardTexture(), roughness: 0.55, metalness: 0.3, emissive: 0x060e18, emissiveIntensity: 0.25 });
  const kb = new THREE.Mesh(new THREE.PlaneGeometry(baseW - 0.012, baseD - 0.012), kbMat);
  kb.rotation.x = -Math.PI / 2; kb.position.set(0, baseH + 0.0005, 0); lap.add(kb);

  const lidH = 0.238, lidT = 0.0075;
  const lid = new THREE.Group();
  lid.position.set(0, baseH, -baseD / 2 + 0.004);
  lid.rotation.x = -0.20;
  const lidShell = new THREE.Mesh(new THREE.BoxGeometry(baseW, lidH, lidT), alu);
  lidShell.position.set(0, lidH / 2, 0); lidShell.castShadow = true; lid.add(lidShell);
  const bezel = new THREE.Mesh(new THREE.BoxGeometry(baseW - 0.008, lidH - 0.008, lidT * 0.4), aluDark);
  bezel.position.set(0, lidH / 2, lidT / 2); lid.add(bezel);

  const screenW = baseW - 0.022, screenH = screenW / (RTW / RTH);
  const screenGeo = new THREE.PlaneGeometry(screenW, screenH);
  const screenMat = new THREE.MeshBasicMaterial({ map: rt.texture, toneMapped: false, color: new THREE.Color(1.22, 1.22, 1.22) });
  const screen = new THREE.Mesh(screenGeo, screenMat);
  screen.position.set(0, lidH / 2 + 0.004, lidT / 2 + 0.0035);
  lid.add(screen);

  const glass = new THREE.Mesh(new THREE.PlaneGeometry(screenW, screenH), new THREE.MeshPhysicalMaterial({
    color: 0xffffff, transparent: true, opacity: 0.028, roughness: 0.24, metalness: 0, clearcoat: 0.5, clearcoatRoughness: 0.2,
    envMapIntensity: 0.35, depthWrite: false,
  }));
  glass.position.copy(screen.position); glass.position.z += 0.0012; lid.add(glass);
  lap.add(lid);

  const lip = new THREE.Mesh(new THREE.CylinderGeometry(0.0085, 0.0085, baseW, 18), alu);
  lip.rotation.z = Math.PI / 2; lip.position.set(0, 0.0085, baseD / 2 - 0.002); lap.add(lip);
  const lipFront = new THREE.Mesh(new THREE.BoxGeometry(baseW, 0.0085, 0.012), alu);
  lipFront.position.set(0, 0.0042, baseD / 2 - 0.006); lap.add(lipFront);
  const hinge = new THREE.Mesh(new THREE.CylinderGeometry(0.0075, 0.0075, baseW - 0.024, 16), aluDark);
  hinge.rotation.z = Math.PI / 2; hinge.position.set(0, baseH, -baseD / 2 + 0.004); lap.add(hinge);

  lap.rotation.y = -0.07;
  lap.position.set(0, 0, 0.01);
  stage.add(lap);

  // contact shadow
  const shTex = (() => {
    const c = document.createElement('canvas'); c.width = 512; c.height = 512;
    const x = c.getContext('2d');
    const g = x.createRadialGradient(256, 256, 20, 256, 256, 250);
    g.addColorStop(0, 'rgba(0,0,0,.85)'); g.addColorStop(0.45, 'rgba(0,0,0,.45)'); g.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = g; x.fillRect(0, 0, 512, 512);
    return new THREE.CanvasTexture(c);
  })();
  const shadowPlane = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.42), new THREE.MeshBasicMaterial({ map: shTex, transparent: true, opacity: 0.72, depthWrite: false }));
  shadowPlane.rotation.x = -Math.PI / 2; shadowPlane.position.set(0, -0.003, 0.02); stage.add(shadowPlane);

  // horizon band: bright cyan desk line behind the laptop
  const bandTex = (() => {
    const c = document.createElement('canvas'); c.width = 8; c.height = 256;
    const x = c.getContext('2d');
    const g = x.createLinearGradient(0, 0, 0, 256);
    g.addColorStop(0.00, 'rgba(0,0,0,0)');
    g.addColorStop(0.34, 'rgba(20,150,175,0.25)');
    g.addColorStop(0.46, 'rgba(120,245,255,0.95)');
    g.addColorStop(0.50, 'rgba(225,253,255,1)');
    g.addColorStop(0.545,'rgba(120,245,255,0.92)');
    g.addColorStop(0.66, 'rgba(20,150,175,0.22)');
    g.addColorStop(1.00, 'rgba(0,0,0,0)');
    x.fillStyle = g; x.fillRect(0, 0, 8, 256);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
  })();
  const band = new THREE.Mesh(new THREE.PlaneGeometry(6.0, 0.20),
    new THREE.MeshBasicMaterial({ map: bandTex, transparent: true, toneMapped: false, depthWrite: false, opacity: 0.55 }));
  band.position.set(0, 0.012, -0.38); stage.add(band);

  // lights
  const kLight = new THREE.DirectionalLight(0xfff3e2, 2.4);
  kLight.position.set(-0.9, 1.5, 0.9); kLight.castShadow = true;
  kLight.shadow.mapSize.set(2048, 2048);
  kLight.shadow.camera.near = 0.1; kLight.shadow.camera.far = 4;
  kLight.shadow.camera.left = -0.6; kLight.shadow.camera.right = 0.6;
  kLight.shadow.camera.top = 0.6; kLight.shadow.camera.bottom = -0.6;
  kLight.shadow.radius = 6; kLight.shadow.blurSamples = 16;
  stage.add(kLight);
  const cyanL = new THREE.PointLight(0x28d8ff, 2.6, 3, 2); cyanL.position.set(-0.75, 0.22, -0.55); stage.add(cyanL);
  const violetL = new THREE.PointLight(0x7a5cff, 1.6, 3, 2); violetL.position.set(0.85, 0.05, 0.45); stage.add(violetL);
  const spill = new THREE.PointLight(0x8fd8ff, 0.3, 1.2, 2); spill.position.set(0, 0.16, 0.05); stage.add(spill);

  sc.position.set(0, 0.365, 1.13); sc.lookAt(0, 0.132, 0);
  const camStart = new THREE.Vector3(0, 0.365, 1.13), camEnd = new THREE.Vector3(0, 0.362, 1.055);
  const tgtStart = new THREE.Vector3(0, 0.132, 0), tgtEnd = new THREE.Vector3(0, 0.130, 0);

  /* --- UI homography --- */
  const uiEl = document.getElementById('ui');
  function projectCorner(v, out) {
    const p = v.clone().project(sc);
    out.x = (p.x * 0.5 + 0.5) * W;
    out.y = (-p.y * 0.5 + 0.5) * H;
  }
  function updateUI() {
    screen.updateMatrixWorld(true);
    const g = screen.geometry.parameters;
    const hw = g.width / 2, hh = g.height / 2;
    const cs = [
      new THREE.Vector3(-hw, hh, 0), new THREE.Vector3(hw, hh, 0),
      new THREE.Vector3(hw, -hh, 0), new THREE.Vector3(-hw, -hh, 0),
    ].map(v => { screen.localToWorld(v); const o = { x: 0, y: 0 }; projectCorner(v, o); return o; });
    const [p0, p1, p2, p3] = cs;
    const dx1 = p1.x - p2.x, dx2 = p3.x - p2.x, dy1 = p1.y - p2.y, dy2 = p3.y - p2.y;
    const sx = p0.x - p1.x + p2.x - p3.x, sy = p0.y - p1.y + p2.y - p3.y;
    const det = dx1 * dy2 - dx2 * dy1 || 1e-6;
    const gg = (sx * dy2 - dx2 * sy) / det;
    const hh2 = (dx1 * sy - sx * dy1) / det;
    const a = p1.x - p0.x + gg * p1.x, b = p3.x - p0.x + hh2 * p3.x, c = p0.x;
    const d = p1.y - p0.y + gg * p1.y, e = p3.y - p0.y + hh2 * p3.y, f = p0.y;
    const m = [a / RTW, d / RTW, 0, gg / RTW, b / RTH, e / RTH, 0, hh2 / RTH, 0, 0, 1, 0, c, f, 0, 1];
    uiEl.style.transform = 'matrix3d(' + m.map(n => n.toFixed(6)).join(',') + ')';
  }

  /* --- scripted UI states --- */
  const phase = document.createElement('div');
  phase.id = 'phase';
  phase.style.cssText = 'position:absolute;left:50%;bottom:44px;transform:translateX(-50%);font:800 20px Cairo,sans-serif;color:#dff4ff;background:rgba(8,18,28,.72);border:1px solid rgba(110,210,255,.28);border-radius:999px;padding:9px 20px;opacity:0;transition:opacity .35s;white-space:nowrap';
  uiEl.appendChild(phase);

  function setPhase(text, on) {
    if (text) phase.textContent = text;
    phase.style.opacity = on ? 1 : 0;
  }
  const panel = document.getElementById('panel');

  window.__composer = composer; window.__canvasEl = canvas; window.__renderer = renderer;
  window.__grabShot = function (t, w, h) {
    renderer.setSize(w, h, false); composer.setSize(w, h);
    camera.aspect = w / h; camera.updateProjectionMatrix();
    window.renderAt(t);
    camera.aspect = w / h; camera.updateProjectionMatrix();
    composer.render();
    return canvas.toDataURL('image/png');
  };
  window.renderAt = function (t) {
    const { p, q, fov } = camAt(t);
    camera.position.copy(p); camera.lookAt(q); camera.fov = fov; camera.updateProjectionMatrix();
    // laptop push-in
    const k = Math.min(1, Math.max(0, t / T_END));
    const e = k * k * (3 - 2 * k);
    sc.position.lerpVectors(camStart, camEnd, e);
    const tt = new THREE.Vector3().lerpVectors(tgtStart, tgtEnd, e);
    sc.lookAt(tt);
    // screen content
    if (BEAT_TEX.length) {
      let bi = 0;
      for (let i = 0; i < BEAT_T.length; i++) if (t >= BEAT_T[i]) bi = i;
      const want = BEAT_TEX[Math.min(bi, BEAT_TEX.length - 1)];
      if (want && screenMat.map !== want) { screenMat.map = want; screenMat.needsUpdate = true; }
    } else {
      renderer.setRenderTarget(rt);
      renderer.clear();
      renderer.render(scene, camera);
      if (window.__wantGrab) {
        const buf = new Uint8Array(RTW * RTH * 4);
        renderer.readRenderTargetPixels(rt, 0, 0, RTW, RTH, buf);
        const c2 = document.createElement('canvas'); c2.width = RTW; c2.height = RTH;
        const x2 = c2.getContext('2d'); const im = x2.createImageData(RTW, RTH);
        for (let yy = 0; yy < RTH; yy++) {
          const src = (RTH - 1 - yy) * RTW * 4, dst = yy * RTW * 4;
          im.data.set(buf.subarray(src, src + RTW * 4), dst);
        }
        x2.putImageData(im, 0, 0);
        window.__grabOut = c2.toDataURL('image/png');
        window.__wantGrab = false;
      }
      renderer.setRenderTarget(null);
    }
    renderer.clear();
    renderer.render(bgScene, bgCam);
    renderer.clearDepth();
    renderer.autoClear = false;
    renderer.render(stage, sc);
    renderer.autoClear = true;
    // UI
    if (t < 3.0) setPhase('', false);
    else if (t < 6.2) setPhase('اختر قسمك', true);
    else if (t < 9.2) setPhase('المقصورة الرئيسية · بلوك B', true);
    else if (t < 14.0) setPhase('منظر مقعدك', true);
    else if (t < 17.4) setPhase('مقعد VIP · تحت المظلة', true);
    else setPhase('', false);
    if (panel && t >= 17.4 && t < 20.6) {
      panel.classList.add('on');
      document.getElementById('pTag').textContent = 'المقصورة الرئيسية';
      document.getElementById('pTitle').textContent = 'بلوك VIP · صف 6 · مقعد 7';
      document.getElementById('pSub').textContent = 'تحت المظلة · منتصف الملعب';
      document.getElementById('pPrice').textContent = '1,200';
      document.getElementById('pRows').innerHTML =
        '<div class="row"><span>البوابة</span><b>بوابة 7</b></div>' +
        '<div class="row"><span>المنظر</span><b>على خط التمن</b></div>';
      document.getElementById('pGo').textContent = 'أكمل الحجز';
    } else if (panel) panel.classList.remove('on');
    updateUI();
  };

  // fonts + first paint
  const beatsReady = beatUrls.length
    ? Promise.all(beatUrls.map(u => new Promise(res => {
        new THREE.TextureLoader().load(u, tex => {
          tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8; tex.needsUpdate = true; res(tex);
        }, undefined, () => { console.log('[beat fail]', u); res(null); });
      })))
    : Promise.resolve([]);
  Promise.all([document.fonts.ready, beatsReady]).then(rs => {
    rs[1].filter(Boolean).forEach(t => BEAT_TEX.push(t));
    console.log('[beats]', BEAT_TEX.length);
    window.renderAt(0); window.__ready = true;
  });
}


/* ============================== boot ============================== */
if (REEL) initReel(); else initApp();
