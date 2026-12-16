import * as THREE from './three.module.js';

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
  const stripes = 16;
  for (let i = 0; i < stripes; i++) {
    x.fillStyle = i % 2 ? '#1d5a30' : '#276a3b';
    x.fillRect((i * w) / stripes, 0, w / stripes + 1, h);
  }
  const vg = x.createLinearGradient(0, 0, 0, h);
  vg.addColorStop(0, 'rgba(4,12,8,.55)');
  vg.addColorStop(0.28, 'rgba(4,12,8,.06)');
  vg.addColorStop(0.62, 'rgba(4,12,8,.02)');
  vg.addColorStop(1, 'rgba(4,12,8,.42)');
  x.fillStyle = vg; x.fillRect(0, 0, w, h);
  const hg = x.createLinearGradient(0, 0, w, 0);
  hg.addColorStop(0, 'rgba(4,12,8,.30)');
  hg.addColorStop(0.2, 'rgba(4,12,8,0)');
  hg.addColorStop(0.8, 'rgba(4,12,8,0)');
  hg.addColorStop(1, 'rgba(4,12,8,.30)');
  x.fillStyle = hg; x.fillRect(0, 0, w, h);
  x.strokeStyle = 'rgba(255,255,255,.82)'; x.lineWidth = 7;
  const m = 42;
  x.strokeRect(m, m, w - m * 2, h - m * 2);
  x.beginPath(); x.moveTo(w / 2, m); x.lineTo(w / 2, h - m); x.stroke();
  x.beginPath(); x.arc(w / 2, h / 2, h * 0.155, 0, TAU); x.stroke();
  x.beginPath(); x.arc(w / 2, h / 2, 9, 0, TAU); x.fillStyle = 'rgba(255,255,255,.85)'; x.fill();
  const bw = w * 0.145, bh = h * 0.52;
  x.strokeRect(m, h / 2 - bh / 2, bw, bh);
  x.strokeRect(w - m - bw, h / 2 - bh / 2, bw, bh);
  const gw = w * 0.055, gh = h * 0.24;
  x.strokeRect(m, h / 2 - gh / 2, gw, gh);
  x.strokeRect(w - m - gw, h / 2 - gh / 2, gw, gh);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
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

