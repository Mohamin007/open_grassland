import * as THREE from 'three';
import { WORLD_CONFIG } from './config.js';
import { getHeight, getWaterDepthAt } from './terrain.js';

const _cloakMat = new THREE.MeshStandardMaterial({
  color: 0x0b0c12,
  roughness: 0.92,
  metalness: 0.08,
  emissive: 0x09040b,
  emissiveIntensity: 0.55,
  side: THREE.DoubleSide,
});

const _limbMat = new THREE.MeshStandardMaterial({
  color: 0x13141c,
  roughness: 0.78,
  metalness: 0.14,
});

const _voidFaceMat = new THREE.MeshBasicMaterial({
  color: 0x020204,
});

const _eyeMat = new THREE.MeshBasicMaterial({
  color: 0xff1e38,
  toneMapped: false,
});

function createJaggedCloakGeometry() {
  const geom = new THREE.CylinderGeometry(0.28, 0.76, 1.72, 10, 3, true);
  geom.translate(0, 0.86, 0);
  const pos = geom.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const angle = Math.atan2(z, x);
    if (y < 0.25) {
      // Jagged tattered cloak hem
      const saw = Math.abs(Math.sin(angle * 5.0));
      pos.setY(i, y + saw * 0.30);
      const flare = 1.0 + 0.18 * Math.cos(angle * 3.0);
      pos.setX(i, x * flare);
      pos.setZ(i, z * flare);
    }
  }
  geom.computeVertexNormals();
  return geom;
}

function createShadowMistTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 32);
  grad.addColorStop(0, 'rgba(32, 14, 24, 0.92)');
  grad.addColorStop(0.5, 'rgba(14, 10, 18, 0.45)');
  grad.addColorStop(1, 'rgba(6, 6, 10, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function closestDistSqPointToSegment(px, py, pz, ax, ay, az, bx, by, bz) {
  const abx = bx - ax;
  const aby = by - ay;
  const abz = bz - az;
  const abLenSq = abx * abx + aby * aby + abz * abz;
  if (abLenSq <= 1e-8) {
    const dx = px - ax;
    const dy = py - ay;
    const dz = pz - az;
    return dx * dx + dy * dy + dz * dz;
  }
  let t = ((px - ax) * abx + (py - ay) * aby + (pz - az) * abz) / abLenSq;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  const cx = ax + abx * t;
  const cy = ay + aby * t;
  const cz = az + abz * t;
  const dx = px - cx;
  const dy = py - cy;
  const dz = pz - cz;
  return dx * dx + dy * dy + dz * dz;
}

function createBurstMoteTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 32;
  canvas.height = 32;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createRadialGradient(16, 16, 1, 16, 16, 15);
  grad.addColorStop(0, 'rgba(255, 255, 255, 1.0)');
  grad.addColorStop(0.45, 'rgba(255, 165, 190, 0.72)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 32, 32);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const _raycaster = new THREE.Raycaster();
const _ndcVec = new THREE.Vector2();
const _throwOrigin = new THREE.Vector3();
const _throwDir = new THREE.Vector3();
const _camRight = new THREE.Vector3();
const _camUp = new THREE.Vector3();

/**
 * Lightweight, high-FPS procedural Shadow Stalker / Night Survival combat system:
 * - Pre-pooled 14 wraiths (8 -> 14 across Night Waves I–IV) with shared geometry/materials
 * - Equipped moonlit-rune Stone viewmodel in camera right hand + reticle throw aiming
 * - Arcing thrown stones with swept segment collision & dramatic dissolve particle bursts
 * - Persistent personal best Night Survival time & banish counter
 */
export class NightStalkerManager {
  constructor(scene, camera, options = {}) {
    this.scene = scene;
    this.camera = camera;
    this.onCaught = options.onCaught || null;
    this.onThrow = options.onThrow || null;
    this.onBanish = options.onBanish || null;
    this.onWaveChange = options.onWaveChange || null;

    this.baseCount = WORLD_CONFIG.night.stalkerCount || 8;
    this.maxCount = WORLD_CONFIG.night.maxStalkerCount || 14;
    this.bestKey = WORLD_CONFIG.night.storageBestKey || 'ghg_night_best_seconds';

    this.group = new THREE.Group();
    this.group.name = 'NightStalkers';
    this.group.visible = false;
    this.scene.add(this.group);

    this.sharedGeometries = {
      cloak: createJaggedCloakGeometry(),
      torso: new THREE.CylinderGeometry(0.42, 0.29, 0.86, 7),
      hood: new THREE.ConeGeometry(0.36, 0.68, 7),
      voidHead: new THREE.SphereGeometry(0.20, 6, 5),
      arm: new THREE.CylinderGeometry(0.055, 0.022, 0.94, 5),
      eye: new THREE.BoxGeometry(0.072, 0.025, 0.036),
      stone: new THREE.DodecahedronGeometry(0.14, 0),
    };
    this.sharedGeometries.torso.translate(0, 1.72, 0);
    this.sharedGeometries.hood.rotateX(0.32);
    this.sharedGeometries.hood.translate(0, 2.34, 0.08);
    this.sharedGeometries.voidHead.translate(0, 2.15, 0.14);
    this.sharedGeometries.arm.translate(0, -0.42, 0);

    // 1. Pool of Shadow Stalkers
    this.stalkers = [];
    for (let i = 0; i < this.maxCount; i++) {
      const root = new THREE.Group();
      root.name = `NightWraith_${i}`;

      const cloak = new THREE.Mesh(this.sharedGeometries.cloak, _cloakMat);
      const torso = new THREE.Mesh(this.sharedGeometries.torso, _cloakMat);
      const hood = new THREE.Mesh(this.sharedGeometries.hood, _cloakMat);
      const voidHead = new THREE.Mesh(this.sharedGeometries.voidHead, _voidFaceMat);

      const leftArm = new THREE.Mesh(this.sharedGeometries.arm, _limbMat);
      leftArm.position.set(-0.36, 1.98, 0.08);
      leftArm.rotation.set(-0.88, 0.18, 0.24);

      const rightArm = new THREE.Mesh(this.sharedGeometries.arm, _limbMat);
      rightArm.position.set(0.36, 1.98, 0.08);
      rightArm.rotation.set(-0.88, -0.18, -0.24);

      const leftEye = new THREE.Mesh(this.sharedGeometries.eye, _eyeMat);
      leftEye.position.set(-0.082, 2.18, 0.30);
      leftEye.rotation.z = -0.22;

      const rightEye = new THREE.Mesh(this.sharedGeometries.eye, _eyeMat);
      rightEye.position.set(0.082, 2.18, 0.30);
      rightEye.rotation.z = 0.22;

      root.add(cloak, torso, hood, voidHead, leftArm, rightArm, leftEye, rightEye);
      root.frustumCulled = false;

      this.group.add(root);
      this.stalkers.push({
        mesh: root,
        leftArm,
        rightArm,
        leftEye,
        rightEye,
        active: i < this.baseCount,
        state: 'hunting', // 'hunting' | 'banishing' | 'respawning'
        stateTimer: 0,
        x: 0,
        y: 0,
        z: 0,
        yaw: 0,
        baseSpeed: 4.35 + (i % 4) * 0.42 + Math.random() * 0.35,
        phase: (i / this.maxCount) * Math.PI * 2 + Math.random() * 1.4,
        strafeSign: i % 2 === 0 ? 1 : -1,
        scale: 0.94 + (i % 3) * 0.09,
      });
    }

    // 2. Shared dark mist motes swirling around stalkers (1 Points draw call)
    this.motesPerStalker = 12;
    this.totalMotes = this.maxCount * this.motesPerStalker;
    this.motePositions = new Float32Array(this.totalMotes * 3);
    this.moteGeom = new THREE.BufferGeometry();
    this.moteGeom.setAttribute('position', new THREE.BufferAttribute(this.motePositions, 3));
    this.moteTexture = createShadowMistTexture();
    this.moteMat = new THREE.PointsMaterial({
      map: this.moteTexture,
      color: 0x3b2636,
      size: 1.55,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });
    this.motePoints = new THREE.Points(this.moteGeom, this.moteMat);
    this.motePoints.frustumCulled = false;
    this.group.add(this.motePoints);

    // 3. Thrown Moonlit Stone Projectiles (Pool of 8 — zero GC)
    this.stoneMat = new THREE.MeshStandardMaterial({
      color: 0xb9cce6,
      roughness: 0.62,
      metalness: 0.12,
      emissive: 0x4b78b8,
      emissiveIntensity: 0.85,
    });
    this.stones = [];
    for (let i = 0; i < 8; i++) {
      const m = new THREE.Mesh(this.sharedGeometries.stone, this.stoneMat);
      m.visible = false;
      m.scale.set(0.92, 0.82, 1.05);
      this.group.add(m);
      this.stones.push({
        mesh: m,
        active: false,
        x: 0,
        y: 0,
        z: 0,
        px: 0,
        py: 0,
        pz: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        age: 0,
      });
    }

    // 4. Pooled Impact / Banish Ember Burst Particles (1 Points draw call)
    this.burstCount = 56;
    this.burstPositions = new Float32Array(this.burstCount * 3);
    this.burstVel = new Float32Array(this.burstCount * 3);
    this.burstLife = new Float32Array(this.burstCount);
    this.burstGeom = new THREE.BufferGeometry();
    this.burstGeom.setAttribute('position', new THREE.BufferAttribute(this.burstPositions, 3));
    this.burstTexture = createBurstMoteTexture();
    this.burstMat = new THREE.PointsMaterial({
      map: this.burstTexture,
      color: 0xff6b8b,
      size: 0.55,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.burstPoints = new THREE.Points(this.burstGeom, this.burstMat);
    this.burstPoints.frustumCulled = false;
    this.group.add(this.burstPoints);
    for (let i = 0; i < this.burstCount; i++) {
      this.burstPositions[i * 3 + 1] = -9999;
    }

    // 5. Equipped Stone Viewmodel held in camera bottom-right (visible only in Night Mode)
    this.handHolder = new THREE.Group();
    this.handHolder.name = 'NightStoneViewmodel';
    this.handHolder.visible = false;
    this.handStone = new THREE.Mesh(this.sharedGeometries.stone, this.stoneMat);
    this.handStone.scale.set(0.75, 0.65, 0.85);
    this.handHolder.position.set(0.32, -0.26, -0.48);
    this.handHolder.rotation.set(0.25, -0.42, 0.15);
    this.handHolder.add(this.handStone);
    if (this.camera) {
      this.camera.add(this.handHolder);
    }

    this.active = false;
    this.elapsed = 0;
    this.nightElapsed = 0;
    this.bestSeconds = this._readBestStorage();
    this.banishedCount = 0;
    this.currentWave = 1;
    this.stoneCooldown = 0;
    this.throwAnimTimer = 0;

    this.lingerX = NaN;
    this.lingerZ = NaN;
    this.lingerFactor = 0;
    this.catchCooldown = 0;
    this.nearestDistance = Infinity;
    this.proximity = 0;
    this.aimedAtTarget = false;
    this.disposed = false;
  }

  _readBestStorage() {
    try {
      const raw = window.localStorage.getItem(this.bestKey);
      const val = raw ? parseFloat(raw) : 0;
      return Number.isFinite(val) && val > 0 ? val : 0;
    } catch {
      return 0;
    }
  }

  _writeBestStorage(val) {
    try {
      window.localStorage.setItem(this.bestKey, String(Math.floor(val)));
    } catch {
      // Ignore storage failure
    }
  }

  _spawnBurst(bx, by, bz) {
    let spawned = 0;
    for (let i = 0; i < this.burstCount && spawned < 18; i++) {
      if (this.burstLife[i] > 0) continue;
      const a = Math.random() * Math.PI * 2;
      const sp = 2.5 + Math.random() * 6.5;
      this.burstPositions[i * 3] = bx + (Math.random() - 0.5) * 0.4;
      this.burstPositions[i * 3 + 1] = by + (Math.random() - 0.5) * 0.6;
      this.burstPositions[i * 3 + 2] = bz + (Math.random() - 0.5) * 0.4;
      this.burstVel[i * 3] = Math.cos(a) * sp;
      this.burstVel[i * 3 + 1] = 2.0 + Math.random() * 5.2;
      this.burstVel[i * 3 + 2] = Math.sin(a) * sp;
      this.burstLife[i] = 0.45 + Math.random() * 0.35;
      spawned++;
    }
  }

  _pickRingPosition(playerX, playerZ, index, minR, maxR) {
    const baseAngle = (index / this.maxCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.55;
    let r = minR + Math.random() * (maxR - minR);
    let px = playerX + Math.cos(baseAngle) * r;
    let pz = playerZ + Math.sin(baseAngle) * r;

    if (getWaterDepthAt(px, pz) > 0.35) {
      r += 28;
      px = playerX + Math.cos(baseAngle + 0.45) * r;
      pz = playerZ + Math.sin(baseAngle + 0.45) * r;
    }

    return {
      x: px,
      y: getHeight(px, pz),
      z: pz,
    };
  }

  scatterAround(playerX, playerZ) {
    const minR = WORLD_CONFIG.night.minSpawnRadius;
    const maxR = WORLD_CONFIG.night.maxSpawnRadius;
    const activeTarget = this._getTargetCountForWave(this.currentWave);

    for (let i = 0; i < this.stalkers.length; i++) {
      const s = this.stalkers[i];
      s.active = i < activeTarget;
      s.state = 'hunting';
      s.stateTimer = 0;
      s.leftEye.visible = true;
      s.rightEye.visible = true;
      const pos = this._pickRingPosition(playerX, playerZ, i, minR, maxR);
      s.x = pos.x;
      s.y = pos.y;
      s.z = pos.z;
      s.mesh.visible = s.active;
      s.mesh.position.set(s.x, s.y, s.z);
      s.mesh.scale.setScalar(s.scale);
    }

    for (const st of this.stones) {
      st.active = false;
      st.mesh.visible = false;
    }

    this.lingerX = playerX;
    this.lingerZ = playerZ;
    this.lingerFactor = 0;
  }

  _getTargetCountForWave(wave) {
    if (wave >= 4) return Math.min(this.maxCount, 14);
    if (wave === 3) return Math.min(this.maxCount, 12);
    if (wave === 2) return Math.min(this.maxCount, 10);
    return Math.min(this.maxCount, this.baseCount);
  }

  resetRun(playerX = 0, playerZ = 0) {
    this.nightElapsed = 0;
    this.banishedCount = 0;
    this.currentWave = 1;
    this.stoneCooldown = 0;
    this.scatterAround(playerX, playerZ);
  }

  setActive(active, playerX = 0, playerZ = 0) {
    const next = Boolean(active);
    if (next && !this.active) {
      this.resetRun(playerX, playerZ);
    }
    this.active = next;
    this.group.visible = next;
    this.handHolder.visible = next;
    if (!next) {
      this.nearestDistance = Infinity;
      this.proximity = 0;
      this.aimedAtTarget = false;
      for (const st of this.stones) {
        st.active = false;
        st.mesh.visible = false;
      }
    }
  }

  throwStone(ndcX = 0, ndcY = 0) {
    if (this.disposed || !this.active || !this.camera) return false;
    if (this.stoneCooldown > 0) return false;

    // Acquire pooled projectile
    let slot = null;
    for (let i = 0; i < this.stones.length; i++) {
      if (!this.stones[i].active) {
        slot = this.stones[i];
        break;
      }
    }
    if (!slot) slot = this.stones[0];

    _ndcVec.set(ndcX, ndcY);
    _raycaster.setFromCamera(_ndcVec, this.camera);
    _throwDir.copy(_raycaster.ray.direction).normalize();

    // Slightly elevate launch vector so reticle throws land crisply on medium-range silhouettes
    _throwDir.y += 0.048;
    _throwDir.normalize();

    _camRight.set(1, 0, 0).applyQuaternion(this.camera.quaternion);
    _camUp.set(0, 1, 0).applyQuaternion(this.camera.quaternion);

    _throwOrigin
      .copy(this.camera.position)
      .addScaledVector(_camRight, 0.22)
      .addScaledVector(_camUp, -0.14)
      .addScaledVector(_throwDir, 0.45);

    const speed = WORLD_CONFIG.night.stoneSpeed || 46;
    slot.active = true;
    slot.age = 0;
    slot.x = _throwOrigin.x;
    slot.y = _throwOrigin.y;
    slot.z = _throwOrigin.z;
    slot.px = slot.x;
    slot.py = slot.y;
    slot.pz = slot.z;
    slot.vx = _throwDir.x * speed;
    slot.vy = _throwDir.y * speed;
    slot.vz = _throwDir.z * speed;
    slot.mesh.position.set(slot.x, slot.y, slot.z);
    slot.mesh.visible = true;

    this.stoneCooldown = WORLD_CONFIG.night.stoneCooldown || 0.52;
    this.throwAnimTimer = 0.28;

    if (this.onThrow) this.onThrow();
    return true;
  }

  _updateAimIndicator() {
    if (!this.active || !this.camera) {
      this.aimedAtTarget = false;
      return;
    }
    _ndcVec.set(0, 0);
    _raycaster.setFromCamera(_ndcVec, this.camera);
    const ox = _raycaster.ray.origin.x;
    const oy = _raycaster.ray.origin.y;
    const oz = _raycaster.ray.origin.z;
    const dx = _raycaster.ray.direction.x;
    const dy = _raycaster.ray.direction.y;
    const dz = _raycaster.ray.direction.z;

    let aimed = false;
    for (let i = 0; i < this.stalkers.length; i++) {
      const s = this.stalkers[i];
      if (!s.active || s.state !== 'hunting') continue;
      const sx = s.x - ox;
      const sy = s.y + 1.35 - oy;
      const sz = s.z - oz;
      const proj = sx * dx + sy * dy + sz * dz;
      if (proj < 1.5 || proj > 72) continue;
      const perpSq = sx * sx + sy * sy + sz * sz - proj * proj;
      if (perpSq <= 1.35 * 1.35) {
        aimed = true;
        break;
      }
    }
    this.aimedAtTarget = aimed;
  }

  update(dt, playerX, playerZ, paused = false, moveSpeed = 0) {
    if (this.disposed || !this.active) {
      this.nearestDistance = Infinity;
      this.proximity = 0;
      return {
        nearestDistance: Infinity,
        proximity: 0,
        nightElapsed: this.nightElapsed,
        bestSeconds: this.bestSeconds,
        banishedCount: this.banishedCount,
        wave: this.currentWave,
        cooldownRatio: 0,
        aimedAtTarget: false,
      };
    }

    const safeDt = Math.min(dt || 0.016, 0.05);
    this.elapsed += safeDt;
    if (this.catchCooldown > 0) this.catchCooldown = Math.max(0, this.catchCooldown - safeDt);
    if (this.stoneCooldown > 0) this.stoneCooldown = Math.max(0, this.stoneCooldown - safeDt);
    if (this.throwAnimTimer > 0) this.throwAnimTimer = Math.max(0, this.throwAnimTimer - safeDt);

    if (paused) {
      return {
        nearestDistance: this.nearestDistance,
        proximity: this.proximity,
        nightElapsed: this.nightElapsed,
        bestSeconds: this.bestSeconds,
        banishedCount: this.banishedCount,
        wave: this.currentWave,
        cooldownRatio: this.stoneCooldown / (WORLD_CONFIG.night.stoneCooldown || 0.52),
        aimedAtTarget: this.aimedAtTarget,
      };
    }

    // Advance survival timer & best record
    this.nightElapsed += safeDt;
    if (this.nightElapsed > this.bestSeconds) {
      this.bestSeconds = this.nightElapsed;
      if (Math.floor(this.nightElapsed) !== Math.floor(this.nightElapsed - safeDt)) {
        this._writeBestStorage(this.bestSeconds);
      }
    }

    // Wave escalation (Wave I: 0-40s, II: 40-90s, III: 90-150s, IV: 150s+)
    let nextWave = 1;
    if (this.nightElapsed >= 150) nextWave = 4;
    else if (this.nightElapsed >= 90) nextWave = 3;
    else if (this.nightElapsed >= 40) nextWave = 2;

    if (nextWave > this.currentWave) {
      this.currentWave = nextWave;
      const targetCount = this._getTargetCountForWave(nextWave);
      for (let i = 0; i < targetCount; i++) {
        const s = this.stalkers[i];
        if (!s.active) {
          s.active = true;
          s.state = 'hunting';
          s.stateTimer = 0;
          s.leftEye.visible = true;
          s.rightEye.visible = true;
          const pos = this._pickRingPosition(
            playerX,
            playerZ,
            i,
            WORLD_CONFIG.night.minSpawnRadius + 16,
            WORLD_CONFIG.night.maxSpawnRadius,
          );
          s.x = pos.x;
          s.y = pos.y;
          s.z = pos.z;
          s.mesh.visible = true;
          s.mesh.scale.setScalar(s.scale);
        }
      }
      if (this.onWaveChange) this.onWaveChange(nextWave);
    }

    // Held Stone Viewmodel Animation
    const sway = Math.min(1, moveSpeed / 8.0);
    const bobX = Math.cos(this.elapsed * 5.8) * 0.014 * sway;
    const bobY = Math.abs(Math.sin(this.elapsed * 5.8)) * 0.016 * sway;
    const cdNorm = this.stoneCooldown / (WORLD_CONFIG.night.stoneCooldown || 0.52);
    const swingT = this.throwAnimTimer / 0.28;
    const swingFwd = Math.sin(swingT * Math.PI) * -0.18;
    const cdDip = cdNorm * -0.16;
    this.handHolder.position.set(0.32 + bobX, -0.26 - bobY + cdDip, -0.48 + swingFwd);
    this.handStone.rotation.x += safeDt * 0.8;
    this.handStone.rotation.y += safeDt * 0.5;

    // Track lingering so stalkers steadily pressure campers
    if (Number.isNaN(this.lingerX)) {
      this.lingerX = playerX;
      this.lingerZ = playerZ;
    }
    const movedFromAnchor = Math.hypot(playerX - this.lingerX, playerZ - this.lingerZ);
    if (movedFromAnchor < 11.5) {
      this.lingerFactor = Math.min(1.0, this.lingerFactor + safeDt * 0.14);
    } else {
      this.lingerX = THREE.MathUtils.lerp(this.lingerX, playerX, 0.45);
      this.lingerZ = THREE.MathUtils.lerp(this.lingerZ, playerZ, 0.45);
      this.lingerFactor = Math.max(0, this.lingerFactor - safeDt * 0.30);
    }

    // Update Thrown Stone Projectiles + Swept Hit Detection
    const gravity = WORLD_CONFIG.night.stoneGravity || 13.5;
    const hitRadius = WORLD_CONFIG.night.stoneHitRadius || 1.42;
    const hitRadiusSq = hitRadius * hitRadius;

    for (let i = 0; i < this.stones.length; i++) {
      const st = this.stones[i];
      if (!st.active) continue;

      st.age += safeDt;
      st.px = st.x;
      st.py = st.y;
      st.pz = st.z;

      st.vy -= gravity * safeDt;
      st.x += st.vx * safeDt;
      st.y += st.vy * safeDt;
      st.z += st.vz * safeDt;
      st.mesh.position.set(st.x, st.y, st.z);
      st.mesh.rotation.x += safeDt * 12;
      st.mesh.rotation.z += safeDt * 9;

      // Swept check against active hunting stalkers (upper cloak & torso center)
      let hitStalker = null;
      for (let j = 0; j < this.stalkers.length; j++) {
        const s = this.stalkers[j];
        if (!s.active || s.state !== 'hunting') continue;
        // Check mid-torso & head capsule sample
        const dSqTorso = closestDistSqPointToSegment(
          s.x,
          s.y + 1.18,
          s.z,
          st.px,
          st.py,
          st.pz,
          st.x,
          st.y,
          st.z,
        );
        const dSqHead = closestDistSqPointToSegment(
          s.x,
          s.y + 2.02,
          s.z,
          st.px,
          st.py,
          st.pz,
          st.x,
          st.y,
          st.z,
        );
        if (dSqTorso <= hitRadiusSq || dSqHead <= hitRadiusSq) {
          hitStalker = s;
          break;
        }
      }

      if (hitStalker) {
        st.active = false;
        st.mesh.visible = false;
        hitStalker.state = 'banishing';
        hitStalker.stateTimer = 0;
        hitStalker.leftEye.visible = false;
        hitStalker.rightEye.visible = false;
        this.banishedCount += 1;
        this._spawnBurst(hitStalker.x, hitStalker.y + 1.45, hitStalker.z);
        if (this.onBanish) this.onBanish(this.banishedCount);
        continue;
      }

      const groundY = getHeight(st.x, st.z);
      if (st.y <= groundY + 0.08 || st.age > 3.2) {
        st.active = false;
        st.mesh.visible = false;
      }
    }

    // Update Burst Ember Particles
    let anyBurst = false;
    for (let i = 0; i < this.burstCount; i++) {
      if (this.burstLife[i] <= 0) continue;
      anyBurst = true;
      this.burstLife[i] -= safeDt;
      if (this.burstLife[i] <= 0) {
        this.burstPositions[i * 3 + 1] = -9999;
      } else {
        this.burstVel[i * 3 + 1] -= 9.5 * safeDt;
        this.burstPositions[i * 3] += this.burstVel[i * 3] * safeDt;
        this.burstPositions[i * 3 + 1] += this.burstVel[i * 3 + 1] * safeDt;
        this.burstPositions[i * 3 + 2] += this.burstVel[i * 3 + 2] * safeDt;
      }
    }
    if (anyBurst) {
      this.burstGeom.attributes.position.needsUpdate = true;
    }

    // Update Shadow Stalkers AI & Orbiting Mist
    const relocateDist = WORLD_CONFIG.night.relocateRadius || 168;
    const minSpawn = WORLD_CONFIG.night.minSpawnRadius || 52;
    const maxSpawn = WORLD_CONFIG.night.maxSpawnRadius || 138;
    const catchDist = WORLD_CONFIG.night.catchRadius || 2.5;
    const waveSpeedBonus = (this.currentWave - 1) * 0.68;

    let minDist = Infinity;
    let motePtr = 0;

    for (let i = 0; i < this.stalkers.length; i++) {
      const s = this.stalkers[i];
      if (!s.active) {
        for (let m = 0; m < this.motesPerStalker; m++) {
          this.motePositions[motePtr++] = 0;
          this.motePositions[motePtr++] = -9999;
          this.motePositions[motePtr++] = 0;
        }
        continue;
      }

      if (s.state === 'banishing') {
        s.stateTimer += safeDt;
        const p = Math.min(1, s.stateTimer / 0.42);
        const xzScale = s.scale * (1.0 + p * 0.35);
        const yScale = Math.max(0.02, s.scale * (1.0 - p));
        s.mesh.scale.set(xzScale, yScale, xzScale);
        s.mesh.rotation.y += safeDt * 12.0;
        s.mesh.position.y = s.y - p * 0.55;
        for (let m = 0; m < this.motesPerStalker; m++) {
          this.motePositions[motePtr++] = s.x;
          this.motePositions[motePtr++] = -9999;
          this.motePositions[motePtr++] = s.z;
        }
        if (p >= 1) {
          s.state = 'respawning';
          s.stateTimer = 1.25;
          s.mesh.visible = false;
        }
        continue;
      }

      if (s.state === 'respawning') {
        s.stateTimer -= safeDt;
        for (let m = 0; m < this.motesPerStalker; m++) {
          this.motePositions[motePtr++] = 0;
          this.motePositions[motePtr++] = -9999;
          this.motePositions[motePtr++] = 0;
        }
        if (s.stateTimer <= 0) {
          const respawn = this._pickRingPosition(playerX, playerZ, i, minSpawn + 14, maxSpawn);
          s.x = respawn.x;
          s.y = respawn.y;
          s.z = respawn.z;
          s.state = 'hunting';
          s.leftEye.visible = true;
          s.rightEye.visible = true;
          s.mesh.visible = true;
          s.mesh.scale.setScalar(s.scale);
        }
        continue;
      }

      let dx = playerX - s.x;
      let dz = playerZ - s.z;
      let dist = Math.hypot(dx, dz);

      if (dist > relocateDist) {
        const respawn = this._pickRingPosition(playerX, playerZ, i, minSpawn + 8, maxSpawn);
        s.x = respawn.x;
        s.y = respawn.y;
        s.z = respawn.z;
        dx = playerX - s.x;
        dz = playerZ - s.z;
        dist = Math.hypot(dx, dz);
      }

      if (dist > 0.001) {
        const dirX = dx / dist;
        const dirZ = dz / dist;
        const perpX = -dirZ;
        const perpZ = dirX;

        const ambushRamp = THREE.MathUtils.clamp(1.0 - (dist - 12) / 55, 0, 1);
        const moveSpeed = s.baseSpeed + waveSpeedBonus + this.lingerFactor * 4.5 + ambushRamp * 1.1;
        const weave = Math.sin(this.elapsed * 1.45 + s.phase) * 0.34 * s.strafeSign * Math.min(1, dist / 14);

        s.x += (dirX + perpX * weave) * moveSpeed * safeDt;
        s.z += (dirZ + perpZ * weave) * moveSpeed * safeDt;
        s.yaw = Math.atan2(dx, dz);
      }

      const groundY = getHeight(s.x, s.z);
      const hover = Math.sin(this.elapsed * 2.4 + s.phase) * 0.14 + 0.08;
      s.y = groundY + hover;

      s.mesh.position.set(s.x, s.y, s.z);
      s.mesh.rotation.y = s.yaw;
      s.mesh.rotation.z = Math.sin(this.elapsed * 1.8 + s.phase) * 0.05;

      const armReach = Math.sin(this.elapsed * 3.1 + s.phase) * 0.12;
      s.leftArm.rotation.x = -0.88 + armReach;
      s.rightArm.rotation.x = -0.88 - armReach;

      for (let m = 0; m < this.motesPerStalker; m++) {
        const a = this.elapsed * (0.9 + (m % 3) * 0.35) + m * 0.45 + s.phase;
        const r = 0.52 + ((m * 17) % 10) * 0.09;
        const h = 0.35 + ((m * 0.19 + this.elapsed * 0.55) % 2.15);
        this.motePositions[motePtr++] = s.x + Math.cos(a) * r;
        this.motePositions[motePtr++] = s.y + h;
        this.motePositions[motePtr++] = s.z + Math.sin(a) * r;
      }

      const postDist = Math.hypot(playerX - s.x, playerZ - s.z);
      if (postDist < minDist) minDist = postDist;
    }

    this.moteGeom.attributes.position.needsUpdate = true;
    this._updateAimIndicator();

    this.nearestDistance = minDist;
    this.proximity = THREE.MathUtils.clamp(1.0 - (minDist - 4.0) / 48.0, 0, 1);

    if (minDist <= catchDist && this.catchCooldown <= 0) {
      this.catchCooldown = 2.6;
      const runSeconds = this.nightElapsed;
      const runBanished = this.banishedCount;
      const isNewBest = runSeconds > 2 && runSeconds >= this.bestSeconds;
      this._writeBestStorage(this.bestSeconds);
      if (this.onCaught) {
        this.onCaught({
          survivedSeconds: runSeconds,
          bestSeconds: this.bestSeconds,
          banishedCount: runBanished,
          isNewBest,
        });
      }
    }

    return {
      nearestDistance: this.nearestDistance,
      proximity: this.proximity,
      nightElapsed: this.nightElapsed,
      bestSeconds: this.bestSeconds,
      banishedCount: this.banishedCount,
      wave: this.currentWave,
      cooldownRatio: this.stoneCooldown / (WORLD_CONFIG.night.stoneCooldown || 0.52),
      aimedAtTarget: this.aimedAtTarget,
    };
  }

  dispose() {
    this.disposed = true;
    if (this.camera && this.handHolder.parent === this.camera) {
      this.camera.remove(this.handHolder);
    }
    this.scene.remove(this.group);
    Object.values(this.sharedGeometries).forEach((g) => g.dispose());
    this.stoneMat.dispose();
    this.moteGeom.dispose();
    this.moteMat.dispose();
    this.moteTexture.dispose();
    this.burstGeom.dispose();
    this.burstMat.dispose();
    this.burstTexture.dispose();
  }
}
