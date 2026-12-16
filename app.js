import * as THREE from './three.module.js';
import { GLTFLoader } from './GLTFLoader.js';
import { EffectComposer } from './postprocessing/EffectComposer.js';
import { RenderPass } from './postprocessing/RenderPass.js';
import { UnrealBloomPass } from './postprocessing/UnrealBloomPass.js';
import { OutputPass } from './postprocessing/OutputPass.js';
import { BokehPass } from './postprocessing/BokehPass.js';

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


/* --------- surface grain: world-space speckle so no surface is a flat colour field ---------- */
function applyGrain(m, amp, freq) {
  if (!m || m.userData.grain) return;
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
  const pitch = new THREE.Mesh(new THREE.PlaneGeometry(105, 70),
    new THREE.MeshStandardMaterial({ map: pitchTexture(), roughness: 0.62, metalness: 0.06, emissive: 0x0d3a1e, emissiveIntensity: 0.26 }));
  pitch.rotation.x = -Math.PI / 2; pitch.rotation.z = PITCH_ROT; pitch.position.y = 0.02; scene.add(pitch);

  {
    const trackMat = new THREE.MeshStandardMaterial({ color: 0xb8533a, roughness: 0.9, metalness: 0,
      emissive: 0x3d150c, emissiveIntensity: 0.85, side: THREE.DoubleSide });
    const pos = [], nor = [], idx = [];
    const rx = 58, rz = 41, r2x = 68, r2z = 51;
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
    cx.fillStyle = '#0d2b52'; cx.fillRect(0, 0, 2048, 96);
    const words = ['CAIRO BANK', 'NILE TELECOM', 'AL MASRY STEEL', 'DELTA AIR', 'EGYPTAIR', 'PETROJET', 'ORASCOM', 'TOTAL'];
    cx.font = 'bold 52px sans-serif'; cx.textBaseline = 'middle';
    for (let i = 0; i < 8; i++) {
      cx.fillStyle = i % 2 ? '#e8eef6' : '#ffd34d';
      cx.fillText(words[i], i * 256 + 18, 50);
    }
    const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
    const bMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.6, emissive: 0x223344, emissiveIntensity: 0.6, side: THREE.DoubleSide });
    const n = 72, inst = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), bMat, n);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion();
    for (let i = 0; i < n; i++) {
      const th = (i / n) * TAU;
      const rx = 57, rz = 40;
      const u = Math.pow(Math.abs(Math.cos(th)), 0.35), v = Math.pow(Math.abs(Math.sin(th)), 0.35);
      const x0 = Math.sign(Math.cos(th)) * rx * u, z0 = Math.sign(Math.sin(th)) * rz * v;
      const cr = Math.cos(PITCH_ROT), sr = Math.sin(PITCH_ROT);
      const x = x0 * cr - z0 * sr, z = x0 * sr + z0 * cr;
      q.setFromAxisAngle(upv, Math.atan2(x, z));
      m.compose(new THREE.Vector3(x, 0.6, z), q, new THREE.Vector3(11, 1.2, 1));
      inst.setMatrixAt(i, m);
    }
    scene.add(inst);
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
    const lampMat = new THREE.MeshStandardMaterial({ color: 0xfff6e0, emissive: 0xfff2cf, emissiveIntensity: 2.6 });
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
      const rig = new THREE.Mesh(new THREE.BoxGeometry(9, 6.5, 1.2), new THREE.MeshStandardMaterial({ color: 0x8e9298, roughness: 0.7, metalness: 0.3 }));
      rig.position.set(x, H + 2.6, z); rig.lookAt(0, 0, 0); scene.add(rig);
      const face = new THREE.Mesh(new THREE.PlaneGeometry(8.4, 6), lampMat);
      face.position.copy(rig.position); face.lookAt(0, 0, 0); face.translateZ(0.7); scene.add(face);
      const sp = new THREE.Sprite(glowMat.clone()); sp.scale.set(34, 34, 1); sp.position.set(x, H + 2.6, z); scene.add(sp);
      const pl = new THREE.PointLight(0xfff4dd, 1400, 520, 2); pl.position.set(x, H + 2.6, z); scene.add(pl);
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
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, preserveDrawingBuffer: true });
renderer.setPixelRatio(1);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.88;
renderer.shadowMap.enabled = REEL;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
(() => {
  const c = document.createElement('canvas'); c.width = 8; c.height = 256;
  const x = c.getContext('2d');
  const g = x.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, '#0a1c33'); g.addColorStop(0.5, '#0e2740'); g.addColorStop(0.8, '#143250'); g.addColorStop(1, '#1b3f60');
  x.fillStyle = g; x.fillRect(0, 0, 8, 256);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  scene.background = t;
})();
scene.fog = new THREE.FogExp2(0x04070c, 0.0016);

