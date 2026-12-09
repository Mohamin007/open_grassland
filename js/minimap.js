import { WORLD_CONFIG } from './config.js';
import {
  getDeepForestFactor,
  getHeight,
  getNearestDeepForestZone,
  getWaterDepthAt,
} from './terrain.js';

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * Circular frosted-glass topographic radar minimap rendered on an optimized 2D canvas.
 * Samples elevation relief/contours, variable ponds/lakes, Old Oak canopies,
 * and Deep Forest zones using a rebaked offscreen terrain tile so per-frame CPU cost
 * stays negligible.
 */
export class MinimapRadar {
  constructor({ canvas, oakManager, questManager = null }) {
    this.canvas = canvas;
    this.ctx = canvas ? canvas.getContext('2d', { alpha: true }) : null;
    this.oakManager = oakManager;
    this.questManager = questManager;
    this._lastShowJournal = null;
    this._lastShowTreasure = null;

    this.radiusMeters = WORLD_CONFIG.minimap.radiusMeters;
    this.rebakeDist = WORLD_CONFIG.minimap.rebakeDist;
    this.bakeSpanMeters = this.radiusMeters * 1.48; // Covers 45 deg diagonal rotation + drift margin

    // Offscreen topographic relief canvas (64x64, baked incrementally across frames after initial warm-up)
    this.gridSize = 64;
    this.heights = new Float32Array(this.gridSize * this.gridSize);
    this.pendingHeights = new Float32Array(this.gridSize * this.gridSize);
    this.offscreen = document.createElement('canvas');
    this.offscreen.width = this.gridSize;
    this.offscreen.height = this.gridSize;
    this.offCtx = this.offscreen.getContext('2d');
    this.imgData = this.offCtx.createImageData(this.gridSize, this.gridSize);
    this.pendingBake = null;

    this.bakeX = NaN;
    this.bakeZ = NaN;
    this.lastRenderX = NaN;
    this.lastRenderZ = NaN;
    this.lastRenderYaw = NaN;
    this.cssSize = 140;
    this.dpr = 1;
    this.disposed = false;

    this._syncSize();
  }

  _syncSize() {
    if (!this.canvas || !this.ctx) return;
    const rectW = this.canvas.clientWidth || 140;
    const nextDpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetPx = Math.round(rectW * nextDpr);
    if (this.canvas.width !== targetPx || this.canvas.height !== targetPx || this.cssSize !== rectW) {
      this.cssSize = rectW;
      this.dpr = nextDpr;
      this.canvas.width = targetPx;
      this.canvas.height = targetPx;
    }
  }

  _sampleHeightRows(centerX, centerZ, targetArr, startRow, endRow) {
    const N = this.gridSize;
    const span = this.bakeSpanMeters;
    const step = (span * 2) / (N - 1);
    const startX = centerX - span;
    const startZ = centerZ - span;

    for (let j = startRow; j < endRow; j++) {
      const wz = startZ + j * step;
      const rowOffset = j * N;
      for (let i = 0; i < N; i++) {
        targetArr[rowOffset + i] = getHeight(startX + i * step, wz);
      }
    }
  }

