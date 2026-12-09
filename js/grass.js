import * as THREE from 'three';
import { WORLD_CONFIG } from './config.js';
import { getDeepForestFactor, getHeight, isClearOfPonds, noise2D } from './terrain.js';

const _dummy = new THREE.Object3D();
const _tmpNormal = new THREE.Vector3();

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

/**
 * Builds an organic 9-blade grass clump BufferGeometry (5 triangles per blade = 45 tris/clump).
 * Each blade is thin, tapered across 3 curved vertical segments, and carries a root-to-tip
 * normalized height attribute (`aBladeT` in [0, 1]) + earthy-to-golden vertex colors.
 */
function createGrassClumpGeometry() {
  const bladeCount = WORLD_CONFIG.grass.bladesPerClump;
  const positions = [];
  const normals = [];
  const colors = [];
  const bladeTs = [];
  const indices = [];

  const rootCol = new THREE.Color(0x1f2a10);
  const lowCol = new THREE.Color(0x3a4d1e);
  const midCol = new THREE.Color(0x5e7632);
  const tipLush = new THREE.Color(0x8fa145);
  const tipGold = new THREE.Color(0xc2b04e);

  const rng = createRng(48271);

  for (let i = 0; i < bladeCount; i++) {
    const startIdx = positions.length / 3;

    // Distribute blades organically across a 0.48 m tuft footprint
    const angle = (i / bladeCount) * Math.PI * 2 + (rng() - 0.5) * 0.65;
    const dist = i === 0 ? 0.02 : 0.05 + rng() * 0.19;
    const bx = Math.cos(angle) * dist;
    const bz = Math.sin(angle) * dist;

    const yaw = angle + (rng() - 0.5) * 1.1;
    const h = 0.28 + rng() * 0.30;
    const w = 0.026 + rng() * 0.013;
    const lean = 0.11 + rng() * 0.19;
    const isGoldTip = rng() > 0.56;

    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const rx = cosY;
    const rz = -sinY;
    const fx = sinY;
    const fz = cosY;

    // 4 vertical levels (t = 0.0, 0.34, 0.68, 1.0) with graceful quadratic curve
    const levels = [
      { t: 0.0, wMul: 1.0, col: rootCol },
      { t: 0.34, wMul: 0.74, col: lowCol },
      { t: 0.68, wMul: 0.38, col: midCol },
    ];

    for (let l = 0; l < levels.length; l++) {
      const lv = levels[l];
      const t = lv.t;
      const halfW = w * 0.5 * lv.wMul;
      const curveR = lean * t * t;
      const py = h * t - curveR * 0.16;
      const px = bx + fx * curveR;
      const pz = bz + fz * curveR;

      // Soft upward-tilted normal for smooth, non-faceted lighting
      const nx = fx * (0.18 + t * 0.28);
      const ny = 0.94 - t * 0.12;
      const nz = fz * (0.18 + t * 0.28);
      const nLen = Math.hypot(nx, ny, nz);

      positions.push(
        px - rx * halfW, py, pz - rz * halfW,
        px + rx * halfW, py, pz + rz * halfW,
      );
      normals.push(
        nx / nLen, ny / nLen, nz / nLen,
        nx / nLen, ny / nLen, nz / nLen,
      );
      colors.push(
        lv.col.r, lv.col.g, lv.col.b,
        lv.col.r, lv.col.g, lv.col.b,
      );
      bladeTs.push(t, t);
    }

    // Pointed curved tip vertex (t = 1.0)
    const tipR = lean;
    const tipY = h - tipR * 0.20;
    const tipX = bx + fx * tipR;
    const tipZ = bz + fz * tipR;
    const tnx = fx * 0.45;
    const tny = 0.82;
    const tnz = fz * 0.45;
    const tnLen = Math.hypot(tnx, tny, tnz);
    const tipCol = isGoldTip ? tipGold : tipLush;

    positions.push(tipX, tipY, tipZ);
    normals.push(tnx / tnLen, tny / tnLen, tnz / tnLen);
    colors.push(tipCol.r, tipCol.g, tipCol.b);
    bladeTs.push(1.0);

    // 2 quads + 1 tip triangle (5 triangles per blade)
    indices.push(
      startIdx + 0, startIdx + 1, startIdx + 2,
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
  geom.setAttribute('aBladeT', new THREE.Float32BufferAttribute(bladeTs, 1));
  geom.setIndex(indices);
  return geom;
}

function createGrassMaterial(sunDir) {
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.84,
    metalness: 0.0,
    side: THREE.DoubleSide,
    envMapIntensity: 0.25,
  });

  const uniforms = {
    uTime: { value: 0 },
    uPlayerXZ: { value: new THREE.Vector2(0, 0) },
    uSunDir: { value: sunDir.clone().normalize() },
    uFadeStart: { value: WORLD_CONFIG.grass.fadeStart },
    uFadeEnd: { value: WORLD_CONFIG.grass.fadeEnd },
    uNightMix: { value: 0 },
  };
  mat.userData.grassUniforms = uniforms;
  mat.customProgramCacheKey = () => 'golden_grass_field_v4';

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uniforms.uTime;
    shader.uniforms.uPlayerXZ = uniforms.uPlayerXZ;
    shader.uniforms.uSunDir = uniforms.uSunDir;
    shader.uniforms.uFadeStart = uniforms.uFadeStart;
    shader.uniforms.uFadeEnd = uniforms.uFadeEnd;
    shader.uniforms.uNightMix = uniforms.uNightMix;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute float aBladeT;
        uniform float uTime;
        uniform vec2 uPlayerXZ;
        uniform vec3 uSunDir;
        uniform float uFadeStart;
        uniform float uFadeEnd;
        varying float vBladeT;
        varying float vBacklight;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vBladeT = aBladeT;

        vec3 instOrigin = vec3(0.0);
        #ifdef USE_INSTANCING
          instOrigin = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
        #endif

        // Coordinate-wrap-safe tuft jitter & wind phases (stays sharp even at 50,000+ m from origin)
        vec2 hj = fract(instOrigin.xz * 0.1031);
        hj += dot(hj, hj.yx + 33.33);
        float tuftJitter = (fract((hj.x + hj.y) * hj.x) - 0.5) * 6.5;
        float distFromPlayer = length(instOrigin.xz - uPlayerXZ) + tuftJitter;
        float distScale = 1.0 - smoothstep(uFadeStart, uFadeEnd, distFromPlayer);

        transformed.y *= distScale;
        transformed.xz *= mix(0.60, 1.0, distScale);

        // Multi-frequency rolling meadow wind waves anchored cleanly at the ground root
        vec2 windXZ = mod(instOrigin.xz, 628.31853);
        float bend = aBladeT * aBladeT;
        float wave1 = sin(windXZ.x * 0.14 + windXZ.y * 0.08 + uTime * 2.05);
        float wave2 = cos(windXZ.x * 0.07 - windXZ.y * 0.18 + uTime * 1.40);
        float flutter = sin(windXZ.x * 1.15 + windXZ.y * 1.05 + uTime * 4.2) * 0.22;
        float windStr = (wave1 * 0.62 + wave2 * 0.38 + flutter) * 0.16 * bend * distScale;

        transformed.x += windStr;
        transformed.z += windStr * 0.58;
        transformed.y -= abs(windStr) * 0.22;

        vec3 toView = normalize(cameraPosition - instOrigin);
        vBacklight = pow(max(dot(toView, -uSunDir), 0.0), 3.0) * smoothstep(0.25, 1.0, aBladeT);`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uNightMix;
        varying float vBladeT;
        varying float vBacklight;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        // Deep earthy root occlusion blending seamlessly into terrain contact darkening
        float rootAO = mix(0.46, 1.06, smoothstep(0.0, 0.58, vBladeT));
        diffuseColor.rgb *= rootAO;
        // Shift blade tint gently from sunlit golden tips to cool silver-moonlit tips in Night Mode
        vec3 dayTip = vec3(0.25, 0.18, 0.04) * (vBacklight * 0.72 + smoothstep(0.55, 1.0, vBladeT) * 0.08);
        vec3 nightTip = vec3(0.05, 0.09, 0.16) * smoothstep(0.35, 1.0, vBladeT);
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.62, 0.80, 1.02), uNightMix * 0.52);
        diffuseColor.rgb += mix(dayTip, nightTip, uNightMix);`,
      );
  };

  return mat;
}

