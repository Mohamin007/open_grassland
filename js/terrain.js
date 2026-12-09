import * as THREE from 'three';
import { assetUrl, WORLD_CONFIG } from './config.js';

// ---------------------------------------------------------------------------
// Deterministic 2D Gradient Noise & FBM (Single Source of Truth for Height)
// ---------------------------------------------------------------------------
const PERM = new Uint8Array(512);
(() => {
  const p = new Uint8Array(256);
  for (let i = 0; i < 256; i++) p[i] = i;
  let seed = 133791;
  for (let i = 255; i > 0; i--) {
    seed = (seed * 16807) % 2147483647;
    const j = seed % (i + 1);
    const tmp = p[i];
    p[i] = p[j];
    p[j] = tmp;
  }
  for (let i = 0; i < 512; i++) PERM[i] = p[i & 255];
})();

function fade(t) {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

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

function grad2D(hash, x, z) {
  switch (hash & 7) {
    case 0: return x + z;
    case 1: return -x + z;
    case 2: return x - z;
    case 3: return -x - z;
    case 4: return x * 1.41421356;
    case 5: return -x * 1.41421356;
    case 6: return z * 1.41421356;
    default: return -z * 1.41421356;
  }
}

export function noise2D(x, z) {
  const xi = Math.floor(x);
  const zi = Math.floor(z);
  const xf = x - xi;
  const zf = z - zi;
  const X = xi & 255;
  const Z = zi & 255;

  const u = fade(xf);
  const v = fade(zf);

  const aa = PERM[PERM[X] + Z];
  const ab = PERM[PERM[X] + Z + 1];
  const ba = PERM[PERM[X + 1] + Z];
  const bb = PERM[PERM[X + 1] + Z + 1];

  const x1 = lerp(grad2D(aa, xf, zf), grad2D(ba, xf - 1, zf), u);
  const x2 = lerp(grad2D(ab, xf, zf - 1), grad2D(bb, xf - 1, zf - 1), u);
  return lerp(x1, x2, v);
}

function fbm2D(x, z, octaves, lacunarity, gain) {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * noise2D(x * freq, z * freq);
    norm += amp;
    freq *= lacunarity;
    amp *= gain;
  }
  return sum / norm;
}

function ridgedFbm2D(x, z, octaves, lacunarity, gain) {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let weight = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    let n = 1.0 - Math.abs(noise2D(x * freq, z * freq));
    n = n * n * weight;
    weight = Math.max(0.15, Math.min(1.0, n * 1.65));
    sum += n * amp;
    norm += amp;
    freq *= lacunarity;
    amp *= gain;
  }
  return sum / norm;
}

/**
 * Uncarved terrain elevation: deeper valleys, rolling walkable hills,
 * layered foothills, and taller distant valley mountains (~1,200-4,200 m).
 */
function getBaseHeight(x, z) {
  // Organic domain warp so valleys curve naturally
  const warpX = fbm2D(x * 0.00082 + 11.3, z * 0.00082 - 5.7, 2, 2.0, 0.5) * 115.0;
  const warpZ = fbm2D(x * 0.00082 - 23.1, z * 0.00082 + 17.9, 2, 2.0, 0.5) * 115.0;
  const wx = x + warpX;
  const wz = z + warpZ;

  // 1. Broad deeper valleys & open meadow basins
  const valley = fbm2D(wx * 0.00112, wz * 0.00112, 3, 2.05, 0.49) * 34.0;

  // 2. Noticeable walkable rolling hills & dips
  const hills = fbm2D(wx * 0.0036 + 41.2, wz * 0.0036 - 18.4, 4, 2.08, 0.47) * 22.0;

  // 3. Mid-range meadow swells for varied walking slopes
  const swells = fbm2D(x * 0.0095 - 8.4, z * 0.0095 + 14.2, 2, 2.05, 0.45) * 4.2;

  // 4. Micro ground undulations
  const micro = fbm2D(x * 0.024, z * 0.024, 2, 2.1, 0.45) * 0.72;

  // 5. Layered distant foothills & mountain ranges framing spawn, opening into infinite alternating valleys & peaks beyond ~2.5 km
  const distFromOrigin = Math.hypot(x, z);
  const foothillMask = smoothstep(520, 1450, distFromOrigin);
  const mountainMask = smoothstep(1250, 3150, distFromOrigin);
  const farMask = smoothstep(2400, 3800, distFromOrigin);

  const foothillRidge = ridgedFbm2D(wx * 0.00072 + 4.2, wz * 0.00072 - 9.8, 3, 2.1, 0.50);
  const highMountainRidge = ridgedFbm2D(wx * 0.00048 - 7.5, wz * 0.00048 + 13.1, 4, 2.14, 0.54);
  const rawRange = fbm2D(x * 0.00034 + 3.4, z * 0.00034 - 9.2, 2, 2.0, 0.5);
  const nearRangeMod = 0.34 + 0.66 * smoothstep(-0.22, 0.42, rawRange);
  const farRangeMod = smoothstep(-0.02, 0.45, rawRange);
  const rangeFactor = lerp(nearRangeMod, farRangeMod, farMask);
  const farFoothillMod = lerp(1.0, smoothstep(-0.26, 0.32, rawRange), farMask);

  const foothills = foothillMask * farFoothillMod * foothillRidge * 115.0;
  const mountains = mountainMask * rangeFactor * highMountainRidge * 365.0;

  // 6. Gentle overlook knoll at spawn (0, 0) dropping softly toward starter pond
  const spawnKnoll = Math.exp(-(x * x + z * z) / (2 * 52 * 52)) * 5.2;

  return valley + hills + swells + micro + foothills + mountains + spawnKnoll + 6.0;
}

// ---------------------------------------------------------------------------
// Deterministic Water-Surrounded Shadowed Forest Islands + Bridges
// ---------------------------------------------------------------------------
const forestSectorCache = new Map();

export function getIslandLocalRadius(zone, dx, dz) {
  const angle = Math.atan2(dz, dx);
  const mod =
    1.0 +
    zone.wobbleA * Math.sin(2.0 * angle + zone.phaseA) +
    zone.wobbleB * Math.cos(3.0 * angle + zone.phaseB);
  return zone.islandRadius * mod;
}

function carveForestIslandRaw(x, z, baseH, zone) {
  const dx = x - zone.centerX;
  const dz = z - zone.centerZ;
  const d2 = dx * dx + dz * dz;
  if (d2 >= zone.outerBankRadius * zone.outerBankRadius) {
    return baseH;
  }

  const d = Math.sqrt(d2);
  const rIsland = getIslandLocalRadius(zone, dx, dz);
  const rMoatOuter = rIsland + zone.moatWidth;
  const rBankOuter = rMoatOuter + 44.0;

  if (d >= rBankOuter) {
    return baseH;
  }

  if (d <= rIsland) {
    const inDist = rIsland - d;
    const shoreT = smoothstep(0.0, 16.0, inDist);
    const hillDelta = Math.max(-1.4, Math.min(6.5, (baseH - zone.avgRingH) * 0.40));
    const coreRise = smoothstep(0.0, 145.0, inDist) * 5.0 + 2.35;
    const islandH = zone.waterY + Math.max(1.35, coreRise + hillDelta);
    return lerp(zone.waterY, islandH, shoreT);
  }

  if (d < rMoatOuter) {
    const u = (d - rIsland) / zone.moatWidth;
    const channelProfile = Math.pow(Math.sin(u * Math.PI), 0.72);
    return zone.waterY - 5.2 * channelProfile;
  }

  const s = (d - rMoatOuter) / 44.0;
  const bankT = Math.pow(s, 0.65);
  const smoothBank = bankT * bankT * (3.0 - 2.0 * bankT);
  const lipTarget = Math.max(baseH, zone.waterY + 0.72 * (1.0 - s * 0.35));
  return lerp(zone.waterY, lipTarget, smoothBank);
}