  _shadeRows(centerX, centerZ, heightsArr, imgBytes, startRow, endRow) {
    const N = this.gridSize;
    const span = this.bakeSpanMeters;
    const step = (span * 2) / (N - 1);
    const startX = centerX - span;
    const startZ = centerZ - span;
    const sunNx = -0.66;
    const sunNz = -0.72;
    const inv2Step = 1.0 / (2.0 * step);

    for (let j = startRow; j < endRow; j++) {
      const wz = startZ + j * step;
      const jPrev = j > 0 ? j - 1 : 0;
      const jNext = j < N - 1 ? j + 1 : N - 1;

      for (let i = 0; i < N; i++) {
        const wx = startX + i * step;
        const iPrev = i > 0 ? i - 1 : 0;
        const iNext = i < N - 1 ? i + 1 : N - 1;

        const idx = j * N + i;
        const pxIdx = idx * 4;
        const h = heightsArr[idx];

        const waterDepth = getWaterDepthAt(wx, wz);
        if (waterDepth > 0) {
          const d = clamp(waterDepth, 0, 1);
          imgBytes[pxIdx] = Math.round(62 - d * 36);
          imgBytes[pxIdx + 1] = Math.round(148 - d * 56);
          imgBytes[pxIdx + 2] = Math.round(188 - d * 32);
          imgBytes[pxIdx + 3] = 244;
          continue;
        }

        const dhdx = (heightsArr[j * N + iNext] - heightsArr[j * N + iPrev]) * inv2Step;
        const dhdz = (heightsArr[jNext * N + i] - heightsArr[jPrev * N + i]) * inv2Step;
        const ny = 1.0 / Math.hypot(dhdx, 1.0, dhdz);
        const nx = -dhdx * ny;
        const nz = -dhdz * ny;
        const sunDot = clamp(nx * sunNx + ny * 0.42 + nz * sunNz, -0.35, 1.0);
        const shade = 0.78 + sunDot * 0.34;

        const elevT = clamp((h + 10.0) / 140.0, 0, 1);
        let r = 82 + elevT * 58;
        let g = 104 + elevT * 26;
        let b = 52 + elevT * 24;

        const forestFactor = getDeepForestFactor(wx, wz);
        if (forestFactor > 0.02) {
          const crownStipple =
            0.84 + 0.16 * Math.sin(wx * 0.24 + Math.cos(wz * 0.19) * 1.4) * Math.cos(wz * 0.26);
          const fr = 24 * crownStipple;
          const fg = 49 * crownStipple;
          const fb = 27 * crownStipple;
          r = r + (fr - r) * forestFactor;
          g = g + (fg - g) * forestFactor;
          b = b + (fb - b) * forestFactor;
        }

        const contourMod = Math.abs(((h % 8.0) + 8.0) % 8.0 - 4.0);
        const contourShade = contourMod < 0.55 ? 0.87 : 1.0;

        imgBytes[pxIdx] = clamp(Math.round(r * shade * contourShade), 0, 255);
        imgBytes[pxIdx + 1] = clamp(Math.round(g * shade * contourShade), 0, 255);
        imgBytes[pxIdx + 2] = clamp(Math.round(b * shade * contourShade), 0, 255);
        imgBytes[pxIdx + 3] = 236;
      }
    }
  }

  _rebakeTerrainSync(centerX, centerZ) {
    const N = this.gridSize;
    this._sampleHeightRows(centerX, centerZ, this.heights, 0, N);
    this._shadeRows(centerX, centerZ, this.heights, this.imgData.data, 0, N);
    this.offCtx.putImageData(this.imgData, 0, 0);
    this.bakeX = centerX;
    this.bakeZ = centerZ;
    this.pendingBake = null;
  }

  _stepIncrementalBake() {
    const pb = this.pendingBake;
    if (!pb) return false;
    const N = this.gridSize;
    const rowsPerSlice = 8;

    if (pb.phase === 0) {
      const endRow = Math.min(N, pb.row + rowsPerSlice);
      this._sampleHeightRows(pb.cx, pb.cz, this.pendingHeights, pb.row, endRow);
      pb.row = endRow;
      if (pb.row >= N) {
        pb.phase = 1;
        pb.row = 0;
      }
      return false;
    }

    const shadeRowsPerSlice = 12;
    const endRow = Math.min(N, pb.row + shadeRowsPerSlice);
    this._shadeRows(pb.cx, pb.cz, this.pendingHeights, this.imgData.data, pb.row, endRow);
    pb.row = endRow;

    if (pb.row >= N) {
      this.offCtx.putImageData(this.imgData, 0, 0);
      this.heights.set(this.pendingHeights);
      this.bakeX = pb.cx;
      this.bakeZ = pb.cz;
      this.pendingBake = null;
      return true;
    }
    return false;
  }

  resize() {
    this._syncSize();
    this.lastRenderX = NaN;
  }