/**
 * Streams dense, curved, multi-blade meadow tufts in frustum-culled 12 m tiles
 * with pure random jitter, noise-based meadow clumping, and seamless radial fade.
 */
export class GrassManager {
  constructor(scene, sunDir) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.name = 'GrassField';
    this.scene.add(this.group);

    this.geometry = createGrassClumpGeometry();
    this.material = createGrassMaterial(sunDir);

    this.tileCache = new Map();
    this.activeTiles = new Map();
    this.meshPool = [];
    this.frameCounter = 0;

    this.desiredKeys = [];
    this.desiredCoords = new Map();
    this.lastGridX = NaN;
    this.lastGridZ = NaN;
    this._allReady = false;
    this.disposed = false;
  }

  _buildTileData(ix, iz) {
    const tileSize = WORLD_CONFIG.grass.tileSize;
    const baseX = ix * tileSize;
    const baseZ = iz * tileSize;

    const rng = createRng(hashCoords(ix, iz, 919));
    const maxClumps = WORLD_CONFIG.grass.clumpsPerTile;
    const matrices = new Float32Array(maxClumps * 16);
    const colors = new Float32Array(maxClumps * 3);

    let count = 0;
    let minY = Infinity;
    let maxY = -Infinity;

    // Pure continuous random placement + FBM density clumping (no grid rows)
    for (let i = 0; i < maxClumps; i++) {
      const wx = baseX + (rng() - 0.5) * tileSize;
      const wz = baseZ + (rng() - 0.5) * tileSize;

      const forestFactor = getDeepForestFactor(wx, wz);
      if (forestFactor > 0.05 && rng() < forestFactor * 1.18) continue;

      // Natural meadow patchiness: lush dense meadows with occasional subtle gaps
      const patch = noise2D(wx * 0.085 + 7.3, wz * 0.085 - 4.1) * 0.5 + 0.5;
      if (rng() > 0.44 + patch * 0.72) continue;

      if (!isClearOfPonds(wx, wz, 1.2)) continue;

      const wy = getHeight(wx, wz);
      // Fast 2-tap slope check (cuts getHeight samples by 40% vs full 4-tap getNormal)
      const dhdx = (getHeight(wx + 0.6, wz) - wy) * (1.0 / 0.6);
      const dhdz = (getHeight(wx, wz + 0.6) - wy) * (1.0 / 0.6);
      const ny = 1.0 / Math.hypot(dhdx, 1.0, dhdz);
      if (ny < 0.72) continue;

      if (wy < minY) minY = wy;
      if (wy > maxY) maxY = wy;

      const macro = noise2D(wx * 0.018, wz * 0.018) * 0.5 + 0.5;
      const micro = 0.86 + rng() * 0.26;
      const dryMix = Math.max(0, Math.min(1, macro * 1.15 - 0.1));

      const r = (0.76 + dryMix * 0.36) * micro;
      const g = (0.94 + dryMix * 0.05) * micro;
      const b = (0.60 + dryMix * 0.06) * micro;

      const scaleXZ = 0.90 + rng() * 0.56;
      const scaleY = (0.76 + rng() * 0.60) * (0.85 + patch * 0.3);
      const yaw = rng() * Math.PI * 2;
      const tiltX = (rng() - 0.5) * 0.20;
      const tiltZ = (rng() - 0.5) * 0.20;

      _dummy.position.set(wx, wy - 0.045, wz);
      _dummy.rotation.set(tiltX, yaw, tiltZ, 'YXZ');
      _dummy.scale.set(scaleXZ, scaleY, scaleXZ);
      _dummy.updateMatrix();
      _dummy.matrix.toArray(matrices, count * 16);

      colors[count * 3] = r;
      colors[count * 3 + 1] = g;
      colors[count * 3 + 2] = b;
      count++;
    }

    if (count === 0) {
      minY = 0;
      maxY = 0;
    }

    const half = tileSize * 0.5;
    const midY = (minY + maxY) * 0.5;
    const radius = Math.hypot(half, Math.max(3.0, (maxY - minY) * 0.5)) + 3.0;

    return {
      count,
      matrices: matrices.subarray(0, count * 16),
      colors: colors.subarray(0, count * 3),
      centerX: baseX,
      centerY: midY,
      centerZ: baseZ,
      radius,
      lastUsed: this.frameCounter,
    };
  }

  _getOrCreateTileData(key, ix, iz) {
    let data = this.tileCache.get(key);
    if (data) {
      data.lastUsed = this.frameCounter;
      return data;
    }
    data = this._buildTileData(ix, iz);
    this.tileCache.set(key, data);
    return data;
  }

  _acquireTileMesh(data) {
    const maxClumps = WORLD_CONFIG.grass.clumpsPerTile;
    let im = this.meshPool.pop();
    if (!im) {
      im = new THREE.InstancedMesh(this.geometry, this.material, maxClumps);
      im.castShadow = false;
      im.receiveShadow = false;
      im.frustumCulled = false;
      im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(maxClumps * 3), 3);
      im.boundingSphere = new THREE.Sphere();
    }

    im.count = data.count;
    if (data.count > 0) {
      im.instanceMatrix.array.set(data.matrices);
      im.instanceMatrix.needsUpdate = true;
      im.instanceColor.array.set(data.colors);
      im.instanceColor.needsUpdate = true;
    }
    if (!im.boundingSphere) im.boundingSphere = new THREE.Sphere();
    im.boundingSphere.set(
      _tmpNormal.set(data.centerX, data.centerY, data.centerZ),
      data.radius,
    );
    im.visible = data.count > 0;
    if (!im.parent) this.group.add(im);
    return im;
  }

  _releaseTileMesh(im) {
    im.visible = false;
    this.meshPool.push(im);
  }

  _evictCache() {
    if (this.tileCache.size <= WORLD_CONFIG.grass.tileCacheLimit) return;
    const entries = [];
    for (const [key, val] of this.tileCache.entries()) {
      if (!this.activeTiles.has(key)) {
        entries.push([key, val.lastUsed]);
      }
    }
    entries.sort((a, b) => a[1] - b[1]);
    const removeCount = this.tileCache.size - WORLD_CONFIG.grass.tileCacheLimit;
    for (let i = 0; i < Math.min(removeCount, entries.length); i++) {
      this.tileCache.delete(entries[i][0]);
    }
  }

  _rebuildDesiredGrid(playerX, playerZ) {
    const tileSize = WORLD_CONFIG.grass.tileSize;
    const cIx = Math.round(playerX / tileSize);
    const cIz = Math.round(playerZ / tileSize);
    const ring = Math.ceil(WORLD_CONFIG.grass.viewRadius / tileSize);
    const maxDistSq = (WORLD_CONFIG.grass.viewRadius + tileSize * 0.75) ** 2;

    const list = [];
    for (let dz = -ring; dz <= ring; dz++) {
      for (let dx = -ring; dx <= ring; dx++) {
        const ix = cIx + dx;
        const iz = cIz + dz;
        const cx = ix * tileSize;
        const cz = iz * tileSize;
        const d2 = (cx - playerX) ** 2 + (cz - playerZ) ** 2;
        if (d2 <= maxDistSq) {
          list.push({ key: `${ix}:${iz}`, ix, iz, d2 });
        }
      }
    }

    list.sort((a, b) => a.d2 - b.d2);
    this.desiredKeys = list;
    this.desiredCoords.clear();
    for (const item of list) {
      this.desiredCoords.set(item.key, item);
    }
    this.lastGridX = playerX;
    this.lastGridZ = playerZ;
    this._allReady = false;
  }

  warmInitialArea(playerX, playerZ) {
    this.frameCounter++;
    this.material.userData.grassUniforms.uPlayerXZ.value.set(playerX, playerZ);
    this._rebuildDesiredGrid(playerX, playerZ);
    for (const item of this.desiredKeys) {
      const data = this._getOrCreateTileData(item.key, item.ix, item.iz);
      const im = this._acquireTileMesh(data);
      this.activeTiles.set(item.key, im);
    }
    this._allReady = true;
  }

  setNightMix(nightMix) {
    if (this.material?.userData?.grassUniforms?.uNightMix) {
      this.material.userData.grassUniforms.uNightMix.value = nightMix;
    }
  }

  update(elapsedTime, playerX, playerZ) {
    if (this.disposed) return;
    this.frameCounter++;

    const uniforms = this.material.userData.grassUniforms;
    uniforms.uTime.value = elapsedTime;
    uniforms.uPlayerXZ.value.set(playerX, playerZ);

    const moved =
      Number.isNaN(this.lastGridX) ||
      Math.hypot(playerX - this.lastGridX, playerZ - this.lastGridZ) >= 2.0;

    if (moved) {
      this._rebuildDesiredGrid(playerX, playerZ);
    } else if (this._allReady) {
      return;
    }

    for (const [key, im] of this.activeTiles.entries()) {
      if (!this.desiredCoords.has(key)) {
        this._releaseTileMesh(im);
        this.activeTiles.delete(key);
      }
    }

    let builtThisFrame = 0;
    let pending = false;
    const t0 = performance.now();
    for (let i = 0; i < this.desiredKeys.length; i++) {
      const item = this.desiredKeys[i];
      if (this.activeTiles.has(item.key)) {
        const cached = this.tileCache.get(item.key);
        if (cached) cached.lastUsed = this.frameCounter;
        continue;
      }

      if (this.tileCache.has(item.key)) {
        const data = this._getOrCreateTileData(item.key, item.ix, item.iz);
        const im = this._acquireTileMesh(data);
        this.activeTiles.set(item.key, im);
      } else if (
        builtThisFrame < WORLD_CONFIG.grass.maxBuildsPerFrame &&
        (builtThisFrame === 0 || performance.now() - t0 < 1.4)
      ) {
        const data = this._getOrCreateTileData(item.key, item.ix, item.iz);
        const im = this._acquireTileMesh(data);
        this.activeTiles.set(item.key, im);
        builtThisFrame++;
      } else {
        pending = true;
      }
    }

    this._allReady = !pending;

    if (this.frameCounter % 45 === 0) {
      this._evictCache();
    }
  }

  dispose() {
    this.disposed = true;
    for (const im of this.activeTiles.values()) {
      this.group.remove(im);
    }
    this.activeTiles.clear();
    for (const im of this.meshPool) {
      this.group.remove(im);
    }
    this.meshPool.length = 0;
    this.tileCache.clear();
    this.geometry.dispose();
    this.material.dispose();
    this.scene.remove(this.group);
  }
}