function buildStadium(scene) {
  const out = { seatData: [], sectionOf: [] };

  /* ---------- floodlight glow ---------- */
  const glowCanvas = document.createElement('canvas'); glowCanvas.width = glowCanvas.height = 128;
  const gx = glowCanvas.getContext('2d');
  const grd = gx.createRadialGradient(64, 64, 2, 64, 64, 64);
  grd.addColorStop(0, 'rgba(255,250,235,1)'); grd.addColorStop(0.25, 'rgba(255,240,200,.55)');
  grd.addColorStop(0.6, 'rgba(180,220,255,.14)'); grd.addColorStop(1, 'rgba(120,200,255,0)');
  gx.fillStyle = grd; gx.fillRect(0, 0, 128, 128);
  const glowTex = new THREE.CanvasTexture(glowCanvas);
  const glowMat = new THREE.SpriteMaterial({ map: glowTex, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false });

  // ground / apron
  const groundMat = new THREE.MeshStandardMaterial({ color: 0x0a1017, roughness: 0.95, metalness: 0.0 });
  const ground = new THREE.Mesh(new THREE.CircleGeometry(420, 64), groundMat);
  ground.rotation.x = -Math.PI / 2; ground.position.y = -0.4; scene.add(ground);

  // outer esplanade ring
  const ringMat = new THREE.MeshStandardMaterial({ color: 0x141c26, roughness: 0.9 });
  const ring = new THREE.Mesh(new THREE.RingGeometry(150, 330, 96), ringMat);
  ring.rotation.x = -Math.PI / 2; ring.position.y = -0.36; scene.add(ring);

  // pitch
  const pitch = new THREE.Mesh(new THREE.PlaneGeometry(105, 70),
    new THREE.MeshStandardMaterial({ map: pitchTexture(), roughness: 0.9, metalness: 0, emissive: 0x0d3a1e, emissiveIntensity: 0.45 }));
  pitch.rotation.x = -Math.PI / 2; pitch.position.y = 0.02; scene.add(pitch);

  // athletics track
  const trackMat = new THREE.MeshStandardMaterial({ color: 0xc65a3e, roughness: 0.88, metalness: 0,
    emissive: 0x4a1a10, emissiveIntensity: 0.9, side: THREE.DoubleSide });
  const trackGeo = new THREE.BufferGeometry();
  {
    // outer edge: bowl ellipse; inner edge: superellipse hugging the pitch (no grass corners poking out)
    const sup = (A, B, th) => {
      const c = Math.cos(th), s = Math.sin(th);
      return [Math.sign(c) * A * Math.pow(Math.abs(c), 0.5), Math.sign(s) * B * Math.pow(Math.abs(s), 0.5)];
    };
    const pos = [], nor = [], idx = [], seg = 288;
    for (let i = 0; i <= seg; i++) {
      const th = (i / seg) * TAU;
      const [ox, oz] = ellOff(S.track.a, S.track.b, 0, th);
      const [ix, iz] = sup(61, 43.5, th);
      pos.push(ox, 0.06, oz, ix, 0.06, iz); nor.push(0, 1, 0, 0, 1, 0);
    }
    for (let i = 0; i < seg; i++) { const a = i * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
    trackGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    trackGeo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    trackGeo.setIndex(idx);
  }
  const track = new THREE.Mesh(trackGeo, trackMat); scene.add(track);
  // lane lines
  {
    const laneMat = new THREE.MeshBasicMaterial({ color: 0xf0e8e0, transparent: true, opacity: 0.5, side: THREE.DoubleSide });
    for (let k = 1; k < 4; k++) {
      const t = k / 4, seg2 = 240, pos = [], idx = [];
      for (let i = 0; i <= seg2; i++) {
        const th = (i / seg2) * TAU;
        const [ox, oz] = ellOff(S.track.a, S.track.b, 0, th);
        const c = Math.cos(th), s = Math.sin(th);
        const ix = Math.sign(c) * 61 * Math.pow(Math.abs(c), 0.5);
        const iz = Math.sign(s) * 43.5 * Math.pow(Math.abs(s), 0.5);
        pos.push(ox + (ix - ox) * t, 0.08, oz + (iz - oz) * t);
        if (i < seg2) { const a = i; idx.push(a, a + 1); }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setIndex(idx);
      const line = new THREE.LineLoop(g, new THREE.LineBasicMaterial({ color: 0xf2ece4, transparent: true, opacity: 0.45 }));
      scene.add(line);
    }
  }

  // lower + upper terraces
  const concMat = new THREE.MeshStandardMaterial({ color: 0x2c3747, roughness: 0.88, metalness: 0.03 });
  const lowerG = terraceGeometry(S.A, S.B, 0, 0.4, S.lower.rows, S.lower.depth, S.lower.rise);
  const lower = new THREE.Mesh(lowerG, concMat); scene.add(lower);

  const dTopLower = S.lower.rows * S.lower.depth;
  const hTopLower = 0.4 + S.lower.rows * S.lower.rise;
  const concG = terraceGeometry(S.A, S.B, dTopLower, hTopLower, 4, S.conc.depth / 4, 0.02);
  scene.add(new THREE.Mesh(concG, new THREE.MeshStandardMaterial({ color: 0x232c39, roughness: 0.9 })));

  const dUp = dTopLower + S.conc.depth, hUp = hTopLower + 0.08;
  const upperG = terraceGeometry(S.A, S.B, dUp, hUp, S.upper.rows, S.upper.depth, S.upper.rise);
  scene.add(new THREE.Mesh(upperG, concMat));

  // facade fins
  const finMat = new THREE.MeshStandardMaterial({ color: 0x3d4a5a, roughness: 0.75, metalness: 0.15 });
  const dOut = dUp + S.upper.rows * S.upper.depth + 1.5;
  const hOut = hUp + S.upper.rows * S.upper.rise;
  const finGeo = new THREE.BoxGeometry(0.7, hOut * 0.34, 1.4);
  const fins = new THREE.InstancedMesh(finGeo, finMat, 56);
  const m4 = new THREE.Matrix4(), qt = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i < 56; i++) {
    const th = (i / 56) * TAU;
    const [x, z, nx, nz] = ellOff(S.A, S.B, dOut, th);
    qt.setFromAxisAngle(up, Math.atan2(nx, nz));
    m4.compose(new THREE.Vector3(x, hOut * 0.17 - 0.4, z), qt, new THREE.Vector3(1, 1, 1));
    fins.setMatrixAt(i, m4);
  }
  scene.add(fins);

  // back wall of the bowl
  const wallG = terraceGeometry(S.A, S.B, dOut + 1.2, 0, 1, 0.6, hOut + 3);
  scene.add(new THREE.Mesh(wallG, new THREE.MeshStandardMaterial({ color: 0x1d2732, roughness: 0.9 })));

  /* ---------- seats ---------- */
  const seatBack = new THREE.BoxGeometry(0.52, 0.56, 0.08);
  const seatPan = new THREE.BoxGeometry(0.52, 0.08, 0.46);
  const rows = [];
  for (let r = 0; r < S.lower.rows; r++) rows.push({ tier: 'lower', d: r * S.lower.depth, h: 0.4 + r * S.lower.rise });
  for (let r = 0; r < S.upper.rows; r++) rows.push({ tier: 'upper', d: dUp + r * S.upper.depth, h: hUp + r * S.upper.rise });

  const seatMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.55, metalness: 0.08, emissive: 0x0c1a2a, emissiveIntensity: 0.5 });
  const allSeats = [];
  rows.forEach((row, ri) => {
    const pts = rowSeats(S.A, S.B, row.d, row.h + 0.44, 0.58, 16, 1.5);
    pts.forEach((p) => { allSeats.push({ ...p, tier: row.tier, row: ri }); });
  });
  const N = allSeats.length;
  const backs = new THREE.InstancedMesh(seatBack, seatMat, N);
  const pans = new THREE.InstancedMesh(seatPan, seatMat, N);
  const col = new THREE.Color();
  allSeats.forEach((p, i) => {
    const yaw = Math.atan2(-p.nx, -p.nz);
    qt.setFromAxisAngle(up, yaw);
    m4.compose(new THREE.Vector3(p.x, p.y + 0.24, p.z), qt, new THREE.Vector3(1, 1, 1));
    backs.setMatrixAt(i, m4);
    m4.compose(new THREE.Vector3(p.x - p.nx * 0.14, p.y, p.z - p.nz * 0.14), qt, new THREE.Vector3(1, 1, 1));
    pans.setMatrixAt(i, m4);
    const inMain = (p.nz > 0);
    let base = p.tier === 'upper' ? 0x4a7fb5 : 0x3f6f9e;
    if (inMain) base = p.tier === 'upper' ? 0x5590c4 : 0x4b86bb;
    const band = (p.row % 2 === 0) ? 1.0 : 0.82;
    col.setHex(base).multiplyScalar(band * (0.94 + 0.12 * Math.random()));
    backs.setColorAt(i, col); pans.setColorAt(i, col);
    p.section = sectionFor(p);
    out.sectionOf.push(p.section);
  });
  scene.add(backs); scene.add(pans);
  out.seats = { backs, pans };
  out.allSeats = allSeats;

  /* ---------- LED ribbons ---------- */
  const ribbonMat = new THREE.MeshBasicMaterial({ color: 0x9fe9ff });
  const mkRibbon = (d, h, rad) => {
    const pts = [];
    for (let i = 0; i <= 160; i++) {
      const th = (i / 160) * TAU; const [x, z] = ellOff(S.A, S.B, d, th);
      pts.push(new THREE.Vector3(x, h, z));
    }
    const c = new THREE.CatmullRomCurve3(pts, true);
    const m = new THREE.Mesh(new THREE.TubeGeometry(c, 260, rad, 4, true), ribbonMat);
    scene.add(m);
  };
  mkRibbon(S.lower.rows * S.lower.depth + 1.2, hTopLower + 0.9, 0.12);
  mkRibbon(dOut + 0.4, hOut + 0.6, 0.12);

  /* ---------- floodlights ---------- */
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x3a4756, roughness: 0.6, metalness: 0.5 });
  const lampMat = new THREE.MeshBasicMaterial({ color: 0xfff4d8 });
  [[-0.72, 0.28], [0.72, 0.28], [-0.72, 0.72], [0.72, 0.72]].forEach(([fx, fz]) => {
    const th = Math.atan2(fz, fx);
    const [x, z] = ellOff(S.A, S.B, dOut + 16, th);
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 1.1, 62, 8), poleMat);
    mast.position.set(x, 31, z); scene.add(mast);
    const head = new THREE.Mesh(new THREE.BoxGeometry(7, 4.2, 1.2), lampMat);
    head.position.set(x, 63, z); head.lookAt(0, 0, 0); scene.add(head);
    const sp = new THREE.Sprite(glowMat); sp.position.set(x, 63, z); sp.scale.set(34, 34, 1); scene.add(sp);
  });

  /* ---------- video board ---------- */
  const bc = document.createElement('canvas'); bc.width = 512; bc.height = 256;
  const bx = bc.getContext('2d');
  bx.fillStyle = '#06121c'; bx.fillRect(0, 0, 512, 256);
  bx.fillStyle = '#7ef0ff'; bx.font = '800 74px Cairo, sans-serif'; bx.textAlign = 'center';
  bx.fillText('برج العرب', 256, 120);
  bx.fillStyle = '#9fb6c9'; bx.font = '600 34px Cairo, sans-serif';
  bx.fillText('86,000 مقعد', 256, 180);
  const btex = new THREE.CanvasTexture(bc); btex.colorSpace = THREE.SRGBColorSpace;
  const board = new THREE.Mesh(new THREE.PlaneGeometry(26, 13),
    new THREE.MeshBasicMaterial({ map: btex }));
  board.position.set(0, hOut + 4, -(dOut + 2)); board.rotation.y = 0; scene.add(board);

  const canopyGrp = buildCanopy(scene);
  // the canopy reads wrong end-on at the hero camera; keep the geometry for the reel only
  if (!REEL) canopyGrp.visible = false;
  out.dOut = dOut; out.hOut = hOut;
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
renderer.toneMappingExposure = 1.05;
renderer.shadowMap.enabled = REEL;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x04070c);
scene.fog = new THREE.FogExp2(0x04070c, 0.0016);