export function getDeepForestZoneInSector(sx, sz) {
  const key = `forest:${sx}:${sz}`;
  if (forestSectorCache.has(key)) {
    return forestSectorCache.get(key);
  }

  // Keep spawn sector (0, 0) completely free of forest islands (pure open golden-hour grassland)
  if (sx === 0 && sz === 0) {
    forestSectorCache.set(key, null);
    if (forestSectorCache.size > 200) {
      const oldest = forestSectorCache.keys().next().value;
      forestSectorCache.delete(oldest);
    }
    return null;
  }

  const isFirstIslandSector = sx === -1 && sz === 0;
  const rng = createRng(hashCoords(sx, sz, 4049));

  const sectorSize = WORLD_CONFIG.deepForest.sectorSize;
  const baseRadius = WORLD_CONFIG.deepForest.islandRadius || 220;
  const baseMoat = WORLD_CONFIG.deepForest.moatWidth || 58;

  const islandRadius = isFirstIslandSector ? baseRadius : baseRadius - 12 + rng() * 34;
  const moatWidth = isFirstIslandSector ? baseMoat : baseMoat - 4 + rng() * 14;
  const spread = sectorSize * 0.5 - (islandRadius + moatWidth + 140);

  // Nearest island sits ~1,450-1,690m from spawn (discoverable within ~1-2 min of sprinting)
  const centerX = isFirstIslandSector
    ? -1680
    : sx * sectorSize + (rng() * 2 - 1) * spread;
  const centerZ = isFirstIslandSector
    ? -180
    : sz * sectorSize + (rng() * 2 - 1) * spread;

  const wobbleA = isFirstIslandSector ? 0.055 : 0.045 + rng() * 0.035;
  const wobbleB = isFirstIslandSector ? 0.035 : 0.025 + rng() * 0.025;
  const phaseA = isFirstIslandSector ? 0.8 : rng() * Math.PI * 2;
  const phaseB = isFirstIslandSector ? 2.1 : rng() * Math.PI * 2;

  const maxIslandRadius = islandRadius * (1.0 + wobbleA + wobbleB);
  const outerWaterRadius = maxIslandRadius + moatWidth;
  const outerBankRadius = outerWaterRadius + 46.0;

  // Sample average height along the moat ring so surrounding shoreline looks natural
  const ringR = islandRadius + moatWidth * 0.5;
  let ringSum = 0;
  let bestLowAngle = 0;
  let bestLowH = Infinity;
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const h = getBaseHeight(centerX + Math.cos(a) * ringR, centerZ + Math.sin(a) * ringR);
    ringSum += h;
    if (h < bestLowH) {
      bestLowH = h;
      bestLowAngle = a;
    }
  }
  const avgRingH = ringSum / 8.0;
  const waterY = avgRingH - 1.25;

  const bridgeAngle = isFirstIslandSector
    ? Math.atan2(WORLD_CONFIG.spawnZ - centerZ, WORLD_CONFIG.spawnX - centerX)
    : bestLowAngle;

  const zone = {
    id: key,
    centerX,
    centerZ,
    islandRadius,
    moatWidth,
    wobbleA,
    wobbleB,
    phaseA,
    phaseB,
    maxIslandRadius,
    outerWaterRadius,
    maxWaterRadius: outerWaterRadius + 8.0,
    outerBankRadius,
    halfSize: islandRadius,
    avgRingH,
    waterY,
    bridge: null,
  };

  const dirX = Math.cos(bridgeAngle);
  const dirZ = Math.sin(bridgeAngle);
  const perpX = -dirZ;
  const perpZ = dirX;
  const rIslandAtBridge = getIslandLocalRadius(zone, dirX, dirZ);
  const startDist = rIslandAtBridge - 4.0;
  const endDist = rIslandAtBridge + moatWidth + 5.5;

  const startX = centerX + dirX * startDist;
  const startZ = centerZ + dirZ * startDist;
  const endX = centerX + dirX * endDist;
  const endZ = centerZ + dirZ * endDist;

  const deckStartY = carveForestIslandRaw(startX, startZ, getBaseHeight(startX, startZ), zone) + 0.08;
  const deckEndY = carveForestIslandRaw(endX, endZ, getBaseHeight(endX, endZ), zone) + 0.08;

  zone.bridge = {
    angle: bridgeAngle,
    dirX,
    dirZ,
    perpX,
    perpZ,
    startX,
    startZ,
    endX,
    endZ,
    midX: (startX + endX) * 0.5,
    midZ: (startZ + endZ) * 0.5,
    length: Math.hypot(endX - startX, endZ - startZ),
    halfWidth: 2.25,
    deckStartY,
    deckEndY,
    archHeight: 2.55,
  };

  forestSectorCache.set(key, zone);
  if (forestSectorCache.size > 200) {
    const oldest = forestSectorCache.keys().next().value;
    forestSectorCache.delete(oldest);
  }
  return zone;
}

export function getDeepForestZoneAt(x, z, margin = 0) {
  const sectorSize = WORLD_CONFIG.deepForest.sectorSize;
  const sx = Math.round(x / sectorSize);
  const sz = Math.round(z / sectorSize);
  const zone = getDeepForestZoneInSector(sx, sz);
  if (!zone) return null;
  const limit = zone.maxIslandRadius + margin;
  const dx = x - zone.centerX;
  const dz = z - zone.centerZ;
  if (dx * dx + dz * dz <= limit * limit) {
    return zone;
  }
  return null;
}

/**
 * Returns smooth organic island forest factor in [0, 1]:
 * 0.0 across mainland & water moat, ramping into 1.0 across the entire forested island.
 */
export function getDeepForestFactor(x, z) {
  const zone = getDeepForestZoneAt(x, z, 28);
  if (!zone) return 0;

  const dx = x - zone.centerX;
  const dz = z - zone.centerZ;
  const dist = Math.hypot(dx, dz);
  const rIsland = getIslandLocalRadius(zone, dx, dz);
  return smoothstep(rIsland + 2.0, rIsland - 24.0, dist);
}

export function isInsideForestIslandDryLand(x, z, shoreMargin = 3.5) {
  const zone = getDeepForestZoneAt(x, z, 12);
  if (!zone) return false;
  const dx = x - zone.centerX;
  const dz = z - zone.centerZ;
  const d = Math.hypot(dx, dz);
  const rIsland = getIslandLocalRadius(zone, dx, dz);
  return d <= rIsland - shoreMargin;
}

export function isClearOfBridge(x, z, clearance = 4.6) {
  const zone = getDeepForestZoneAt(x, z, 115);
  if (!zone || !zone.bridge) return true;
  const b = zone.bridge;
  const vx = x - b.startX;
  const vz = z - b.startZ;
  const along = vx * b.dirX + vz * b.dirZ;
  const lateral = vx * b.perpX + vz * b.perpZ;
  if (along >= -10.5 && along <= b.length + 10.5 && Math.abs(lateral) <= b.halfWidth + clearance) {
    return false;
  }
  return true;
}

const _bridgeInfoScratch = {
  y: 0,
  rampBlend: 1,
  onSpan: false,
  lateral: 0,
  maxHalfWidth: 1.8,
  perpX: 0,
  perpZ: 0,
};

