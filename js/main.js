import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { WORLD_CONFIG } from './config.js';
import {
  createTerrainMaterial,
  getDeepForestFactor,
  getHeight,
  getNearestDeepForestZone,
  TerrainManager,
} from './terrain.js';
import { FirstPersonControls } from './controls.js';
import { WorldAudio } from './audio.js';
import { PropStreamManager, OldOakManager } from './props.js';
import { GrassManager } from './grass.js';
import { PondManager } from './ponds.js';
import { DeepForestManager } from './deepForest.js';
import { MinimapRadar } from './minimap.js';
import { SkyBirds } from './birds.js';
import { createRealisticSkyDome } from './sky.js';
import { NightStalkerManager } from './nightStalkers.js';
import { TreasureQuestManager } from './quest.js';

function detectSoftwareWebGL() {
  try {
    const probeCanvas = document.createElement('canvas');
    const gl = probeCanvas.getContext('webgl2') || probeCanvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function initWorld() {
  const canvas = document.getElementById('world-canvas');
  const fallbackEl = document.getElementById('webgl-fallback');
  const reticleEl = document.getElementById('reticle');
  const entryOverlayEl = document.getElementById('entry-overlay');
  const titleMenuEl = document.getElementById('title-menu');
  const titleMenuBtns = Array.from(document.querySelectorAll('.title-menu-btn'));
  const titleAboutPanelEl = document.getElementById('title-about-panel');
  const titleQuitPanelEl = document.getElementById('title-quit-panel');
  const aboutBackBtn = document.getElementById('about-back-btn');
  const quitReturnBtn = document.getElementById('quit-return-btn');
  const dockWrapEl = document.getElementById('dock-wrap');
  const dockToggleBtn = document.getElementById('dock-toggle-btn');
  const paceWalkBtn = document.getElementById('pace-walk-btn');
  const paceBriskBtn = document.getElementById('pace-brisk-btn');
  const paceSprintBtn = document.getElementById('pace-sprint-btn');
  const audioToggleBtn = document.getElementById('audio-toggle-btn');
  const windToggleBtn = document.getElementById('wind-toggle-btn');
  const lookLockBtn = document.getElementById('look-lock-btn');
  const resetPosBtn = document.getElementById('reset-pos-btn');
  const nightModeBtn = document.getElementById('night-mode-btn');
  const hudElevEl = document.getElementById('hud-elev');
  const hudCoordsEl = document.getElementById('hud-coords');
  const hudOaksEl = document.getElementById('hud-oaks');
  const nightHudEl = document.getElementById('night-hud');
  const nightWaveValEl = document.getElementById('night-wave-val');
  const nightTimeValEl = document.getElementById('night-time-val');
  const nightBestValEl = document.getElementById('night-best-val');
  const nightBanishedValEl = document.getElementById('night-banished-val');
  const landmarkToastEl = document.getElementById('landmark-toast');
  const crimsonFlashEl = document.getElementById('crimson-flash');
  const crimsonCaptionEl = document.getElementById('crimson-caption');
  const crimsonSubEl = document.getElementById('crimson-sub');
  const minimapCanvas = document.getElementById('minimap-canvas');

  if (!canvas) return;

  const isSoftwareGl = detectSoftwareWebGL();
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
  } catch {
    if (fallbackEl) fallbackEl.hidden = false;
    return;
  }

  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.setPixelRatio(
    isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, WORLD_CONFIG.maxPixelRatio),
  );
  renderer.setSize(window.innerWidth, window.innerHeight);

  // Scene, Camera & Golden Hour Fog
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(WORLD_CONFIG.fogColor);
  scene.fog = new THREE.FogExp2(WORLD_CONFIG.fogColor, WORLD_CONFIG.fogDensity);

  const camera = new THREE.PerspectiveCamera(
    WORLD_CONFIG.cameraFov,
    window.innerWidth / window.innerHeight,
    WORLD_CONFIG.cameraNear,
    WORLD_CONFIG.cameraFar,
  );

  // Subtle ambient IBL via RoomEnvironment
  const pmremGenerator = new THREE.PMREMGenerator(renderer);
  const envRenderTarget = pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
  scene.environment = envRenderTarget.texture;
  pmremGenerator.dispose();

  // Golden-hour sun & moonlit night sky dome + two-tone lighting rig
  const sunDir = new THREE.Vector3(...WORLD_CONFIG.sunDirection).normalize();
  const moonDir = new THREE.Vector3(...WORLD_CONFIG.night.moonDirection).normalize();
  const skyDome = createRealisticSkyDome(sunDir, WORLD_CONFIG.fogColor, moonDir);
  scene.add(skyDome);

  const sunLight = new THREE.DirectionalLight(0xffd28d, 2.75);
  sunLight.position.copy(sunDir).multiplyScalar(500);
  scene.add(sunLight);

  const hemiLight = new THREE.HemisphereLight(0x8bb0db, 0x564631, 0.95);
  scene.add(hemiLight);

  // Procedural Terrain & Quadtree LOD Streaming
  const loadingManager = new THREE.LoadingManager();
  const terrainMaterial = createTerrainMaterial(renderer, isSoftwareGl, loadingManager);
  const terrainManager = new TerrainManager(scene, terrainMaterial);
  const audio = new WorldAudio({ pondSites: WORLD_CONFIG.pondSites });

  let toastTimer = 0;
  const showLandmarkCaption = (message, isRevisit = false) => {
    if (!landmarkToastEl) return;
    window.clearTimeout(toastTimer);
    landmarkToastEl.textContent = message;
    landmarkToastEl.classList.toggle('is-revisit', isRevisit);
    landmarkToastEl.classList.add('is-visible');
    toastTimer = window.setTimeout(() => {
      landmarkToastEl.classList.remove('is-visible');
    }, 3800);
  };

  const pondManager = new PondManager(scene, renderer, isSoftwareGl, loadingManager, sunDir, {
    onVisit: ({ type, label }) => {
      if (type === 'first') {
        showLandmarkCaption(`You found a ${label}`, false);
      } else {
        showLandmarkCaption(`You've already visited this ${label}`, true);
      }
    },
  });
  const grassManager = new GrassManager(scene, sunDir);
  const propManager = new PropStreamManager(scene, WORLD_CONFIG.pondSites);
  const deepForestManager = new DeepForestManager(scene, {
    onEnter: ({ type }) => {
      if (type === 'first') {
        showLandmarkCaption('Island Discovered — Shadowed Forest', false);
      } else {
        showLandmarkCaption('Entered Shadowed Forest Island', true);
      }
    },
  });
  const oakManager = new OldOakManager(scene, {
    pondSites: WORLD_CONFIG.pondSites,
    onVisit: ({ type, count }) => {
      if (type === 'first') {
        if (hudOaksEl) hudOaksEl.textContent = `Oaks ${count}`;
        showLandmarkCaption(`You found an Old Oak — #${count}`, false);
      } else {
        showLandmarkCaption("You've already visited this Old Oak", true);
      }
    },
  });
  let isNightMode = false;
  let smoothNightMix = 0;

  const formatTimer = (sec) => {
    const whole = Math.max(0, Math.floor(sec || 0));
    const mins = Math.floor(whole / 60);
    const rem = whole % 60;
    return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  };

  const toRomanWave = (w) => (w >= 4 ? 'IV' : w === 3 ? 'III' : w === 2 ? 'II' : 'I');

  let lastNightWholeSec = -1;
  let lastBestWholeSec = -1;
  let lastNightBanished = -1;
  let lastNightWave = -1;

  const updateNightHUD = (state) => {
    if (!nightHudEl) return;
    const show = isNightMode && hasEntered;
    if (nightHudEl.hidden !== !show) {
      nightHudEl.hidden = !show;
    }
    if (!show || !state) return;

    const wholeSec = Math.max(0, Math.floor(state.nightElapsed || 0));
    if (wholeSec !== lastNightWholeSec && nightTimeValEl) {
      lastNightWholeSec = wholeSec;
      nightTimeValEl.textContent = formatTimer(wholeSec);
    }
    const wholeBest = Math.max(0, Math.floor(state.bestSeconds || 0));
    if (wholeBest !== lastBestWholeSec && nightBestValEl) {
      lastBestWholeSec = wholeBest;
      nightBestValEl.textContent = formatTimer(wholeBest);
    }
    if (state.banishedCount !== lastNightBanished && nightBanishedValEl) {
      lastNightBanished = state.banishedCount;
      nightBanishedValEl.textContent = String(state.banishedCount);
    }
    if (state.wave !== lastNightWave && nightWaveValEl) {
      lastNightWave = state.wave;
      nightWaveValEl.textContent = `Wave ${toRomanWave(state.wave)}`;
    }
  };

  const updateNightButtonUI = () => {
    if (!nightModeBtn) return;
    const unlocked = Boolean(questManager.nightUnlocked && questManager.chestOpened);
    nightModeBtn.hidden = !unlocked;
    nightModeBtn.disabled = !unlocked;
    nightModeBtn.classList.toggle('is-active', isNightMode);
    nightModeBtn.setAttribute('aria-pressed', String(isNightMode));
    nightModeBtn.textContent = isNightMode ? 'Night' : 'Day';
  };

  let crimsonTimer = 0;
  const triggerCaughtRespawn = (summary = {}) => {
    audio.playCaughtSting();
    if (crimsonFlashEl) {
      window.clearTimeout(crimsonTimer);
      if (crimsonCaptionEl) {
        crimsonCaptionEl.textContent = summary.isNewBest ? 'New Best Time — Caught!' : 'Caught in the Dark...';
      }
      if (crimsonSubEl) {
        crimsonSubEl.textContent = `Survived ${formatTimer(summary.survivedSeconds)} · Banished ${summary.banishedCount || 0} Wraiths`;
      }
      crimsonFlashEl.classList.add('is-active');
      crimsonTimer = window.setTimeout(() => {
        crimsonFlashEl.classList.remove('is-active');
      }, 2200);
    }

    controls.resetPosition();
    nightStalkers.resetRun(controls.position.x, controls.position.z);
    updateForestAtmosphere(controls.position.x, controls.position.z, 0, true);
    terrainManager.update(controls.position.x, controls.position.z);
    pondManager.update(clock.elapsedTime, controls.position.x, controls.position.z, false);
    grassManager.update(clock.elapsedTime, controls.position.x, controls.position.z);
    propManager.update(controls.position.x, controls.position.z, clock.elapsedTime);
    deepForestManager.update(controls.position.x, controls.position.z, clock.elapsedTime, false);
    oakManager.update(controls.position.x, controls.position.z);
    minimap.update(controls.position.x, controls.position.z, controls.yaw, true);
  };

  const nightStalkers = new NightStalkerManager(scene, camera, {
    onCaught: triggerCaughtRespawn,
    onThrow: () => audio.playStoneThrow(),
    onBanish: (totalBanished) => {
      audio.playStalkerBanish();
      if (totalBanished === 1) {
        showLandmarkCaption('Direct Hit! Spirit Banished', false);
      }
    },
    onWaveChange: (wave) => {
      showLandmarkCaption(`Night Wave ${toRomanWave(wave)} — More Stalkers Awaken`, false);
    },
  });

  const setNightMode = (enabled, instant = false) => {
    isNightMode = Boolean(enabled);
    if (instant) {
      smoothNightMix = isNightMode ? 1 : 0;
    }
    document.body.classList.toggle('is-night-mode', isNightMode);
    nightStalkers.setActive(isNightMode && hasEntered, controls?.position?.x || 0, controls?.position?.z || 0);
    updateNightButtonUI();
    updateNightHUD(null);
  };

  const questManager = new TreasureQuestManager(scene, {
    onToast: showLandmarkCaption,
    onChime: () => audio.playDiscoveryChime(),
    onNightUnlocked: () => {
      updateNightButtonUI();
    },
    onModalStateChange: (modalOpen) => {
      if (!hasEntered) return;
      if (modalOpen) {
        controls.exitPointerLock();
        controls.setEnabled(false);
      } else {
        controls.setEnabled(true);
      }
    },
    onOpenNightNow: () => {
      setNightMode(true);
      showLandmarkCaption('Night Mode Active — Beware the Dark', false);
    },
  });
  updateNightButtonUI();

  const minimap = new MinimapRadar({
    canvas: minimapCanvas,
    oakManager,
    questManager,
  });
  const skyBirds = new SkyBirds(scene);

  // Real-time golden-hour Day <-> starry Night <-> sunlight-starved Deep Forest atmosphere
  const daySunColor = new THREE.Color(0xffd28d);
  const nightMoonColor = new THREE.Color(0xa8c6f0);
  const forestSunColor = new THREE.Color(0x4b5c4d);
  const dayHemiSky = new THREE.Color(0x8bb0db);
  const nightHemiSky = new THREE.Color(0x233860);
  const forestHemiSky = new THREE.Color(0x162219);
  const dayHemiGround = new THREE.Color(0x564631);
  const nightHemiGround = new THREE.Color(0x111a26);
  const forestHemiGround = new THREE.Color(0x090d09);
  const dayFogColor = new THREE.Color(WORLD_CONFIG.fogColor);
  const nightFogColor = new THREE.Color(WORLD_CONFIG.night.fogColor);
  const forestFogColor = new THREE.Color(WORLD_CONFIG.deepForest.fogColor);

  const _outsideSunCol = new THREE.Color();
  const _outsideHemiSky = new THREE.Color();
  const _outsideHemiGround = new THREE.Color();
  const _outsideFogCol = new THREE.Color();
  const _outsideLightDir = new THREE.Vector3();
  let smoothForestFactor = 0;

  const updateForestAtmosphere = (px, pz, dt = 0.016, instant = false) => {
    const u = terrainMaterial.userData?.forestZoneUniform;
    const uWob = terrainMaterial.userData?.forestWobbleUniform;
    const uMoat = terrainMaterial.userData?.forestMoatUniform;
    if (u) {
      const zone = getNearestDeepForestZone(px, pz);
      if (zone) {
        u.value.set(zone.centerX, zone.centerZ, zone.islandRadius, 1.0);
        if (uWob) uWob.value.set(zone.wobbleA, zone.phaseA, zone.wobbleB, zone.phaseB);
        if (uMoat) uMoat.value = zone.moatWidth;
      } else {
        u.value.set(0, 0, 1, 0.0);
      }
    }

    const targetFactor = getDeepForestFactor(px, pz);
    const targetNight = isNightMode ? 1.0 : 0.0;
    if (instant) {
      smoothForestFactor = targetFactor;
      smoothNightMix = targetNight;
    } else {
      const alpha = 1.0 - Math.exp(-3.6 * Math.min(dt, 0.05));
      const nightAlpha = 1.0 - Math.exp(-2.4 * Math.min(dt, 0.05));
      smoothForestFactor += (targetFactor - smoothForestFactor) * alpha;
      smoothNightMix += (targetNight - smoothNightMix) * nightAlpha;
    }

    const f = smoothForestFactor;
    const denseCurve = f * f * (3.0 - 2.0 * f);
    const n = smoothNightMix;
    const nightCurve = n * n * (3.0 - 2.0 * n);

    _outsideLightDir.copy(sunDir).lerp(moonDir, nightCurve).normalize();
    sunLight.position.copy(_outsideLightDir).multiplyScalar(500);

    _outsideSunCol.copy(daySunColor).lerp(nightMoonColor, nightCurve);
    const outsideSunInt = THREE.MathUtils.lerp(2.75, 1.15, nightCurve);
    sunLight.intensity = THREE.MathUtils.lerp(outsideSunInt, 0.08, denseCurve);
    sunLight.color.copy(_outsideSunCol).lerp(forestSunColor, denseCurve);

    _outsideHemiSky.copy(dayHemiSky).lerp(nightHemiSky, nightCurve);
    _outsideHemiGround.copy(dayHemiGround).lerp(nightHemiGround, nightCurve);
    const outsideHemiInt = THREE.MathUtils.lerp(0.95, 0.72, nightCurve);
    hemiLight.intensity = THREE.MathUtils.lerp(outsideHemiInt, 0.28, denseCurve);
    hemiLight.color.copy(_outsideHemiSky).lerp(forestHemiSky, denseCurve);
    hemiLight.groundColor.copy(_outsideHemiGround).lerp(forestHemiGround, denseCurve);

    if ('environmentIntensity' in scene) {
      const outsideEnv = THREE.MathUtils.lerp(1.0, 0.45, nightCurve);
      scene.environmentIntensity = THREE.MathUtils.lerp(outsideEnv, 0.10, denseCurve);
    }
    const outsideExp = THREE.MathUtils.lerp(1.05, 0.98, nightCurve);
    renderer.toneMappingExposure = THREE.MathUtils.lerp(outsideExp, 0.78, denseCurve);

    _outsideFogCol.copy(dayFogColor).lerp(nightFogColor, nightCurve);
    const outsideFogDens = THREE.MathUtils.lerp(
      WORLD_CONFIG.fogDensity,
      WORLD_CONFIG.night.fogDensity,
      nightCurve,
    );
    scene.fog.color.copy(_outsideFogCol).lerp(forestFogColor, denseCurve);
    scene.background.copy(scene.fog.color);
    scene.fog.density = THREE.MathUtils.lerp(
      outsideFogDens,
      WORLD_CONFIG.deepForest.fogDensity,
      Math.pow(f, 1.25),
    );

    if (skyDome.material.uniforms.uNightMix) {
      skyDome.material.uniforms.uNightMix.value = nightCurve;
    }
    if (skyDome.material.uniforms.uForestDarkness) {
      skyDome.material.uniforms.uForestDarkness.value = Math.min(1.0, denseCurve * 1.02);
    }
    if (skyDome.material.uniforms.uHorizonColor) {
      skyDome.material.uniforms.uHorizonColor.value.copy(scene.fog.color);
    }
    if (pondManager.material?.uniforms) {
      pondManager.material.uniforms.uHorizonColor.value.copy(scene.fog.color);
      pondManager.material.uniforms.uFogDensity.value = scene.fog.density;
    }
    grassManager.setNightMix(nightCurve);

    return f;
  };

  let hasEntered = false;
  let titleScreenView = 'menu'; // 'menu' | 'about' | 'quit'
  let selectedMenuIndex = 0;
  let titleMouseX = 0;
  let titleMouseY = 0;
  let smoothTitleMouseX = 0;
  let smoothTitleMouseY = 0;

  const setTitleView = (view) => {
    titleScreenView = view;
    const isMenu = view === 'menu';
    if (titleMenuEl) titleMenuEl.hidden = !isMenu;
    if (titleAboutPanelEl) titleAboutPanelEl.hidden = view !== 'about';
    if (titleQuitPanelEl) titleQuitPanelEl.hidden = view !== 'quit';
  };

  const setSelectedMenuIndex = (idx) => {
    if (titleMenuBtns.length === 0) return;
    selectedMenuIndex = (idx + titleMenuBtns.length) % titleMenuBtns.length;
    titleMenuBtns.forEach((btn, i) => {
      const active = i === selectedMenuIndex;
      btn.classList.toggle('is-selected', active);
      btn.setAttribute('aria-current', active ? 'true' : 'false');
    });
  };

  const enterWorld = (shouldRequestLock = false) => {
    audio.unlock();
    if (!hasEntered) {
      hasEntered = true;
      controls.resetPosition();
      controls.setEnabled(true);
      document.body.classList.remove('is-title-screen');
      if (entryOverlayEl) entryOverlayEl.classList.add('is-hidden');
      if (dockWrapEl) dockWrapEl.classList.remove('is-pre-entry');
      if (isNightMode) {
        nightStalkers.setActive(true, controls.position.x, controls.position.z);
      }
      updateNightButtonUI();
    }
    if (shouldRequestLock && !document.body.classList.contains('has-touch')) {
      controls.requestPointerLock();
    }
  };

  // Camera must be inside scene so equipped stone viewmodel renders cleanly
  scene.add(camera);

  // First-Person Controls locked to getHeight(x, z) + eyeHeight (paused on Title Screen)
  const controls = new FirstPersonControls(camera, canvas, {
    enabled: false,
    onFirstInteract: () => enterWorld(false),
    onLockChange: (locked) => {
      if (lookLockBtn) lookLockBtn.textContent = locked ? 'Unlock' : 'Lock Mouse';
    },
    onThrowInput: (ndcX, ndcY) => {
      if (!hasEntered || !isNightMode || questManager.isAnyModalOpen()) return;
      audio.unlock();
      nightStalkers.throwStone(ndcX, ndcY);
    },
  });

  // Warm initial terrain chunks, starter/nearby ponds, dense grass field, props, Deep Forest & Old Oaks around spawn
  updateForestAtmosphere(controls.position.x, controls.position.z, 0, true);
  terrainManager.warmInitialArea(controls.position.x, controls.position.z);
  pondManager.warmInitialArea(controls.position.x, controls.position.z);
  grassManager.warmInitialArea(controls.position.x, controls.position.z);
  propManager.update(controls.position.x, controls.position.z, 0);
  deepForestManager.warmInitialArea(controls.position.x, controls.position.z);
  oakManager.update(controls.position.x, controls.position.z);
  minimap.update(controls.position.x, controls.position.z, controls.yaw, true);

  if (!isSoftwareGl) {
    renderer.compile(scene, camera);
  }

  // Title Screen Pointer Parallax & Menu Interactions
  const onTitlePointerMove = (e) => {
    if (hasEntered || e.pointerType === 'touch') return;
    titleMouseX = (e.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
    titleMouseY = (e.clientY / Math.max(1, window.innerHeight)) * 2 - 1;
  };
  window.addEventListener('pointermove', onTitlePointerMove);

  const handleMenuAction = (action) => {
    if (action === 'start') {
      enterWorld(true);
    } else if (action === 'about') {
      setTitleView('about');
    } else if (action === 'quit') {
      try {
        window.close();
      } catch {
        // Browser may block closing tabs not opened via script
      }
      setTitleView('quit');
    }
  };

  titleMenuBtns.forEach((btn, index) => {
    btn.addEventListener('pointerenter', () => setSelectedMenuIndex(index));
    btn.addEventListener('focus', () => setSelectedMenuIndex(index));
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      setSelectedMenuIndex(index);
      handleMenuAction(btn.dataset.action);
    });
  });

  if (aboutBackBtn) {
    aboutBackBtn.addEventListener('click', () => setTitleView('menu'));
  }
  if (quitReturnBtn) {
    quitReturnBtn.addEventListener('click', () => setTitleView('menu'));
  }

  const updatePaceButtonsUI = (activeMode) => {
    if (paceWalkBtn) paceWalkBtn.classList.toggle('is-active', activeMode === 'walk');
    if (paceBriskBtn) paceBriskBtn.classList.toggle('is-active', activeMode === 'brisk');
    if (paceSprintBtn) paceSprintBtn.classList.toggle('is-active', activeMode === 'sprint');
  };

  const selectPaceMode = (mode) => {
    controls.setPace(mode);
    updatePaceButtonsUI(mode);
  };

  if (paceWalkBtn) paceWalkBtn.addEventListener('click', () => selectPaceMode('walk'));
  if (paceBriskBtn) paceBriskBtn.addEventListener('click', () => selectPaceMode('brisk'));
  if (paceSprintBtn) paceSprintBtn.addEventListener('click', () => selectPaceMode('sprint'));

  const updateAudioUI = (muted) => {
    if (!audioToggleBtn) return;
    audioToggleBtn.classList.toggle('is-active', !muted);
    audioToggleBtn.setAttribute('aria-pressed', String(!muted));
    audioToggleBtn.textContent = muted ? 'Sound Off' : 'Sound On';
  };

  if (audioToggleBtn) {
    audioToggleBtn.addEventListener('click', () => {
      audio.unlock();
      const muted = audio.toggleMute();
      updateAudioUI(muted);
    });
  }

  const updateWindUI = (windMuted) => {
    if (!windToggleBtn) return;
    windToggleBtn.classList.toggle('is-active', !windMuted);
    windToggleBtn.setAttribute('aria-pressed', String(!windMuted));
    windToggleBtn.textContent = windMuted ? 'Wind Off' : 'Wind On';
  };

  if (windToggleBtn) {
    windToggleBtn.addEventListener('click', () => {
      audio.unlock();
      const windMuted = audio.toggleWindMute();
      updateWindUI(windMuted);
    });
  }

  if (lookLockBtn) {
    lookLockBtn.addEventListener('click', () => {
      audio.unlock();
      if (controls.isLocked) controls.exitPointerLock();
      else controls.requestPointerLock();
    });
  }

  if (resetPosBtn) {
    resetPosBtn.addEventListener('click', () => {
      controls.resetPosition();
      if (isNightMode) {
        nightStalkers.scatterAround(controls.position.x, controls.position.z);
      }
      updateForestAtmosphere(controls.position.x, controls.position.z, 0, true);
      terrainManager.update(controls.position.x, controls.position.z);
      pondManager.update(clock.elapsedTime, controls.position.x, controls.position.z, false);
      grassManager.update(clock.elapsedTime, controls.position.x, controls.position.z);
      propManager.update(controls.position.x, controls.position.z, clock.elapsedTime);
      deepForestManager.update(controls.position.x, controls.position.z, clock.elapsedTime, false);
      oakManager.update(controls.position.x, controls.position.z);
      minimap.update(controls.position.x, controls.position.z, controls.yaw, true);
    });
  }

  if (nightModeBtn) {
    nightModeBtn.addEventListener('click', () => {
      if (!questManager.nightUnlocked || !questManager.chestOpened) return;
      audio.unlock();
      setNightMode(!isNightMode);
    });
  }

  let dockCollapsed = false;
  const toggleDock = () => {
    dockCollapsed = !dockCollapsed;
    document.body.classList.toggle('is-hud-hidden', dockCollapsed);
    if (dockWrapEl) dockWrapEl.classList.toggle('is-collapsed', dockCollapsed);
    if (dockToggleBtn) {
      dockToggleBtn.setAttribute('aria-expanded', String(!dockCollapsed));
      dockToggleBtn.textContent = dockCollapsed ? 'Show (H)' : 'Hide (H)';
    }
  };

  if (dockToggleBtn) dockToggleBtn.addEventListener('click', toggleDock);

  const onKeyToggle = (e) => {
    if (e.repeat) return;
    if (!hasEntered) {
      if (titleScreenView === 'menu') {
        if (e.code === 'ArrowUp' || e.code === 'KeyW') {
          e.preventDefault();
          setSelectedMenuIndex(selectedMenuIndex - 1);
        } else if (e.code === 'ArrowDown' || e.code === 'KeyS') {
          e.preventDefault();
          setSelectedMenuIndex(selectedMenuIndex + 1);
        } else if (e.code === 'Enter' || e.code === 'Space') {
          e.preventDefault();
          const btn = titleMenuBtns[selectedMenuIndex];
          if (btn) handleMenuAction(btn.dataset.action);
        }
      } else if (e.code === 'Escape' || e.code === 'Backspace') {
        e.preventDefault();
        setTitleView('menu');
      }
      return;
    }

    if (e.code === 'Escape') {
      if (questManager.closeAnyModal()) {
        e.preventDefault();
      }
      return;
    }

    if (e.code === 'KeyM') {
      if (questManager.journalCollected) {
        questManager.toggleJournal();
      } else {
        showLandmarkCaption('Find the glowing Treasure Journal nearby first', true);
      }
    } else if ((e.code === 'KeyF' || e.code === 'Space') && isNightMode && !questManager.isAnyModalOpen()) {
      audio.unlock();
      nightStalkers.throwStone(0, 0);
    } else if (e.code === 'KeyH' && !questManager.isAnyModalOpen()) {
      toggleDock();
    }
  };
  window.addEventListener('keydown', onKeyToggle);

  const onResize = () => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(
      isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, WORLD_CONFIG.maxPixelRatio),
    );
    renderer.setSize(w, h);
    minimap.resize();
  };
  window.addEventListener('resize', onResize);

  // WebGL Context Loss Safety
  let contextLost = false;
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    contextLost = true;
    if (fallbackEl) fallbackEl.hidden = false;
  });
  canvas.addEventListener('webglcontextrestored', () => {
    contextLost = false;
    if (fallbackEl) fallbackEl.hidden = true;
  });

  // Render Loop with Software-WebGL Pacing Guard
  const clock = new THREE.Clock();
  let frameId = 0;
  let lastElevDeci = NaN;
  let lastCoordX = NaN;
  let lastCoordZ = NaN;
  let lastDisplayedPace = 'walk';
  let lastReticleVisible = false;
  let lastReticleNight = false;
  let lastReticleAimed = false;
  let lastReticleCooldown = false;

  function afterDraw(cb) {
    const gl = renderer.getContext();
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        frameId = window.setTimeout(cb, 80);
      }
    };
    frameId = window.setTimeout(poll, 5);
  }

  function tick() {
    if (contextLost) return;

    const dt = clock.getDelta();
    const elapsed = clock.elapsedTime;
    let camX;
    let camZ;

    if (!hasEntered) {
      // Gentle cinematic overlook drift + smooth mouse parallax behind the blurred Title Screen
      const smoothRate = 1.0 - Math.exp(-3.6 * Math.min(dt, 0.05));
      smoothTitleMouseX += (titleMouseX - smoothTitleMouseX) * smoothRate;
      smoothTitleMouseY += (titleMouseY - smoothTitleMouseY) * smoothRate;

      camX = -8.0 + Math.sin(elapsed * 0.085) * 14.0;
      camZ = 16.0 + Math.cos(elapsed * 0.068) * 10.0;
      const groundY = getHeight(camX, camZ);
      const camY = groundY + 6.8 + Math.sin(elapsed * 0.14) * 0.7;

      const baseYaw = WORLD_CONFIG.spawnYaw + Math.sin(elapsed * 0.075) * 0.22;
      const basePitch = -0.06 + Math.cos(elapsed * 0.11) * 0.025;
      const yaw = baseYaw - smoothTitleMouseX * 0.14;
      const pitch = THREE.MathUtils.clamp(basePitch - smoothTitleMouseY * 0.07, -0.35, 0.25);

      camera.position.set(camX, camY, camZ);
      camera.rotation.set(pitch, yaw, 0, 'YXZ');

      skyDome.position.set(camX, 0, camZ);
      skyDome.material.uniforms.uTime.value = elapsed;

      updateForestAtmosphere(camX, camZ, dt);
      terrainManager.update(camX, camZ);
      pondManager.update(elapsed, camX, camZ, false);
      grassManager.update(elapsed, camX, camZ);
      propManager.update(camX, camZ, elapsed);
      deepForestManager.update(camX, camZ, elapsed, false);
      oakManager.update(camX, camZ);
      skyBirds.update(dt, camX, camZ, smoothNightMix);
    } else {
      const state = controls.update(dt);
      camX = state.x;
      camZ = state.z;

      // Keep sky dome centered around player and drift clouds gently
      skyDome.position.set(state.x, 0, state.z);
      skyDome.material.uniforms.uTime.value = elapsed;

      // Stream terrain quadtree LOD chunks, basin ponds, dense grass field, flora/rocks, Deep Forest, Old Oaks & sky birds
      const forestFactor = updateForestAtmosphere(state.x, state.z, dt);
      terrainManager.update(state.x, state.z);
      pondManager.update(elapsed, state.x, state.z, true);
      grassManager.update(elapsed, state.x, state.z);
      propManager.update(state.x, state.z, elapsed);
      deepForestManager.update(state.x, state.z, elapsed, true);
      oakManager.update(state.x, state.z);
      skyBirds.update(dt, state.x, state.z, smoothNightMix);

      questManager.update(dt, elapsed, state.x, state.z, {
        oaksCount: oakManager.discoveryCount,
        watersCount: pondManager.visitedIds.size,
        forestVisited: deepForestManager.visitedZones.size >= 1,
      });

      const stalkerState = nightStalkers.update(
        dt,
        state.x,
        state.z,
        questManager.isAnyModalOpen(),
        state.speed,
      );
      updateNightHUD(stalkerState);

      if (reticleEl) {
        const showReticle = controls.isLocked || (isNightMode && !questManager.isAnyModalOpen());
        const aimed = Boolean(stalkerState.aimedAtTarget);
        const onCooldown = (stalkerState.cooldownRatio || 0) > 0.15;
        if (showReticle !== lastReticleVisible) {
          lastReticleVisible = showReticle;
          reticleEl.classList.toggle('is-visible', showReticle);
        }
        if (isNightMode !== lastReticleNight) {
          lastReticleNight = isNightMode;
          reticleEl.classList.toggle('is-night', isNightMode);
        }
        if (aimed !== lastReticleAimed) {
          lastReticleAimed = aimed;
          reticleEl.classList.toggle('is-aimed', aimed);
        }
        if (onCooldown !== lastReticleCooldown) {
          lastReticleCooldown = onCooldown;
          reticleEl.classList.toggle('is-cooldown', onCooldown);
        }
      }

      minimap.update(state.x, state.z, controls.yaw);

      // Update layered ambient wind/birds, pond proximity, deep forest/night tension audio, and footsteps
      audio.update({
        dt,
        x: state.x,
        z: state.z,
        speed: state.speed,
        paceTier: state.paceTier,
        nearestPondDist: pondManager.getNearestPondDistance(state.x, state.z),
        forestFactor,
        nightMix: smoothNightMix,
        stalkerProximity: stalkerState.proximity,
      });

      if (state.paceTier !== lastDisplayedPace) {
        updatePaceButtonsUI(state.paceTier);
        lastDisplayedPace = state.paceTier;
      }

      // Update minimal HUD readout only when numeric values change
      const elevDeci = Math.round(state.groundY * 10);
      if (elevDeci !== lastElevDeci && hudElevEl) {
        lastElevDeci = elevDeci;
        hudElevEl.textContent = `Elev ${(elevDeci * 0.1).toFixed(1)} m`;
      }
      const coordX = Math.round(state.x);
      const coordZ = Math.round(state.z);
      if ((coordX !== lastCoordX || coordZ !== lastCoordZ) && hudCoordsEl) {
        lastCoordX = coordX;
        lastCoordZ = coordZ;
        hudCoordsEl.textContent = `${coordX}, ${coordZ}`;
      }
    }

    renderer.render(scene, camera);

    if (isSoftwareGl) {
      afterDraw(tick);
    } else {
      frameId = requestAnimationFrame(tick);
    }
  }

  tick();

  window.addEventListener('beforeunload', () => {
    cancelAnimationFrame(frameId);
    clearTimeout(frameId);
    clearTimeout(toastTimer);
    clearTimeout(crimsonTimer);
    window.removeEventListener('resize', onResize);
    window.removeEventListener('keydown', onKeyToggle);
    window.removeEventListener('pointermove', onTitlePointerMove);
    audio.dispose();
    minimap.dispose();
    questManager.dispose();
    nightStalkers.dispose();
    skyBirds.dispose();
    oakManager.dispose();
    deepForestManager.dispose();
    propManager.dispose();
    grassManager.dispose();
    pondManager.dispose();
    controls.dispose();
    terrainManager.dispose();
    terrainMaterial.dispose();
    skyDome.geometry.dispose();
    skyDome.material.dispose();
    envRenderTarget.dispose();
    renderer.dispose();
  });
}

initWorld();
