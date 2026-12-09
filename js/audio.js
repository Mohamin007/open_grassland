import { assetUrl, WORLD_CONFIG } from './config.js';

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Lightweight procedural Web Audio fallback buffers used only when a remote
 * MP3 asset cannot be reached or times out, keeping exploration seamless.
 */
function createFallbackBuffer(ctx, kind) {
  const sr = ctx.sampleRate;

  if (kind === 'wind') {
    const len = sr * 4;
    const buf = ctx.createBuffer(1, len, sr);
    const ch = buf.getChannelData(0);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      lp += (white - lp) * 0.015;
      const swell = 0.65 + 0.35 * Math.sin((i / len) * Math.PI * 2);
      ch[i] = lp * swell * 0.55;
    }
    return buf;
  }

  if (kind === 'pond') {
    const len = sr * 3;
    const buf = ctx.createBuffer(1, len, sr);
    const ch = buf.getChannelData(0);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      lp += (white - lp) * 0.06;
      const ripple = 0.7 + 0.3 * Math.sin((i / sr) * 9.0);
      ch[i] = lp * ripple * 0.35;
    }
    return buf;
  }

  if (kind === 'birds') {
    // Very quiet airy harmonic shimmer so background never feels harsh
    const len = sr * 4;
    const buf = ctx.createBuffer(1, len, sr);
    const ch = buf.getChannelData(0);
    return buf;
  }

  if (kind === 'forestRumble') {
    // Deep, seamless low-frequency woodland canopy pressure & breeze drone (~110 Hz LP)
    const len = sr * 4;
    const buf = ctx.createBuffer(1, len, sr);
    const ch = buf.getChannelData(0);
    let b0 = 0;
    let b1 = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      b0 = b0 * 0.992 + white * 0.018;
      b1 = b1 * 0.96 + b0 * 0.08;
      const swell = 0.75 + 0.25 * Math.sin((i / len) * Math.PI * 2);
      ch[i] = b1 * swell * 1.4;
    }
    return buf;
  }

  // 'step' — short crisp grass rustle burst (~180 ms)
  const len = Math.floor(sr * 0.18);
  const buf = ctx.createBuffer(1, len, sr);
  const ch = buf.getChannelData(0);
  let prev = 0;
  for (let i = 0; i < len; i++) {
    const t = i / len;
    const env = Math.sin(Math.min(1, t * 5) * Math.PI * 0.5) * Math.pow(1 - t, 2.2);
    const white = Math.random() * 2 - 1;
    const hp = white - prev * 0.65;
    prev = white;
    ch[i] = hp * env * 0.45;
  }
  return buf;
}

export class WorldAudio {
  constructor(options = {}) {
    this.pondSites = options.pondSites || WORLD_CONFIG.pondSites || [];
    this.ctx = null;
    this.masterGain = null;
    this.windGain = null;
    this.birdsGain = null;
    this.pondGain = null;
    this.forestRumbleGain = null;

    this.buffers = {
      wind: null,
      birds: null,
      pond: null,
      step: null,
      forestRumble: null,
    };

    this.ambientStarted = false;
    this.loadingStarted = false;
    this.unlocked = false;
    this.muted = false;
    this.windMuted = false;
    this.disposed = false;

    this.windSource = null;
    this.birdsSource = null;
    this.pondSource = null;
    this.forestRumbleSource = null;

    this.activeStepGain = null;
    this.activeStepSource = null;
    this.stepTimer = 0.22;
    this.eerieTimer = 2.6;
    this.heartbeatTimer = 0.4;
    this.whisperTimer = 3.2;
    this.ambientTime = 0;
  }

  _ensureContext() {
    if (this.ctx) return this.ctx;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;

    const ctx = new AudioCtx();
    this.ctx = ctx;

    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = this.muted ? 0 : 1;
    this.masterGain.connect(ctx.destination);

    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    this.windGain.connect(this.masterGain);

    this.birdsGain = ctx.createGain();
    this.birdsGain.gain.value = 0;
    this.birdsGain.connect(this.masterGain);

    this.pondGain = ctx.createGain();
    this.pondGain.gain.value = 0;
    this.pondGain.connect(this.masterGain);

    this.forestRumbleGain = ctx.createGain();
    this.forestRumbleGain.gain.value = 0;
    this.forestRumbleGain.connect(this.masterGain);

    return ctx;
  }