export function getBridgeDeckInfo(x, z) {
  const zone = getDeepForestZoneAt(x, z, 110);
  if (!zone || !zone.bridge) return null;
  const b = zone.bridge;
  const vx = x - b.startX;
  const vz = z - b.startZ;
  const along = vx * b.dirX + vz * b.dirZ;
  const lateral = vx * b.perpX + vz * b.perpZ;

  const apron = 2.2;
  if (along < -apron || along > b.length + apron || Math.abs(lateral) > b.halfWidth + 0.35) {
    return null;
  }

  const u = Math.max(0, Math.min(1, along / b.length));
  const camber = Math.sin(u * Math.PI) * b.archHeight;
  const rawDeckY = lerp(b.deckStartY, b.deckEndY, u) + camber;

  // Smooth transition onto/off the mainland and island abutments
  let rampBlend = 1.0;
  if (along < 0) {
    rampBlend = smoothstep(-apron, 0.25, along);
  } else if (along > b.length) {
    rampBlend = smoothstep(b.length + apron, b.length - 0.25, along);
  }

  _bridgeInfoScratch.y = rawDeckY;
  _bridgeInfoScratch.rampBlend = rampBlend;
  _bridgeInfoScratch.onSpan = along > 1.8 && along < b.length - 1.8;
  _bridgeInfoScratch.lateral = lateral;
  _bridgeInfoScratch.maxHalfWidth = b.halfWidth - 0.44;
  _bridgeInfoScratch.perpX = b.perpX;
  _bridgeInfoScratch.perpZ = b.perpZ;
  return _bridgeInfoScratch;
}

