import * as THREE from 'three';
import { WORLD_CONFIG } from './config.js';
import {
  getDeepForestZoneAt,
  getHeight,
  getNormal,
  isClearOfPondsNeighborhood,
} from './terrain.js';

const _tmpNormal = new THREE.Vector3();

function createGlowHaloTexture(innerRgba, midRgba) {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
  grad.addColorStop(0, innerRgba);
  grad.addColorStop(0.42, midRgba);
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function findSafeOpenSite(targetRadius, startAngle, minPondClearance, minNormalY) {
  const radii = [targetRadius, targetRadius + 24, targetRadius - 24, targetRadius + 56, targetRadius - 56];
  for (let rIdx = 0; rIdx < radii.length; rIdx++) {
    const r = radii[rIdx];
    for (let step = 0; step < 36; step++) {
      const angle = startAngle + step * ((Math.PI * 2) / 36);
      const x = Math.cos(angle) * r;
      const z = Math.sin(angle) * r;
      if (getDeepForestZoneAt(x, z, 150)) continue;
      if (!isClearOfPondsNeighborhood(x, z, minPondClearance)) continue;
      getNormal(x, z, _tmpNormal);
      if (_tmpNormal.y < minNormalY) continue;
      const y = getHeight(x, z);
      return { x, y, z };
    }
  }
  const fx = Math.cos(startAngle) * targetRadius;
  const fz = Math.sin(startAngle) * targetRadius;
  return { x: fx, y: getHeight(fx, fz), z: fz };
}

function buildJournalArtifactGroup() {
  const group = new THREE.Group();
  group.name = 'WeatheredJournalStone';

  // 1. Beveled flat meadow flagstone base
  const slabShape = new THREE.Shape();
  slabShape.moveTo(-0.92, -0.58);
  slabShape.lineTo(0.84, -0.66);
  slabShape.lineTo(1.04, 0.14);
  slabShape.lineTo(0.68, 0.68);
  slabShape.lineTo(-0.76, 0.62);
  slabShape.lineTo(-1.02, -0.08);
  slabShape.closePath();

  const slabGeom = new THREE.ExtrudeGeometry(slabShape, {
    depth: 0.24,
    bevelEnabled: true,
    bevelThickness: 0.08,
    bevelSize: 0.08,
    bevelSegments: 2,
  });
  slabGeom.rotateX(-Math.PI / 2);

  const slabMat = new THREE.MeshStandardMaterial({
    color: 0x626056,
    roughness: 0.92,
    metalness: 0.04,
  });
  const slabMesh = new THREE.Mesh(slabGeom, slabMat);
  slabMesh.position.y = 0.04;
  group.add(slabMesh);

  // 2. Mossy corner stone anchor
  const pebbleGeom = new THREE.DodecahedronGeometry(0.28, 0);
  const pebbleMat = new THREE.MeshStandardMaterial({
    color: 0x4b5842,
    roughness: 0.94,
    metalness: 0.0,
  });
  const pebble = new THREE.Mesh(pebbleGeom, pebbleMat);
  pebble.scale.set(1.3, 0.62, 1.0);
  pebble.position.set(-0.62, 0.34, -0.24);
  group.add(pebble);

  // 3. Collectible weathered journal sub-group resting cleanly atop the stone
  const bookGroup = new THREE.Group();
  bookGroup.position.set(0.06, 0.34, 0.04);
  bookGroup.rotation.y = 0.38;

  const leatherMat = new THREE.MeshStandardMaterial({
    color: 0x4b2b18,
    roughness: 0.78,
    metalness: 0.05,
    emissive: 0x2c1607,
    emissiveIntensity: 0.45,
  });
  const coverBottom = new THREE.Mesh(new THREE.BoxGeometry(0.50, 0.032, 0.66), leatherMat);
  coverBottom.position.y = 0.016;
  const coverTop = new THREE.Mesh(new THREE.BoxGeometry(0.50, 0.030, 0.66), leatherMat);
  coverTop.position.set(0.01, 0.095, 0);
  coverTop.rotation.z = -0.04;

  const pageMat = new THREE.MeshStandardMaterial({
    color: 0xeadec3,
    roughness: 0.90,
    metalness: 0.0,
    emissive: 0x5c4720,
    emissiveIntensity: 0.32,
  });
  const pages = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.065, 0.61), pageMat);
  pages.position.set(0.015, 0.058, 0);

  const brassMat = new THREE.MeshStandardMaterial({
    color: 0xe6b85c,
    roughness: 0.24,
    metalness: 0.88,
    emissive: 0x996b1f,
    emissiveIntensity: 0.65,
  });
  const clasp = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.09, 0.12), brassMat);
  clasp.position.set(0.24, 0.058, 0);

  const cornerPlate = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.02, 0.11), brassMat);
  cornerPlate.position.set(0.19, 0.115, 0.26);

  // Warm ambient glow halo above the journal
  const haloTex = createGlowHaloTexture('rgba(255, 224, 138, 0.92)', 'rgba(242, 182, 92, 0.36)');
  const haloMat = new THREE.SpriteMaterial({
    map: haloTex,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const haloSprite = new THREE.Sprite(haloMat);
  haloSprite.position.set(0, 0.68, 0);
  haloSprite.scale.set(1.85, 1.85, 1);

  // 4. Floating golden downward 3D pointer arrow hovering high above grass so players spot it right from spawn
  const pointerArrowGroup = new THREE.Group();
  pointerArrowGroup.name = 'JournalPointerArrow';
  pointerArrowGroup.position.set(0.06, 2.25, 0.04);

  const arrowMat = new THREE.MeshStandardMaterial({
    color: 0xffe484,
    emissive: 0xffb830,
    emissiveIntensity: 1.45,
    roughness: 0.22,
    metalness: 0.65,
  });

  const arrowHead = new THREE.Mesh(new THREE.ConeGeometry(0.32, 0.58, 6), arrowMat);
  arrowHead.rotation.x = Math.PI;
  arrowHead.position.y = -0.34;

  const arrowShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.10, 0.10, 0.62, 6), arrowMat);
  arrowShaft.position.y = 0.24;

  const arrowRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.46, 0.032, 6, 18),
    new THREE.MeshBasicMaterial({ color: 0xffe494, transparent: true, opacity: 0.72 }),
  );
  arrowRing.rotation.x = Math.PI * 0.5;
  arrowRing.position.y = -0.66;

  pointerArrowGroup.add(arrowHead, arrowShaft, arrowRing);

  bookGroup.add(coverBottom, pages, coverTop, clasp, cornerPlate, haloSprite);
  group.add(bookGroup, pointerArrowGroup);

  return { group, bookGroup, haloSprite, pointerArrowGroup, arrowRing };
}