const camera = new THREE.PerspectiveCamera(38, 1.6, 0.5, 2000);
const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bokehPass = new BokehPass(scene, camera, { focus: 130, aperture: 0.000018, maxblur: 0.0018 });
if (Q.get('nobokeh') !== '1') composer.addPass(bokehPass);
const bloomPass = new UnrealBloomPass(new THREE.Vector2(512, 512), 0.13, 0.55, 1.22);
composer.addPass(bloomPass);
composer.addPass(new OutputPass());
camera.position.set(120, 78, 168);

const hemi = new THREE.HemisphereLight(0x24405f, 0x04070c, 0.42); scene.add(hemi);
const amb = new THREE.AmbientLight(0x16283c, 0.4); scene.add(amb);
const key = new THREE.DirectionalLight(0x9dc0e8, 0.32);
key.position.set(-120, 220, 140); scene.add(key);
const fill = new THREE.DirectionalLight(0x24456b, 0.22);
fill.position.set(160, 90, -180); scene.add(fill);
const pitchLight = new THREE.PointLight(0xdfefff, 780, 210, 1.5); pitchLight.position.set(0, 24, 0); scene.add(pitchLight);
const pitchFill = new THREE.PointLight(0xe8f2ff, 210, 420, 1.6); pitchFill.position.set(0, 44, 0); scene.add(pitchFill);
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
      float a = rim * fall * 0.30;
      gl_FragColor = vec4(vec3(0.78, 0.87, 1.0) * a, a);
    }`,
});
[0, Math.PI/2, Math.PI, -Math.PI/2].forEach((a) => {
  const hz = new THREE.Mesh(new THREE.ConeGeometry(13, 36, 28, 1, true), hazeMat);
  const rr = 82;
  hz.position.set(Math.sin(a) * rr, 33, Math.cos(a) * rr);
  hz.rotation.set(Math.cos(a) * 0.3, 0, -Math.sin(a) * 0.3);
  scene.add(hz);
});
[0, Math.PI/2, Math.PI, -Math.PI/2].forEach((a) => {
  const l = new THREE.SpotLight(0xffd7a6, 170, 260, 0.6, 0.85, 1.0);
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
function buildSeatBacks(meshes) {
  const YELLOW = new THREE.Color(0xefb300), WHITE = new THREE.Color(0xd7dce2);
  const SPACING = 0.58;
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

    const rowH = (rows[rows.length - 1].y - rows[0].y) / Math.max(1, rows.length - 1);
    const h = Math.max(0.3, rowH * 1.15);
    const geo = new THREE.BoxGeometry(0.5, h, 0.13);
    geo.translate(0, h / 2, 0);
    // bake the shadow the row above throws on the bottom of every seat back
    {
      const p = geo.attributes.position, cols = new Float32Array(p.count * 3);
      for (let i = 0; i < p.count; i++) {
        const f = Math.max(0, Math.min(1, p.getY(i) / h));
        const v = 0.18 + 0.82 * Math.pow(f, 0.55);
        cols[i * 3] = v; cols[i * 3 + 1] = v; cols[i * 3 + 2] = v;
      }
      geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    }

    const pts = [];
    rows.forEach((r, ri) => {
      const per = Math.PI * (3 * (r.a + r.b) - Math.sqrt((3 * r.a + r.b) * (r.a + 3 * r.b)));
      let t = 0;
      while (t < Math.PI * 2) {
        const x = r.a * Math.cos(t), z = r.b * Math.sin(t);
        pts.push({ x, y: r.y, z, row: ri });
        const ds = Math.hypot(r.a * Math.sin(t), r.b * Math.cos(t));
        t += SPACING / Math.max(1, ds);
      }
    });
    if (!pts.length) return;

    const mat = new THREE.MeshStandardMaterial({ roughness: 0.58, metalness: 0.02, vertexColors: true });
    const kept = pts.filter(() => Math.random() > 0.05);
    const inst = new THREE.InstancedMesh(geo, mat, kept.length);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
    const one = new THREE.Vector3(1, 1, 1), pv = new THREE.Vector3(), col = new THREE.Color();
    kept.forEach((p, i) => {
      const rl = Math.hypot(p.x, p.z) || 1;
      pv.set(p.x, p.y + 0.02, p.z);
      e.set(-0.16 + (Math.random() - 0.5) * 0.07, Math.atan2(-p.x / rl, -p.z / rl), 0, 'YXZ');
      q.setFromEuler(e);
      m4.compose(pv, q, one);
      inst.setMatrixAt(i, m4);
      col.copy(Math.floor(p.row / 3) % 2 ? YELLOW : WHITE);
      col.offsetHSL((Math.random() - 0.5) * 0.012, (Math.random() - 0.5) * 0.05, (Math.random() - 0.5) * 0.07);
      inst.setColorAt(i, col);
    });
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    inst.frustumCulled = false;
    scene.add(inst);
    stadium.seatCount += pts.length;
  });
  window.__seatBacks = stadium.seatCount;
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
      if (n.includes('grass')) {
        const gt = pitchTexture();
        m.color = new THREE.Color(0xffffff);
        m.emissive = new THREE.Color(0x0a2317); m.emissiveIntensity = 0.16;
        m.roughness = 0.66; m.metalness = 0.05;
        m.onBeforeCompile = (sh) => {
          sh.uniforms.uPitch = { value: gt };
          sh.vertexShader = sh.vertexShader
            .replace('#include <common>', '#include <common>\nvarying vec3 vGW;')
            .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGW = (modelMatrix * vec4(transformed,1.0)).xyz;');
          sh.fragmentShader = sh.fragmentShader
            .replace('#include <common>', '#include <common>\nvarying vec3 vGW;\nuniform sampler2D uPitch;')
            .replace('#include <color_fragment>',
              '#include <color_fragment>\n' +
              'vec2 pw = vec2(vGW.x, vGW.z);\n' +
              'float ca = cos(0.17), sa = sin(0.17);\n' +
              'vec2 pr = vec2(pw.x*ca - pw.y*sa, pw.x*sa + pw.y*ca);\n' +
              'vec2 puv = vec2((pr.x + 52.5) / 105.0, (pr.y + 35.0) / 70.0);\n' +
              'if (puv.x > 0.0 && puv.x < 1.0 && puv.y > 0.0 && puv.y < 1.0) {\n' +
              '  diffuseColor.rgb = texture2D(uPitch, puv).rgb;\n' +
              '}');
        };
        m.customProgramCacheKey = () => 'grasspitch';
      }
      m.needsUpdate = true;
    });
  });
  scene.add(root);
  window.__glb = root;
  buildSeatBacks(seatMeshes);
  grainScene(scene);
  window.__glbReady = true;
}, undefined, (e) => { console.error('GLB load failed', e); });
window.__scene = scene; window.__stadium = stadium; window.__THREE = THREE; window.__cam = camera;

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
  choose:  { p:[0,150,178], q:[0,0,8],    fov:42, head:'اختار مقعدك',          hint:'اضغط على قسم في المدرج · اسحب للدوران' },
  bowl:    { p:[168,118,238], q:[0,8,0],   fov:30, head:'الاستاد كامل',         hint:'اسحب للدوران · اسكرول للتقريب' },
  court:   { p:[92,62,92],  q:[0,6,0], fov:50, head:'منظر مقعدك',           hint:'اسحب للنظر حواليك · اسكرول للتقريب' },
  vip:     { p:[58,27,86],  q:[0,2,-4],    fov:52, head:'مقاعد VIP',            hint:'اسحب للنظر حواليك · اسكرول للتقريب' },
  vipview: { p:[0,19,58],   q:[0,1,0],     fov:62, head:'منظر مقعدك من VIP',    hint:'اسحب للنظر حواليك · اسكرول للتقريب' },
  ticket:  { p:[92,62,92],  q:[0,6,0], fov:50, head:'تذكرتك',               hint:'امسح الكود على البوابة' }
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
    const to = new THREE.Vector3(0, 62, 168), tg = new THREE.Vector3(0, 8, 10);
    fly = { from: camera.position.clone(), to, t0: performance.now(),
            fromT: camera.getWorldDirection(new THREE.Vector3()).multiplyScalar(60).add(camera.position),
            toT: tg, k: 0, dur: 1.4 };
  };
  document.getElementById('pGo').onclick = () => {
    const sec = appState.section || SECTIONS[2];
    appState.section = sec; setPanel(sec);
    applyState(sec.id === 'vip' ? 'vipview' : 'court');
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
      composer.render();
    })();
  }

  const photo = Q.get('photo') || '1';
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
  if (camOverride) {
    const v = camOverride.split(',').map(Number);
    setCameraNow([v[0],v[1],v[2]], [v[3],v[4],v[5]], v[6] || 56);
    document.getElementById('headline').textContent = STATES.court.head;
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