export function getNearestDeepForestZone(x, z) {
  const sectorSize = WORLD_CONFIG.deepForest.sectorSize;
  const sx = Math.round(x / sectorSize);
  const sz = Math.round(z / sectorSize);
  let best = null;
  let bestDist2 = Infinity;

  for (let dz = -1; dz <= 1; dz++) {
    for (let dx = -1; dx <= 1; dx++) {
      const zone = getDeepForestZoneInSector(sx + dx, sz + dz);
      if (!zone) continue;
      const distToEdge = Math.max(0, Math.hypot(x - zone.centerX, z - zone.centerZ) - zone.outerWaterRadius);
      const d2 = distToEdge * distToEdge;
      if (d2 < bestDist2) {
        bestDist2 = d2;
        best = zone;
      }
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Deterministic Water Basins (Starter Pond + Small/Large Ponds & Great Lakes)
// ---------------------------------------------------------------------------
const pondCellCache = new Map();
let starterPondCache = null;

export function classifyWaterBody(pond) {
  const r = pond?.radius || 0;
  if (r < 22) return 'Small Pond';
  if (r < 55) return 'Large Pond';
  if (r < 125) return 'Lake';
  return 'Great Lake';
}

function getPondLocalRadius(pond, dx, dz) {
  const angle = Math.atan2(dz, dx);
  const mod =
    1.0 +
    pond.wobbleA * Math.sin(2.0 * angle + pond.phaseA) +
    pond.wobbleB * Math.cos(3.0 * angle + pond.phaseB);
  return pond.radius * mod;
}

export function getStarterPond() {
  if (starterPondCache) return starterPondCache;
  const x = WORLD_CONFIG.ponds.starterX;
  const z = WORLD_CONFIG.ponds.starterZ;
  const radius = WORLD_CONFIG.ponds.starterRadius;
  const centerBaseH = getBaseHeight(x, z);

  starterPondCache = {
    id: 'pond:starter',
    x,
    z,
    radius,
    wobbleA: 0.08,
    phaseA: 1.1,
    wobbleB: 0.05,
    phaseB: 2.4,
    maxRadius: radius * 1.14,
    bankSpan: 0.76,
    outerRadius: radius * 2.05,
    waterY: centerBaseH - 1.15,
    depth: 2.35,
  };
  return starterPondCache;
}

export function getPondInCell(cx, cz) {
  if (cx === 0 && cz === 0) return null;

  const key = `${cx}:${cz}`;
  if (pondCellCache.has(key)) {
    return pondCellCache.get(key);
  }

  const rng = createRng(hashCoords(cx, cz, 551));
  if (rng() > 0.68) {
    pondCellCache.set(key, null);
    if (pondCellCache.size > 400) {
      const oldestKey = pondCellCache.keys().next().value;
      pondCellCache.delete(oldestKey);
    }
    return null;
  }

  const cellSize = WORLD_CONFIG.ponds.cellSize;
  const tierRoll = rng();
  let radius;
  let depth;
  if (tierRoll < 0.28) {
    // Small pond (~12-20 m radius)
    radius = 12.0 + rng() * 8.0;
    depth = 2.0 + rng() * 0.8;
  } else if (tierRoll < 0.56) {
    // Large pond (~25-45 m radius)
    radius = 25.0 + rng() * 20.0;
    depth = 3.2 + rng() * 1.4;
  } else {
    // Wide sprawling valley lake / Great Lake (~80-180 m radius)
    radius = 80.0 + rng() * 100.0;
    depth = 5.0 + rng() * 2.6;
  }

  const wobbleA = radius >= 60 ? 0.08 + rng() * 0.09 : 0.06 + rng() * 0.07;
  const wobbleB = radius >= 60 ? 0.05 + rng() * 0.06 : 0.04 + rng() * 0.04;
  const phaseA = rng() * Math.PI * 2;
  const phaseB = rng() * Math.PI * 2;
  const maxRadius = radius * (1.0 + wobbleA + wobbleB);
  const bankSpan = Math.max(0.24, Math.min(0.76, 14.0 / radius));
  const outerRadius = maxRadius * (1.0 + bankSpan) + 4.0;
  const maxOffset = Math.max(24, cellSize * 0.5 - outerRadius - 10);
  const span = Math.min(34, radius * 0.36);
  const maxSlopeDiff = 8.0 + radius * 0.12;

  // Sample up to 12 spots inside the cell and pick the lowest gentle basin clear of Shadowed Forest Islands
  let bestCandidate = null;
  for (let attempt = 0; attempt < 12; attempt++) {
    const px = cx * cellSize + (rng() * 2 - 1) * maxOffset;
    const pz = cz * cellSize + (rng() * 2 - 1) * maxOffset;
    if (getDeepForestZoneAt(px, pz, outerRadius + 112)) continue;

    const baseH = getBaseHeight(px, pz);
    const hL = getBaseHeight(px - span, pz);
    const hR = getBaseHeight(px + span, pz);
    const hD = getBaseHeight(px, pz - span);
    const hU = getBaseHeight(px, pz + span);
    if (Math.abs(hL - hR) > maxSlopeDiff || Math.abs(hD - hU) > maxSlopeDiff) continue;

    if (!bestCandidate || baseH < bestCandidate.baseH) {
      bestCandidate = { px, pz, baseH };
    }
  }

  let chosen = null;
  if (bestCandidate) {
    chosen = {
      id: `pond:${cx}:${cz}`,
      x: bestCandidate.px,
      z: bestCandidate.pz,
      radius,
      wobbleA,
      phaseA,
      wobbleB,
      phaseB,
      maxRadius,
      bankSpan,
      outerRadius,
      waterY: bestCandidate.baseH - (radius >= 65 ? 1.65 : 1.15),
      depth,
    };
  }

  pondCellCache.set(key, chosen);
  if (pondCellCache.size > 400) {
    const oldestKey = pondCellCache.keys().next().value;
    pondCellCache.delete(oldestKey);
  }
  return chosen;
}

function carveSinglePond(x, z, baseH, pond) {
  const dx = x - pond.x;
  const dz = z - pond.z;
  const d2 = dx * dx + dz * dz;
  if (d2 >= pond.outerRadius * pond.outerRadius) {
    return baseH;
  }

  const d = Math.sqrt(d2);
  const localRadius = getPondLocalRadius(pond, dx, dz);
  const u = d / localRadius;

  if (u <= 1.0) {
    const bowl = 1.0 - u * u;
    return pond.waterY - pond.depth * bowl;
  }

  const bankSpan = pond.bankSpan || 0.76;
  const s = Math.min(1.0, (u - 1.0) / bankSpan);
  const t = s * (2.0 - s);
  const lipTarget = Math.max(baseH, pond.waterY + 0.85 * (1.0 - s * s));
  return pond.waterY + (lipTarget - pond.waterY) * t;
}

export function getWaterDepthAt(x, z) {
  const forestZone = getDeepForestZoneAt(x, z, 86);
  if (forestZone) {
    const fdx = x - forestZone.centerX;
    const fdz = z - forestZone.centerZ;
    const fd = Math.hypot(fdx, fdz);
    const rIsland = getIslandLocalRadius(forestZone, fdx, fdz);
    const rMoatOuter = rIsland + forestZone.moatWidth;
    if (fd > rIsland && fd < rMoatOuter) {
      const u = (fd - rIsland) / forestZone.moatWidth;
      return Math.max(0.12, Math.sin(u * Math.PI));
    }
  }

  const starter = getStarterPond();
  let dx = x - starter.x;
  let dz = z - starter.z;
  if (dx * dx + dz * dz < starter.maxRadius * starter.maxRadius) {
    const localR = getPondLocalRadius(starter, dx, dz);
    if (Math.hypot(dx, dz) <= localR) {
      return 1.0 - Math.hypot(dx, dz) / localR;
    }
  }

  const cellSize = WORLD_CONFIG.ponds.cellSize;
  const cx = Math.round(x / cellSize);
  const cz = Math.round(z / cellSize);
  const pond = getPondInCell(cx, cz);
  if (pond) {
    dx = x - pond.x;
    dz = z - pond.z;
    if (dx * dx + dz * dz < pond.maxRadius * pond.maxRadius) {
      const localR = getPondLocalRadius(pond, dx, dz);
      const dist = Math.hypot(dx, dz);
      if (dist <= localR) {
        return Math.max(0.05, 1.0 - dist / localR);
      }
    }
  }
  return 0;
}

export function isClearOfPonds(x, z, margin = 2.0) {
  const forestZone = getDeepForestZoneAt(x, z, 96 + margin);
  if (forestZone) {
    const fdx = x - forestZone.centerX;
    const fdz = z - forestZone.centerZ;
    const fd = Math.hypot(fdx, fdz);
    const rIsland = getIslandLocalRadius(forestZone, fdx, fdz);
    const rMoatOuter = rIsland + forestZone.moatWidth;
    if (fd > rIsland - margin && fd < rMoatOuter + margin) {
      return false;
    }
  }

  const starter = getStarterPond();
  const sMin = starter.maxRadius + margin;
  if ((x - starter.x) ** 2 + (z - starter.z) ** 2 < sMin * sMin) {
    return false;
  }

  const cellSize = WORLD_CONFIG.ponds.cellSize;
  const cx = Math.round(x / cellSize);
  const cz = Math.round(z / cellSize);
  const cellPond = getPondInCell(cx, cz);
  if (cellPond) {
    const cMin = cellPond.maxRadius + margin;
    if ((x - cellPond.x) ** 2 + (z - cellPond.z) ** 2 < cMin * cMin) {
      return false;
    }
  }
  return true;
}

// ---------------------------------------------------------------------------
// Deterministic Rare Old Oak Landmarks & Natural Hilltop Mounds
// ---------------------------------------------------------------------------
const oakCellCache = new Map();

export function isClearOfPondsNeighborhood(x, z, margin) {
  const starter = getStarterPond();
  const sMin = starter.maxRadius + margin;
  if ((x - starter.x) ** 2 + (z - starter.z) ** 2 < sMin * sMin) {
    return false;
  }

  const cellSize = WORLD_CONFIG.ponds.cellSize;
  const cx = Math.round(x / cellSize);
  const cz = Math.round(z / cellSize);
  for (let dz = -1; dz <= 1; dz++) {
    for (let dx = -1; dx <= 1; dx++) {
      const pond = getPondInCell(cx + dx, cz + dz);
      if (!pond) continue;
      const minD = pond.maxRadius + margin;
      if ((x - pond.x) ** 2 + (z - pond.z) ** 2 < minD * minD) {
        return false;
      }
    }
  }
  return true;
}

export function getOakInCell(cx, cz) {
  const key = `oak:${cx}:${cz}`;
  if (oakCellCache.has(key)) {
    return oakCellCache.get(key);
  }

  if (cx === 0 && cz === 0) {
    const oak = {
      id: key,
      x: 92,
      z: -114,
      scale: 1.06,
      yaw: 0.75,
      moundHeight: 5.8,
      moundRadius: 38.0,
      moundWobble: 0.10,
      moundPhase: 0.9,
    };
    oakCellCache.set(key, oak);
    return oak;
  }

  const rng = createRng(hashCoords(cx, cz, 777));
  if (rng() > 0.22) {
    oakCellCache.set(key, null);
    if (oakCellCache.size > 400) {
      const oldestKey = oakCellCache.keys().next().value;
      oakCellCache.delete(oldestKey);
    }
    return null;
  }

  const cellSize = WORLD_CONFIG.oaks.cellSize;
  let chosen = null;

  for (let attempt = 0; attempt < 10; attempt++) {
    const wx = cx * cellSize + (rng() - 0.5) * cellSize * 0.68;
    const wz = cz * cellSize + (rng() - 0.5) * cellSize * 0.68;
    if (getDeepForestZoneAt(wx, wz, 120.0)) continue;
    if (!isClearOfPondsNeighborhood(wx, wz, 46.0)) continue;

    const eps = 2.0;
    const hL = getBaseHeight(wx - eps, wz);
    const hR = getBaseHeight(wx + eps, wz);
    const hD = getBaseHeight(wx, wz - eps);
    const hU = getBaseHeight(wx, wz + eps);
    const nx = hL - hR;
    const ny = 2.0 * eps;
    const nz = hD - hU;
    const nyNorm = ny / Math.hypot(nx, ny, nz);
    if (nyNorm < 0.84) continue;

    chosen = {
      id: key,
      x: wx,
      z: wz,
      scale: 0.94 + rng() * 0.24,
      yaw: rng() * Math.PI * 2,
      moundHeight: 4.6 + rng() * 3.4,
      moundRadius: 32.0 + rng() * 12.0,
      moundWobble: 0.06 + rng() * 0.08,
      moundPhase: rng() * Math.PI * 2,
    };
    break;
  }

  oakCellCache.set(key, chosen);
  if (oakCellCache.size > 400) {
    const oldestKey = oakCellCache.keys().next().value;
    oakCellCache.delete(oldestKey);
  }
  return chosen;
}

function addOakMound(x, z, baseH) {
  const cellSize = WORLD_CONFIG.oaks.cellSize;
  const cx = Math.round(x / cellSize);
  const cz = Math.round(z / cellSize);
  const oak = getOakInCell(cx, cz);
  if (!oak) return baseH;

  const dx = x - oak.x;
  const dz = z - oak.z;
  const maxR = oak.moundRadius * (1.0 + oak.moundWobble);
  const d2 = dx * dx + dz * dz;
  if (d2 >= maxR * maxR) return baseH;

  const d = Math.sqrt(d2);
  const localR =
    oak.moundRadius *
    (1.0 + oak.moundWobble * Math.sin(2.0 * Math.atan2(dz, dx) + oak.moundPhase));
  const u = d / localR;
  if (u >= 1.0) return baseH;

  const t = 1.0 - u * u;
  return baseH + oak.moundHeight * t * t * t;
}

/**
 * Single deterministic source of truth for ground elevation at world (x, z),
 * including sculpted pond basins, water-surrounded forest islands, Old Oak hilltop mounds,
 * hills, valleys, and distant valley mountains.
 */
export function getHeight(x, z) {
  let h = getBaseHeight(x, z);

  // Raise smooth natural grassy hills beneath every Old Oak landmark
  h = addOakMound(x, z, h);

  // Carve starter pond near spawn
  h = carveSinglePond(x, z, h, getStarterPond());

  // Carve deterministic rare world basin pond in current coarse cell
  const cellSize = WORLD_CONFIG.ponds.cellSize;
  const cx = Math.round(x / cellSize);
  const cz = Math.round(z / cellSize);
  const cellPond = getPondInCell(cx, cz);
  if (cellPond) {
    h = carveSinglePond(x, z, h, cellPond);
  }

  // Carve deterministic Shadowed Forest Island & surrounding water moat
  const forestZone = getDeepForestZoneAt(x, z, 122);
  if (forestZone) {
    h = carveForestIslandRaw(x, z, h, forestZone);
  }

  return h;
}

/**
 * Walkable height including elevated arched bridges over forest island moats.
 */
export function getWalkHeight(x, z) {
  const groundY = getHeight(x, z);
  const bridge = getBridgeDeckInfo(x, z);
  if (bridge) {
    const targetY = lerp(groundY, bridge.y, bridge.rampBlend);
    return Math.max(groundY, targetY);
  }
  return groundY;
}

export function getNormal(x, z, target = new THREE.Vector3()) {
  const eps = 0.65;
  const hL = getHeight(x - eps, z);
  const hR = getHeight(x + eps, z);
  const hD = getHeight(x, z - eps);
  const hU = getHeight(x, z + eps);
  return target.set(hL - hR, 2.0 * eps, hD - hU).normalize();
}

// ---------------------------------------------------------------------------
// Anti-Tiling PBR Terrain Material (Cohesive with Dense Grass Field)
// ---------------------------------------------------------------------------
function makeSeamlessFallbackSet(maxAniso) {
  const size = 256;
  const count = size * size;
  const heightField = new Float32Array(count);
  const diffData = new Uint8Array(count * 4);
  const norData = new Uint8Array(count * 4);
  const roughData = new Uint8Array(count * 4);

  const twoPi = Math.PI * 2;
  for (let y = 0; y < size; y++) {
    const ty = (y / size) * twoPi;
    for (let x = 0; x < size; x++) {
      const tx = (x / size) * twoPi;
      const idx = y * size + x;

      const macro =
        Math.sin(tx * 2 + Math.cos(ty * 2)) * 0.35 +
        Math.cos(ty * 3 - Math.sin(tx * 2)) * 0.25 +
        Math.sin((tx + ty) * 4) * 0.15;

      const clump =
        Math.sin(tx * 7 + Math.sin(ty * 5) * 1.4) * 0.22 +
        Math.cos(ty * 9 + Math.cos(tx * 6) * 1.2) * 0.18;

      let h = ((x * 374761393 + y * 668265263) ^ 0x5bf03635) >>> 0;
      h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
      const grain = ((h ^ (h >>> 16)) & 255) / 255;

      const bladeSignal = Math.sin(tx * 17 + grain * 2.2) * Math.cos(ty * 19 - grain * 1.7);
      const heightVal = 0.5 + macro * 0.22 + clump * 0.2 + bladeSignal * 0.16 + (grain - 0.5) * 0.18;
      heightField[idx] = heightVal;

      const shade = Math.max(0.55, Math.min(1.18, 0.84 + macro * 0.14 + clump * 0.12 + (grain - 0.5) * 0.14));
      const warmShift = Math.max(0, Math.min(1, 0.5 + macro * 0.5));
      diffData[idx * 4] = Math.min(255, Math.round((118 + warmShift * 18) * shade));
      diffData[idx * 4 + 1] = Math.min(255, Math.round((130 + clump * 12) * shade));
      diffData[idx * 4 + 2] = Math.min(255, Math.round((72 - warmShift * 8) * shade));
      diffData[idx * 4 + 3] = 255;

      const roughVal = Math.max(170, Math.min(248, Math.round(224 - bladeSignal * 22 + (grain - 0.5) * 18)));
      roughData[idx * 4] = roughVal;
      roughData[idx * 4 + 1] = roughVal;
      roughData[idx * 4 + 2] = roughVal;
      roughData[idx * 4 + 3] = 255;
    }
  }

  const strength = 2.6;
  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) & (size - 1);
    const yp = (y + 1) & (size - 1);
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) & (size - 1);
      const xp = (x + 1) & (size - 1);
      const idx = y * size + x;

      const dx = (heightField[y * size + xp] - heightField[y * size + xm]) * strength;
      const dy = (heightField[yp * size + x] - heightField[ym * size + x]) * strength;
      const nz = 1.0;
      const invLen = 1.0 / Math.hypot(-dx, -dy, nz);

      norData[idx * 4] = Math.round(((-dx * invLen) * 0.5 + 0.5) * 255);
      norData[idx * 4 + 1] = Math.round(((-dy * invLen) * 0.5 + 0.5) * 255);
      norData[idx * 4 + 2] = Math.round(((nz * invLen) * 0.5 + 0.5) * 255);
      norData[idx * 4 + 3] = 255;
    }
  }

  const prep = (tex, isSrgb) => {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = maxAniso;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    if (isSrgb) tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  };

  return {
    diff: prep(new THREE.DataTexture(diffData, size, size), true),
    nor: prep(new THREE.DataTexture(norData, size, size), false),
    rough: prep(new THREE.DataTexture(roughData, size, size), false),
  };
}