const camera = new THREE.PerspectiveCamera(38, 1.6, 0.5, 2000);
camera.position.set(120, 78, 168);

const hemi = new THREE.HemisphereLight(0x4f7fb5, 0x0a121c, 1.5); scene.add(hemi);
const amb = new THREE.AmbientLight(0x203450, 0.9); scene.add(amb);
const key = new THREE.DirectionalLight(0xfff3e0, 3.4);
key.position.set(-140, 260, 120); scene.add(key);
const fill = new THREE.DirectionalLight(0x5aa8e8, 1.6);
fill.position.set(160, 90, -180); scene.add(fill);
const spot1 = new THREE.SpotLight(0xfff6e2, 2.2, 400, 0.7, 0.6, 1.2);
spot1.position.set(0, 90, 0); spot1.target.position.set(0, 0, 0); scene.add(spot1); scene.add(spot1.target);
const glow = new THREE.PointLight(0x39c8ff, 60, 260, 2); glow.position.set(0, 34, 40); scene.add(glow);

const stadium = buildStadium(scene);
window.__scene = scene; window.__stadium = stadium; window.__THREE = THREE;

/* ============================== camera timeline (reel) ============================== */
const KEYS = [
  { t: 0.0,  p: [210, 150, 300],  q: [0, 8, 10],  fov: 30 },
  { t: 2.6,  p: [150, 110, 235],  q: [0, 8, 18],  fov: 31 },
  { t: 4.6,  p: [72, 62, 168],    q: [0, 12, 46], fov: 34 },
  { t: 6.2,  p: [12, 40, 122],    q: [-8, 20, 74],fov: 40 },
  { t: 7.6,  p: [-16, 26.5, 96],  q: [-18, 20, 74], fov: 46 },
  { t: 9.2,  p: [-22, 22.4, 79],  q: [-2, 2, -18], fov: 50 },
  { t: 12.4, p: [-14, 21.2, 73],  q: [4, 2, -20], fov: 52 },
  { t: 14.4, p: [-4, 10.6, 63],   q: [0, 1.6, -22], fov: 50 },
  { t: 18.0, p: [2, 9.8, 58],     q: [0, 1.4, -22], fov: 48 },
  { t: 20.2, p: [40, 34, 120],    q: [0, 6, 10],  fov: 40 },
  { t: 23.5, p: [78, 56, 176],    q: [0, 6, 14],  fov: 36 },
];
const posCurve = new THREE.CatmullRomCurve3(KEYS.map(k => new THREE.Vector3(...k.p)), false, 'catmullrom', 0.5);
const tgtCurve = new THREE.CatmullRomCurve3(KEYS.map(k => new THREE.Vector3(...k.q)), false, 'catmullrom', 0.5);
const T_END = 23.5;
function camAt(t) {
  const u = Math.min(1, Math.max(0, t / T_END));
  const p = posCurve.getPoint(u), q = tgtCurve.getPoint(u);
  let fov = KEYS[0].fov;
  for (let i = 0; i < KEYS.length - 1; i++) {
    if (t >= KEYS[i].t && t <= KEYS[i + 1].t) {
      const k = (t - KEYS[i].t) / (KEYS[i + 1].t - KEYS[i].t);
      const e = k * k * (3 - 2 * k);
      fov = KEYS[i].fov + (KEYS[i + 1].fov - KEYS[i].fov) * e;
      break;
    }
  }
  return { p, q, fov };
}

