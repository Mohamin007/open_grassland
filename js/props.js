import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { assetUrl, WORLD_CONFIG } from './config.js';
import {
  getDeepForestFactor,
  getHeight,
  getNormal,
  getOakInCell,
  isClearOfPonds as isTerrainClearOfPonds,
} from './terrain.js';

const _dummy = new THREE.Object3D();
const _tmpNormal = new THREE.Vector3();
const _tmpColor = new THREE.Color();

// ---------------------------------------------------------------------------
// Deterministic Seeded PRNG & Spatial Helpers
// ---------------------------------------------------------------------------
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

function isClearOfPonds(x, z, pondSites, margin = 4.5) {
  if (!isTerrainClearOfPonds(x, z, margin)) return false;
  if (!pondSites || pondSites.length === 0) return true;
  for (let i = 0; i < pondSites.length; i++) {
    const p = pondSites[i];
    const minDist = (p.radius || 12) + margin;
    const dx = x - p.x;
    const dz = z - p.z;
    if (dx * dx + dz * dz < minDist * minDist) {
      return false;
    }
  }
  return true;
}

// ---------------------------------------------------------------------------
// GLB Template Loader (Used for small_rocks.glb & oak_tree.glb)
// ---------------------------------------------------------------------------
export function loadGlbWithTimeout(loader, url, timeoutMs) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error(`Timeout loading ${url}`));
      }
    }, timeoutMs);

    loader.load(
      url,
      (gltf) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        resolve(gltf);
      },
      undefined,
      (err) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        reject(err);
      },
    );
  });
}

/**
 * Compatibility plugin for GLTF models exported with the legacy
 * KHR_materials_pbrSpecularGlossiness extension (e.g. oak_tree.glb).
 */
class GLTFMaterialsPbrSpecularGlossinessExtension {
  constructor(parser) {
    this.parser = parser;
    this.name = 'KHR_materials_pbrSpecularGlossiness';
  }

  getMaterialType(materialIndex) {
    const materialDef = this.parser.json.materials[materialIndex];
    if (!materialDef?.extensions?.[this.name]) return null;
    return THREE.MeshStandardMaterial;
  }

  extendMaterialParams(materialIndex, materialParams) {
    const parser = this.parser;
    const materialDef = parser.json.materials[materialIndex];
    if (!materialDef.extensions || !materialDef.extensions[this.name]) {
      return Promise.resolve();
    }

    const ext = materialDef.extensions[this.name];
    const pending = [];

    if (Array.isArray(ext.diffuseFactor)) {
      materialParams.color = new THREE.Color().fromArray(ext.diffuseFactor);
      if (ext.diffuseFactor[3] !== undefined && ext.diffuseFactor[3] < 1) {
        materialParams.opacity = ext.diffuseFactor[3];
      }
    }

    materialParams.metalness = 0.0;
    materialParams.roughness =
      ext.glossinessFactor !== undefined ? 1.0 - ext.glossinessFactor * 0.12 : 0.88;

    if (ext.diffuseTexture !== undefined) {
      pending.push(
        parser.assignTexture(materialParams, 'map', ext.diffuseTexture, THREE.SRGBColorSpace),
      );
    }

    return Promise.all(pending);
  }
}

let _sharedGltfLoader = null;
export function getConfiguredGltfLoader() {
  if (_sharedGltfLoader) return _sharedGltfLoader;

  const dracoLoader = new DRACOLoader();
  dracoLoader.setDecoderPath(
    'https://cdn.jsdelivr.net/npm/three@0.172.0/examples/jsm/libs/draco/gltf/',
  );

  const loader = new GLTFLoader();
  loader.setCrossOrigin('anonymous');
  loader.setDRACOLoader(dracoLoader);
  loader.register((parser) => new GLTFMaterialsPbrSpecularGlossinessExtension(parser));

  _sharedGltfLoader = loader;
  return loader;
}

/**
 * Extracts normalized sub-mesh { geometry, material } parts from a single loaded
 * GLTF scene so we can instance them directly without cloning templates.
 */