export function createTerrainMaterial(renderer, isSoftwareGl, loadingManager) {
  const maxAniso = isSoftwareGl
    ? 1
    : Math.min(8, renderer.capabilities.getMaxAnisotropy());

  const fallback = makeSeamlessFallbackSet(maxAniso);

  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: fallback.diff,
    normalMap: fallback.nor,
    normalScale: new THREE.Vector2(0.88, 0.88),
    roughnessMap: fallback.rough,
    roughness: 0.92,
    metalness: 0.0,
    envMapIntensity: 0.38,
  });

  const forestZoneUniform = {
    value: new THREE.Vector4(0, 0, 1, 0.0),
  };
  const forestWobbleUniform = {
    value: new THREE.Vector4(0.055, 0.8, 0.035, 2.1),
  };
  const forestMoatUniform = {
    value: WORLD_CONFIG.deepForest.moatWidth || 58,
  };
  material.userData.forestZoneUniform = forestZoneUniform;
  material.userData.forestWobbleUniform = forestWobbleUniform;
  material.userData.forestMoatUniform = forestMoatUniform;

  const loader = new THREE.TextureLoader(loadingManager);
  loader.setCrossOrigin('anonymous');

  const configureTex = (tex, isSrgb) => {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = maxAniso;
    if (isSrgb) tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  };

  loader.load(
    assetUrl('grass_ground_diff.jpg'),
    (tex) => {
      material.map = configureTex(tex, true);
      fallback.diff.dispose();
      material.needsUpdate = true;
    },
    undefined,
    () => {},
  );

  loader.load(
    assetUrl('grass_ground_nor_gl.jpg'),
    (tex) => {
      material.normalMap = configureTex(tex, false);
      fallback.nor.dispose();
      material.needsUpdate = true;
    },
    undefined,
    () => {},
  );

  loader.load(
    assetUrl('grass_ground_rough.jpg'),
    (tex) => {
      material.roughnessMap = configureTex(tex, false);
      fallback.rough.dispose();
      material.needsUpdate = true;
    },
    undefined,
    () => {},
  );

  material.customProgramCacheKey = () => 'golden_grassland_terrain_v5';

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uForestZone = forestZoneUniform;
    shader.uniforms.uForestWobble = forestWobbleUniform;
    shader.uniforms.uForestMoatWidth = forestMoatUniform;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vTerrainWorldPos;
        varying vec3 vTerrainWorldNormal;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vTerrainWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vTerrainWorldNormal = normalize(mat3(modelMatrix) * objectNormal);`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec4 uForestZone;
        uniform vec4 uForestWobble;
        uniform float uForestMoatWidth;
        varying vec3 vTerrainWorldPos;
        varying vec3 vTerrainWorldNormal;

        float terrainHash(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }

        float terrainNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          float a = terrainHash(i);
          float b = terrainHash(i + vec2(1.0, 0.0));
          float c = terrainHash(i + vec2(0.0, 1.0));
          float d = terrainHash(i + vec2(1.0, 1.0));
          return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
        }

        float terrainFbm(vec2 p) {
          float s = 0.0;
          float a = 0.5;
          mat2 m = mat2(0.80, -0.60, 0.60, 0.80);
          for (int i = 0; i < 3; i++) {
            s += a * terrainNoise(p);
            p = m * p * 2.03 + vec2(17.1, 31.7);
            a *= 0.5;
          }
          return s;
        }

        vec4 sampleAntiTile(sampler2D tex, vec2 baseUv, vec2 worldXZ, float macroNoise) {
          vec2 uvA = baseUv;
          mat2 rotB = mat2(0.64278, -0.76604, 0.76604, 0.64278);
          vec2 uvB = rotB * (baseUv * 0.73) + vec2(0.37, 0.61);
          float blendMask = smoothstep(0.28, 0.72, macroNoise);
          vec4 colA = texture2D(tex, uvA);
          vec4 colB = texture2D(tex, uvB);
          vec4 detailCol = mix(colA, colB, blendMask);

          float dist = length(cameraPosition.xz - worldXZ);
          float farFade = smoothstep(75.0, 420.0, dist);
          vec4 macroCol = texture2D(tex, baseUv * 0.14 + vec2(0.19, 0.43));
          return mix(detailCol, mix(detailCol, macroCol, 0.65), farFade);
        }`,
      )
      .replace(
        '#include <map_fragment>',
        `#ifdef USE_MAP
          vec2 xz = vTerrainWorldPos.xz;
          float macroA = terrainFbm(xz * 0.018);
          float macroB = terrainFbm(xz * 0.0042 + vec2(43.0, -19.0));
          float microDetail = terrainNoise(xz * 0.34);
          float rootClump = terrainNoise(xz * 1.15);

          vec4 sampledDiffuseColor = sampleAntiTile(map, vMapUv, xz, macroA);

          // Grass-matched ground tinting so dense grass blades & distant hills unify seamlessly
          vec3 lushGrassTint = vec3(0.66, 0.79, 0.44);
          vec3 goldenGrassTint = vec3(1.06, 0.92, 0.54);
          vec3 earthLoamTint = vec3(0.64, 0.50, 0.36);
          vec3 mountainSlateTint = vec3(0.58, 0.55, 0.52);

          float sunDryMask = smoothstep(0.32, 0.74, macroB) * smoothstep(2.0, 28.0, vTerrainWorldPos.y);
          vec3 grassTint = mix(lushGrassTint, goldenGrassTint, sunDryMask);

          float slope = 1.0 - clamp(vTerrainWorldNormal.y, 0.0, 1.0);
          float earthMask = smoothstep(0.08, 0.28, slope + (macroA - 0.5) * 0.07);
          vec3 biomeTint = mix(grassTint, earthLoamTint, earthMask);

          // High mountain stone & scree tint on steep elevated valley peaks
          float alpineMask = smoothstep(48.0, 145.0, vTerrainWorldPos.y) * smoothstep(0.03, 0.22, slope + 0.05);
          biomeTint = mix(biomeTint, mountainSlateTint, alpineMask);

          // Ground contact darkening matching grass base AO & hollow occlusion
          float grassRootAO = mix(0.74, 1.04, smoothstep(0.15, 0.85, rootClump * 0.55 + microDetail * 0.45));
          float hollowAO = mix(0.82, 1.02, smoothstep(0.20, 0.80, macroA));
          float elevationAO = smoothstep(-16.0, 20.0, vTerrainWorldPos.y);
          float nearRootShade = mix(0.88, 1.0, smoothstep(14.0, 42.0, length(cameraPosition.xz - xz)));
          float contactShade = grassRootAO * hollowAO * mix(0.86, 1.03, elevationAO) * nearRootShade;

          sampledDiffuseColor.rgb *= biomeTint * contactShade;

          // Shadowed Forest Island dark earth, moss & sandy-silt moat lakebed blending
          if (uForestZone.w > 0.5) {
            vec2 fDelta = xz - uForestZone.xy;
            float fDist = length(fDelta);
            float ang = atan(fDelta.y, fDelta.x);
            float rIsland = uForestZone.z * (
              1.0
              + uForestWobble.x * sin(2.0 * ang + uForestWobble.y)
              + uForestWobble.z * cos(3.0 * ang + uForestWobble.w)
            );
            float rMoatOuter = rIsland + uForestMoatWidth;

            if (fDist < rMoatOuter + 10.0) {
              // Subtle dark wet silt & shoreline pebbles in surrounding water moat
              float moatMask = smoothstep(rMoatOuter + 4.0, rMoatOuter - 4.0, fDist)
                             * smoothstep(rIsland - 2.0, rIsland + 3.0, fDist);
              vec3 wetShoreTint = vec3(0.24, 0.22, 0.16);
              sampledDiffuseColor.rgb = mix(sampledDiffuseColor.rgb, wetShoreTint, moatMask * 0.85);
            }

            float forestMask = 1.0 - smoothstep(rIsland - 20.0, rIsland + 2.0, fDist);
            if (forestMask > 0.005) {
              float mossPatch = terrainFbm(xz * 0.095 + vec2(12.4, -7.1));
              float litterDetail = terrainNoise(xz * 0.65);

              vec3 darkEarthLoam = vec3(0.08, 0.065, 0.048);
              vec3 dampMossFloor = vec3(0.075, 0.14, 0.065);
              vec3 shadowUndergrowth = vec3(0.10, 0.17, 0.08);

              vec3 floorBase = mix(darkEarthLoam, dampMossFloor, smoothstep(0.32, 0.68, mossPatch));
              floorBase = mix(floorBase, shadowUndergrowth, smoothstep(0.62, 0.88, mossPatch) * 0.55);
              floorBase *= mix(0.76, 1.08, litterDetail);

              float canopyDim = mix(0.92, 0.48, forestMask);
              float slopeDark = mix(1.0, 0.65, smoothstep(0.08, 0.34, slope));
              vec3 texturedFloor = mix(floorBase * 1.35, sampledDiffuseColor.rgb * 0.18, 0.28);
              vec3 finalForest = mix(floorBase, texturedFloor, 0.44) * canopyDim * slopeDark;

              sampledDiffuseColor.rgb = mix(sampledDiffuseColor.rgb, finalForest, forestMask);
            }
          }

          diffuseColor *= sampledDiffuseColor;
        #endif`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `float roughnessFactor = roughness;
        #ifdef USE_ROUGHNESSMAP
          float roughMacro = terrainNoise(vTerrainWorldPos.xz * 0.022);
          vec4 texelRoughness = sampleAntiTile(roughnessMap, vRoughnessMapUv, vTerrainWorldPos.xz, roughMacro);
          roughnessFactor *= mix(0.85, 1.08, texelRoughness.g);
        #endif`,
      );
  };

  return material;
}