  async _loadAudioBuffer(relativePath, fallbackKind) {
    if (!this.ctx || this.disposed) return null;
    const controller = new AbortController();
    const timer = window.setTimeout(
      () => controller.abort(),
      WORLD_CONFIG.audio.fetchTimeoutMs,
    );

    try {
      const response = await fetch(assetUrl(relativePath), {
        mode: 'cors',
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const arrayBuf = await response.arrayBuffer();
      if (this.disposed || !this.ctx) return null;
      return await this.ctx.decodeAudioData(arrayBuf);
    } catch {
      if (this.disposed || !this.ctx) return null;
      return createFallbackBuffer(this.ctx, fallbackKind);
    } finally {
      window.clearTimeout(timer);
    }
  }

  _startLoop(buffer, gainNode, targetVolume) {
    if (!this.ctx || !buffer || this.disposed) return null;
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    src.connect(gainNode);
    src.start(0);

    const now = this.ctx.currentTime;
    gainNode.gain.setTargetAtTime(targetVolume, now, 0.45);
    return src;
  }

  async _loadAllAssets() {
    if (this.loadingStarted || !this.ctx) return;
    this.loadingStarted = true;

    const [windBuf, birdsBuf, pondBuf, stepBuf] = await Promise.all([
      this._loadAudioBuffer('wind.mp3', 'wind'),
      this._loadAudioBuffer('birds_chirp.mp3', 'birds'),
      this._loadAudioBuffer('pond.mp3', 'pond'),
      this._loadAudioBuffer('walk_grass.mp3', 'step'),
    ]);

    if (this.disposed || !this.ctx) return;

    this.buffers.wind = windBuf;
    this.buffers.birds = birdsBuf;
    this.buffers.pond = pondBuf;
    this.buffers.step = stepBuf;
    this.buffers.forestRumble = createFallbackBuffer(this.ctx, 'forestRumble');

    if (!this.ambientStarted) {
      this.ambientStarted = true;
      this.windSource = this._startLoop(
        windBuf,
        this.windGain,
        this.windMuted ? 0 : WORLD_CONFIG.audio.windVolume,
      );
      this.birdsSource = this._startLoop(
        birdsBuf,
        this.birdsGain,
        WORLD_CONFIG.audio.birdsVolume,
      );
      this.pondSource = this._startLoop(pondBuf, this.pondGain, 0);
      this.forestRumbleSource = this._startLoop(
        this.buffers.forestRumble,
        this.forestRumbleGain,
        0,
      );
    }
  }

  unlock() {
    if (this.disposed) return;
    const ctx = this._ensureContext();
    if (!ctx) return;

    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }

    this.unlocked = true;
    this._loadAllAssets();
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    if (this.ctx && this.masterGain) {
      this.masterGain.gain.setTargetAtTime(
        this.muted ? 0 : 1,
        this.ctx.currentTime,
        0.08,
      );
    }
    return this.muted;
  }

  toggleMute() {
    return this.setMuted(!this.muted);
  }

  setWindMuted(muted) {
    this.windMuted = Boolean(muted);
    if (this.ctx && this.windGain && this.ambientStarted) {
      this.windGain.gain.setTargetAtTime(
        this.windMuted ? 0 : WORLD_CONFIG.audio.windVolume,
        this.ctx.currentTime,
        0.12,
      );
    }
    return this.windMuted;
  }

  toggleWindMute() {
    return this.setWindMuted(!this.windMuted);
  }

  setPondSites(sites) {
    this.pondSites = Array.isArray(sites) ? sites : [];
  }

  _getNearestPondDistance(playerX, playerZ, explicitDist) {
    if (typeof explicitDist === 'number' && Number.isFinite(explicitDist)) {
      return explicitDist;
    }
    if (!this.pondSites || this.pondSites.length === 0) {
      return Infinity;
    }
    let minDist = Infinity;
    for (let i = 0; i < this.pondSites.length; i++) {
      const p = this.pondSites[i];
      const radius = p.radius || 0;
      const d = Math.max(0, Math.hypot(playerX - p.x, playerZ - p.z) - radius);
      if (d < minDist) minDist = d;
    }
    return minDist;
  }

  _triggerFootstep(paceTier) {
    if (!this.ctx || !this.buffers.step || this.muted || this.ctx.state !== 'running') {
      return;
    }

    const isSprint = paceTier === 'sprint';
    const isBrisk = paceTier === 'brisk' || paceTier === true;
    const now = this.ctx.currentTime;

    // Gracefully fade out any previous footstep tail so rapid steps never stack into noise
    if (this.activeStepGain && this.activeStepSource) {
      try {
        this.activeStepGain.gain.cancelScheduledValues(now);
        this.activeStepGain.gain.setTargetAtTime(0.0001, now, 0.025);
        this.activeStepSource.stop(now + 0.09);
      } catch {
        // Ignore already-stopped sources
      }
    }

    const src = this.ctx.createBufferSource();
    src.buffer = this.buffers.step;

    // Slight natural pitch/rate variation per step
    const baseRate = isSprint ? 1.12 : isBrisk ? 1.04 : 0.96;
    src.playbackRate.value = baseRate + (Math.random() * 0.16 - 0.08);

    const stepGain = this.ctx.createGain();
    const baseVol = isSprint
      ? WORLD_CONFIG.audio.stepVolumeSprint
      : isBrisk
        ? WORLD_CONFIG.audio.stepVolumeBrisk
        : WORLD_CONFIG.audio.stepVolumeWalk;
    const vol = baseVol * (0.86 + Math.random() * 0.24);

    // Quick attack + clean ~280ms envelope so even multi-beat mp3 files stay crisp per step
    stepGain.gain.setValueAtTime(0.001, now);
    stepGain.gain.linearRampToValueAtTime(vol, now + 0.02);
    stepGain.gain.setTargetAtTime(0.0001, now + 0.14, 0.06);

    src.connect(stepGain);
    stepGain.connect(this.masterGain);

    const clipDur = this.buffers.step.duration;
    const maxOffset = Math.max(0, clipDur - 0.35);
    const startOffset = clipDur > 0.6 ? Math.random() * maxOffset : 0;

    src.start(now, startOffset, Math.min(0.36, clipDur));

    this.activeStepSource = src;
    this.activeStepGain = stepGain;
  }

  _triggerEerieForestEvent(forestFactor) {
    if (!this.ctx || this.muted || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const panVal = Math.random() * 1.4 - 0.7;
    const outNode = this.ctx.createStereoPanner ? this.ctx.createStereoPanner() : this.ctx.createGain();
    if ('pan' in outNode) outNode.pan.value = panVal;
    outNode.connect(this.masterGain);

    const roll = Math.random();
    const intensity = clamp(forestFactor, 0.2, 1.0);

    if (roll < 0.42) {
      // Quiet creaking ancient timber groan
      const osc = this.ctx.createOscillator();
      const filter = this.ctx.createBiquadFilter();
      const gain = this.ctx.createGain();

      osc.type = 'sawtooth';
      const baseFreq = 86 + Math.random() * 52;
      osc.frequency.setValueAtTime(baseFreq, now);
      osc.frequency.exponentialRampToValueAtTime(baseFreq * (0.72 + Math.random() * 0.25), now + 1.15);

      filter.type = 'bandpass';
      filter.frequency.value = 180 + Math.random() * 120;
      filter.Q.value = 4.5;

      const peak = 0.045 * intensity;
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(peak, now + 0.28);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 1.25);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(outNode);
      osc.start(now);
      osc.stop(now + 1.3);
    } else if (roll < 0.78 && this.buffers.step) {
      // Distant dry-leaf / undergrowth rustle
      const src = this.ctx.createBufferSource();
      src.buffer = this.buffers.step;
      src.playbackRate.value = 0.58 + Math.random() * 0.28;

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 650 + Math.random() * 550;
      filter.Q.value = 1.4;

      const gain = this.ctx.createGain();
      const peak = 0.08 * intensity;
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(peak, now + 0.09);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.42);

      src.connect(filter);
      filter.connect(gain);
      gain.connect(outNode);
      src.start(now, 0, Math.min(0.42, this.buffers.step.duration));
    } else {
      // Hollow eerie woodland owl / distant cavern-tree resonance
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      const f0 = 290 + Math.random() * 90;
      osc.frequency.setValueAtTime(f0, now);
      osc.frequency.exponentialRampToValueAtTime(f0 * 0.86, now + 0.9);

      const peak = 0.036 * intensity;
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(peak, now + 0.16);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.95);

      osc.connect(gain);
      gain.connect(outNode);
      osc.start(now);
      osc.stop(now + 1.0);
    }
  }

  playDiscoveryChime() {
    if (!this.ctx || this.muted || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const notes = [523.25, 659.25, 783.99];
    for (let i = 0; i < notes.length; i++) {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      const t0 = now + i * 0.09;
      osc.frequency.setValueAtTime(notes[i], t0);
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.linearRampToValueAtTime(0.075, t0 + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.95);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(t0);
      osc.stop(t0 + 1.0);
    }
  }

  playStoneThrow() {
    if (!this.ctx || this.muted || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    osc.type = 'triangle';
    osc.frequency.setValueAtTime(240, now);
    osc.frequency.exponentialRampToValueAtTime(92, now + 0.14);

    filter.type = 'bandpass';
    filter.frequency.value = 520;
    filter.Q.value = 1.2;

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.11, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.18);
  }

  playStalkerBanish() {
    if (!this.ctx || this.muted || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;

    // Crisp stone strike thud
    const thud = this.ctx.createOscillator();
    const thudGain = this.ctx.createGain();
    thud.type = 'sine';
    thud.frequency.setValueAtTime(165, now);
    thud.frequency.exponentialRampToValueAtTime(42, now + 0.22);
    thudGain.gain.setValueAtTime(0.0001, now);
    thudGain.gain.linearRampToValueAtTime(0.18, now + 0.015);
    thudGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);
    thud.connect(thudGain);
    thudGain.connect(this.masterGain);
    thud.start(now);
    thud.stop(now + 0.26);

    // High spectral dissolve shimmer
    const chime = this.ctx.createOscillator();
    const chimeGain = this.ctx.createGain();
    chime.type = 'triangle';
    chime.frequency.setValueAtTime(620, now + 0.02);
    chime.frequency.exponentialRampToValueAtTime(280, now + 0.42);
    chimeGain.gain.setValueAtTime(0.0001, now + 0.02);
    chimeGain.gain.linearRampToValueAtTime(0.09, now + 0.05);
    chimeGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.46);
    chime.connect(chimeGain);
    chimeGain.connect(this.masterGain);
    chime.start(now + 0.02);
    chime.stop(now + 0.48);
  }

  playCaughtSting() {
    if (!this.ctx || this.muted || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(110, now);
    osc.frequency.exponentialRampToValueAtTime(34, now + 0.65);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.22, now + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.72);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.75);
  }

  _triggerStalkerHeartbeat(proximity) {
    if (!this.ctx || this.muted || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const vol = clamp(0.05 + proximity * 0.16, 0.04, 0.22);

    const thump = (startTime, peakFreq, gainScale) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(peakFreq, startTime);
      osc.frequency.exponentialRampToValueAtTime(28, startTime + 0.14);
      gain.gain.setValueAtTime(0.0001, startTime);
      gain.gain.linearRampToValueAtTime(vol * gainScale, startTime + 0.018);
      gain.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.16);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(startTime);
      osc.stop(startTime + 0.18);
    };

    thump(now, 64, 1.0);
    thump(now + 0.16, 54, 0.68);
  }

  _triggerNightWhisper(proximity) {
    if (!this.ctx || this.muted || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const panVal = (Math.random() * 2 - 1) * 0.85;
    const outNode = this.ctx.createStereoPanner ? this.ctx.createStereoPanner() : this.ctx.createGain();
    if ('pan' in outNode) outNode.pan.value = panVal;
    outNode.connect(this.masterGain);

    // Eerie low-pitched sighing breath + hollow whisper resonance
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    const fStart = 140 + Math.random() * 80;
    osc.frequency.setValueAtTime(fStart, now);
    osc.frequency.exponentialRampToValueAtTime(fStart * 0.62, now + 1.05);

    filter.type = 'bandpass';
    filter.frequency.value = 480 + Math.random() * 340;
    filter.Q.value = 3.2;

    const peak = 0.032 + proximity * 0.052;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(peak, now + 0.25);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 1.12);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(outNode);
    osc.start(now);
    osc.stop(now + 1.18);
  }

  update({
    dt,
    x,
    z,
    speed,
    isBrisk,
    paceTier,
    nearestPondDist,
    forestFactor = 0,
    nightMix = 0,
    stalkerProximity = 0,
  } = {}) {
    if (!this.unlocked || !this.ctx || this.disposed) return;

    const safeDt = Math.min(dt || 0, 0.05);
    this.ambientTime += safeDt;
    const now = this.ctx.currentTime;
    const deepFactor = clamp(forestFactor || 0, 0, 1);

    // Subtle wind breathing, softened slightly when sheltered inside thick trees
    if (this.windGain && this.ambientStarted) {
      const gust = 0.88 + 0.12 * Math.sin(this.ambientTime * 0.23);
      const speedBoost = 1.0 + clamp((speed || 0) / 18.0, 0, 0.25);
      const shelterAtten = 1.0 - deepFactor * 0.42;
      const targetWind = this.windMuted
        ? 0
        : WORLD_CONFIG.audio.windVolume * gust * speedBoost * shelterAtten;
      this.windGain.gain.setTargetAtTime(targetWind, now, 0.2);
    }

    // Quieten sunny meadow birds inside shadowy forest or at night
    if (this.birdsGain && this.ambientStarted) {
      const nightAtten = 1.0 - clamp(nightMix, 0, 1) * 0.88;
      const targetBirds = WORLD_CONFIG.audio.birdsVolume * (1.0 - deepFactor * 0.72) * nightAtten;
      this.birdsGain.gain.setTargetAtTime(targetBirds, now, 0.35);
    }

    // Low-frequency pressure drone from shadowy forest canopy or night stalker proximity
    if (this.forestRumbleGain && this.ambientStarted) {
      const stalkerDrone = clamp(nightMix, 0, 1) * (0.06 + clamp(stalkerProximity, 0, 1) * 0.22);
      const targetRumble = Math.max(deepFactor * 0.26, stalkerDrone);
      this.forestRumbleGain.gain.setTargetAtTime(targetRumble, now, 0.35);
    }

    if (deepFactor > 0.25 && !this.muted) {
      this.eerieTimer -= safeDt * (0.6 + deepFactor * 0.6);
      if (this.eerieTimer <= 0) {
        this.eerieTimer = 3.4 + Math.random() * 5.2;
        this._triggerEerieForestEvent(deepFactor);
      }
    }

    // Tense heartbeat pulse & distant whispers when Shadow Stalkers close in at night
    const prox = clamp(stalkerProximity || 0, 0, 1);
    if (nightMix > 0.4 && prox > 0.14 && !this.muted) {
      this.heartbeatTimer -= safeDt;
      if (this.heartbeatTimer <= 0) {
        this._triggerStalkerHeartbeat(prox);
        this.heartbeatTimer = clamp(1.22 - prox * 0.76, 0.44, 1.25);
      }

      this.whisperTimer -= safeDt * (0.55 + prox * 1.15);
      if (this.whisperTimer <= 0) {
        this.whisperTimer = 2.6 + Math.random() * 4.4;
        this._triggerNightWhisper(prox);
      }
    }

    // Proximity-based pond audio fade
    if (this.pondGain && this.ambientStarted) {
      const dist = this._getNearestPondDistance(x || 0, z || 0, nearestPondDist);
      const proximity =
        dist === Infinity
          ? 0
          : 1.0 - smoothstep(WORLD_CONFIG.audio.pondMinDist, WORLD_CONFIG.audio.pondMaxDist, dist);
      const targetPond = WORLD_CONFIG.audio.pondMaxVolume * proximity;
      this.pondGain.gain.setTargetAtTime(targetPond, now, 0.2);
    }

    // Footstep cadence capped cleanly at >= 0.27s so high-speed sprint never overlaps into clutter
    const moveSpeed = speed || 0;
    if (moveSpeed > 0.55) {
      const stepInterval = clamp(2.55 / Math.max(moveSpeed, 1.0), 0.27, 0.54);
      this.stepTimer += safeDt;
      if (this.stepTimer >= stepInterval) {
        this.stepTimer = 0;
        const resolvedTier = paceTier || (isBrisk ? 'brisk' : 'walk');
        this._triggerFootstep(resolvedTier);
      }
    } else {
      // Prime slightly before next step so resuming walking feels immediate
      this.stepTimer = 0.22;
    }
  }

  dispose() {
    this.disposed = true;
    const stopSrc = (src) => {
      if (!src) return;
      try {
        src.stop();
        src.disconnect();
      } catch {
        // Ignore
      }
    };
    stopSrc(this.windSource);
    stopSrc(this.birdsSource);
    stopSrc(this.pondSource);
    stopSrc(this.forestRumbleSource);
    stopSrc(this.activeStepSource);

    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}