/* ============================== app mode ============================== */
let appState = { section: null, seatView: false };

function resizeApp() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false);
  canvas.style.width = w + 'px'; canvas.style.height = h + 'px';
  camera.aspect = w / h;
  camera.fov = (w / h) < 1 ? 56 : 44;
  camera.updateProjectionMatrix();
}

function buildChips() {
  const box = document.getElementById('chips');
  box.innerHTML = '';
  ['vip', 'first', 'upper', 'lower'].forEach(id => {
    const s = SECTIONS.find(x => x.id === id);
    const b = document.createElement('button');
    b.className = 'chip'; b.dataset.id = id; b.textContent = s.name;
    b.onclick = () => selectSection(id);
    box.appendChild(b);
  });
}

function setPanel(sec) {
  const p = document.getElementById('panel');
  if (!sec) { p.classList.remove('on'); return; }
  document.getElementById('pTag').textContent = sec.name;
  document.getElementById('pTitle').textContent = sec.id === 'vip' ? 'بلوك VIP · صف 6' :
    sec.id === 'upper' ? 'بلوك C · صف 18' : 'بلوك B · صف 12';
  document.getElementById('pSub').textContent = sec.sub;
  document.getElementById('pPrice').textContent = sec.price.toLocaleString('en-US');
  const rows = document.getElementById('pRows');
  const seatInfo = sec.id === 'vip' ? ['المظلة', 'فوق المقصورة', 'المدخل|بوابة 7'] :
    sec.id === 'upper' ? ['الدور التاني', 'منظر كامل', 'المدخل|بوابة 12'] : ['تحت المظلة', 'على خط التماس', 'المدخل|بوابة 5'];
  rows.innerHTML = `<div class="row"><span>المكان</span><b>${seatInfo[0]}</b></div>
    <div class="row"><span>المنظر</span><b>${seatInfo[1]}</b></div>
    <div class="row"><span>${seatInfo[2].split('|')[0]}</span><b>${seatInfo[2].split('|')[1]}</b></div>`;
  document.getElementById('pGo').textContent = appState.seatView ? 'أكمل الحجز' : 'شوف منظر المقعد';
  p.classList.add('on');
}