// ---------------------------------------------------------------------------
// Quadtree Chunk / LOD Terrain Streaming Manager
// ---------------------------------------------------------------------------
const _tmpNormal = new THREE.Vector3();

export class TerrainManager {
  constructor(scene, material) {
    this.scene = scene;
    this.material = material;
    this.group = new THREE.Group();
    this.group.name = 'TerrainChunks';
    this.scene.add(this.group);

    this.geometryCache = new Map();
    this.activeMeshes = new Map();
    this.meshPool = [];
    this.frameCounter = 0;

    this.desiredLeaves = [];
    this.lastSnapX = NaN;
    this.lastSnapZ = NaN;

    // Pre-allocated scratch structures to avoid per-frame GC spikes
    this._topologyCache = new Map();
    this._heightScratch = null;
    this._desiredKeys = new Set();
    this._unbuiltLeaves = [];
    this._allSatisfied = false;
  }

  _getTopology(segments) {
    let topo = this._topologyCache.get(segments);
    if (topo) return topo;

    const vertsPerSide = segments + 1;
    const surfaceVertCount = vertsPerSide * vertsPerSide;
    const perimeterCount = segments * 4;
    const skirtRingSurfIndices = new Uint32Array(perimeterCount);

    let p = 0;
    for (let ix = 0; ix < segments; ix++) skirtRingSurfIndices[p++] = ix;
    for (let iz = 0; iz < segments; iz++) skirtRingSurfIndices[p++] = iz * vertsPerSide + segments;
    for (let ix = segments; ix > 0; ix--) skirtRingSurfIndices[p++] = segments * vertsPerSide + ix;
    for (let iz = segments; iz > 0; iz--) skirtRingSurfIndices[p++] = iz * vertsPerSide;

    const surfaceTris = segments * segments * 2;
    const skirtTris = perimeterCount * 2;
    const indices = new Uint32Array((surfaceTris + skirtTris) * 3);
    let idx = 0;

    for (let iz = 0; iz < segments; iz++) {
      for (let ix = 0; ix < segments; ix++) {
        const a = iz * vertsPerSide + ix;
        const b = a + 1;
        const c = a + vertsPerSide;
        const d = c + 1;
        indices[idx++] = a;
        indices[idx++] = c;
        indices[idx++] = b;
        indices[idx++] = b;
        indices[idx++] = c;
        indices[idx++] = d;
      }
    }

    for (let i = 0; i < perimeterCount; i++) {
      const next = (i + 1) % perimeterCount;
      const topA = skirtRingSurfIndices[i];
      const topB = skirtRingSurfIndices[next];
      const botA = surfaceVertCount + i;
      const botB = surfaceVertCount + next;
      indices[idx++] = topA;
      indices[idx++] = botA;
      indices[idx++] = topB;
      indices[idx++] = topB;
      indices[idx++] = botA;
      indices[idx++] = botB;
    }

    topo = {
      indexAttr: new THREE.BufferAttribute(indices, 1),
      skirtRingSurfIndices,
      surfaceVertCount,
      perimeterCount,
    };
    this._topologyCache.set(segments, topo);
    return topo;
  }

