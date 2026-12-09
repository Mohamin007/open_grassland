export const ASSET_BASE_URL = 'https://mohamin007.github.io/open_world/';

export function assetUrl(relativePath) {
  const base = ASSET_BASE_URL.endsWith('/') ? ASSET_BASE_URL : `${ASSET_BASE_URL}/`;
  const clean = relativePath.replace(/^\/+/, '');
  return `${base}${clean}`;
}

export const WORLD_CONFIG = {
  // Renderer & camera guardrails
  maxPixelRatio: 1.25,
  cameraFov: 62,
  cameraNear: 0.25,
  cameraFar: 4600,

  // Golden-hour atmosphere & fog
  fogColor: 0xe3ad6e,
  fogDensity: 0.00058,
  sunDirection: [-0.66, 0.20, -0.72],

  // Spawn & player movement
  spawnX: 0,
  spawnZ: 0,
  spawnYaw: -0.68, // Facing starter pond, sunlit valley, Old Oak & distant mountains
  spawnPitch: -0.05,
  eyeHeight: 1.72,
  walkSpeed: 5.4,
  briskSpeed: 10.5,
  sprintSpeed: 44.0,
  moveAccel: 20.0,
  moveDecel: 14.0,
  bobAmplitude: 0.042,
  bobFrequency: 9.2,

  // Quadtree chunk & LOD streaming
  worldHalfExtent: 3840, // 7,680 m x 7,680 m active quadtree window centered on player
  rootNodeSize: 512,
  minNodeSize: 64,
  chunkSegments: 22, // 22x22 grid per leaf (~2.9 m spacing at 64m LOD0)
  lodSplitFactor: 1.95, // Subdivide when distance < nodeSize * lodSplitFactor
  maxChunkBuildsPerFrame: 2,
  geometryCacheLimit: 320,

  // Phase 4: Layered & proximity audio
  audio: {
    fetchTimeoutMs: 8000,
    windVolume: 0.34,
    birdsVolume: 0.16,
    pondMaxVolume: 0.46,
    pondMinDist: 6,
    pondMaxDist: 62,
    stepVolumeWalk: 0.24,
    stepVolumeBrisk: 0.30,
    stepVolumeSprint: 0.33,
  },

  // Basin ponds & sprawling lakes (starter pond + frequent variable lakes up to 180m)
  ponds: {
    cellSize: 800,
    viewRadius: 1550,
    starterX: 32,
    starterZ: -40,
    starterRadius: 16.0,
  },
  pondSites: [],

  // Rare 450m water-surrounded Shadowed Forest Islands + bridges (~1 per 2,500m sector, >=1,200m from spawn)
  deepForest: {
    sectorSize: 2500,
    biomeSize: 450,
    islandRadius: 220,
    moatWidth: 58,
    chunkSize: 56,
    viewRadius: 118,
    maxOaks: 72,
    maxPines: 165,
    maxGnarled: 165,
    maxFerns: 300,
    fogColor: 0x101712,
    fogDensity: 0.044,
    loadTimeoutMs: 20000,
  },

  // Top-right circular topographic radar minimap
  minimap: {
    radiusMeters: 210,
    rebakeDist: 18,
  },

  // Phase 3: Instanced rocks, lightweight procedural flora, rare Old Oaks & sky birds
  props: {
    chunkSize: 64,
    viewRadius: 135,
    rocksPerChunk: 3,
    dandelionsPerChunk: 7,
    weedsPerChunk: 10,
    maxRocks: 150,
    maxDandelions: 320,
    maxWeeds: 480,
    loadTimeoutMs: 20000,
  },
  grass: {
    tileSize: 12,
    viewRadius: 36,
    fadeStart: 18,
    fadeEnd: 33,
    clumpsPerTile: 160,
    bladesPerClump: 7,
    maxBuildsPerFrame: 2,
    tileCacheLimit: 150,
  },
  oaks: {
    cellSize: 950,
    viewRadius: 1550,
    targetHeight: 19.0,
    visitRadius: 18.0,
    exitRadius: 28.0,
    maxActive: 8,
  },
  birds: {
    count: 14,
    minAltitude: 78,
    maxAltitude: 138,
  },
  quest: {
    journalAngle: -0.92,
    journalDist: 54,
    journalPickupRadius: 4.2,
    chestTargetDist: 960,
    chestOpenRadius: 4.6,
    requiredOaks: 2,
    requiredWaters: 3,
    storageNightKey: 'ghg_night_mode_unlocked',
  },
  night: {
    fogColor: 0x0d1628,
    fogDensity: 0.00084,
    moonDirection: [0.46, 0.54, -0.70],
    stalkerCount: 8,
    maxStalkerCount: 14,
    minSpawnRadius: 52,
    maxSpawnRadius: 138,
    relocateRadius: 168,
    catchRadius: 2.5,
    stoneCooldown: 0.52,
    stoneSpeed: 46,
    stoneGravity: 13.5,
    stoneHitRadius: 1.42,
    storageBestKey: 'ghg_night_best_seconds',
  },
};