  update(playerX, playerZ, yaw, force = false) {
    if (this.disposed || !this.canvas || !this.ctx) return;

    this._syncSize();

    let bakeCommitted = false;
    if (Number.isNaN(this.bakeX) || force) {
      this._rebakeTerrainSync(playerX, playerZ);
      bakeCommitted = true;
    } else {
      if (
        !this.pendingBake &&
        Math.hypot(playerX - this.bakeX, playerZ - this.bakeZ) >= this.rebakeDist
      ) {
        this.pendingBake = { cx: playerX, cz: playerZ, phase: 0, row: 0 };
      }
      if (this.pendingBake) {
        bakeCommitted = this._stepIncrementalBake();
      }
    }

    const hints = this.questManager ? this.questManager.getMinimapHints() : null;
    const nextShowJournal = hints ? Boolean(hints.showJournal) : false;
    const nextShowTreasure = hints ? Boolean(hints.showTreasure) : false;
    const questChanged =
      nextShowJournal !== this._lastShowJournal || nextShowTreasure !== this._lastShowTreasure;

    const movedDraw =
      force ||
      bakeCommitted ||
      questChanged ||
      Number.isNaN(this.lastRenderX) ||
      Math.hypot(playerX - this.lastRenderX, playerZ - this.lastRenderZ) >= 0.55 ||
      Math.abs(yaw - this.lastRenderYaw) >= 0.02;

    if (!movedDraw) return;

    this._lastShowJournal = nextShowJournal;
    this._lastShowTreasure = nextShowTreasure;

    this.lastRenderX = playerX;
    this.lastRenderZ = playerZ;
    this.lastRenderYaw = yaw;

    const ctx = this.ctx;
    const size = this.cssSize;
    const half = size * 0.5;
    const radarR = half - 2;
    const pxPerMeter = radarR / this.radiusMeters;

    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, size, size);

    // Clip to radar circle
    ctx.beginPath();
    ctx.arc(half, half, radarR, 0, Math.PI * 2);
    ctx.clip();

    // Rotate terrain & world landmarks smoothly so forward heading is ALWAYS UP
    ctx.save();
    ctx.translate(half, half);
    ctx.rotate(yaw);

    // Draw cached topographic relief offscreen tile offset smoothly by delta from bake origin
    const offDrawHalf = this.bakeSpanMeters * pxPerMeter;
    const offCx = (this.bakeX - playerX) * pxPerMeter;
    const offCz = (this.bakeZ - playerZ) * pxPerMeter;
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(
      this.offscreen,
      offCx - offDrawHalf,
      offCz - offDrawHalf,
      offDrawHalf * 2,
      offDrawHalf * 2,
    );

    // Timber bridge crossing indicator spanning the forest island moat
    const forestZone = getNearestDeepForestZone(playerX, playerZ);
    if (forestZone?.bridge) {
      const b = forestZone.bridge;
      const sx = (b.startX - playerX) * pxPerMeter;
      const sz = (b.startZ - playerZ) * pxPerMeter;
      const ex = (b.endX - playerX) * pxPerMeter;
      const ez = (b.endZ - playerZ) * pxPerMeter;
      const maxSpan = (this.radiusMeters + 95) * pxPerMeter;
      if (Math.hypot((sx + ex) * 0.5, (sz + ez) * 0.5) <= maxSpan) {
        ctx.save();
        ctx.lineCap = 'butt';
        ctx.strokeStyle = 'rgba(42, 30, 18, 0.92)';
        ctx.lineWidth = Math.max(4.5, 4.8 * pxPerMeter);
        ctx.beginPath();
        ctx.moveTo(sx, sz);
        ctx.lineTo(ex, ez);
        ctx.stroke();

        ctx.strokeStyle = 'rgba(196, 152, 98, 0.95)';
        ctx.lineWidth = Math.max(2.6, 3.0 * pxPerMeter);
        ctx.beginPath();
        ctx.moveTo(sx, sz);
        ctx.lineTo(ex, ez);
        ctx.stroke();
        ctx.restore();
      }
    }