function seatPointFor(sec) {
  const list = stadium.allSeats.filter(s => s.section === sec.id && s.z > 40 && Math.abs(s.x) < 26);
  const pick = list.length ? list[Math.floor(list.length * 0.55)] : stadium.allSeats.find(s => s.section === sec.id);
  if (!pick) return new THREE.Vector3(0, 24, 90);
  return new THREE.Vector3(pick.x, pick.y + 1.15, pick.z);
}

let fly = null;
function selectSection(id) {
  const sec = SECTIONS.find(s => s.id === id);
  appState.section = sec; appState.seatView = false;
  document.querySelectorAll('.chip').forEach(c => c.classList.toggle('on', c.dataset.id === id));
  const tgt = seatPointFor(sec);
  const dir = tgt.clone().negate().normalize();
  const to = tgt.clone().add(dir.multiplyScalar(34)).setY(tgt.y + 14);
  fly = { from: camera.position.clone(), to, fromT: new THREE.Vector3(0, 2, 0), toT: new THREE.Vector3(0, 2, 0), k: 0, dur: 1.4 };
  setPanel(sec);
}

function seatView(sec) {
  const tgt = seatPointFor(sec).clone();
  const eye = tgt.clone().add(new THREE.Vector3(0, 0.05, 0.55)).setY(tgt.y + 0.35);
  fly = { from: camera.position.clone(), to: eye, fromT: camera.getWorldDirection(new THREE.Vector3()).multiplyScalar(40).add(camera.position), toT: new THREE.Vector3(0, 0.4, 30), k: 0, dur: 1.3 };
  appState.seatView = true;
  setPanel(sec);
}