  _buildChunkGeometry(cx, cz, size, segments) {
    const vertsPerSide = segments + 1;
    const paddedSide = segments + 3;
    const paddedLen = paddedSide * paddedSide;
    if (!this._heightScratch || this._heightScratch.length < paddedLen) {
      this._heightScratch = new Float32Array(paddedLen);
    }
    const hGrid = this._heightScratch;

    const half = size * 0.5;
    const step = size / segments;

    // Sample padded height grid once (~625 samples instead of ~2,645 with separate getNormal calls)
    for (let gz = 0; gz < paddedSide; gz++) {
      const wz = cz - half + (gz - 1) * step;
      const rowOff = gz * paddedSide;
      for (let gx = 0; gx < paddedSide; gx++) {
        const wx = cx - half + (gx - 1) * step;
        hGrid[rowOff + gx] = getHeight(wx, wz);
      }
    }

    const topo = this._getTopology(segments);
    const totalVerts = topo.surfaceVertCount + topo.perimeterCount;

    const positions = new Float32Array(totalVerts * 3);
    const normals = new Float32Array(totalVerts * 3);
    const uvs = new Float32Array(totalVerts * 2);

    const uvScale = 0.16;
    const inv2Step = 1.0 / (2.0 * step);

    let minY = Infinity;
    let maxY = -Infinity;

    let ptr = 0;
    let uvPtr = 0;
    for (let iz = 0; iz <= segments; iz++) {
      const lz = -half + iz * step;
      const wz = cz + lz;
      const gz = iz + 1;
      const rowOff = gz * paddedSide;
      const rowUp = (gz - 1) * paddedSide;
      const rowDn = (gz + 1) * paddedSide;

      for (let ix = 0; ix <= segments; ix++) {
        const lx = -half + ix * step;
        const wx = cx + lx;
        const gx = ix + 1;

        const wy = hGrid[rowOff + gx];
        if (wy < minY) minY = wy;
        if (wy > maxY) maxY = wy;

        positions[ptr] = lx;
        positions[ptr + 1] = wy;
        positions[ptr + 2] = lz;

        const dhdx = (hGrid[rowOff + gx + 1] - hGrid[rowOff + gx - 1]) * inv2Step;
        const dhdz = (hGrid[rowDn + gx] - hGrid[rowUp + gx]) * inv2Step;
        const invLen = 1.0 / Math.hypot(dhdx, 1.0, dhdz);

        normals[ptr] = -dhdx * invLen;
        normals[ptr + 1] = invLen;
        normals[ptr + 2] = -dhdz * invLen;

        uvs[uvPtr] = wx * uvScale;
        uvs[uvPtr + 1] = wz * uvScale;

        ptr += 3;
        uvPtr += 2;
      }
    }

    const skirtDrop = Math.max(4.0, size * 0.085);
    const skirtMinY = minY - skirtDrop;

    const ring = topo.skirtRingSurfIndices;
    const surfCount = topo.surfaceVertCount;
    for (let i = 0; i < topo.perimeterCount; i++) {
      const surfIdx = ring[i];
      const s3 = surfIdx * 3;
      const d3 = (surfCount + i) * 3;
      positions[d3] = positions[s3];
      positions[d3 + 1] = positions[s3 + 1] - skirtDrop;
      positions[d3 + 2] = positions[s3 + 2];

      normals[d3] = normals[s3];
      normals[d3 + 1] = normals[s3 + 1];
      normals[d3 + 2] = normals[s3 + 2];

      const s2 = surfIdx * 2;
      const d2 = (surfCount + i) * 2;
      uvs[d2] = uvs[s2];
      uvs[d2 + 1] = uvs[s2 + 1];
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geometry.setIndex(topo.indexAttr);

    geometry.boundingBox = new THREE.Box3(
      new THREE.Vector3(-half, skirtMinY, -half),
      new THREE.Vector3(half, maxY, half),
    );
    geometry.boundingSphere = new THREE.Sphere();
    geometry.boundingBox.getBoundingSphere(geometry.boundingSphere);

    return geometry;
  }

  _getOrCreateGeometry(key, cx, cz, size) {
    const cached = this.geometryCache.get(key);
    if (cached) {
      cached.lastUsed = this.frameCounter;
      return cached.geometry;
    }
    const geometry = this._buildChunkGeometry(cx, cz, size, WORLD_CONFIG.chunkSegments);
    this.geometryCache.set(key, { geometry, lastUsed: this.frameCounter });
    return geometry;
  }

  _evictOldGeometries() {
    if (this.geometryCache.size <= WORLD_CONFIG.geometryCacheLimit) return;
    const entries = [];
    for (const [key, val] of this.geometryCache.entries()) {
      if (!this.activeMeshes.has(key)) {
        entries.push([key, val.lastUsed]);
      }
    }
    entries.sort((a, b) => a[1] - b[1]);
    const toRemove = this.geometryCache.size - WORLD_CONFIG.geometryCacheLimit;
    for (let i = 0; i < Math.min(toRemove, entries.length); i++) {
      const key = entries[i][0];
      const entry = this.geometryCache.get(key);
      if (entry) {
        entry.geometry.dispose();
        this.geometryCache.delete(key);
      }
    }
  }

  _acquireMesh(geometry, cx, cz) {
    const mesh = this.meshPool.length > 0
      ? this.meshPool.pop()
      : new THREE.Mesh(geometry, this.material);
    mesh.geometry = geometry;
    mesh.position.set(cx, 0, cz);
    mesh.visible = true;
    mesh.receiveShadow = false;
    if (!mesh.parent) this.group.add(mesh);
    return mesh;
  }

  _releaseMesh(mesh) {
    mesh.visible = false;
    this.meshPool.push(mesh);
  }

  _collectQuadtreeLeaves(cx, cz, size, playerX, playerZ, outLeaves) {
    const dx = cx - playerX;
    const dz = cz - playerZ;
    const dist = Math.hypot(dx, dz);

    if (
      size > WORLD_CONFIG.minNodeSize &&
      dist < size * WORLD_CONFIG.lodSplitFactor + size * 0.65
    ) {
      const childSize = size * 0.5;
      const q = childSize * 0.5;
      this._collectQuadtreeLeaves(cx - q, cz - q, childSize, playerX, playerZ, outLeaves);
      this._collectQuadtreeLeaves(cx + q, cz - q, childSize, playerX, playerZ, outLeaves);
      this._collectQuadtreeLeaves(cx - q, cz + q, childSize, playerX, playerZ, outLeaves);
      this._collectQuadtreeLeaves(cx + q, cz + q, childSize, playerX, playerZ, outLeaves);
      return;
    }

    const ix = Math.round(cx / size);
    const iz = Math.round(cz / size);
    const key = `${size}:${ix}:${iz}`;
    outLeaves.push({ key, cx, cz, size, dist });
  }

  _rebuildDesiredLeaves(playerX, playerZ) {
    const rootSize = WORLD_CONFIG.rootNodeSize;
    const snapX = Math.round(playerX / rootSize) * rootSize;
    const snapZ = Math.round(playerZ / rootSize) * rootSize;
    const ringCount = Math.ceil(WORLD_CONFIG.worldHalfExtent / rootSize);

    const leaves = [];
    for (let gz = -ringCount; gz <= ringCount; gz++) {
      for (let gx = -ringCount; gx <= ringCount; gx++) {
        const cx = snapX + gx * rootSize;
        const cz = snapZ + gz * rootSize;
        if (Math.hypot(cx - playerX, cz - playerZ) <= WORLD_CONFIG.worldHalfExtent + rootSize * 0.5) {
          this._collectQuadtreeLeaves(cx, cz, rootSize, playerX, playerZ, leaves);
        }
      }
    }

    leaves.sort((a, b) => a.dist - b.dist);
    this.desiredLeaves = leaves;
    this.lastSnapX = playerX;
    this.lastSnapZ = playerZ;
    this._allSatisfied = false;
  }

  warmInitialArea(playerX, playerZ) {
    this.frameCounter++;
    this._rebuildDesiredLeaves(playerX, playerZ);
    for (const leaf of this.desiredLeaves) {
      const geom = this._getOrCreateGeometry(leaf.key, leaf.cx, leaf.cz, leaf.size);
      const mesh = this._acquireMesh(geom, leaf.cx, leaf.cz);
      mesh.userData.size = leaf.size;
      this.activeMeshes.set(leaf.key, mesh);
    }
    this._allSatisfied = true;
  }

  update(playerX, playerZ) {
    this.frameCounter++;

    const moved =
      Number.isNaN(this.lastSnapX) ||
      Math.hypot(playerX - this.lastSnapX, playerZ - this.lastSnapZ) >= 8.0;

    if (moved) {
      this._rebuildDesiredLeaves(playerX, playerZ);
    } else if (this._allSatisfied) {
      return;
    }

    const desiredKeys = this._desiredKeys;
    desiredKeys.clear();
    const unbuiltLeaves = this._unbuiltLeaves;
    unbuiltLeaves.length = 0;

    let builtThisFrame = 0;
    const buildBudgetStart = performance.now();

    for (let i = 0; i < this.desiredLeaves.length; i++) {
      const leaf = this.desiredLeaves[i];
      desiredKeys.add(leaf.key);
      if (this.activeMeshes.has(leaf.key)) {
        const cached = this.geometryCache.get(leaf.key);
        if (cached) cached.lastUsed = this.frameCounter;
        continue;
      }

      if (this.geometryCache.has(leaf.key)) {
        const geom = this._getOrCreateGeometry(leaf.key, leaf.cx, leaf.cz, leaf.size);
        const mesh = this._acquireMesh(geom, leaf.cx, leaf.cz);
        mesh.userData.size = leaf.size;
        this.activeMeshes.set(leaf.key, mesh);
      } else if (
        builtThisFrame < WORLD_CONFIG.maxChunkBuildsPerFrame &&
        (builtThisFrame === 0 || performance.now() - buildBudgetStart < 2.2)
      ) {
        const geom = this._getOrCreateGeometry(leaf.key, leaf.cx, leaf.cz, leaf.size);
        const mesh = this._acquireMesh(geom, leaf.cx, leaf.cz);
        mesh.userData.size = leaf.size;
        this.activeMeshes.set(leaf.key, mesh);
        builtThisFrame++;
      } else {
        unbuiltLeaves.push(leaf);
      }
    }

    for (const [key, mesh] of this.activeMeshes.entries()) {
      if (desiredKeys.has(key)) continue;
      let coversUnbuilt = false;
      if (unbuiltLeaves.length > 0) {
        const mHalf = (mesh.userData.size || WORLD_CONFIG.minNodeSize) * 0.5;
        const mx = mesh.position.x;
        const mz = mesh.position.z;
        for (let i = 0; i < unbuiltLeaves.length; i++) {
          const u = unbuiltLeaves[i];
          const uHalf = u.size * 0.5;
          if (
            Math.abs(mx - u.cx) < mHalf + uHalf - 0.1 &&
            Math.abs(mz - u.cz) < mHalf + uHalf - 0.1
          ) {
            coversUnbuilt = true;
            break;
          }
        }
      }
      if (!coversUnbuilt) {
        this._releaseMesh(mesh);
        this.activeMeshes.delete(key);
      }
    }

    this._allSatisfied = unbuiltLeaves.length === 0;

    if (this.frameCounter % 30 === 0) {
      this._evictOldGeometries();
    }
  }

  dispose() {
    for (const mesh of this.activeMeshes.values()) {
      this.group.remove(mesh);
    }
    this.activeMeshes.clear();
    for (const mesh of this.meshPool) {
      this.group.remove(mesh);
    }
    this.meshPool.length = 0;
    for (const entry of this.geometryCache.values()) {
      entry.geometry.dispose();
    }
    this.geometryCache.clear();
    this._topologyCache.clear();
    this._desiredKeys.clear();
    this._unbuiltLeaves.length = 0;
    this.desiredLeaves.length = 0;
    this._heightScratch = null;
    this.scene.remove(this.group);
  }
}