function buildRelicChestGroup() {
  const group = new THREE.Group();
  group.name = 'AncientRelicChest';

  // 1. Stepped octagonal stone plinth grounded flush
  const stoneMat = new THREE.MeshStandardMaterial({
    color: 0x585c62,
    roughness: 0.90,
    metalness: 0.05,
  });
  const plinthBase = new THREE.Mesh(new THREE.CylinderGeometry(1.55, 1.82, 0.42, 8), stoneMat);
  plinthBase.position.y = 0.21;

  const plinthMid = new THREE.Mesh(new THREE.CylinderGeometry(1.22, 1.38, 0.34, 8), stoneMat);
  plinthMid.position.y = 0.59;

  const altarSlab = new THREE.Mesh(new THREE.BoxGeometry(1.82, 0.18, 1.32), new THREE.MeshStandardMaterial({
    color: 0x454952,
    roughness: 0.80,
    metalness: 0.10,
  }));
  altarSlab.position.y = 0.85;

  // 2. Ironwood Relic Chest body + arched lid
  const woodMat = new THREE.MeshStandardMaterial({
    color: 0x2d1e15,
    roughness: 0.72,
    metalness: 0.08,
  });
  const chestBody = new THREE.Mesh(new THREE.BoxGeometry(1.26, 0.56, 0.82), woodMat);
  chestBody.position.y = 1.22;

  const lidGeom = new THREE.CylinderGeometry(0.41, 0.41, 1.26, 10, 1, false, 0, Math.PI);
  lidGeom.rotateZ(Math.PI / 2);
  const chestLid = new THREE.Mesh(lidGeom, woodMat);
  chestLid.position.y = 1.50;

  // 3. Brushed gold straps & corner hardware
  const goldMat = new THREE.MeshStandardMaterial({
    color: 0xf2bf63,
    roughness: 0.22,
    metalness: 0.90,
    emissive: 0x6b4b12,
    emissiveIntensity: 0.45,
  });
  const strapLeft = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.62, 0.86), goldMat);
  strapLeft.position.set(-0.42, 1.23, 0);
  const strapRight = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.62, 0.86), goldMat);
  strapRight.position.set(0.42, 1.23, 0);

  // 4. Twin-hue creator sigil jewels (#F0189C & #1E78E0) on front lock
  const lockPlate = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.28, 0.07), goldMat);
  lockPlate.position.set(0, 1.44, 0.43);

  const pinkGem = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.075, 0),
    new THREE.MeshBasicMaterial({ color: 0xf0189c, toneMapped: false }),
  );
  pinkGem.position.set(-0.18, 1.44, 0.43);

  const cyanGem = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.075, 0),
    new THREE.MeshBasicMaterial({ color: 0x1e78e0, toneMapped: false }),
  );
  cyanGem.position.set(0.18, 1.44, 0.43);

  // 5. Floating beacon diamond + translucent skyward shimmer beam (visible when Stage III active)
  const beaconCrystal = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.26, 0),
    new THREE.MeshStandardMaterial({
      color: 0xffdf7a,
      emissive: 0xffb944,
      emissiveIntensity: 1.5,
      roughness: 0.18,
      metalness: 0.35,
    }),
  );
  beaconCrystal.position.y = 2.65;

  const beamGeom = new THREE.CylinderGeometry(0.18, 0.92, 26, 12, 1, true);
  beamGeom.translate(0, 13, 0);
  const beamMat = new THREE.MeshBasicMaterial({
    color: 0xffd578,
    transparent: true,
    opacity: 0.16,
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const beamMesh = new THREE.Mesh(beamGeom, beamMat);
  beamMesh.position.y = 1.4;
  beamMesh.visible = false;

  group.add(
    plinthBase,
    plinthMid,
    altarSlab,
    chestBody,
    chestLid,
    strapLeft,
    strapRight,
    lockPlate,
    pinkGem,
    cyanGem,
    beaconCrystal,
    beamMesh,
  );

  return { group, chestLid, beaconCrystal, beamMesh };
}

/**
 * Coordinates the 3-stage Mysterious Journal Treasure Hunt, Secret Relic Chest
 * with hidden portfolio Easter eggs, persistent Night Mode unlock, and overlays.
 */
export class TreasureQuestManager {
  constructor(scene, options = {}) {
    this.scene = scene;
    this.onToast = options.onToast || null;
    this.onChime = options.onChime || null;
    this.onNightUnlocked = options.onNightUnlocked || null;
    this.onModalStateChange = options.onModalStateChange || null;
    this.onOpenNightNow = options.onOpenNightNow || null;

    // Night Mode stays locked at start until the player finds and opens the Relic Chest
    this.nightUnlocked = false;

    // Session hunt progression
    this.journalCollected = false;
    this.stage = 0; // 0 = journal unfound, 1 = Page 1, 2 = Page 2, 3 = Page 3 (Coords), 4 = Chest opened
    this.viewPage = 1;
    this.chestOpened = false;
    this.oaksCount = 0;
    this.watersCount = 0;
    this.forestVisited = false;

    this.journalOpen = false;
    this.chestModalOpen = false;
    this.earlyChestCooldown = 0;
    this._lastUiSig = '';
    this._lastDistText = '';

    // Locate deterministic, dry meadow positions for Journal (~54m) and Relic Chest (~960m)
    this.journalSite = findSafeOpenSite(
      WORLD_CONFIG.quest.journalDist,
      WORLD_CONFIG.quest.journalAngle,
      14,
      0.86,
    );
    this.chestSite = findSafeOpenSite(
      WORLD_CONFIG.quest.chestTargetDist,
      0.34,
      30,
      0.86,
    );

    // Build 3D World Objects
    this.journalRig = buildJournalArtifactGroup();
    this.journalRig.group.position.set(this.journalSite.x, this.journalSite.y - 0.14, this.journalSite.z);
    this.journalRig.group.rotation.y = 0.55;
    this.scene.add(this.journalRig.group);

    this.chestRig = buildRelicChestGroup();
    this.chestRig.group.position.set(this.chestSite.x, this.chestSite.y - 0.10, this.chestSite.z);
    this.chestRig.group.rotation.y = -2.35;
    this.scene.add(this.chestRig.group);

    this._minimapHints = {
      showJournal: true,
      journalX: this.journalSite.x,
      journalZ: this.journalSite.z,
      showTreasure: false,
      chestX: this.chestSite.x,
      chestZ: this.chestSite.z,
    };

    // Cache DOM elements
    this.hudJournalBtn = document.getElementById('journal-hud-btn');
    this.journalOverlayEl = document.getElementById('journal-overlay');
    this.journalCloseBtn = document.getElementById('journal-close-btn');
    this.journalPrevBtn = document.getElementById('journal-prev-btn');
    this.journalNextBtn = document.getElementById('journal-next-btn');
    this.journalPageBadge = document.getElementById('journal-page-badge');
    this.journalPageTitle = document.getElementById('journal-active-title');
    this.journalPageStatus = document.getElementById('journal-active-status');
    this.journalPageBody = document.getElementById('journal-active-body');
    this.journalPageHint = document.getElementById('journal-active-hint');
    this.journalPageFooter = document.getElementById('journal-page-footer');
    this.journalCountersEl = document.getElementById('journal-counters-box');
    this.journalOaksVal = document.getElementById('journal-oaks-val');
    this.journalWatersVal = document.getElementById('journal-waters-val');
    this.journalCoordsBox = document.getElementById('journal-coords-box');
    this.journalCoordsText = document.getElementById('journal-coords-text');
    this.journalDistText = document.getElementById('journal-dist-text');
    this.journalSketch1 = document.getElementById('journal-sketch-1');
    this.journalSketch2 = document.getElementById('journal-sketch-2');
    this.journalSketch3 = document.getElementById('journal-sketch-3');

    this.chestOverlayEl = document.getElementById('chest-overlay');
    this.chestCloseBtn = document.getElementById('chest-close-btn');
    this.chestEnterNightBtn = document.getElementById('chest-enter-night-btn');

    this._bindUI();
    this._syncUI(0, 0, true);
  }

  _readNightStorage() {
    try {
      return window.localStorage.getItem(WORLD_CONFIG.quest.storageNightKey) === '1';
    } catch {
      return false;
    }
  }

  _writeNightStorage() {
    try {
      window.localStorage.setItem(WORLD_CONFIG.quest.storageNightKey, '1');
    } catch {
      // Ignore storage restriction
    }
  }

  _bindUI() {
    this._onHudJournalClick = () => {
      if (this.journalCollected) this.toggleJournal();
    };
    this._onJournalCloseClick = () => this.closeJournal();
    this._onJournalBackdropClick = (e) => {
      if (e.target === this.journalOverlayEl) this.closeJournal();
    };
    this._onPrevPage = () => {
      const maxPage = Math.max(1, Math.min(3, this.stage || 1));
      this.viewPage = Math.max(1, Math.min(maxPage, this.viewPage - 1));
      this._syncUI(this._lastPx || 0, this._lastPz || 0, true);
    };
    this._onNextPage = () => {
      const maxPage = Math.max(1, Math.min(3, this.stage || 1));
      this.viewPage = Math.max(1, Math.min(maxPage, this.viewPage + 1));
      this._syncUI(this._lastPx || 0, this._lastPz || 0, true);
    };
    this._onChestCloseClick = () => this.closeChestModal();
    this._onChestBackdropClick = (e) => {
      if (e.target === this.chestOverlayEl) this.closeChestModal();
    };
    this._onEnterNightClick = () => {
      this.closeChestModal();
      if (this.onOpenNightNow) this.onOpenNightNow();
    };

    if (this.hudJournalBtn) this.hudJournalBtn.addEventListener('click', this._onHudJournalClick);
    if (this.journalCloseBtn) this.journalCloseBtn.addEventListener('click', this._onJournalCloseClick);
    if (this.journalOverlayEl) this.journalOverlayEl.addEventListener('click', this._onJournalBackdropClick);
    if (this.journalPrevBtn) this.journalPrevBtn.addEventListener('click', this._onPrevPage);
    if (this.journalNextBtn) this.journalNextBtn.addEventListener('click', this._onNextPage);
    if (this.chestCloseBtn) this.chestCloseBtn.addEventListener('click', this._onChestCloseClick);
    if (this.chestOverlayEl) this.chestOverlayEl.addEventListener('click', this._onChestBackdropClick);
    if (this.chestEnterNightBtn) this.chestEnterNightBtn.addEventListener('click', this._onEnterNightClick);
  }

  isAnyModalOpen() {
    return this.journalOpen || this.chestModalOpen;
  }

  openJournal() {
    if (!this.journalCollected) return false;
    if (this.chestModalOpen) this.closeChestModal();
    // Always open directly onto the player's latest unlocked clue page
    this.viewPage = Math.max(1, Math.min(3, this.stage || 1));
    this.journalOpen = true;
    this._syncUI(this._lastPx || 0, this._lastPz || 0, true);
    if (this.journalOverlayEl) this.journalOverlayEl.hidden = false;
    if (this.onModalStateChange) this.onModalStateChange(true);
    return true;
  }

  closeJournal() {
    if (!this.journalOpen) return;
    this.journalOpen = false;
    if (this.journalOverlayEl) this.journalOverlayEl.hidden = true;
    if (this.onModalStateChange) this.onModalStateChange(this.isAnyModalOpen());
  }

  toggleJournal() {
    if (!this.journalCollected) return false;
    if (this.journalOpen) {
      this.closeJournal();
      return false;
    }
    return this.openJournal();
  }

  openChestModal() {
    if (this.journalOpen) this.closeJournal();
    this.chestModalOpen = true;
    if (this.chestOverlayEl) this.chestOverlayEl.hidden = false;
    if (this.onModalStateChange) this.onModalStateChange(true);
  }

  closeChestModal() {
    if (!this.chestModalOpen) return;
    this.chestModalOpen = false;
    if (this.chestOverlayEl) this.chestOverlayEl.hidden = true;
    if (this.onModalStateChange) this.onModalStateChange(this.isAnyModalOpen());
  }

  closeAnyModal() {
    if (this.chestModalOpen) {
      this.closeChestModal();
      return true;
    }
    if (this.journalOpen) {
      this.closeJournal();
      return true;
    }
    return false;
  }

  unlockNightMode(source = 'chest') {
    const firstTime = !this.nightUnlocked;
    this.nightUnlocked = true;
    this._writeNightStorage();
    if (this.onNightUnlocked) {
      this.onNightUnlocked({ firstTime, source });
    }
  }

  _syncUI(playerX, playerZ, force = false) {
    this._lastPx = playerX;
    this._lastPz = playerZ;

    const reqOaks = WORLD_CONFIG.quest.requiredOaks;
    const reqWaters = WORLD_CONFIG.quest.requiredWaters;
    const oaksClamped = Math.min(this.oaksCount, reqOaks);
    const watersClamped = Math.min(this.watersCount, reqWaters);
    const maxUnlockedPage = Math.max(1, Math.min(3, this.stage || 1));
    if (this.viewPage > maxUnlockedPage) this.viewPage = maxUnlockedPage;

    const sig = `${this.journalCollected ? 1 : 0}:${this.stage}:${this.viewPage}:${oaksClamped}:${watersClamped}:${this.forestVisited ? 1 : 0}:${this.chestOpened ? 1 : 0}`;
    const stateChanged = force || sig !== this._lastUiSig;

    if (stateChanged) {
      this._lastUiSig = sig;
      if (this.hudJournalBtn) {
        this.hudJournalBtn.hidden = !this.journalCollected;
        this.hudJournalBtn.textContent = this.chestOpened
          ? 'Journal (M)'
          : `Journal (M) · ${Math.min(Math.max(this.stage, 1), 3)}/3`;
      }
    }

    // Never touch hidden modal DOM every frame unless dirty or actively open
    if (!stateChanged && !this.journalOpen) {
      return;
    }

    const page = this.viewPage;
    const stage1Done = oaksClamped >= reqOaks && watersClamped >= reqWaters;
    const stage2Done = stage1Done && this.forestVisited;

    if (stateChanged) {
      if (this.journalPageBadge) {
        this.journalPageBadge.textContent = `Page ${page} of 3`;
      }
      if (this.journalPrevBtn) {
        this.journalPrevBtn.hidden = maxUnlockedPage <= 1;
        this.journalPrevBtn.disabled = page <= 1;
      }
      if (this.journalNextBtn) {
        this.journalNextBtn.hidden = maxUnlockedPage <= 1;
        this.journalNextBtn.disabled = page >= maxUnlockedPage;
      }

      if (this.journalCountersEl) this.journalCountersEl.hidden = page !== 1;
      if (this.journalCoordsBox) this.journalCoordsBox.hidden = page !== 3;
      if (this.journalSketch1) this.journalSketch1.hidden = page !== 1;
      if (this.journalSketch2) this.journalSketch2.hidden = page !== 2;
      if (this.journalSketch3) this.journalSketch3.hidden = page !== 3;

      if (page === 1) {
        if (this.journalPageTitle) this.journalPageTitle.textContent = 'Clue 1 · Explore the Open Meadow';
        if (this.journalPageBody) {
          this.journalPageBody.textContent =
            'Your treasure hunt starts here! Walk or sprint across the sunny hills to discover 2 Giant Old Oak trees and 3 Ponds or Lakes.';
        }
        if (this.journalPageHint) {
          this.journalPageHint.textContent =
            'Tip: Use your top-right map to spot blue water basins and dark-green Old Oak circles. Use Sprint in the bottom bar to travel faster.';
        }
        if (this.journalOaksVal) this.journalOaksVal.textContent = `${oaksClamped}/${reqOaks}`;
        if (this.journalWatersVal) this.journalWatersVal.textContent = `${watersClamped}/${reqWaters}`;
        if (this.journalPageStatus) {
          this.journalPageStatus.textContent = stage1Done ? 'Completed' : 'Active Clue';
          this.journalPageStatus.classList.toggle('is-done', stage1Done);
        }
        if (this.journalPageFooter) {
          this.journalPageFooter.textContent = stage1Done
            ? 'Clue 1 finished! Click Next → to read Page 2.'
            : 'Complete Clue 1 to reveal Page 2 of the treasure map.';
        }
      } else if (page === 2) {
        if (this.journalPageTitle) this.journalPageTitle.textContent = 'Clue 2 · Find the Forest Island';
        if (this.journalPageBody) {
          this.journalPageBody.textContent =
            'Explore farther out to find a large dark Forest Island surrounded by water. Walk across its wooden bridge to step onto the island.';
        }
        if (this.journalPageHint) {
          this.journalPageHint.textContent =
            'Tip: Watch the top-right map for a large dark-green island ringed by blue water with a tan bridge crossing over the water.';
        }
        if (this.journalPageStatus) {
          this.journalPageStatus.textContent = stage2Done ? 'Completed' : 'Active Clue';
          this.journalPageStatus.classList.toggle('is-done', stage2Done);
        }
        if (this.journalPageFooter) {
          this.journalPageFooter.textContent = stage2Done
            ? 'Clue 2 finished! Click Next → to see the Treasure Location.'
            : 'Reach the island across its bridge to reveal the final treasure location.';
        }
      } else {
        if (this.journalPageTitle) this.journalPageTitle.textContent = 'Clue 3 · Open the Hidden Treasure Chest';
        if (this.journalPageBody) {
          this.journalPageBody.textContent = this.chestOpened
            ? 'Treasure Hunt Complete! You opened the Relic Chest and unlocked Night Mode.'
            : 'You found the treasure coordinates! Follow the golden star on your top-right map to find and open the Hidden Relic Chest.';
        }
        if (this.journalPageHint) {
          this.journalPageHint.textContent = this.chestOpened
            ? 'Switch between Day and Night anytime from the bottom bar, or try throwing stones at wraiths in Night Mode!'
            : 'Tip: The golden star on your map points directly toward the chest. Look for a golden beam rising into the sky as you get close.';
        }
        if (this.journalCoordsText) {
          this.journalCoordsText.textContent = `(${Math.round(this.chestSite.x)}, ${Math.round(this.chestSite.z)})`;
        }
        if (this.journalPageStatus) {
          this.journalPageStatus.textContent = this.chestOpened ? 'Treasure Claimed' : 'Active Clue';
          this.journalPageStatus.classList.toggle('is-done', this.chestOpened);
        }
        if (this.journalPageFooter) {
          this.journalPageFooter.textContent = this.chestOpened
            ? 'All 3 pages complete.'
            : 'Walk right up to the glowing chest to unlock Night Mode and secret rewards.';
        }
      }
    }

    if (page === 3 && this.journalOpen && this.journalDistText) {
      const dist = Math.round(Math.hypot(this.chestSite.x - playerX, this.chestSite.z - playerZ));
      const nextDistText = this.chestOpened ? 'Opened' : `${dist} m away`;
      if (nextDistText !== this._lastDistText) {
        this._lastDistText = nextDistText;
        this.journalDistText.textContent = nextDistText;
      }
    }
  }

  update(dt, elapsed, playerX, playerZ, progress = {}) {
    const safeDt = Math.min(dt || 0.016, 0.05);
    if (this.earlyChestCooldown > 0) {
      this.earlyChestCooldown = Math.max(0, this.earlyChestCooldown - safeDt);
    }

    // Gentle artifact hover, glow & floating pointer arrow animation
    if (!this.journalCollected && this.journalRig) {
      this.journalRig.haloSprite.material.opacity = 0.65 + 0.25 * Math.sin(elapsed * 2.8);
      const pulseScale = 1.75 + 0.22 * Math.sin(elapsed * 2.2);
      this.journalRig.haloSprite.scale.set(pulseScale, pulseScale, 1);

      const arrow = this.journalRig.pointerArrowGroup;
      if (arrow) {
        arrow.position.y = 2.28 + Math.sin(elapsed * 3.1) * 0.28;
        arrow.rotation.y = elapsed * 1.25;
        if (this.journalRig.arrowRing) {
          const ringScale = 0.92 + 0.14 * Math.sin(elapsed * 3.1);
          this.journalRig.arrowRing.scale.set(ringScale, ringScale, 1);
        }
      }
    }
    if (this.chestRig) {
      const crystal = this.chestRig.beaconCrystal;
      crystal.position.y = 2.55 + Math.sin(elapsed * 2.1) * 0.16;
      crystal.rotation.y = elapsed * 1.1;
      crystal.visible = !this.chestOpened;
      this.chestRig.beamMesh.visible = this.stage >= 3 && !this.chestOpened;
      if (this.chestOpened) {
        this.chestRig.chestLid.rotation.x = THREE.MathUtils.lerp(this.chestRig.chestLid.rotation.x, -0.82, 0.12);
      }
    }

    // Update live counts
    this.oaksCount = progress.oaksCount || 0;
    this.watersCount = progress.watersCount || 0;
    this.forestVisited = Boolean(progress.forestVisited);

    const reqOaks = WORLD_CONFIG.quest.requiredOaks;
    const reqWaters = WORLD_CONFIG.quest.requiredWaters;
    const stage1Done = this.oaksCount >= reqOaks && this.watersCount >= reqWaters;
    const stage2Done = stage1Done && this.forestVisited;

    // 1. Check Journal pickup near starting meadow
    if (!this.journalCollected) {
      const dJournal = Math.hypot(playerX - this.journalSite.x, playerZ - this.journalSite.z);
      if (dJournal <= WORLD_CONFIG.quest.journalPickupRadius) {
        this.journalCollected = true;
        this.journalRig.bookGroup.visible = false;
        if (this.journalRig.pointerArrowGroup) {
          this.journalRig.pointerArrowGroup.visible = false;
        }
        this.stage = stage2Done ? 3 : stage1Done ? 2 : 1;
        this.viewPage = this.stage;
        if (this.onChime) this.onChime();
        if (this.onToast) {
          this.onToast('Treasure Journal Obtained — Press [M] to open', false);
        }
      }
    } else if (!this.chestOpened) {
      // Auto-advance stages once Journal is carried
      let desiredStage = 1;
      if (stage1Done) desiredStage = 2;
      if (stage2Done) desiredStage = 3;

      if (desiredStage > this.stage) {
        this.stage = desiredStage;
        this.viewPage = desiredStage;
        if (this.onChime) this.onChime();
        if (this.onToast) {
          if (desiredStage === 2) {
            this.onToast('Treasure Journal Updated — Page 2 Unlocked ([M])', false);
          } else if (desiredStage === 3) {
            this.onToast('Treasure Journal Updated — Treasure Location Found ([M])', false);
          }
        }
      }
    }

    // 2. Check Relic Chest proximity
    if (!this.chestOpened) {
      const dChest = Math.hypot(playerX - this.chestSite.x, playerZ - this.chestSite.z);
      if (dChest <= WORLD_CONFIG.quest.chestOpenRadius) {
        if (this.stage >= 3) {
          this.chestOpened = true;
          this.stage = 4;
          this.viewPage = 3;
          this.unlockNightMode('chest');
          if (this.onChime) this.onChime();
          this.openChestModal();
        } else if (this.earlyChestCooldown <= 0) {
          this.earlyChestCooldown = 5.5;
          if (this.onToast) {
            this.onToast('Hidden Relic Chest locked — finish your Treasure Journal clues first', true);
          }
        }
      }
    }

    this._syncUI(playerX, playerZ, false);
  }

  getMinimapHints() {
    this._minimapHints.showJournal = !this.journalCollected;
    this._minimapHints.showTreasure = this.stage >= 3 && !this.chestOpened;
    return this._minimapHints;
  }

  dispose() {
    if (this.hudJournalBtn) this.hudJournalBtn.removeEventListener('click', this._onHudJournalClick);
    if (this.journalCloseBtn) this.journalCloseBtn.removeEventListener('click', this._onJournalCloseClick);
    if (this.journalOverlayEl) this.journalOverlayEl.removeEventListener('click', this._onJournalBackdropClick);
    if (this.journalPrevBtn) this.journalPrevBtn.removeEventListener('click', this._onPrevPage);
    if (this.journalNextBtn) this.journalNextBtn.removeEventListener('click', this._onNextPage);
    if (this.chestCloseBtn) this.chestCloseBtn.removeEventListener('click', this._onChestCloseClick);
    if (this.chestOverlayEl) this.chestOverlayEl.removeEventListener('click', this._onChestBackdropClick);
    if (this.chestEnterNightBtn) this.chestEnterNightBtn.removeEventListener('click', this._onEnterNightClick);

    const disposeGroup = (grp) => {
      if (!grp) return;
      this.scene.remove(grp);
      grp.traverse((child) => {
        if (child.isMesh || child.isSprite) {
          child.geometry?.dispose();
          if (child.material?.map) child.material.map.dispose();
          child.material?.dispose();
        }
      });
    };
    disposeGroup(this.journalRig?.group);
    disposeGroup(this.chestRig?.group);
  }
}