function initApp() {
  resizeApp(); addEventListener('resize', resizeApp);
  buildChips();
  let drag = null, yaw = -Math.PI / 2, pitch = 0.3805, dist = 162, auto = true;
  const ctl = { target: new THREE.Vector3(20, 10, 0) };
  canvas.addEventListener('pointerdown', e => { drag = { x: e.clientX, y: e.clientY }; auto = false; });
  addEventListener('pointerup', () => drag = null);
  addEventListener('pointermove', e => {
    if (!drag) return;
    yaw -= (e.clientX - drag.x) * 0.005; pitch = Math.max(0.12, Math.min(1.2, pitch - (e.clientY - drag.y) * 0.004));
    drag = { x: e.clientX, y: e.clientY };
  });
  canvas.addEventListener('wheel', e => { dist = Math.max(90, Math.min(520, dist + e.deltaY * 0.3)); }, { passive: true });
  document.getElementById('pGo').onclick = () => {
    if (!appState.section) return;
    if (!appState.seatView) seatView(appState.section);
    else document.getElementById('pGo').textContent = 'تم الحجز ✓';
  };
  document.getElementById('pBack').onclick = () => {
    appState.seatView = false; appState.section = null;
    document.querySelectorAll('.chip').forEach(c => c.classList.remove('on'));
    setPanel(null);
    fly = { from: camera.position.clone(), to: new THREE.Vector3(-150, 70, 0), fromT: new THREE.Vector3(0, 2, 0), toT: new THREE.Vector3(20, 10, 0), k: 0, dur: 1.2 };
  };
  const sheet = document.getElementById('sheet');
  if (innerWidth < 560) document.getElementById('factsBtn').style.display = 'none';
  document.getElementById('factsBtn').onclick = () => sheet.classList.toggle('on');
  document.getElementById('sheetClose').onclick = () => sheet.classList.remove('on');

  const camOverride = Q.get('cam');
  if (camOverride) {
    const v = camOverride.split(',').map(Number);
    camera.position.set(v[0], v[1], v[2]); camera.lookAt(v[3], v[4], v[5]);
    if (v[6]) { camera.fov = v[6]; camera.updateProjectionMatrix(); }
    auto = false;
  } else {
    camera.position.set(-150, 70, 0);
    camera.lookAt(20, 10, 0);
  }

  const clock = new THREE.Clock();
  (function loop() {
    requestAnimationFrame(loop);
    const dt = Math.min(0.05, clock.getDelta());
    if (fly) {
      fly.k = Math.min(1, fly.k + dt / (fly.dur || 1.4));
      const e = fly.k * fly.k * (3 - 2 * fly.k);
      camera.position.lerpVectors(fly.from, fly.to, e);
      const tt = new THREE.Vector3().lerpVectors(fly.fromT, fly.toT, e);
      camera.lookAt(tt);
      if (fly.k >= 1) fly = null;
    } else if (auto) {
      yaw += dt * 0.018;
      camera.position.set(Math.sin(yaw) * dist * Math.cos(pitch), dist * Math.sin(pitch) + 10, Math.cos(yaw) * dist * Math.cos(pitch));
      camera.lookAt(ctl.target);
    }
    renderer.render(scene, camera);
  })();
}