export function extractNormalizedParts(rootScene, targetHeight) {
  rootScene.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(rootScene);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  const scale = targetHeight / Math.max(size.y, 0.001);
  const offsetMatrix = new THREE.Matrix4().makeTranslation(
    -center.x * scale,
    -box.min.y * scale,
    -center.z * scale,
  );
  const scaleMatrix = new THREE.Matrix4().makeScale(scale, scale, scale);
  const rootNorm = new THREE.Matrix4().multiplyMatrices(offsetMatrix, scaleMatrix);

  const parts = [];
  const bakedMatrix = new THREE.Matrix4();

  rootScene.traverse((child) => {
    if (!child.isMesh || !child.geometry) return;
    const geom = child.geometry.clone();
    bakedMatrix.multiplyMatrices(rootNorm, child.matrixWorld);
    geom.applyMatrix4(bakedMatrix);
    if (!geom.attributes.normal) {
      geom.computeVertexNormals();
    }

    const srcMat = Array.isArray(child.material) ? child.material[0] : child.material;
    const mat = srcMat ? srcMat.clone() : new THREE.MeshStandardMaterial({ color: 0x889966 });

    if (mat.transparent || mat.alphaTest > 0) {
      mat.alphaTest = Math.max(mat.alphaTest || 0, 0.42);
      mat.transparent = false;
      mat.depthWrite = true;
      mat.side = THREE.DoubleSide;
    }
    if (
      'emissiveMap' in mat &&
      mat.emissive &&
      mat.emissive.r === 0 &&
      mat.emissive.g === 0 &&
      mat.emissive.b === 0
    ) {
      mat.emissiveMap = null;
    }
    if ('envMapIntensity' in mat) {
      mat.envMapIntensity = 0.45;
    }
    parts.push({ geometry: geom, material: mat });
  });

  return parts;
}

// ---------------------------------------------------------------------------
// Ultra-Lightweight Realistic Procedural Flora & Rock Geometries
// ---------------------------------------------------------------------------

/**
 * Helper to append a 2-segment arched, tapered botanical blade with vertex colors.
 */
function pushArchedBlade(
  positions,
  normals,
  colors,
  indices,
  { baseX, baseZ, yaw, width, height, lean, droop, rootCol, midCol, tipCol },
) {
  const startIdx = positions.length / 3;
  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);

  // Tangent right vector & outward radial vector
  const rx = cosY;
  const rz = -sinY;
  const fx = sinY;
  const fz = cosY;

  const w0 = width * 0.5;
  const w1 = width * 0.34;

  const y1 = height * 0.52;
  const r1 = lean * 0.42;

  const y2 = height * (1.0 - droop * 0.16);
  const r2 = lean;

  // Normal leans softly upward + outward
  const nx = fx * 0.35;
  const ny = 0.88;
  const nz = fz * 0.35;
  const nLen = Math.hypot(nx, ny, nz);
  const unx = nx / nLen;
  const uny = ny / nLen;
  const unz = nz / nLen;

  // 5 vertices: base-L, base-R, mid-L, mid-R, tip
  positions.push(
    baseX - rx * w0, 0, baseZ - rz * w0,
    baseX + rx * w0, 0, baseZ + rz * w0,
    baseX + fx * r1 - rx * w1, y1, baseZ + fz * r1 - rz * w1,
    baseX + fx * r1 + rx * w1, y1, baseZ + fz * r1 + rz * w1,
    baseX + fx * r2, y2, baseZ + fz * r2,
  );

  for (let i = 0; i < 5; i++) {
    normals.push(unx, uny, unz);
  }

  colors.push(
    rootCol.r, rootCol.g, rootCol.b,
    rootCol.r, rootCol.g, rootCol.b,
    midCol.r, midCol.g, midCol.b,
    midCol.r, midCol.g, midCol.b,
    tipCol.r, tipCol.g, tipCol.b,
  );

  indices.push(
    startIdx, startIdx + 1, startIdx + 2,
    startIdx + 1, startIdx + 3, startIdx + 2,
    startIdx + 2, startIdx + 3, startIdx + 4,
  );
}

