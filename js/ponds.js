import * as THREE from 'three';
import { assetUrl, WORLD_CONFIG } from './config.js';
import {
  classifyWaterBody,
  getDeepForestZoneInSector,
  getPondInCell,
  getStarterPond,
} from './terrain.js';

function createFallbackWaterNormals(maxAniso) {
  const size = 128;
  const data = new Uint8Array(size * size * 4);
  const twoPi = Math.PI * 2;
  for (let y = 0; y < size; y++) {
    const ty = (y / size) * twoPi;
    for (let x = 0; x < size; x++) {
      const tx = (x / size) * twoPi;
      const dx =
        Math.cos(tx * 3 + Math.sin(ty * 2)) * 0.25 +
        Math.cos(tx * 7 - ty * 4) * 0.14;
      const dy =
        Math.sin(ty * 4 + Math.cos(tx * 3)) * 0.25 +
        Math.sin(ty * 6 + tx * 5) * 0.14;
      const invLen = 1.0 / Math.hypot(dx, dy, 1.0);
      const idx = (y * size + x) * 4;
      data[idx] = Math.round(((dx * invLen) * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round(((dy * invLen) * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round(((invLen) * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = maxAniso;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

function createPondWaterMaterial(renderer, isSoftwareGl, loadingManager, sunDir) {
  const maxAniso = isSoftwareGl
    ? 1
    : Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const fallbackTex = createFallbackWaterNormals(maxAniso);

  const uniforms = {
    uTime: { value: 0 },
    uNormalMap: { value: fallbackTex },
    uSunDir: { value: sunDir.clone().normalize() },
    uSunColor: { value: new THREE.Color(0xffe7ad) },
    uHorizonColor: { value: new THREE.Color(WORLD_CONFIG.fogColor) },
    uSkyReflectColor: { value: new THREE.Color(0x6d8eb0) },
    uDeepColor: { value: new THREE.Color(0x1f3a34) },
    uShallowColor: { value: new THREE.Color(0x3a5943) },
    uFogDensity: { value: WORLD_CONFIG.fogDensity },
  };

  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: true,
    fog: false,
    uniforms,
    vertexShader: `
      varying vec3 vWorldPos;
      varying vec2 vLocalPos;

      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        // CircleGeometry lies in XY before -PI/2 X rotation; normalized local radial coords
        vLocalPos = position.xy;
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform sampler2D uNormalMap;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uSkyReflectColor;
      uniform vec3 uDeepColor;
      uniform vec3 uShallowColor;
      uniform float uFogDensity;

      varying vec3 vWorldPos;
      varying vec2 vLocalPos;

      void main() {
        // Dual scrolling waternormals.jpg taps for shimmering ripples without planar passes
        vec2 uv1 = vWorldPos.xz * 0.085 + vec2(uTime * 0.022, uTime * 0.014);
        vec2 uv2 = vWorldPos.xz * 0.145 + vec2(-uTime * 0.017, uTime * 0.026);
        vec3 n1 = texture2D(uNormalMap, uv1).xyz * 2.0 - 1.0;
        vec3 n2 = texture2D(uNormalMap, uv2).xyz * 2.0 - 1.0;

        vec3 N = normalize(vec3((n1.x + n2.x) * 0.34, 1.0, (n1.y + n2.y) * 0.34));
        vec3 V = normalize(cameraPosition - vWorldPos);

        // Schlick Fresnel reflection of golden-hour sky & horizon
        float NoV = max(dot(N, V), 0.0);
        float fresnel = 0.05 + 0.92 * pow(1.0 - NoV, 4.0);

        vec3 R = reflect(-V, N);
        float reflHorizon = clamp(R.y * 2.2, 0.0, 1.0);
        vec3 fakeSkyReflect = mix(uHorizonColor * 1.06, uSkyReflectColor, reflHorizon);

        // Depth-tinted pond body (deeper emerald-teal center, slightly warmer shallow edge)
        float rNorm = clamp(length(vLocalPos), 0.0, 1.0);
        vec3 waterBody = mix(uDeepColor, uShallowColor, smoothstep(0.45, 0.96, rNorm));

        // Crisp golden sun specular sparkle on ripples
        vec3 H = normalize(uSunDir + V);
        float spec = pow(max(dot(N, H), 0.0), 150.0) * 1.9;
        float broadSheen = pow(max(dot(R, uSunDir), 0.0), 14.0) * 0.28;

        vec3 color = mix(waterBody, fakeSkyReflect, fresnel) + uSunColor * (spec + broadSheen);

        // Soft shoreline transparency fade right where water meets sloped basin bank
        float shoreAlpha = mix(0.95, 0.58, smoothstep(0.74, 0.96, rNorm));

        // Exact FogExp2 match so distant ponds blend seamlessly into horizon
        float dist = length(cameraPosition - vWorldPos);
        float fogFactor = 1.0 - exp(-pow(uFogDensity * dist, 2.0));
        color = mix(color, uHorizonColor, clamp(fogFactor, 0.0, 1.0));

        gl_FragColor = vec4(color, shoreAlpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });

  const loader = new THREE.TextureLoader(loadingManager);
  loader.setCrossOrigin('anonymous');
  loader.load(
    assetUrl('waternormals.jpg'),
    (tex) => {
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.anisotropy = maxAniso;
      tex.needsUpdate = true;
      material.uniforms.uNormalMap.value = tex;
      fallbackTex.dispose();
    },
    undefined,
    () => {},
  );

  return material;
}

/**
 * Streams rare basin ponds and the hero starter pond near spawn using a single
 * pooled CircleGeometry and normal-mapped fake-Fresnel golden-hour water shader,
 * with shoreline discovery & revisit tracking.
 */
export class PondManager {
  constructor(scene, renderer, isSoftwareGl, loadingManager, sunDir, options = {}) {
    this.scene = scene;
    this.onVisit = options.onVisit || null;
    this.group = new THREE.Group();
    this.group.name = 'BasinPonds';
    this.scene.add(this.group);

    this.geometry = new THREE.CircleGeometry(1, 64);
    this.material = createPondWaterMaterial(renderer, isSoftwareGl, loadingManager, sunDir);

    this.activeMeshes = new Map();
    this._desiredMap = new Map();
    this.activePonds = [];
    this.meshPool = [];
    this.visitedIds = new Set();
    this.currentlyInsideId = null;
    this.lastCellX = NaN;
    this.lastCellZ = NaN;
    this.disposed = false;
  }

  _acquireMesh(pond) {
    let mesh = this.meshPool.pop();
    if (!mesh) {
      mesh = new THREE.Mesh(this.geometry, this.material);
      mesh.rotation.x = -Math.PI * 0.5;
      mesh.frustumCulled = false;
      mesh.receiveShadow = false;
      mesh.castShadow = false;
    }
    const drawRadius = (pond.maxRadius || pond.radius * 1.14) * 1.08;
    mesh.position.set(pond.x, pond.waterY, pond.z);
    mesh.scale.set(drawRadius, drawRadius, 1);
    mesh.visible = true;
    if (!mesh.parent) this.group.add(mesh);
    return mesh;
  }

  _releaseMesh(mesh) {
    mesh.visible = false;
    this.meshPool.push(mesh);
  }

  _refreshActivePonds(playerX, playerZ) {
    const cellSize = WORLD_CONFIG.ponds.cellSize;
    const cIx = Math.round(playerX / cellSize);
    const cIz = Math.round(playerZ / cellSize);
    const rangeCells = Math.ceil(WORLD_CONFIG.ponds.viewRadius / cellSize);
    const maxDistSq = (WORLD_CONFIG.ponds.viewRadius + 240) ** 2;

    const desired = this._desiredMap;
    desired.clear();
    const starter = getStarterPond();
    if ((starter.x - playerX) ** 2 + (starter.z - playerZ) ** 2 <= maxDistSq) {
      desired.set(starter.id, starter);
    }

    for (let dz = -rangeCells; dz <= rangeCells; dz++) {
      for (let dx = -rangeCells; dx <= rangeCells; dx++) {
        const pond = getPondInCell(cIx + dx, cIz + dz);
        if (!pond) continue;
        if ((pond.x - playerX) ** 2 + (pond.z - playerZ) ** 2 <= maxDistSq) {
          desired.set(pond.id, pond);
        }
      }
    }

    // Stream surrounding water basins for nearby Shadowed Forest Islands
    const sectorSize = WORLD_CONFIG.deepForest.sectorSize;
    const sIx = Math.round(playerX / sectorSize);
    const sIz = Math.round(playerZ / sectorSize);
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const zone = getDeepForestZoneInSector(sIx + dx, sIz + dz);
        if (!zone) continue;
        const maxMoatDist = WORLD_CONFIG.ponds.viewRadius + zone.maxWaterRadius + 240;
        if ((zone.centerX - playerX) ** 2 + (zone.centerZ - playerZ) ** 2 <= maxMoatDist * maxMoatDist) {
          desired.set(`moat:${zone.id}`, {
            id: `moat:${zone.id}`,
            x: zone.centerX,
            z: zone.centerZ,
            radius: zone.outerWaterRadius,
            maxRadius: zone.maxWaterRadius,
            islandRadius: zone.islandRadius,
            waterY: zone.waterY,
            isForestMoat: true,
          });
        }
      }
    }

    for (const [id, mesh] of this.activeMeshes.entries()) {
      if (!desired.has(id)) {
        this._releaseMesh(mesh);
        this.activeMeshes.delete(id);
      }
    }

    this.activePonds = [];
    for (const [id, pond] of desired.entries()) {
      this.activePonds.push(pond);
      if (!this.activeMeshes.has(id)) {
        const mesh = this._acquireMesh(pond);
        this.activeMeshes.set(id, mesh);
      }
    }
  }

  warmInitialArea(playerX, playerZ) {
    this._refreshActivePonds(playerX, playerZ);
    const cellSize = WORLD_CONFIG.ponds.cellSize;
    this.lastCellX = Math.round(playerX / cellSize);
    this.lastCellZ = Math.round(playerZ / cellSize);
  }

  getNearestPondDistance(playerX, playerZ) {
    let minDist = Infinity;
    for (let i = 0; i < this.activePonds.length; i++) {
      const p = this.activePonds[i];
      const distFromCenter = Math.hypot(playerX - p.x, playerZ - p.z);
      let d;
      if (p.isForestMoat) {
        if (distFromCenter >= p.islandRadius && distFromCenter <= p.radius) {
          d = 0;
        } else if (distFromCenter < p.islandRadius) {
          d = p.islandRadius - distFromCenter;
        } else {
          d = distFromCenter - p.radius;
        }
      } else {
        d = Math.max(0, distFromCenter - p.radius);
      }
      if (d < minDist) minDist = d;
    }
    return minDist;
  }

  _checkWaterVisits(playerX, playerZ) {
    if (this.currentlyInsideId !== null) {
      let currentPond = null;
      for (let i = 0; i < this.activePonds.length; i++) {
        if (this.activePonds[i].id === this.currentlyInsideId) {
          currentPond = this.activePonds[i];
          break;
        }
      }
      if (!currentPond) {
        this.currentlyInsideId = null;
      } else {
        const exitR = (currentPond.maxRadius || currentPond.radius * 1.14) + 26.0;
        const d2 = (playerX - currentPond.x) ** 2 + (playerZ - currentPond.z) ** 2;
        if (d2 > exitR * exitR) {
          this.currentlyInsideId = null;
        }
      }
    }

    if (this.currentlyInsideId === null) {
      for (let i = 0; i < this.activePonds.length; i++) {
        const pond = this.activePonds[i];
        if (pond.isForestMoat) continue;
        const enterR = (pond.maxRadius || pond.radius * 1.14) + 10.0;
        const d2 = (playerX - pond.x) ** 2 + (playerZ - pond.z) ** 2;
        if (d2 <= enterR * enterR) {
          this.currentlyInsideId = pond.id;
          const label = classifyWaterBody(pond);
          if (!this.visitedIds.has(pond.id)) {
            this.visitedIds.add(pond.id);
            if (this.onVisit) {
              this.onVisit({ type: 'first', label, id: pond.id, pond });
            }
          } else if (this.onVisit) {
            this.onVisit({ type: 'revisit', label, id: pond.id, pond });
          }
          break;
        }
      }
    }
  }

  update(elapsedTime, playerX, playerZ, trackVisits = true) {
    if (this.disposed) return;
    this.material.uniforms.uTime.value = elapsedTime;

    const cellSize = WORLD_CONFIG.ponds.cellSize;
    const ix = Math.round(playerX / cellSize);
    const iz = Math.round(playerZ / cellSize);
    if (ix !== this.lastCellX || iz !== this.lastCellZ) {
      this.lastCellX = ix;
      this.lastCellZ = iz;
      this._refreshActivePonds(playerX, playerZ);
    }

    if (trackVisits) {
      this._checkWaterVisits(playerX, playerZ);
    }
  }

  dispose() {
    this.disposed = true;
    for (const m of this.activeMeshes.values()) this.group.remove(m);
    this.activeMeshes.clear();
    this._desiredMap.clear();
    for (const m of this.meshPool) this.group.remove(m);
    this.meshPool.length = 0;
    this.activePonds.length = 0;
    const normalTex = this.material.uniforms.uNormalMap.value;
    if (normalTex) normalTex.dispose();
    this.geometry.dispose();
    this.material.dispose();
    this.scene.remove(this.group);
  }
}