/* ============================== reel mode ============================== */
const W = 1440, H = 2560, RTW = 1280, RTH = 800;

function makeKeyboardTexture() {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 707;
  const x = c.getContext('2d');
  x.fillStyle = '#0c0f14'; x.fillRect(0, 0, 1024, 707);
  // deck gradient
  const g = x.createLinearGradient(0, 0, 0, 707);
  g.addColorStop(0, '#12161c'); g.addColorStop(1, '#0a0d12');
  x.fillStyle = g; x.fillRect(0, 0, 1024, 707);
  // key well
  x.fillStyle = '#070a0e'; x.fillRect(52, 46, 920, 470);
  const rows = [
    { n: 14, y: 62, h: 56 }, { n: 14, y: 128, h: 56 }, { n: 13, y: 194, h: 56 },
    { n: 12, y: 260, h: 56 }, { n: 11, y: 326, h: 56 },
  ];
  rows.forEach((r, ri) => {
    const pad = 10, totalW = 920 - pad * 2;
    const kw = totalW / r.n - 6;
    for (let i = 0; i < r.n; i++) {
      const kx = 52 + pad + i * (kw + 6);
      x.fillStyle = '#1a2029';
      roundRect(x, kx, r.y, kw, r.h, 6); x.fill();
      x.fillStyle = 'rgba(140,190,230,.05)';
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

  const rt = new THREE.WebGLRenderTarget(RTW, RTH, { samples: 4, colorSpace: THREE.SRGBColorSpace });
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
        float h = 0.455;                       // horizon height
        float d = p.y - h;
        vec3 col = mix(mid, top, smoothstep(0.0,0.62,p.y-h));
        col = mix(col, bot, smoothstep(0.0,0.42,h-p.y));
        // horizon glow
        float glowBand = exp(-pow(abs(d)*10.0,1.6));
        col += vec3(0.06,0.55,0.62)*glowBand*0.85;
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
  const floorMat = new THREE.MeshStandardMaterial({ color: 0x080c14, roughness: 0.22, metalness: 0.35, envMapIntensity: 0.55 });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(9, 9), floorMat);
  floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; stage.add(floor);

  // laptop
  const lap = new THREE.Group();
  const alu = new THREE.MeshStandardMaterial({ color: 0x1b2029, roughness: 0.34, metalness: 0.85, envMapIntensity: 1.1 });
  const aluDark = new THREE.MeshStandardMaterial({ color: 0x0e1218, roughness: 0.5, metalness: 0.6, envMapIntensity: 0.8 });
  const baseW = 0.362, baseD = 0.25, baseH = 0.011;
  const base = new THREE.Mesh(new THREE.BoxGeometry(baseW, baseH, baseD), alu);
  base.position.set(0, baseH / 2, 0); base.castShadow = true; base.receiveShadow = true; lap.add(base);

  const kbMat = new THREE.MeshStandardMaterial({ map: makeKeyboardTexture(), roughness: 0.62, metalness: 0.25, emissive: 0x0a1622, emissiveIntensity: 0.35 });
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
  const screenMat = new THREE.MeshBasicMaterial({ map: rt.texture, toneMapped: false });
  const screen = new THREE.Mesh(screenGeo, screenMat);
  screen.position.set(0, lidH / 2 + 0.004, lidT / 2 + 0.0012);
  lid.add(screen);

  const glass = new THREE.Mesh(new THREE.PlaneGeometry(screenW, screenH), new THREE.MeshPhysicalMaterial({
    color: 0xffffff, transparent: true, opacity: 0.07, roughness: 0.06, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.05,
    envMapIntensity: 2.2, depthWrite: false,
  }));
  glass.position.copy(screen.position); glass.position.z += 0.0008; lid.add(glass);
  lap.add(lid);

  const hinge = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, baseW - 0.03, 12), aluDark);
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
  const shadowPlane = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 1.0), new THREE.MeshBasicMaterial({ map: shTex, transparent: true, opacity: 0.9, depthWrite: false }));
  shadowPlane.rotation.x = -Math.PI / 2; shadowPlane.position.y = 0.0015; stage.add(shadowPlane);

  // lights
  const kLight = new THREE.DirectionalLight(0xfff3e2, 2.4);
  kLight.position.set(-0.9, 1.5, 0.9); kLight.castShadow = true;
  kLight.shadow.mapSize.set(2048, 2048);
  kLight.shadow.camera.near = 0.1; kLight.shadow.camera.far = 4;
  kLight.shadow.camera.left = -0.6; kLight.shadow.camera.right = 0.6;
  kLight.shadow.camera.top = 0.6; kLight.shadow.camera.bottom = -0.6;
  kLight.shadow.radius = 6; kLight.shadow.blurSamples = 16;
  stage.add(kLight);
  const cyanL = new THREE.PointLight(0x28d8ff, 5.5, 3, 2); cyanL.position.set(-0.75, 0.22, -0.55); stage.add(cyanL);
  const violetL = new THREE.PointLight(0x7a5cff, 3.0, 3, 2); violetL.position.set(0.85, 0.05, 0.45); stage.add(violetL);
  const spill = new THREE.PointLight(0x8fd8ff, 1.6, 1.4, 2); spill.position.set(0, 0.16, 0.05); stage.add(spill);

  sc.position.set(0, 0.40, 1.24); sc.lookAt(0, 0.055, 0);
  const camStart = new THREE.Vector3(0, 0.40, 1.24), camEnd = new THREE.Vector3(0, 0.395, 1.155);
  const tgtStart = new THREE.Vector3(0, 0.055, 0), tgtEnd = new THREE.Vector3(0, 0.052, 0);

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
    renderer.setRenderTarget(rt);
    renderer.clear();
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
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
    if (t >= 17.4 && t < 20.6) {
      panel.classList.add('on');
      document.getElementById('pTag').textContent = 'المقصورة الرئيسية';
      document.getElementById('pTitle').textContent = 'بلوك VIP · صف 6 · مقعد 7';
      document.getElementById('pSub').textContent = 'تحت المظلة · منتصف الملعب';
      document.getElementById('pPrice').textContent = '1,200';
      document.getElementById('pRows').innerHTML =
        '<div class="row"><span>البوابة</span><b>بوابة 7</b></div>' +
        '<div class="row"><span>المنظر</span><b>على خط التمن</b></div>';
      document.getElementById('pGo').textContent = 'أكمل الحجز';
    } else panel.classList.remove('on');
    updateUI();
  };

  // fonts + first paint
  document.fonts.ready.then(() => { window.renderAt(0); window.__ready = true; });
  window.renderAt(0);
}


/* ============================== boot ============================== */
if (REEL) initReel(); else initApp();
