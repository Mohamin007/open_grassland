import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { assetUrl, WORLD_CONFIG } from './config.js';
import {
  getDeepForestFactor,
  getDeepForestZoneAt,
  getDeepForestZoneInSector,
  getHeight,
  getNormal,
  isClearOfBridge,
  isClearOfPonds,
  isInsideForestIslandDryLand,
} from './terrain.js';
import {
  extractNormalizedParts,
  getConfiguredGltfLoader,
  loadGlbWithTimeout,
} from './props.js';

const _dummy = new THREE.Object3D();
const _tmpNormal = new THREE.Vector3();
const _tmpColor = new THREE.Color();

function hashCoords(a, b, salt) {
  let h = (Math.imul(a, 374761393) + Math.imul(b, 668265263) + Math.imul(salt, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

function createRng(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normalizeNonIndexed(geom, keepUv = false) {
  if (!geom) return null;
  let g = geom;
  if (g.index) {
    const nonIdx = g.toNonIndexed();
    g.dispose();
    g = nonIdx;
  }
  if (!keepUv && g.hasAttribute('uv')) {
    g.deleteAttribute('uv');
  }
  if (keepUv && !g.hasAttribute('uv')) {
    const cnt = g.attributes.position.count;
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(cnt * 2), 2));
  }
  if (!g.hasAttribute('normal')) {
    g.computeVertexNormals();
  }
  return g;
}

function safeMergeGeometries(list, keepUv = false) {
  const clean = [];
  for (let i = 0; i < list.length; i++) {
    const norm = normalizeNonIndexed(list[i], keepUv);
    if (norm && norm.hasAttribute('position') && norm.attributes.position.count > 0) {
      clean.push(norm);
    }
  }
  if (clean.length === 0) return null;
  const merged = clean.length === 1 ? clean[0].clone() : mergeGeometries(clean, false);
  for (let i = 0; i < clean.length; i++) {
    clean[i].dispose();
  }
  return merged;
}

function applyVertexGradientColor(
  geom,
  bottomCol,
  topCol,
  minY,
  maxY,
  jitterAmp = 0.06,
  keepUv = false,
) {
  const g = normalizeNonIndexed(geom, keepUv);
  const pos = g.attributes.position;
  const col = new Float32Array(pos.count * 3);
  const invSpan = 1.0 / Math.max(0.01, maxY - minY);
  const c = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i);
    const py = pos.getY(i);
    const pz = pos.getZ(i);
    const t = Math.max(0, Math.min(1, (py - minY) * invSpan));
    c.copy(bottomCol).lerp(topCol, t);
    const j = 1.0 + Math.sin(px * 4.7 + py * 3.1 + pz * 5.3) * jitterAmp;
    col[i * 3] = c.r * j;
    col[i * 3 + 1] = c.g * j;
    col[i * 3 + 2] = c.b * j;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

// ---------------------------------------------------------------------------
// Crisp Alpha-Cutout Botanical Leaf & Conifer Needle Spray Textures
// ---------------------------------------------------------------------------
function createBotanicalLeafTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, size, size);

  const rng = createRng(88421);

  // Branch twigs radiating from base-center
  ctx.strokeStyle = '#2d2419';
  ctx.lineCap = 'round';
  const twigs = [
    [128, 246, 128, 60, 5.2],
    [128, 198, 66, 98, 3.6],
    [128, 190, 190, 96, 3.6],
    [128, 134, 82, 54, 2.8],
    [128, 130, 174, 52, 2.8],
  ];
  for (const [x1, y1, x2, y2, w] of twigs) {
    ctx.lineWidth = w;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.quadraticCurveTo((x1 + x2) * 0.5 + (rng() - 0.5) * 14, (y1 + y2) * 0.5, x2, y2);
    ctx.stroke();
  }

  // Draw crisp layered organic lobed oak/beech leaves
  const drawLeaf = (cx, cy, angle, len, wid, shade) => {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angle);

    const g = ctx.createLinearGradient(0, 0, 0, -len);
    const r0 = Math.round(28 + shade * 18);
    const g0 = Math.round(52 + shade * 28);
    const b0 = Math.round(24 + shade * 14);
    g.addColorStop(0, `rgb(${r0},${g0},${b0})`);
    g.addColorStop(1, `rgb(${r0 + 18},${g0 + 28},${b0 + 10})`);
    ctx.fillStyle = g;

    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.bezierCurveTo(-wid * 0.72, -len * 0.18, -wid * 0.92, -len * 0.44, -wid * 0.55, -len * 0.58);
    ctx.bezierCurveTo(-wid * 0.85, -len * 0.72, -wid * 0.45, -len * 0.92, 0, -len);
    ctx.bezierCurveTo(wid * 0.45, -len * 0.92, wid * 0.85, -len * 0.72, wid * 0.55, -len * 0.58);
    ctx.bezierCurveTo(wid * 0.92, -len * 0.44, wid * 0.72, -len * 0.18, 0, 0);
    ctx.closePath();
    ctx.fill();

    // Subtle central vein
    ctx.strokeStyle = `rgba(${r0 + 24}, ${g0 + 34}, ${b0 + 12}, 0.55)`;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(0, -2);
    ctx.lineTo(0, -len * 0.86);
    ctx.stroke();
    ctx.restore();
  };

  for (let i = 0; i < 42; i++) {
    const t = i / 41;
    const ring = 14 + rng() * 92;
    const ang = rng() * Math.PI * 2;
    const cx = 128 + Math.cos(ang) * ring * 0.88;
    const cy = 128 + Math.sin(ang) * ring * 0.84;
    const leafAngle = Math.atan2(cy - 170, cx - 128) + Math.PI * 0.5 + (rng() - 0.5) * 0.75;
    drawLeaf(cx, cy, leafAngle, 34 + rng() * 24, 18 + rng() * 11, t * 0.7 + rng() * 0.3);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createConiferNeedleTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, size, size);

  const rng = createRng(73319);

  // Dark woody bough spine & sub-shoots radiating outward
  ctx.strokeStyle = '#241b12';
  ctx.lineCap = 'round';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(128, 250);
  ctx.lineTo(128, 24);
  ctx.stroke();

  const shootAngles = [-0.72, 0.72, -0.58, 0.58, -0.45, 0.45, -0.34, 0.34];
  for (let i = 0; i < shootAngles.length; i++) {
    const y0 = 220 - i * 24;
    const a = shootAngles[i];
    const len = 92 - i * 6;
    const x1 = 128 + Math.sin(a) * len;
    const y1 = y0 - Math.cos(a) * len * 0.82;

    ctx.strokeStyle = '#261e14';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(128, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();

    // Fine evergreen needles fanning along shoot
    const steps = 18;
    for (let s = 0; s < steps; s++) {
      const f = s / steps;
      const sx = 128 + (x1 - 128) * f;
      const sy = y0 + (y1 - y0) * f;
      for (const side of [-1, 1]) {
        const na = a + side * (0.48 + rng() * 0.34);
        const nLen = (16 + rng() * 14) * (1.0 - f * 0.45);
        const r = Math.round(24 + f * 18);
        const g = Math.round(52 + f * 26);
        const b = Math.round(24 + f * 12);
        ctx.strokeStyle = `rgb(${r},${g},${b})`;
        ctx.lineWidth = 2.3;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx + Math.sin(na) * nLen, sy - Math.cos(na) * nLen);
        ctx.stroke();
      }
    }
  }

  // Dense central crown needle cluster along main spine
  for (let s = 0; s < 36; s++) {
    const f = s / 35;
    const sy = 232 - f * 204;
    for (const side of [-1, 1]) {
      const na = side * (0.42 + rng() * 0.45);
      const nLen = 18 + rng() * 14;
      const r = Math.round(28 + f * 18);
      const g = Math.round(58 + f * 24);
      const b = Math.round(26 + f * 12);
      ctx.strokeStyle = `rgb(${r},${g},${b})`;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(128, sy);
      ctx.lineTo(128 + Math.sin(na) * nLen, sy - Math.cos(na) * nLen);
      ctx.stroke();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createSwayFoliageMaterial(
  cacheKey,
  windUniformRef,
  mapTex = null,
  swayAmp = 0.08,
  swayHeightStart = 4.0,
) {
  const mat = new THREE.MeshStandardMaterial({
    map: mapTex,
    alphaTest: mapTex ? 0.40 : 0,
    transparent: false,
    depthWrite: true,
    vertexColors: true,
    roughness: 0.90,
    metalness: 0.0,
    side: THREE.DoubleSide,
    envMapIntensity: 0.14,
  });

  mat.customProgramCacheKey = () => cacheKey;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = windUniformRef;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        float hMask = clamp((transformed.y - ${swayHeightStart.toFixed(1)}) * 0.14, 0.0, 1.0);
        hMask *= hMask;
        vec3 instOrigin = vec3(0.0);
        #ifdef USE_INSTANCING
          instOrigin = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
        #endif
        vec2 wOrigin = mod(instOrigin.xz, 628.31853);
        float phase = wOrigin.x * 0.19 + wOrigin.y * 0.23;
        float sway = sin(uTime * 1.15 + phase) + 0.42 * cos(uTime * 1.95 - phase * 1.2);
        transformed.x += sway * ${swayAmp.toFixed(3)} * hMask;
        transformed.z += cos(uTime * 0.95 + phase * 0.7) * ${(swayAmp * 0.65).toFixed(3)} * hMask;`,
      );
  };
  return mat;
}

/**
 * Helper to create a crossed/cupped 3D foliage spray cluster (2 angled curved cards)
 * so leafy boughs look rich and volumetric from every walk angle (side, below, above).
 */
function pushCrossedFoliageCluster(
  list,
  { cx, cy, cz, yaw, pitch = 0.35, width, height, bottomCol, topCol, minY, maxY },
) {
  for (let p = 0; p < 2; p++) {
    const plane = new THREE.PlaneGeometry(width, height, 2, 2);
    const pos = plane.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vy = pos.getY(i);
      // Cupped arch for natural leaf spray volume instead of flat card
      const cup = -(vx * vx * 0.04 + (vy - height * 0.15) * (vy - height * 0.15) * 0.025);
      pos.setXYZ(i, vx, vy + height * 0.42, cup);
    }
    plane.rotateX(-pitch);
    plane.rotateY(yaw + (p === 1 ? Math.PI * 0.48 : 0));
    if (p === 1) plane.rotateZ(0.28);
    plane.translate(cx, cy, cz);
    plane.computeVertexNormals();
    list.push(applyVertexGradientColor(plane, bottomCol, topCol, minY, maxY, 0.08, true));
  }
}

// ---------------------------------------------------------------------------
// Archetype 1: Leafy Multi-Branch Shadow Oak Fallback (upgraded when oak_tree.glb loads)
// ---------------------------------------------------------------------------
function createForestOakFallbackParts(windUniformRef, leafTex) {
  const barkGeoms = [];
  const trunk = new THREE.CylinderGeometry(0.54, 1.12, 6.6, 7, 3);
  const tp = trunk.attributes.position;
  for (let i = 0; i < tp.count; i++) {
    const x = tp.getX(i);
    const y = tp.getY(i) + 3.3;
    const z = tp.getZ(i);
    const twist = Math.sin(y * 0.58) * 0.22;
    tp.setXYZ(i, x + twist, y, z - twist * 0.6);
  }
  trunk.computeVertexNormals();
  barkGeoms.push(applyVertexGradientColor(trunk, new THREE.Color(0x16120e), new THREE.Color(0x2c241c), 0, 6.8));

  for (let r = 0; r < 4; r++) {
    const a = r * Math.PI * 0.5 + 0.35;
    const root = new THREE.CylinderGeometry(0.18, 0.44, 2.2, 5);
    root.rotateZ(0.82);
    root.rotateY(a);
    root.translate(Math.cos(a) * 0.72, 0.55, -Math.sin(a) * 0.72);
    barkGeoms.push(applyVertexGradientColor(root, new THREE.Color(0x14170f), new THREE.Color(0x28211a), 0, 1.5));
  }

  const branchDirs = [0.2, 1.6, 2.9, 4.3, 5.5];
  for (let i = 0; i < branchDirs.length; i++) {
    const yaw = branchDirs[i];
    const limb = new THREE.CylinderGeometry(0.16, 0.38, 5.2, 5);
    limb.translate(0, 2.6, 0);
    limb.rotateZ(0.68);
    limb.rotateY(yaw);
    limb.translate(0, 5.8 + (i % 2) * 0.6, 0);
    barkGeoms.push(applyVertexGradientColor(limb, new THREE.Color(0x201a14), new THREE.Color(0x2c231b), 5.8, 10.6));
  }

  const barkGeom = safeMergeGeometries(barkGeoms, false);
  const barkMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.94,
    metalness: 0.0,
    envMapIntensity: 0.14,
  });

  const foliageGeoms = [];
  const leafDark = new THREE.Color(0x3a4f2d);
  const leafBright = new THREE.Color(0x637d42);
  const rng = createRng(9911);

  for (let c = 0; c < 14; c++) {
    const a = (c / 14) * Math.PI * 2 + rng() * 0.3;
    const rad = c < 4 ? 1.2 + rng() * 1.4 : 2.6 + rng() * 2.8;
    const cy = c < 4 ? 11.4 + rng() * 1.8 : 8.6 + rng() * 2.8;
    pushCrossedFoliageCluster(foliageGeoms, {
      cx: Math.cos(a) * rad,
      cy,
      cz: Math.sin(a) * rad,
      yaw: a + (rng() - 0.5) * 0.8,
      pitch: 0.25 + rng() * 0.45,
      width: 4.8 + rng() * 1.6,
      height: 4.2 + rng() * 1.4,
      bottomCol: leafDark,
      topCol: leafBright,
      minY: 7.5,
      maxY: 14.5,
    });
  }

  const canopyGeom = safeMergeGeometries(foliageGeoms, true);
  barkGeom.scale(1.16, 1.16, 1.16);
  canopyGeom.scale(1.16, 1.16, 1.16);

  const canopyMat = createSwayFoliageMaterial(
    'deep_forest_oak_fallback_leaf_v1',
    windUniformRef,
    leafTex,
    0.075,
    6.0,
  );

  return [
    { geometry: barkGeom, material: barkMat },
    { geometry: canopyGeom, material: canopyMat },
  ];
}

// ---------------------------------------------------------------------------
// Archetype 2: Towering Evergreen Fir / Pine with Wood Boughs & Crisp Needle Sprays
// ---------------------------------------------------------------------------
function createAncientPineParts(windUniformRef, coniferTex) {
  const barkGeoms = [];
  const totalHeight = 19.8;

  const trunk = new THREE.CylinderGeometry(0.14, 0.70, totalHeight, 6, 4);
  const tp = trunk.attributes.position;
  for (let i = 0; i < tp.count; i++) {
    const x = tp.getX(i);
    const y = tp.getY(i) + totalHeight * 0.5;
    const z = tp.getZ(i);
    const curveX = Math.sin(y * 0.22) * 0.22;
    const curveZ = Math.cos(y * 0.18) * 0.16;
    const flare = y < 1.8 ? 1.0 + (1.8 - y) * 0.22 : 1.0;
    tp.setXYZ(i, x * flare + curveX, y, z * flare + curveZ);
  }
  trunk.computeVertexNormals();
  barkGeoms.push(
    applyVertexGradientColor(trunk, new THREE.Color(0x14100c), new THREE.Color(0x2b221a), 0, totalHeight),
  );

  for (let r = 0; r < 4; r++) {
    const a = (r / 4) * Math.PI * 2 + 0.3;
    const root = new THREE.CylinderGeometry(0.12, 0.34, 1.9, 4);
    root.rotateZ(0.86);
    root.rotateY(a);
    root.translate(Math.cos(a) * 0.56, 0.42, -Math.sin(a) * 0.56);
    barkGeoms.push(
      applyVertexGradientColor(root, new THREE.Color(0x13170e), new THREE.Color(0x251d15), 0, 1.3),
    );
  }

  const foliageGeoms = [];
  const boughDark = new THREE.Color(0x3a4f36);
  const boughTop = new THREE.Color(0x648052);

  const tiers = [
    { y: 5.2, rad: 4.4, count: 6, width: 4.5, len: 5.2 },
    { y: 8.1, rad: 3.9, count: 6, width: 4.1, len: 4.8 },
    { y: 11.0, rad: 3.3, count: 5, width: 3.7, len: 4.3 },
    { y: 13.7, rad: 2.6, count: 5, width: 3.1, len: 3.7 },
    { y: 16.3, rad: 1.8, count: 4, width: 2.5, len: 3.0 },
    { y: 18.7, rad: 0.9, count: 4, width: 1.9, len: 2.4 },
  ];

  for (let tIdx = 0; tIdx < tiers.length; tIdx++) {
    const t = tiers[tIdx];
    const phaseOff = tIdx * 0.78;
    for (let b = 0; b < t.count; b++) {
      const yaw = (b / t.count) * Math.PI * 2 + phaseOff + Math.sin(b * 2.1 + tIdx) * 0.22;

      // Visible dark woody branch spoke supporting the evergreen needle fan
      if (tIdx <= 3 && b % 2 === 0) {
        const spoke = new THREE.CylinderGeometry(0.06, 0.14, t.rad * 0.95, 4);
        spoke.translate(0, t.rad * 0.48, 0);
        spoke.rotateZ(1.22);
        spoke.rotateY(yaw);
        spoke.translate(0, t.y + 0.1, 0);
        barkGeoms.push(
          applyVertexGradientColor(spoke, new THREE.Color(0x1d1711), new THREE.Color(0x2a2119), t.y - 0.5, t.y + 0.8),
        );
      }

      // Layered drooping evergreen needle bough fan
      const fan = new THREE.PlaneGeometry(t.width, t.len, 2, 2);
      const fp = fan.attributes.position;
      for (let i = 0; i < fp.count; i++) {
        const vx = fp.getX(i);
        const vy = fp.getY(i);
        const outT = (vy + t.len * 0.5) / t.len;
        const droop = -outT * outT * 1.15 - Math.abs(vx) * 0.12;
        fp.setXYZ(i, vx, droop, outT * t.len);
      }
      fan.rotateY(yaw);
      fan.translate(0, t.y, 0);
      fan.computeVertexNormals();
      foliageGeoms.push(
        applyVertexGradientColor(fan, boughDark, boughTop, t.y - 1.5, t.y + 0.6, 0.07, true),
      );

      // Subtle vertical cross-card so branch fans never go thin edge-on
      const cross = new THREE.PlaneGeometry(t.len * 0.78, t.width * 0.56, 1, 1);
      cross.translate(t.len * 0.42, -0.32, 0);
      cross.rotateY(yaw + Math.PI * 0.5);
      cross.translate(0, t.y, 0);
      cross.computeVertexNormals();
      foliageGeoms.push(
        applyVertexGradientColor(cross, boughDark, boughTop, t.y - 1.5, t.y + 0.6, 0.07, true),
      );
    }
  }

  // Top spire needle tuft
  pushCrossedFoliageCluster(foliageGeoms, {
    cx: 0,
    cy: 19.6,
    cz: 0,
    yaw: 0.4,
    pitch: 0.1,
    width: 2.2,
    height: 3.0,
    bottomCol: boughDark,
    topCol: boughTop,
    minY: 19.0,
    maxY: 22.4,
  });

  const barkGeom = safeMergeGeometries(barkGeoms, false);
  const barkMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.94,
    metalness: 0.0,
    envMapIntensity: 0.14,
  });

  const foliageGeom = safeMergeGeometries(foliageGeoms, true);
  const foliageMat = createSwayFoliageMaterial(
    'deep_forest_pine_needle_v2',
    windUniformRef,
    coniferTex,
    0.09,
    4.5,
  );

  return [
    { geometry: barkGeom, material: barkMat },
    { geometry: foliageGeom, material: foliageMat },
  ];
}

// ---------------------------------------------------------------------------
// Archetype 3: Broadleaf Woodland Canopy Tree (Forked Branches + Dense Leaf Clusters)
// ---------------------------------------------------------------------------
function createLeafyBroadleafParts(windUniformRef, leafTex) {
  const barkGeoms = [];

  const trunk = new THREE.CylinderGeometry(0.42, 0.98, 9.0, 6, 3);
  const tp = trunk.attributes.position;
  for (let i = 0; i < tp.count; i++) {
    const x = tp.getX(i);
    const y = tp.getY(i) + 4.5;
    const z = tp.getZ(i);
    const bendX = Math.sin(y * 0.40) * 0.32;
    const bendZ = Math.cos(y * 0.34) * 0.26;
    tp.setXYZ(i, x + bendX, y, z + bendZ);
  }
  trunk.computeVertexNormals();
  barkGeoms.push(
    applyVertexGradientColor(trunk, new THREE.Color(0x13110d), new THREE.Color(0x28211a), 0, 9.2),
  );

  for (let r = 0; r < 4; r++) {
    const a = (r / 4) * Math.PI * 2 + 0.18;
    const root = new THREE.CylinderGeometry(0.14, 0.38, 2.5, 4);
    root.rotateZ(0.92);
    root.rotateY(a);
    root.translate(Math.cos(a) * 0.85, 0.46, -Math.sin(a) * 0.85);
    barkGeoms.push(
      applyVertexGradientColor(root, new THREE.Color(0x131a0f), new THREE.Color(0x251e16), 0, 1.4),
    );
  }

  // Spreading primary and upper limbs forming a real branching tree skeleton
  const limbSpecs = [
    { rx: 0.42, rz: 0.62, ry: 0.35, len: 5.8, y: 7.4 },
    { rx: -0.48, rz: -0.56, ry: 1.62, len: 5.5, y: 7.7 },
    { rx: 0.50, rz: -0.44, ry: 2.95, len: 5.4, y: 7.3 },
    { rx: -0.40, rz: 0.54, ry: 4.25, len: 5.7, y: 7.8 },
    { rx: 0.32, rz: 0.36, ry: 5.45, len: 5.0, y: 8.2 },
  ];
  for (const b of limbSpecs) {
    const limb = new THREE.CylinderGeometry(0.13, 0.34, b.len, 5);
    limb.translate(0, b.len * 0.5, 0);
    limb.rotateX(b.rx);
    limb.rotateZ(b.rz);
    limb.rotateY(b.ry);
    limb.translate(0, b.y, 0);
    barkGeoms.push(
      applyVertexGradientColor(limb, new THREE.Color(0x1f1913), new THREE.Color(0x2b231b), b.y, b.y + b.len),
    );
  }

  const barkGeom = safeMergeGeometries(barkGeoms, false);
  const barkMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.94,
    metalness: 0.0,
    envMapIntensity: 0.14,
  });

  // Heavy layered canopy of real leaf-spray foliage clusters overlapping overhead
  const foliageGeoms = [];
  const leafDark = new THREE.Color(0x334729);
  const leafMid = new THREE.Color(0x5b773c);
  const rng = createRng(52041);

  const canopyCenters = [
    [0, 14.0, 0, 5.2],
    [-3.6, 11.8, 1.9, 4.6],
    [3.8, 12.1, -1.8, 4.7],
    [1.9, 11.4, 3.6, 4.5],
    [-2.4, 11.9, -3.4, 4.6],
    [0.2, 15.6, -0.2, 4.0],
  ];

  for (let c = 0; c < canopyCenters.length; c++) {
    const [bx, by, bz, spread] = canopyCenters[c];
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * Math.PI * 2 + c * 1.1 + rng() * 0.4;
      const off = k === 0 ? 0.4 : spread * 0.46;
      pushCrossedFoliageCluster(foliageGeoms, {
        cx: bx + Math.cos(a) * off,
        cy: by + (rng() - 0.45) * 1.35,
        cz: bz + Math.sin(a) * off,
        yaw: a + rng() * 0.8,
        pitch: 0.28 + rng() * 0.46,
        width: spread * (0.95 + rng() * 0.35),
        height: spread * (0.85 + rng() * 0.30),
        bottomCol: leafDark,
        topCol: leafMid,
        minY: 9.2,
        maxY: 17.5,
      });
    }
  }

  const foliageGeom = safeMergeGeometries(foliageGeoms, true);
  const foliageMat = createSwayFoliageMaterial(
    'deep_forest_broadleaf_v2',
    windUniformRef,
    leafTex,
    0.08,
    7.0,
  );

  return [
    { geometry: barkGeom, material: barkMat },
    { geometry: foliageGeom, material: foliageMat },
  ];
}

// ---------------------------------------------------------------------------
// Archetype 4: Woodland Ferns & Forest-Floor Undergrowth
// ---------------------------------------------------------------------------
function createWoodlandUnderbrushParts(windUniformRef) {
  const positions = [];
  const normals = [];
  const colors = [];
  const indices = [];

  const rootCol = new THREE.Color(0x0c170b);
  const midCol = new THREE.Color(0x1a3016);
  const tipCol = new THREE.Color(0x28431e);

  const frondCount = 7;
  for (let f = 0; f < frondCount; f++) {
    const yaw = (f / frondCount) * Math.PI * 2 + (f % 2) * 0.21;
    const isInner = f % 2 === 1;
    const h = isInner ? 0.88 + (f % 3) * 0.14 : 0.64 + (f % 3) * 0.12;
    const reach = isInner ? 0.58 : 0.84;
    const width = isInner ? 0.17 : 0.21;
    const droop = isInner ? 0.26 : 0.44;

    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const rx = cosY;
    const rz = -sinY;
    const fx = sinY;
    const fz = cosY;

    const startIdx = positions.length / 3;
    const levels = [
      { t: 0.0, wMul: 0.42, col: rootCol },
      { t: 0.36, wMul: 1.0, col: midCol },
      { t: 0.72, wMul: 0.68, col: midCol },
    ];

    for (let l = 0; l < levels.length; l++) {
      const lv = levels[l];
      const t = lv.t;
      const hw = width * 0.5 * lv.wMul;
      const rOut = reach * t;
      const py = h * (1.0 - t * t * droop) * Math.sin(t * Math.PI * 0.52);
      const px = fx * rOut;
      const pz = fz * rOut;

      const nx = fx * 0.24;
      const ny = 0.94;
      const nz = fz * 0.24;
      const nLen = Math.hypot(nx, ny, nz);

      positions.push(
        px - rx * hw, py, pz - rz * hw,
        px + rx * hw, py, pz + rz * hw,
      );
      normals.push(nx / nLen, ny / nLen, nz / nLen, nx / nLen, ny / nLen, nz / nLen);
      colors.push(lv.col.r, lv.col.g, lv.col.b, lv.col.r, lv.col.g, lv.col.b);
    }

    const tipX = fx * reach;
    const tipZ = fz * reach;
    const tipY = h * (1.0 - droop * 0.85) * 0.78;
    positions.push(tipX, tipY, tipZ);
    normals.push(fx * 0.35, 0.88, fz * 0.35);
    colors.push(tipCol.r, tipCol.g, tipCol.b);

    indices.push(
      startIdx, startIdx + 1, startIdx + 2,
      startIdx + 1, startIdx + 3, startIdx + 2,
      startIdx + 2, startIdx + 3, startIdx + 4,
      startIdx + 3, startIdx + 5, startIdx + 4,
      startIdx + 4, startIdx + 5, startIdx + 6,
    );
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geom.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geom.setIndex(indices);

  const mat = createSwayFoliageMaterial('deep_forest_fern_v2', windUniformRef, null, 0.045, 0.1);
  return [{ geometry: geom, material: mat }];
}

// ---------------------------------------------------------------------------
// Composite Multi-Part Walkable Timber Bridge Mesh (Grounded to Both Shores)
// ---------------------------------------------------------------------------
function buildBridgeGroup(zone) {
  const b = zone.bridge;
  const plankGeoms = [];
  const timberGeoms = [];
  const metalGeoms = [];

  const evalBridgeY = (along) => {
    const u = Math.max(0, Math.min(1, along / b.length));
    return (
      b.deckStartY +
      (b.deckEndY - b.deckStartY) * u +
      Math.sin(u * Math.PI) * b.archHeight
    );
  };

  const evalPos = (along, lateral, yOff = 0) =>
    new THREE.Vector3(
      b.startX + b.dirX * along + b.perpX * lateral,
      evalBridgeY(along) + yOff,
      b.startZ + b.dirZ * along + b.perpZ * lateral,
    );

  const yawAngle = Math.atan2(b.dirX, b.dirZ);
  const deckHalfW = b.halfWidth;
  const rng = createRng(hashCoords(Math.round(b.midX), Math.round(b.midZ), 9012));

  // 1. Weathered Individual Cross Planks along entire span + end ground ramps
  const plankStep = 0.56;
  const plankCount = Math.ceil((b.length + 2.4) / plankStep);
  for (let i = 0; i <= plankCount; i++) {
    const along = -1.2 + i * plankStep;
    const u0 = along - 0.12;
    const u1 = along + 0.12;
    const slopePitch = Math.atan2(evalBridgeY(u1) - evalBridgeY(u0), u1 - u0);

    const plank = new THREE.BoxGeometry(deckHalfW * 2.0, 0.13, 0.48);
    plank.rotateX(-slopePitch + (rng() - 0.5) * 0.014);
    plank.rotateY(yawAngle);
    const pPos = evalPos(along, 0, -0.04);
    plank.translate(pPos.x, pPos.y, pPos.z);

    const shade = 0.85 + rng() * 0.25;
    const baseC = new THREE.Color(0x5b422a).multiplyScalar(shade);
    const topC = new THREE.Color(0x705338).multiplyScalar(shade);
    plankGeoms.push(applyVertexGradientColor(plank, baseC, topC, pPos.y - 0.1, pPos.y + 0.08, 0.04));
  }

  // 2. Twin Under-Deck Stringer Beams + Curb Rails
  const beamSegs = 16;
  const segLen = b.length / beamSegs;
  for (let s = 0; s < beamSegs; s++) {
    const a0 = s * segLen;
    const a1 = (s + 1) * segLen;
    const aMid = (a0 + a1) * 0.5;
    const dy = evalBridgeY(a1) - evalBridgeY(a0);
    const pitch = Math.atan2(dy, segLen);
    const beamLen = Math.hypot(segLen, dy) + 0.08;

    for (const side of [-1, 1]) {
      // Main structural under-deck stringer
      const stringer = new THREE.BoxGeometry(0.28, 0.36, beamLen);
      stringer.rotateX(-pitch);
      stringer.rotateY(yawAngle);
      const sPos = evalPos(aMid, side * (deckHalfW - 0.28), -0.26);
      stringer.translate(sPos.x, sPos.y, sPos.z);
      timberGeoms.push(
        applyVertexGradientColor(stringer, new THREE.Color(0x281c11), new THREE.Color(0x3f2d1d), sPos.y - 0.2, sPos.y + 0.2),
      );

      // Side top handrail & mid guard rail
      for (const railY of [0.56, 1.02]) {
        const rail = new THREE.BoxGeometry(0.11, 0.10, beamLen);
        rail.rotateX(-pitch);
        rail.rotateY(yawAngle);
        const rPos = evalPos(aMid, side * (deckHalfW - 0.14), railY);
        rail.translate(rPos.x, rPos.y, rPos.z);
        timberGeoms.push(
          applyVertexGradientColor(rail, new THREE.Color(0x3a2a1a), new THREE.Color(0x523c27), rPos.y - 0.1, rPos.y + 0.1),
        );
      }
    }
  }

  // 3. Driven Pier Pilings (into lakebed) & Upright Guardrail Posts + Iron Brackets
  const postStep = 4.2;
  const postCount = Math.floor(b.length / postStep);
  const lakeBedBottom = zone.waterY - 6.6;
  for (let i = 0; i <= postCount; i++) {
    const along = i * postStep;
    const isPier = i % 2 === 0;
    const deckY = evalBridgeY(along);

    for (const side of [-1, 1]) {
      const lat = side * (deckHalfW - 0.14);
      const topPostH = i === 0 || i === postCount ? 1.48 : 1.12;
      const post = new THREE.BoxGeometry(0.16, topPostH + 0.22, 0.16);
      post.rotateY(yawAngle);
      const pPos = evalPos(along, lat, topPostH * 0.5 - 0.1);
      post.translate(pPos.x, pPos.y, pPos.z);
      timberGeoms.push(
        applyVertexGradientColor(post, new THREE.Color(0x2c1f13), new THREE.Color(0x4a3521), deckY, deckY + topPostH),
      );

      // Driven submerged timber pier piling reaching down to lake floor
      if (isPier && along > 1.5 && along < b.length - 1.5) {
        const pilingH = Math.max(2.0, deckY - lakeBedBottom);
        const piling = new THREE.CylinderGeometry(0.18, 0.23, pilingH, 6);
        const pilPos = evalPos(along, side * (deckHalfW - 0.30), -pilingH * 0.5 - 0.18);
        piling.translate(pilPos.x, pilPos.y, pilPos.z);
        timberGeoms.push(
          applyVertexGradientColor(piling, new THREE.Color(0x140f0a), new THREE.Color(0x2d2116), lakeBedBottom, deckY),
        );
      }

      // Iron corner strap collar at entrance & island landing posts
      if (i === 0 || i === postCount) {
        const strap = new THREE.BoxGeometry(0.19, 0.09, 0.19);
        strap.rotateY(yawAngle);
        const mPos = evalPos(along, lat, 1.06);
        strap.translate(mPos.x, mPos.y, mPos.z);
        metalGeoms.push(strap);

        // Warm dim lantern glass finial atop threshold posts
        const cap = new THREE.BoxGeometry(0.24, 0.22, 0.24);
        cap.rotateY(yawAngle);
        const cPos = evalPos(along, lat, topPostH + 0.10);
        cap.translate(cPos.x, cPos.y, cPos.z);
        metalGeoms.push(cap);
      }
    }
  }

  const group = new THREE.Group();
  group.name = `ForestBridge_${zone.id}`;

  const plankGeom = safeMergeGeometries(plankGeoms, false);
  if (plankGeom) {
    const plankMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.89,
      metalness: 0.0,
      envMapIntensity: 0.32,
    });
    const m = new THREE.Mesh(plankGeom, plankMat);
    m.receiveShadow = true;
    group.add(m);
  }

  const timberGeom = safeMergeGeometries(timberGeoms, false);
  if (timberGeom) {
    const timberMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.94,
      metalness: 0.0,
      envMapIntensity: 0.26,
    });
    const m = new THREE.Mesh(timberGeom, timberMat);
    m.receiveShadow = true;
    group.add(m);
  }

  const metalGeom = safeMergeGeometries(metalGeoms, false);
  if (metalGeom) {
    const metalMat = new THREE.MeshStandardMaterial({
      color: 0x3a3228,
      emissive: 0x704210,
      emissiveIntensity: 0.45,
      roughness: 0.42,
      metalness: 0.72,
      envMapIntensity: 0.55,
    });
    const m = new THREE.Mesh(metalGeom, metalMat);
    group.add(m);
  }

  return group;
}

// ---------------------------------------------------------------------------
// Instanced Streamed Shadowed Forest Island & Bridge Manager
// ---------------------------------------------------------------------------
export class DeepForestManager {
  constructor(scene, options = {}) {
    this.scene = scene;
    this.onEnter = options.onEnter || null;

    this.group = new THREE.Group();
    this.group.name = 'ShadowedForestIsland';
    this.scene.add(this.group);

    this.windTime = { value: 0 };
    this.leafTex = createBotanicalLeafTexture();
    this.coniferTex = createConiferNeedleTexture();

    this.layers = {
      oaks: {
        maxCount: WORLD_CONFIG.deepForest.maxOaks,
        parts: createForestOakFallbackParts(this.windTime, this.leafTex),
        meshes: [],
      },
      pines: {
        maxCount: WORLD_CONFIG.deepForest.maxPines,
        parts: createAncientPineParts(this.windTime, this.coniferTex),
        meshes: [],
      },
      gnarled: {
        maxCount: WORLD_CONFIG.deepForest.maxGnarled,
        parts: createLeafyBroadleafParts(this.windTime, this.leafTex),
        meshes: [],
      },
      ferns: {
        maxCount: WORLD_CONFIG.deepForest.maxFerns,
        parts: createWoodlandUnderbrushParts(this.windTime),
        meshes: [],
      },
    };

    for (const key of ['oaks', 'pines', 'gnarled', 'ferns']) {
      this._rebuildLayerMeshes(key);
    }

    this.bridges = new Map();
    this.chunkCache = new Map();
    this.lastChunkX = NaN;
    this.lastChunkZ = NaN;
    this.lastBridgeSectorX = NaN;
    this.lastBridgeSectorZ = NaN;
    this.visitedZones = new Set();
    this.currentZoneId = null;
    this.disposed = false;

    this._loadDarkOakGlb();
  }

  _disposeParts(parts) {
    for (const p of parts) {
      p?.geometry?.dispose();
      p?.material?.dispose();
    }
  }

  _rebuildLayerMeshes(layerKey) {
    const layer = this.layers[layerKey];
    for (const m of layer.meshes) {
      this.group.remove(m);
    }
    layer.meshes.length = 0;

    for (let i = 0; i < layer.parts.length; i++) {
      const part = layer.parts[i];
      if (!part?.geometry) continue;
      const im = new THREE.InstancedMesh(part.geometry, part.material, layer.maxCount);
      im.count = 0;
      im.frustumCulled = false;
      im.castShadow = false;
      im.receiveShadow = false;
      im.name = `ForestIsland_${layerKey}_${i}`;
      _tmpColor.setRGB(1, 1, 1);
      im.setColorAt(0, _tmpColor);
      this.group.add(im);
      layer.meshes.push(im);
    }
  }

  async _loadDarkOakGlb() {
    const loader = getConfiguredGltfLoader();
    try {
      const gltf = await loadGlbWithTimeout(
        loader,
        assetUrl('oak_tree.glb'),
        WORLD_CONFIG.deepForest.loadTimeoutMs,
      );
      if (this.disposed || !gltf?.scene) return;

      const parts = extractNormalizedParts(gltf.scene, 17.5);
      if (parts.length === 0) return;

      // Darken bark & leafy canopy strongly for shadowy enclosed forest mood
      const forestTint = new THREE.Color(0x46543a);
      for (const p of parts) {
        if (p.material.color) {
          p.material.color.multiply(forestTint);
        }
        if ('roughness' in p.material) {
          p.material.roughness = Math.max(p.material.roughness || 0.85, 0.90);
        }
        if ('envMapIntensity' in p.material) {
          p.material.envMapIntensity = 0.14;
        }
      }

      const oldParts = this.layers.oaks.parts;
      this.layers.oaks.parts = parts;
      this._rebuildLayerMeshes('oaks');
      this._disposeParts(oldParts);

      this._populateActive(this.lastChunkX, this.lastChunkZ);
    } catch (err) {
      console.warn('Using leafy oak fallback:', err?.message || err);
    }
  }

  _refreshBridges(playerX, playerZ) {
    const sectorSize = WORLD_CONFIG.deepForest.sectorSize;
    const sIx = Math.round(playerX / sectorSize);
    const sIz = Math.round(playerZ / sectorSize);
    if (sIx === this.lastBridgeSectorX && sIz === this.lastBridgeSectorZ) return;
    this.lastBridgeSectorX = sIx;
    this.lastBridgeSectorZ = sIz;

    const desiredIds = new Set();
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const zone = getDeepForestZoneInSector(sIx + dx, sIz + dz);
        if (!zone?.bridge) continue;
        desiredIds.add(zone.id);
        if (!this.bridges.has(zone.id)) {
          const bGroup = buildBridgeGroup(zone);
          this.group.add(bGroup);
          this.bridges.set(zone.id, bGroup);
        }
      }
    }

    for (const [id, bGroup] of this.bridges.entries()) {
      if (!desiredIds.has(id)) {
        bGroup.traverse((child) => {
          if (child.isMesh) {
            child.geometry?.dispose();
            child.material?.dispose();
          }
        });
        this.group.remove(bGroup);
        this.bridges.delete(id);
      }
    }
  }

  _getChunkData(ix, iz) {
    const key = `df:${ix}:${iz}`;
    const cached = this.chunkCache.get(key);
    if (cached) return cached;

    const size = WORLD_CONFIG.deepForest.chunkSize;
    const baseX = ix * size;
    const baseZ = iz * size;

    if (!getDeepForestZoneAt(baseX, baseZ, size * 0.9)) {
      const empty = { oaks: [], pines: [], gnarled: [], ferns: [] };
      this.chunkCache.set(key, empty);
      if (this.chunkCache.size > 220) {
        const oldest = this.chunkCache.keys().next().value;
        this.chunkCache.delete(oldest);
      }
      return empty;
    }

    const oaks = [];
    const pines = [];
    const gnarled = [];
    const ferns = [];
    const placedTrunks = [];

    const hasTrunkClearance = (wx, wz, minGap) => {
      const minD2 = minGap * minGap;
      for (let i = 0; i < placedTrunks.length; i += 2) {
        const dx = wx - placedTrunks[i];
        const dz = wz - placedTrunks[i + 1];
        if (dx * dx + dz * dz < minD2) return false;
      }
      return true;
    };

    // 1. Dense Leafy Ancient Oaks (oak_tree.glb) across entire dry island
    const rngOaks = createRng(hashCoords(ix, iz, 6101));
    const oakAttempts = 8;
    for (let i = 0; i < oakAttempts; i++) {
      const wx = baseX + (rngOaks() - 0.5) * size;
      const wz = baseZ + (rngOaks() - 0.5) * size;
      if (!isInsideForestIslandDryLand(wx, wz, 3.6)) continue;
      if (!isClearOfBridge(wx, wz, 4.8)) continue;
      if (!isClearOfPonds(wx, wz, 4.5)) continue;
      if (!hasTrunkClearance(wx, wz, 3.8)) continue;
      getNormal(wx, wz, _tmpNormal);
      if (_tmpNormal.y < 0.65) continue;

      const wy = getHeight(wx, wz);
      const scale = 0.78 + rngOaks() * 0.48;
      const yaw = rngOaks() * Math.PI * 2;
      const tint = 0.72 + rngOaks() * 0.28;
      oaks.push({ x: wx, y: wy - 0.88 * scale, z: wz, scale, yaw, tint });
      placedTrunks.push(wx, wz);
    }

    // 2. Tightly Packed Layered Evergreen Conifers
    const rngPines = createRng(hashCoords(ix, iz, 6202));
    const pineAttempts = 18;
    for (let i = 0; i < pineAttempts; i++) {
      const wx = baseX + (rngPines() - 0.5) * size;
      const wz = baseZ + (rngPines() - 0.5) * size;
      if (!isInsideForestIslandDryLand(wx, wz, 3.2)) continue;
      if (!isClearOfBridge(wx, wz, 4.4)) continue;
      if (!isClearOfPonds(wx, wz, 4.0)) continue;
      if (!hasTrunkClearance(wx, wz, 2.8)) continue;
      getNormal(wx, wz, _tmpNormal);
      if (_tmpNormal.y < 0.64) continue;

      const wy = getHeight(wx, wz);
      const scale = 0.80 + rngPines() * 0.46;
      const yaw = rngPines() * Math.PI * 2;
      const tiltX = (rngPines() - 0.5) * 0.06;
      const tiltZ = (rngPines() - 0.5) * 0.06;
      const tint = 0.68 + rngPines() * 0.34;
      pines.push({ x: wx, y: wy - 0.75 * scale, z: wz, scale, yaw, tiltX, tiltZ, tint });
      placedTrunks.push(wx, wz);
    }

    // 3. Tightly Packed Broadleaf Woodland Trees with Spreading Branches & Dense Leaf Sprays
    const rngGnarled = createRng(hashCoords(ix, iz, 6303));
    const gnarledAttempts = 17;
    for (let i = 0; i < gnarledAttempts; i++) {
      const wx = baseX + (rngGnarled() - 0.5) * size;
      const wz = baseZ + (rngGnarled() - 0.5) * size;
      if (!isInsideForestIslandDryLand(wx, wz, 3.2)) continue;
      if (!isClearOfBridge(wx, wz, 4.5)) continue;
      if (!isClearOfPonds(wx, wz, 4.2)) continue;
      if (!hasTrunkClearance(wx, wz, 3.0)) continue;
      getNormal(wx, wz, _tmpNormal);
      if (_tmpNormal.y < 0.65) continue;

      const wy = getHeight(wx, wz);
      const scale = 0.80 + rngGnarled() * 0.46;
      const yaw = rngGnarled() * Math.PI * 2;
      const tiltX = (rngGnarled() - 0.5) * 0.07;
      const tiltZ = (rngGnarled() - 0.5) * 0.07;
      const tint = 0.68 + rngGnarled() * 0.32;
      gnarled.push({ x: wx, y: wy - 0.80 * scale, z: wz, scale, yaw, tiltX, tiltZ, tint });
      placedTrunks.push(wx, wz);
    }

    // 4. Dense Forest-Floor Ferns & Shade Undergrowth
    const rngFerns = createRng(hashCoords(ix, iz, 6404));
    const fernAttempts = 30;
    for (let i = 0; i < fernAttempts; i++) {
      const wx = baseX + (rngFerns() - 0.5) * size;
      const wz = baseZ + (rngFerns() - 0.5) * size;
      if (!isInsideForestIslandDryLand(wx, wz, 2.2)) continue;
      if (!isClearOfBridge(wx, wz, 2.6)) continue;
      if (!isClearOfPonds(wx, wz, 2.0)) continue;
      getNormal(wx, wz, _tmpNormal);
      if (_tmpNormal.y < 0.62) continue;

      const wy = getHeight(wx, wz);
      const scale = 0.78 + rngFerns() * 0.82;
      const yaw = rngFerns() * Math.PI * 2;
      const tiltX = (rngFerns() - 0.5) * 0.14;
      const tiltZ = (rngFerns() - 0.5) * 0.14;
      const tint = 0.72 + rngFerns() * 0.36;
      ferns.push({ x: wx, y: wy - 0.05, z: wz, scale, yaw, tiltX, tiltZ, tint });
    }

    const data = { oaks, pines, gnarled, ferns };
    this.chunkCache.set(key, data);
    if (this.chunkCache.size > 220) {
      const oldest = this.chunkCache.keys().next().value;
      this.chunkCache.delete(oldest);
    }
    return data;
  }

  _populateActive(centerIx, centerIz) {
    if (Number.isNaN(centerIx) || Number.isNaN(centerIz)) return;

    const size = WORLD_CONFIG.deepForest.chunkSize;
    const viewRadius = WORLD_CONFIG.deepForest.viewRadius;
    const rangeChunks = Math.ceil(viewRadius / size);
    const maxDistSq = (viewRadius + size * 0.5) ** 2;
    const centerX = centerIx * size;
    const centerZ = centerIz * size;

    const counts = { oaks: 0, pines: 0, gnarled: 0, ferns: 0 };

    for (let dz = -rangeChunks; dz <= rangeChunks; dz++) {
      for (let dx = -rangeChunks; dx <= rangeChunks; dx++) {
        const ix = centerIx + dx;
        const iz = centerIz + dz;
        const cx = ix * size;
        const cz = iz * size;
        if ((cx - centerX) ** 2 + (cz - centerZ) ** 2 > maxDistSq) continue;

        const chunk = this._getChunkData(ix, iz);
        for (const layerKey of ['oaks', 'pines', 'gnarled', 'ferns']) {
          const items = chunk[layerKey];
          const layer = this.layers[layerKey];
          for (let i = 0; i < items.length; i++) {
            const idx = counts[layerKey];
            if (idx >= layer.maxCount) break;
            const item = items[i];

            _dummy.position.set(item.x, item.y, item.z);
            _dummy.rotation.set(item.tiltX || 0, item.yaw, item.tiltZ || 0, 'YXZ');
            _dummy.scale.setScalar(item.scale);
            _dummy.updateMatrix();
            _tmpColor.setRGB(item.tint, item.tint, item.tint);

            for (const im of layer.meshes) {
              im.setMatrixAt(idx, _dummy.matrix);
              if (im.setColorAt) im.setColorAt(idx, _tmpColor);
            }
            counts[layerKey]++;
          }
        }
      }
    }

    for (const layerKey of ['oaks', 'pines', 'gnarled', 'ferns']) {
      const layer = this.layers[layerKey];
      const count = counts[layerKey];
      for (const im of layer.meshes) {
        im.count = count;
        im.visible = count > 0;
        if (count > 0) {
          im.instanceMatrix.needsUpdate = true;
          if (im.instanceColor) im.instanceColor.needsUpdate = true;
        }
      }
    }
  }

  warmInitialArea(playerX, playerZ) {
    this._refreshBridges(playerX, playerZ);
    const size = WORLD_CONFIG.deepForest.chunkSize;
    this.lastChunkX = Math.round(playerX / size);
    this.lastChunkZ = Math.round(playerZ / size);
    this._populateActive(this.lastChunkX, this.lastChunkZ);
  }

  _checkZoneEntry(playerX, playerZ) {
    const factor = getDeepForestFactor(playerX, playerZ);
    const zone = getDeepForestZoneAt(playerX, playerZ, 8);
    if (!zone || factor < 0.10) {
      if (this.currentZoneId !== null && factor < 0.02) {
        this.currentZoneId = null;
      }
      return;
    }

    if (this.currentZoneId !== zone.id) {
      this.currentZoneId = zone.id;
      const isFirst = !this.visitedZones.has(zone.id);
      if (isFirst) this.visitedZones.add(zone.id);
      if (this.onEnter) {
        this.onEnter({
          type: isFirst ? 'first' : 'revisit',
          zone,
        });
      }
    }
  }

  update(playerX, playerZ, elapsedTime = 0, trackVisits = true) {
    if (this.disposed) return;
    this.windTime.value = elapsedTime;
    this._refreshBridges(playerX, playerZ);

    const size = WORLD_CONFIG.deepForest.chunkSize;
    const ix = Math.round(playerX / size);
    const iz = Math.round(playerZ / size);

    if (ix !== this.lastChunkX || iz !== this.lastChunkZ) {
      this.lastChunkX = ix;
      this.lastChunkZ = iz;
      this._populateActive(ix, iz);
    }

    if (trackVisits) {
      this._checkZoneEntry(playerX, playerZ);
    }
  }

  dispose() {
    this.disposed = true;
    for (const bGroup of this.bridges.values()) {
      bGroup.traverse((child) => {
        if (child.isMesh) {
          child.geometry?.dispose();
          child.material?.dispose();
        }
      });
      this.group.remove(bGroup);
    }
    this.bridges.clear();

    for (const layer of Object.values(this.layers)) {
      for (const m of layer.meshes) this.group.remove(m);
      this._disposeParts(layer.parts);
    }
    this.leafTex?.dispose();
    this.coniferTex?.dispose();
    this.chunkCache.clear();
    this.scene.remove(this.group);
  }
}