function createWindFloraMaterial(cacheKey, windUniformRef, swayAmp = 0.12) {
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.86,
    metalness: 0.0,
    side: THREE.DoubleSide,
    envMapIntensity: 0.32,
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
        float swayMask = clamp(transformed.y * 1.45, 0.0, 1.0);
        swayMask *= swayMask;
        vec3 instOrigin = vec3(0.0);
        #ifdef USE_INSTANCING
          instOrigin = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
        #endif
        vec2 wOrigin = mod(instOrigin.xz, 628.31853);
        float phase = wOrigin.x * 0.22 + wOrigin.y * 0.17;
        float gust = sin(uTime * 1.9 + phase) + 0.45 * cos(uTime * 3.1 - phase * 1.3);
        transformed.x += gust * ${swayAmp.toFixed(3)} * swayMask;
        transformed.z += sin(uTime * 1.5 + phase * 0.8) * ${(swayAmp * 0.55).toFixed(3)} * swayMask;`,
      );
  };
  return mat;
}

function createProceduralRockParts() {
  const g1 = new THREE.DodecahedronGeometry(0.42, 1);
  const pos = g1.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const n = 0.82 + 0.28 * Math.sin(x * 5.1 + z * 3.7) * Math.cos(y * 4.3);
    pos.setXYZ(i, x * n * 1.15, Math.max(-0.18, y * n * 0.72), z * n);
  }
  g1.translate(0, 0.22, 0);
  g1.computeVertexNormals();

  const g2 = new THREE.DodecahedronGeometry(0.24, 0);
  g2.scale(1.1, 0.75, 0.9);
  g2.translate(0.32, 0.14, 0.18);
  g2.computeVertexNormals();

  const merged = mergeGeometries([g1, g2], false);
  g1.dispose();
  g2.dispose();

  const mat = new THREE.MeshStandardMaterial({
    color: 0x7d766b,
    roughness: 0.92,
    metalness: 0.02,
    envMapIntensity: 0.4,
  });
  return [{ geometry: merged, material: mat }];
}

/**
 * Lightweight, cohesive golden-hour wildflower/dandelion cluster (~48 triangles):
 * - Radiating rosette of arched olive leaves + twin slender curved stems
 * - Multi-faceted golden floret blooms
 */
function createProceduralDandelionParts(windUniformRef) {
  const positions = [];
  const normals = [];
  const colors = [];
  const indices = [];

  const rootCol = new THREE.Color(0x3f5324);
  const midCol = new THREE.Color(0x5d7434);
  const tipCol = new THREE.Color(0x7c9043);
  const stemTipCol = new THREE.Color(0x6f7f38);

  // 5 radiating basal rosette leaves
  for (let i = 0; i < 5; i++) {
    const yaw = (i / 5) * Math.PI * 2 + (i % 2) * 0.25;
    pushArchedBlade(positions, normals, colors, indices, {
      baseX: Math.sin(yaw) * 0.015,
      baseZ: Math.cos(yaw) * 0.015,
      yaw,
      width: 0.048,
      height: 0.11 + (i % 2) * 0.025,
      lean: 0.14 + (i % 3) * 0.02,
      droop: 0.42,
      rootCol,
      midCol,
      tipCol,
    });
  }

  // 2 slender flower stems
  const stems = [
    { bx: -0.02, bz: 0.01, yaw: 0.6, h: 0.34, lean: 0.055 },
    { bx: 0.025, bz: -0.018, yaw: 3.4, h: 0.26, lean: 0.045 },
  ];

  const bloomGeoms = [];
  for (const s of stems) {
    pushArchedBlade(positions, normals, colors, indices, {
      baseX: s.bx,
      baseZ: s.bz,
      yaw: s.yaw,
      width: 0.016,
      height: s.h,
      lean: s.lean,
      droop: 0.04,
      rootCol,
      midCol,
      tipCol: stemTipCol,
    });

    const headX = s.bx + Math.sin(s.yaw) * s.lean;
    const headZ = s.bz + Math.cos(s.yaw) * s.lean;
    const headY = s.h * 0.99;

    const head = new THREE.CylinderGeometry(0.052, 0.022, 0.036, 7, 1);
    const p = head.attributes.position;
    const hColors = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      const py = p.getY(i);
      if (py > 0) {
        // Warm golden petal tips
        hColors[i * 3] = 0.98;
        hColors[i * 3 + 1] = 0.80;
        hColors[i * 3 + 2] = 0.26;
      } else {
        // Deeper golden-amber center base
        hColors[i * 3] = 0.82;
        hColors[i * 3 + 1] = 0.56;
        hColors[i * 3 + 2] = 0.14;
      }
    }
    head.setAttribute('color', new THREE.BufferAttribute(hColors, 3));
    head.translate(headX, headY, headZ);
    bloomGeoms.push(head);
  }

  const greenGeom = new THREE.BufferGeometry();
  greenGeom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  greenGeom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  greenGeom.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  greenGeom.setIndex(indices);

  const bloomGeom = mergeGeometries(bloomGeoms, false);
  bloomGeoms.forEach((g) => g.dispose());

  const greenMat = createWindFloraMaterial('flora_dand_stem_v1', windUniformRef, 0.075);
  const bloomMat = createWindFloraMaterial('flora_dand_bloom_v1', windUniformRef, 0.075);
  bloomMat.roughness = 0.72;

  return [
    { geometry: greenGeom, material: greenMat },
    { geometry: bloomGeom, material: bloomMat },
  ];
}

/**
 * Lightweight, realistic meadow tuft / wild bush clump (~45 triangles total):
 * - Fanning ring of curved olive-green to golden-straw blades
 * - Subtle tall meadow seed stalks matching golden-hour grassland tones
 */
function createProceduralWeedParts(windUniformRef) {
  const positions = [];
  const normals = [];
  const colors = [];
  const indices = [];

  const rootCol = new THREE.Color(0x3b4d22);
  const midCol = new THREE.Color(0x637635);
  const tipGreen = new THREE.Color(0x889242);
  const tipGolden = new THREE.Color(0xbca04e);

  // 8 outer + mid-ring arching foliage blades
  for (let i = 0; i < 8; i++) {
    const yaw = (i / 8) * Math.PI * 2 + (i % 3) * 0.22;
    const rad = 0.03 + (i % 2) * 0.055;
    const isOuter = i % 2 === 0;
    pushArchedBlade(positions, normals, colors, indices, {
      baseX: Math.sin(yaw) * rad,
      baseZ: Math.cos(yaw) * rad,
      yaw,
      width: isOuter ? 0.055 : 0.044,
      height: isOuter ? 0.34 + (i % 3) * 0.05 : 0.44 + (i % 2) * 0.06,
      lean: isOuter ? 0.20 : 0.12,
      droop: isOuter ? 0.36 : 0.22,
      rootCol,
      midCol,
      tipCol: i % 3 === 0 ? tipGolden : tipGreen,
    });
  }

  // 3 taller golden wild-rye / meadow stalks
  const stalks = [
    { yaw: 0.4, h: 0.62, lean: 0.11 },
    { yaw: 2.5, h: 0.56, lean: 0.09 },
    { yaw: 4.7, h: 0.65, lean: 0.13 },
  ];
  const seedHeads = [];
  for (const st of stalks) {
    pushArchedBlade(positions, normals, colors, indices, {
      baseX: Math.sin(st.yaw) * 0.025,
      baseZ: Math.cos(st.yaw) * 0.025,
      yaw: st.yaw,
      width: 0.022,
      height: st.h,
      lean: st.lean,
      droop: 0.12,
      rootCol,
      midCol,
      tipCol: tipGolden,
    });

    const sx = Math.sin(st.yaw) * (0.025 + st.lean * 0.96);
    const sz = Math.cos(st.yaw) * (0.025 + st.lean * 0.96);
    const seed = new THREE.ConeGeometry(0.022, 0.11, 4, 1);
    const sp = seed.attributes.position;
    const sc = new Float32Array(sp.count * 3);
    for (let k = 0; k < sp.count; k++) {
      sc[k * 3] = 0.85;
      sc[k * 3 + 1] = 0.72;
      sc[k * 3 + 2] = 0.36;
    }
    seed.deleteAttribute('uv');
    seed.setAttribute('color', new THREE.BufferAttribute(sc, 3));
    seed.rotateX(0.18);
    seed.rotateY(st.yaw);
    seed.translate(sx, st.h * 0.97, sz);
    seedHeads.push(seed);
  }

  const tuftGeom = new THREE.BufferGeometry();
  tuftGeom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  tuftGeom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  tuftGeom.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  tuftGeom.setIndex(indices);

  const mergedSeeds = mergeGeometries(seedHeads, false);
  seedHeads.forEach((g) => g.dispose());

  const combined = mergedSeeds ? mergeGeometries([tuftGeom, mergedSeeds], false) : tuftGeom;
  if (mergedSeeds) {
    tuftGeom.dispose();
    mergedSeeds.dispose();
  }

  const mat = createWindFloraMaterial('flora_meadow_tuft_v1', windUniformRef, 0.105);
  return [{ geometry: combined, material: mat }];
}

function createProceduralOakParts() {
  const barkGeoms = [];

  const trunk = new THREE.CylinderGeometry(0.68, 1.25, 5.4, 8);
  trunk.translate(0, 2.7, 0);
  barkGeoms.push(trunk);

  const rootAngles = [0.2, 1.8, 3.4, 5.0];
  for (const a of rootAngles) {
    const root = new THREE.CylinderGeometry(0.22, 0.52, 2.1, 5);
    root.rotateZ(0.75);
    root.rotateY(a);
    root.translate(Math.cos(a) * 0.75, 0.65, -Math.sin(a) * 0.75);
    barkGeoms.push(root);
  }

  const branchSpecs = [
    { rx: 0.45, rz: 0.72, ry: 0.3, len: 4.4, y: 4.9 },
    { rx: -0.52, rz: -0.68, ry: 1.9, len: 4.2, y: 5.1 },
    { rx: 0.58, rz: -0.54, ry: 3.5, len: 4.0, y: 4.8 },
    { rx: -0.42, rz: 0.62, ry: 5.1, len: 4.3, y: 5.2 },
  ];
  for (const b of branchSpecs) {
    const limb = new THREE.CylinderGeometry(0.20, 0.42, b.len, 6);
    limb.translate(0, b.len * 0.5, 0);
    limb.rotateX(b.rx);
    limb.rotateZ(b.rz);
    limb.rotateY(b.ry);
    limb.translate(0, b.y, 0);
    barkGeoms.push(limb);
  }

  const barkGeom = mergeGeometries(barkGeoms, false);
  barkGeoms.forEach((g) => g.dispose());
  barkGeom.computeVertexNormals();

  const barkMat = new THREE.MeshStandardMaterial({
    color: 0x5c4734,
    roughness: 0.95,
    metalness: 0.0,
    envMapIntensity: 0.35,
  });

  const canopyClusters = [
    [0, 9.6, 0, 4.4, 3.0, 4.4],
    [-2.8, 8.2, 1.5, 3.2, 2.4, 3.1],
    [2.9, 8.4, -1.3, 3.4, 2.5, 3.2],
    [1.4, 8.0, 2.7, 3.0, 2.2, 3.0],
    [-1.8, 8.5, -2.6, 3.1, 2.3, 3.1],
    [0.2, 11.4, 0.2, 2.9, 2.1, 2.9],
  ];
  const canopyGeoms = [];
  for (let c = 0; c < canopyClusters.length; c++) {
    const [cx, cy, cz, sx, sy, sz] = canopyClusters[c];
    const puff = new THREE.IcosahedronGeometry(1.0, 1);
    const p = puff.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const vx = p.getX(i);
      const vy = p.getY(i);
      const vz = p.getZ(i);
      const wobble = 0.88 + 0.22 * Math.sin(vx * 3.1 + c) * Math.cos(vz * 2.9 - vy);
      p.setXYZ(i, vx * sx * wobble, vy * sy * wobble, vz * sz * wobble);
    }
    puff.translate(cx, cy, cz);
    puff.computeVertexNormals();
    canopyGeoms.push(puff);
  }

  const canopyGeom = mergeGeometries(canopyGeoms, false);
  canopyGeoms.forEach((g) => g.dispose());

  // Scale procedural fallback oak (~13m -> ~19m) to match giant oak landmark height
  barkGeom.scale(1.42, 1.42, 1.42);
  canopyGeom.scale(1.42, 1.42, 1.42);

  const canopyMat = new THREE.MeshStandardMaterial({
    color: 0x627c3a,
    roughness: 0.86,
    metalness: 0.0,
    envMapIntensity: 0.45,
  });

  return [
    { geometry: barkGeom, material: barkMat },
    { geometry: canopyGeom, material: canopyMat },
  ];
}

// ---------------------------------------------------------------------------
// Instanced Scattered Props Streamed by Chunk
// ---------------------------------------------------------------------------
export class PropStreamManager {
  constructor(scene, pondSites = []) {
    this.scene = scene;
    this.pondSites = pondSites;
    this.group = new THREE.Group();
    this.group.name = 'InstancedProps';
    this.scene.add(this.group);

    this.chunkCache = new Map();
    this.activeRocks = [];
    this.lastCenterChunkX = NaN;
    this.lastCenterChunkZ = NaN;
    this.disposed = false;
    this.windTime = { value: 0 };

    this.layers = {
      rocks: {
        maxCount: WORLD_CONFIG.props.maxRocks,
        parts: createProceduralRockParts(),
        meshes: [],
      },
      dandelions: {
        maxCount: WORLD_CONFIG.props.maxDandelions,
        parts: createProceduralDandelionParts(this.windTime),
        meshes: [],
      },
      weeds: {
        maxCount: WORLD_CONFIG.props.maxWeeds,
        parts: createProceduralWeedParts(this.windTime),
        meshes: [],
      },
    };

    this._rebuildLayerMeshes('rocks');
    this._rebuildLayerMeshes('dandelions');
    this._rebuildLayerMeshes('weeds');

    // Only load lightweight small_rocks.glb; wildflowers & meadow tufts are
    // ultra-optimized procedural meshes so frame rates stay smooth.
    this._loadLightweightRocks();
  }

  _disposeParts(parts) {
    for (const p of parts) {
      p.geometry.dispose();
      p.material.dispose();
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
      const im = new THREE.InstancedMesh(part.geometry, part.material, layer.maxCount);
      im.count = 0;
      im.frustumCulled = false;
      im.castShadow = false;
      im.receiveShadow = false;
      im.name = `Prop_${layerKey}_${i}`;
      _tmpColor.setRGB(1, 1, 1);
      im.setColorAt(0, _tmpColor);
      this.group.add(im);
      layer.meshes.push(im);
    }
  }

  async _loadLightweightRocks() {
    const loader = getConfiguredGltfLoader();
    try {
      const gltf = await loadGlbWithTimeout(
        loader,
        assetUrl('small_rocks.glb'),
        WORLD_CONFIG.props.loadTimeoutMs,
      );
      if (this.disposed || !gltf?.scene) return;
      const parts = extractNormalizedParts(gltf.scene, 0.55);
      if (parts.length === 0) return;

      const oldParts = this.layers.rocks.parts;
      this.layers.rocks.parts = parts;
      this._rebuildLayerMeshes('rocks');
      this._disposeParts(oldParts);

      this._populateActiveInstances(this.lastCenterChunkX, this.lastCenterChunkZ);
    } catch (err) {
      console.warn('Using fallback for small_rocks.glb:', err?.message || err);
    }
  }

  _getChunkData(ix, iz) {
    const key = `${ix}:${iz}`;
    const cached = this.chunkCache.get(key);
    if (cached) return cached;

    const size = WORLD_CONFIG.props.chunkSize;
    const baseX = ix * size;
    const baseZ = iz * size;

    const rocks = [];
    const dandelions = [];
    const weeds = [];

    const tryPlace = (rng, list, minScale, maxScale, sinkFactor, colorJitter, skipForest = false) => {
      const wx = baseX + (rng() - 0.5) * size;
      const wz = baseZ + (rng() - 0.5) * size;
      if (skipForest && rng() < getDeepForestFactor(wx, wz) * 1.15) return;
      if (!isClearOfPonds(wx, wz, this.pondSites, 4.5)) return;

      const wy = getHeight(wx, wz);
      getNormal(wx, wz, _tmpNormal);
      if (_tmpNormal.y < 0.70) return;

      const scale = minScale + rng() * (maxScale - minScale);
      const yaw = rng() * Math.PI * 2;
      const tiltX = (rng() - 0.5) * 0.14;
      const tiltZ = (rng() - 0.5) * 0.14;
      const tint = 1.0 - colorJitter + rng() * colorJitter * 2.0;

      list.push({
        x: wx,
        y: wy - scale * sinkFactor,
        z: wz,
        scale,
        yaw,
        tiltX,
        tiltZ,
        tint,
      });
    };

    const rockRng = createRng(hashCoords(ix, iz, 101));
    for (let i = 0; i < WORLD_CONFIG.props.rocksPerChunk; i++) {
      tryPlace(rockRng, rocks, 0.75, 1.55, 0.12, 0.12);
    }

    const dandRng = createRng(hashCoords(ix, iz, 202));
    for (let i = 0; i < WORLD_CONFIG.props.dandelionsPerChunk; i++) {
      tryPlace(dandRng, dandelions, 0.85, 1.35, 0.02, 0.12, true);
    }

    const weedRng = createRng(hashCoords(ix, iz, 303));
    for (let i = 0; i < WORLD_CONFIG.props.weedsPerChunk; i++) {
      tryPlace(weedRng, weeds, 0.82, 1.45, 0.03, 0.14, true);
    }

    const data = { rocks, dandelions, weeds };
    this.chunkCache.set(key, data);

    if (this.chunkCache.size > 140) {
      const oldestKey = this.chunkCache.keys().next().value;
      this.chunkCache.delete(oldestKey);
    }
    return data;
  }

  _populateActiveInstances(centerIx, centerIz) {
    if (Number.isNaN(centerIx) || Number.isNaN(centerIz)) return;

    const size = WORLD_CONFIG.props.chunkSize;
    const radiusChunks = Math.ceil(WORLD_CONFIG.props.viewRadius / size);
    const maxDistSq = (WORLD_CONFIG.props.viewRadius + size * 0.5) ** 2;

    const centerX = centerIx * size;
    const centerZ = centerIz * size;

    const counts = { rocks: 0, dandelions: 0, weeds: 0 };
    const rocksOut = [];

    for (let dz = -radiusChunks; dz <= radiusChunks; dz++) {
      for (let dx = -radiusChunks; dx <= radiusChunks; dx++) {
        const ix = centerIx + dx;
        const iz = centerIz + dz;
        const cx = ix * size;
        const cz = iz * size;
        if ((cx - centerX) ** 2 + (cz - centerZ) ** 2 > maxDistSq) continue;

        const chunk = this._getChunkData(ix, iz);

        for (const layerKey of ['rocks', 'dandelions', 'weeds']) {
          const items = chunk[layerKey];
          const layer = this.layers[layerKey];
          for (let i = 0; i < items.length; i++) {
            const idx = counts[layerKey];
            if (idx >= layer.maxCount) break;
            const item = items[i];
            if (layerKey === 'rocks') rocksOut.push(item);

            _dummy.position.set(item.x, item.y, item.z);
            _dummy.rotation.set(item.tiltX, item.yaw, item.tiltZ, 'YXZ');
            _dummy.scale.setScalar(item.scale);
            _dummy.updateMatrix();
            _tmpColor.setRGB(item.tint, item.tint, item.tint);

            for (const im of layer.meshes) {
              im.setMatrixAt(idx, _dummy.matrix);
              im.setColorAt(idx, _tmpColor);
            }
            counts[layerKey]++;
          }
        }
      }
    }
    this.activeRocks = rocksOut;

    for (const layerKey of ['rocks', 'dandelions', 'weeds']) {
      const layer = this.layers[layerKey];
      const count = counts[layerKey];
      for (const im of layer.meshes) {
        im.count = count;
        im.instanceMatrix.needsUpdate = true;
        if (im.instanceColor) im.instanceColor.needsUpdate = true;
      }
    }
  }

  update(playerX, playerZ, elapsedTime = 0) {
    this.windTime.value = elapsedTime;

    const size = WORLD_CONFIG.props.chunkSize;
    const ix = Math.round(playerX / size);
    const iz = Math.round(playerZ / size);
    if (ix === this.lastCenterChunkX && iz === this.lastCenterChunkZ) return;

    this.lastCenterChunkX = ix;
    this.lastCenterChunkZ = iz;
    this._populateActiveInstances(ix, iz);
  }

  dispose() {
    this.disposed = true;
    for (const layer of Object.values(this.layers)) {
      for (const m of layer.meshes) this.group.remove(m);
      this._disposeParts(layer.parts);
    }
    this.chunkCache.clear();
    this.activeRocks.length = 0;
    this.scene.remove(this.group);
  }
}

// ---------------------------------------------------------------------------
// Ultra-Rare Old Oak Landmarks with Unique-ID Visit Tracking
// ---------------------------------------------------------------------------
export class OldOakManager {
  constructor(scene, options = {}) {
    this.scene = scene;
    this.pondSites = options.pondSites || [];
    this.onVisit = options.onVisit || null;

    this.group = new THREE.Group();
    this.group.name = 'OldOakLandmarks';
    this.scene.add(this.group);

    this.parts = createProceduralOakParts();
    this.meshes = [];
    this.cellCache = new Map();
    this.activeOaks = [];

    this.visitedIds = new Set();
    this.discoveryCount = 0;
    this.currentlyInsideId = null;

    this.lastCellX = NaN;
    this.lastCellZ = NaN;
    this.lastAnchorX = NaN;
    this.lastAnchorZ = NaN;
    this.disposed = false;

    this._rebuildMeshes();
    this._loadOakTemplate();
  }

  _disposeParts(parts) {
    for (const p of parts) {
      p.geometry.dispose();
      p.material.dispose();
    }
  }

  _rebuildMeshes() {
    for (const m of this.meshes) this.group.remove(m);
    this.meshes.length = 0;

    for (let i = 0; i < this.parts.length; i++) {
      const part = this.parts[i];
      const im = new THREE.InstancedMesh(part.geometry, part.material, WORLD_CONFIG.oaks.maxActive);
      im.count = 0;
      im.frustumCulled = false;
      im.receiveShadow = true;
      im.name = `OldOak_${i}`;
      this.group.add(im);
      this.meshes.push(im);
    }
  }

  async _loadOakTemplate() {
    const loader = getConfiguredGltfLoader();

    try {
      const gltf = await loadGlbWithTimeout(
        loader,
        assetUrl('oak_tree.glb'),
        WORLD_CONFIG.props.loadTimeoutMs,
      );
      if (this.disposed || !gltf?.scene) return;
      const parts = extractNormalizedParts(gltf.scene, WORLD_CONFIG.oaks.targetHeight);
      if (parts.length === 0) return;

      const oldParts = this.parts;
      this.parts = parts;
      this._rebuildMeshes();
      this._disposeParts(oldParts);
      this._populateActiveOaks(this.lastCellX, this.lastCellZ);
    } catch (err) {
      console.warn('Could not load oak_tree.glb:', err?.message || err);
    }
  }

  _getOakForCell(cx, cz) {
    const key = `oak:${cx}:${cz}`;
    if (this.cellCache.has(key)) return this.cellCache.get(key);

    const site = getOakInCell(cx, cz);
    if (!site) {
      this.cellCache.set(key, null);
      return null;
    }

    if (!isClearOfPonds(site.x, site.z, this.pondSites, 12.0)) {
      this.cellCache.set(key, null);
      return null;
    }

    const wy = getHeight(site.x, site.z);
    const oak = {
      id: site.id,
      x: site.x,
      y: wy - 0.78 * site.scale,
      z: site.z,
      scale: site.scale,
      yaw: site.yaw,
    };
    this.cellCache.set(key, oak);
    if (this.cellCache.size > 240) {
      const oldestKey = this.cellCache.keys().next().value;
      this.cellCache.delete(oldestKey);
    }
    return oak;
  }

  _populateActiveOaks(centerCx, centerCz, playerX = centerCx * WORLD_CONFIG.oaks.cellSize, playerZ = centerCz * WORLD_CONFIG.oaks.cellSize) {
    if (Number.isNaN(centerCx) || Number.isNaN(centerCz)) return;

    const cellSize = WORLD_CONFIG.oaks.cellSize;
    const rangeCells = Math.ceil(WORLD_CONFIG.oaks.viewRadius / cellSize);
    const active = [];

    for (let dz = -rangeCells; dz <= rangeCells; dz++) {
      for (let dx = -rangeCells; dx <= rangeCells; dx++) {
        const oak = this._getOakForCell(centerCx + dx, centerCz + dz);
        if (oak) active.push(oak);
      }
    }

    active.sort(
      (a, b) =>
        (a.x - playerX) ** 2 + (a.z - playerZ) ** 2 -
        ((b.x - playerX) ** 2 + (b.z - playerZ) ** 2),
    );
    if (active.length > WORLD_CONFIG.oaks.maxActive) {
      active.length = WORLD_CONFIG.oaks.maxActive;
    }

    this.activeOaks = active;

    for (let i = 0; i < active.length; i++) {
      const oak = active[i];
      _dummy.position.set(oak.x, oak.y, oak.z);
      _dummy.rotation.set(0, oak.yaw, 0);
      _dummy.scale.setScalar(oak.scale);
      _dummy.updateMatrix();
      for (const im of this.meshes) {
        im.setMatrixAt(i, _dummy.matrix);
      }
    }

    for (const im of this.meshes) {
      im.count = active.length;
      im.instanceMatrix.needsUpdate = true;
    }
  }

  update(playerX, playerZ) {
    const cellSize = WORLD_CONFIG.oaks.cellSize;
    const cx = Math.round(playerX / cellSize);
    const cz = Math.round(playerZ / cellSize);

    if (
      cx !== this.lastCellX ||
      cz !== this.lastCellZ ||
      Number.isNaN(this.lastAnchorX) ||
      Math.hypot(playerX - this.lastAnchorX, playerZ - this.lastAnchorZ) >= 220
    ) {
      this.lastCellX = cx;
      this.lastCellZ = cz;
      this.lastAnchorX = playerX;
      this.lastAnchorZ = playerZ;
      this._populateActiveOaks(cx, cz, playerX, playerZ);
    }

    const visitR2 = WORLD_CONFIG.oaks.visitRadius ** 2;
    const exitR2 = WORLD_CONFIG.oaks.exitRadius ** 2;

    if (this.currentlyInsideId !== null) {
      let currentOak = null;
      for (let i = 0; i < this.activeOaks.length; i++) {
        if (this.activeOaks[i].id === this.currentlyInsideId) {
          currentOak = this.activeOaks[i];
          break;
        }
      }
      if (!currentOak) {
        this.currentlyInsideId = null;
      } else {
        const d2 = (playerX - currentOak.x) ** 2 + (playerZ - currentOak.z) ** 2;
        if (d2 > exitR2) {
          this.currentlyInsideId = null;
        }
      }
    }

    if (this.currentlyInsideId === null) {
      for (let i = 0; i < this.activeOaks.length; i++) {
        const oak = this.activeOaks[i];
        const d2 = (playerX - oak.x) ** 2 + (playerZ - oak.z) ** 2;
        if (d2 <= visitR2) {
          this.currentlyInsideId = oak.id;
          if (!this.visitedIds.has(oak.id)) {
            this.visitedIds.add(oak.id);
            this.discoveryCount += 1;
            if (this.onVisit) {
              this.onVisit({
                type: 'first',
                id: oak.id,
                count: this.discoveryCount,
              });
            }
          } else if (this.onVisit) {
            this.onVisit({
              type: 'revisit',
              id: oak.id,
              count: this.discoveryCount,
            });
          }
          break;
        }
      }
    }
  }

  dispose() {
    this.disposed = true;
    for (const m of this.meshes) this.group.remove(m);
    this._disposeParts(this.parts);
    this.cellCache.clear();
    this.activeOaks.length = 0;
    this.scene.remove(this.group);
  }
}