    // Dark-green canopy silhouettes for giant Old Oak landmarks
    if (this.oakManager?.activeOaks?.length) {
      const oaks = this.oakManager.activeOaks;
      for (let i = 0; i < oaks.length; i++) {
        const oak = oaks[i];
        const dx = oak.x - playerX;
        const dz = oak.z - playerZ;
        if (dx * dx + dz * dz > (this.radiusMeters * 1.35) ** 2) continue;

        const rx = dx * pxPerMeter;
        const rz = dz * pxPerMeter;
        const canopyR = Math.max(4.4, 8.2 * oak.scale * pxPerMeter);

        ctx.fillStyle = 'rgba(18, 46, 18, 0.92)';
        ctx.beginPath();
        ctx.arc(rx, rz, canopyR, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = 'rgba(176, 212, 114, 0.65)';
        ctx.lineWidth = 1.0;
        ctx.stroke();
      }
    }

    // Subtle nearby Weathered Journal marker (within 145m before collection)
    if (hints?.showJournal) {
      const dx = hints.journalX - playerX;
      const dz = hints.journalZ - playerZ;
      if (dx * dx + dz * dz <= 145 * 145) {
        const jx = dx * pxPerMeter;
        const jz = dz * pxPerMeter;
        ctx.save();
        ctx.translate(jx, jz);
        ctx.fillStyle = 'rgba(246, 206, 122, 0.95)';
        ctx.strokeStyle = 'rgba(20, 14, 8, 0.88)';
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.moveTo(0, -4.5);
        ctx.lineTo(4.0, 0);
        ctx.lineTo(0, 4.5);
        ctx.lineTo(-4.0, 0);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
    }

    // Stage III Golden Star Treasure Marker (clamps cleanly to inner rim if > radiusMeters away)
    if (hints?.showTreasure) {
      const dx = hints.chestX - playerX;
      const dz = hints.chestZ - playerZ;
      const dist = Math.hypot(dx, dz);
      const maxPlotR = radarR - 11;
      let tx = dx * pxPerMeter;
      let tz = dz * pxPerMeter;
      if (dist > 0.001 && Math.hypot(tx, tz) > maxPlotR) {
        const scale = maxPlotR / Math.hypot(tx, tz);
        tx *= scale;
        tz *= scale;
      }

      ctx.save();
      ctx.translate(tx, tz);
      ctx.rotate(-yaw); // Keep star upright on screen
      ctx.fillStyle = '#ffd86b';
      ctx.strokeStyle = 'rgba(24, 16, 6, 0.92)';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      const spikes = 5;
      const outerR = 6.2;
      const innerR = 2.7;
      for (let s = 0; s < spikes * 2; s++) {
        const rad = s % 2 === 0 ? outerR : innerR;
        const a = (s * Math.PI) / spikes - Math.PI / 2;
        const sx = Math.cos(a) * rad;
        const sy = Math.sin(a) * rad;
        if (s === 0) ctx.moveTo(sx, sy);
        else ctx.lineTo(sx, sy);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    ctx.restore();

    // Subtle radar range ring + outer vignette
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(half, half, radarR * 0.5, 0, Math.PI * 2);
    ctx.stroke();

    // Rotating North ('N') compass indicator along bezel rim
    const nAngleX = Math.sin(yaw);
    const nAngleY = -Math.cos(yaw);
    const nDist = radarR - 9.5;
    const nx = half + nAngleX * nDist;
    const ny = half + nAngleY * nDist;

    ctx.fillStyle = 'rgba(15, 18, 24, 0.68)';
    ctx.beginPath();
    ctx.arc(nx, ny, 6.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#f2b65c';
    ctx.font = '600 8px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('N', nx, ny + 0.5);

    // Crisp player directional chevron anchored at radar center
    ctx.fillStyle = 'rgba(255, 252, 245, 0.96)';
    ctx.strokeStyle = 'rgba(15, 18, 24, 0.78)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(half, half - 6.5);
    ctx.lineTo(half + 4.8, half + 4.8);
    ctx.lineTo(half, half + 2.2);
    ctx.lineTo(half - 4.8, half + 4.8);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.restore();
  }

  dispose() {
    this.disposed = true;
    this.ctx = null;
    this.offCtx = null;
  }
}
