import * as THREE from 'three';
import { WORLD_CONFIG } from './config.js';
import { getBridgeDeckInfo, getWalkHeight } from './terrain.js';

const _forward = new THREE.Vector3();
const _right = new THREE.Vector3();
const _moveDir = new THREE.Vector3();

export class FirstPersonControls {
  constructor(camera, domElement, options = {}) {
    this.camera = camera;
    this.domElement = domElement;
    this.onFirstInteract = options.onFirstInteract || null;
    this.onLockChange = options.onLockChange || null;
    this.onThrowInput = options.onThrowInput || null;

    this.camera.rotation.order = 'YXZ';

    this.position = new THREE.Vector3();
    this.velocity = new THREE.Vector2(0, 0);
    this.yaw = WORLD_CONFIG.spawnYaw;
    this.pitch = WORLD_CONFIG.spawnPitch;
    this.baseEyeY = 0;

    this.enabled = options.enabled !== undefined ? Boolean(options.enabled) : true;
    this.paceMode = 'walk'; // 'walk' | 'brisk' | 'sprint'
    this.keys = new Set();
    this.isLocked = false;
    this.isDragging = false;
    this.pointerDownX = 0;
    this.pointerDownY = 0;
    this.pointerMovedDist = 0;
    this.lastPointerX = 0;
    this.lastPointerY = 0;
    this.interacted = false;

    this.bobPhase = 0;
    this.bobOffset = 0;
    this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    // Touch / virtual joystick state
    this.touchMoveX = 0;
    this.touchMoveZ = 0;
    this.stickTouchId = null;
    this.lookTouchId = null;
    this.lookTouchLastX = 0;
    this.lookTouchLastY = 0;

    this.stickZone = document.getElementById('touch-stick-zone');
    this.stickKnob = document.getElementById('touch-stick-knob');
    this.lookZone = document.getElementById('touch-look-zone');
    this.throwTouchBtn = document.getElementById('touch-throw-btn');

    this.resetPosition();
    this._bindEvents();
  }

  _markInteracted() {
    if (!this.interacted) {
      this.interacted = true;
      if (this.onFirstInteract) this.onFirstInteract();
    }
  }

  resetPosition() {
    const x = WORLD_CONFIG.spawnX;
    const z = WORLD_CONFIG.spawnZ;
    const groundY = getWalkHeight(x, z);
    this.baseEyeY = groundY + WORLD_CONFIG.eyeHeight;
    this.position.set(x, this.baseEyeY, z);
    this.velocity.set(0, 0);
    this.yaw = WORLD_CONFIG.spawnYaw;
    this.pitch = WORLD_CONFIG.spawnPitch;
    this.bobPhase = 0;
    this.bobOffset = 0;

    this.camera.position.copy(this.position);
    this.camera.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
  }

  setEnabled(enabled) {
    this.enabled = Boolean(enabled);
    if (!this.enabled) {
      this.keys.clear();
      this.velocity.set(0, 0);
      this.isDragging = false;
      this.domElement.classList.remove('is-dragging');
    }
  }

  setPace(mode) {
    if (mode === 'sprint' || mode === 'brisk' || mode === 'walk') {
      this.paceMode = mode;
    } else {
      this.paceMode = 'walk';
    }
  }

  getEffectivePace() {
    if (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight')) {
      return 'sprint';
    }
    return this.paceMode;
  }

  requestPointerLock() {
    this._markInteracted();
    if (!this.domElement.requestPointerLock) return;
    try {
      const maybePromise = this.domElement.requestPointerLock();
      if (maybePromise && typeof maybePromise.catch === 'function') {
        maybePromise.catch(() => {
          // Graceful fallback: drag-look remains active if iframe blocks pointer lock
        });
      }
    } catch {
      // Graceful fallback: drag-look remains active
    }
  }

  exitPointerLock() {
    if (document.pointerLockElement === this.domElement && document.exitPointerLock) {
      document.exitPointerLock();
    }
  }

  _bindEvents() {
    this._onKeyDown = (e) => {
      if (!this.enabled) return;
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
        e.preventDefault();
      }
      this.keys.add(e.code);
      if (
        e.code === 'KeyW' || e.code === 'KeyA' || e.code === 'KeyS' || e.code === 'KeyD' ||
        e.code === 'ArrowUp' || e.code === 'ArrowDown' || e.code === 'ArrowLeft' || e.code === 'ArrowRight'
      ) {
        this._markInteracted();
      }
    };

    this._onKeyUp = (e) => {
      this.keys.delete(e.code);
    };

    this._onBlur = () => {
      this.keys.clear();
      this.isDragging = false;
      this.domElement.classList.remove('is-dragging');
    };

    this._onPointerDown = (e) => {
      if (!this.enabled) return;
      if (e.pointerType === 'touch') return;
      this._markInteracted();

      // Right-click throws immediately along click ray
      if (e.button === 2) {
        if (this.onThrowInput) {
          const ndcX = (e.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
          const ndcY = -(e.clientY / Math.max(1, window.innerHeight)) * 2 + 1;
          this.onThrowInput(this.isLocked ? 0 : ndcX, this.isLocked ? 0 : ndcY);
        }
        return;
      }

      if (e.button !== 0) return;
      if (this.isLocked) {
        if (this.onThrowInput) {
          this.onThrowInput(0, 0);
        }
        return;
      }

      this.isDragging = true;
      this.pointerDownX = e.clientX;
      this.pointerDownY = e.clientY;
      this.pointerMovedDist = 0;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
      this.domElement.classList.add('is-dragging');
    };

    this._onPointerMove = (e) => {
      if (!this.enabled) return;
      if (e.pointerType === 'touch') return;
      const sensitivity = this.isLocked ? 0.0021 : 0.0032;

      if (this.isLocked) {
        this.yaw -= e.movementX * sensitivity;
        this.pitch -= e.movementY * sensitivity;
        this.pitch = THREE.MathUtils.clamp(this.pitch, -1.42, 1.42);
      } else if (this.isDragging) {
        const dx = e.clientX - this.lastPointerX;
        const dy = e.clientY - this.lastPointerY;
        this.pointerMovedDist += Math.hypot(dx, dy);
        this.lastPointerX = e.clientX;
        this.lastPointerY = e.clientY;
        this.yaw -= dx * sensitivity;
        this.pitch -= dy * sensitivity;
        this.pitch = THREE.MathUtils.clamp(this.pitch, -1.42, 1.42);
      }
    };

    this._onPointerUp = (e) => {
      const wasDragging = this.isDragging;
      this.isDragging = false;
      this.domElement.classList.remove('is-dragging');
      // Clean unlocked left-click (< 6px drag) throws stone accurately at clicked point
      if (
        this.enabled &&
        !this.isLocked &&
        wasDragging &&
        e.button === 0 &&
        this.pointerMovedDist < 6 &&
        e.target === this.domElement &&
        this.onThrowInput
      ) {
        const ndcX = (e.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
        const ndcY = -(e.clientY / Math.max(1, window.innerHeight)) * 2 + 1;
        this.onThrowInput(ndcX, ndcY);
      }
    };

    this._onContextMenu = (e) => {
      if (this.enabled && e.target === this.domElement) {
        e.preventDefault();
      }
    };

    this._onPointerLockChange = () => {
      this.isLocked = document.pointerLockElement === this.domElement;
      this.domElement.classList.toggle('is-locked', this.isLocked);
      if (this.isLocked) {
        this.isDragging = false;
        this.domElement.classList.remove('is-dragging');
      }
      if (this.onLockChange) this.onLockChange(this.isLocked);
    };

    // Enable touch UI automatically on first touch interaction or coarse pointer
    if (window.matchMedia('(pointer: coarse)').matches) {
      document.body.classList.add('has-touch');
    }

    this._onFirstTouch = () => {
      document.body.classList.add('has-touch');
    };

    this._onStickTouchStart = (e) => {
      e.preventDefault();
      this._markInteracted();
      if (this.stickTouchId === null && e.changedTouches.length > 0) {
        const t = e.changedTouches[0];
        this.stickTouchId = t.identifier;
        this._updateStick(t.clientX, t.clientY);
      }
    };

    this._onStickTouchMove = (e) => {
      e.preventDefault();
      for (const t of e.changedTouches) {
        if (t.identifier === this.stickTouchId) {
          this._updateStick(t.clientX, t.clientY);
          break;
        }
      }
    };

    this._onStickTouchEnd = (e) => {
      for (const t of e.changedTouches) {
        if (t.identifier === this.stickTouchId) {
          this.stickTouchId = null;
          this.touchMoveX = 0;
          this.touchMoveZ = 0;
          if (this.stickKnob) {
            this.stickKnob.style.transform = 'translate3d(0, 0, 0)';
          }
          break;
        }
      }
    };

    this._onLookTouchStart = (e) => {
      e.preventDefault();
      this._markInteracted();
      if (this.lookTouchId === null && e.changedTouches.length > 0) {
        const t = e.changedTouches[0];
        this.lookTouchId = t.identifier;
        this.lookTouchLastX = t.clientX;
        this.lookTouchLastY = t.clientY;
      }
    };

    this._onLookTouchMove = (e) => {
      e.preventDefault();
      for (const t of e.changedTouches) {
        if (t.identifier === this.lookTouchId) {
          const dx = t.clientX - this.lookTouchLastX;
          const dy = t.clientY - this.lookTouchLastY;
          this.lookTouchLastX = t.clientX;
          this.lookTouchLastY = t.clientY;
          this.yaw -= dx * 0.0042;
          this.pitch -= dy * 0.0042;
          this.pitch = THREE.MathUtils.clamp(this.pitch, -1.42, 1.42);
          break;
        }
      }
    };

    this._onLookTouchEnd = (e) => {
      for (const t of e.changedTouches) {
        if (t.identifier === this.lookTouchId) {
          this.lookTouchId = null;
          break;
        }
      }
    };

    this._onThrowTouchStart = (e) => {
      e.preventDefault();
      this._markInteracted();
      if (this.enabled && this.onThrowInput) {
        this.onThrowInput(0, 0);
      }
    };

    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);
    window.addEventListener('blur', this._onBlur);
    window.addEventListener('pointerup', this._onPointerUp);
    window.addEventListener('pointermove', this._onPointerMove);
    window.addEventListener('touchstart', this._onFirstTouch, { once: true, passive: true });
    this.domElement.addEventListener('pointerdown', this._onPointerDown);
    this.domElement.addEventListener('contextmenu', this._onContextMenu);
    document.addEventListener('pointerlockchange', this._onPointerLockChange);

    if (this.stickZone) {
      this.stickZone.addEventListener('touchstart', this._onStickTouchStart, { passive: false });
      this.stickZone.addEventListener('touchmove', this._onStickTouchMove, { passive: false });
      this.stickZone.addEventListener('touchend', this._onStickTouchEnd, { passive: true });
      this.stickZone.addEventListener('touchcancel', this._onStickTouchEnd, { passive: true });
    }
    if (this.lookZone) {
      this.lookZone.addEventListener('touchstart', this._onLookTouchStart, { passive: false });
      this.lookZone.addEventListener('touchmove', this._onLookTouchMove, { passive: false });
      this.lookZone.addEventListener('touchend', this._onLookTouchEnd, { passive: true });
      this.lookZone.addEventListener('touchcancel', this._onLookTouchEnd, { passive: true });
    }
    if (this.throwTouchBtn) {
      this.throwTouchBtn.addEventListener('touchstart', this._onThrowTouchStart, { passive: false });
    }
  }

  _updateStick(clientX, clientY) {
    if (!this.stickZone) return;
    const rect = this.stickZone.getBoundingClientRect();
    const cx = rect.left + rect.width * 0.5;
    const cy = rect.top + rect.height * 0.5;
    const maxRadius = rect.width * 0.36;

    let dx = clientX - cx;
    let dy = clientY - cy;
    const dist = Math.hypot(dx, dy);
    if (dist > maxRadius && dist > 0) {
      dx = (dx / dist) * maxRadius;
      dy = (dy / dist) * maxRadius;
    }

    this.touchMoveX = dx / maxRadius;
    this.touchMoveZ = -dy / maxRadius;

    if (this.stickKnob) {
      this.stickKnob.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0)`;
    }
  }

  update(dt) {
    const safeDt = Math.min(dt, 0.05);
    const paceTier = this.getEffectivePace();

    if (!this.enabled) {
      return {
        x: this.position.x,
        y: this.position.y,
        z: this.position.z,
        groundY: getWalkHeight(this.position.x, this.position.z),
        speed: 0,
        paceTier,
        isLocked: this.isLocked,
      };
    }

    const forwardInput =
      (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0) -
      (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0) +
      this.touchMoveZ;

    const strafeInput =
      (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0) -
      (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0) +
      this.touchMoveX;

    let maxSpeed = WORLD_CONFIG.walkSpeed;
    if (paceTier === 'sprint') {
      maxSpeed = WORLD_CONFIG.sprintSpeed;
    } else if (paceTier === 'brisk') {
      maxSpeed = WORLD_CONFIG.briskSpeed;
    }

    // Horizontal camera basis vectors (projected onto XZ plane)
    _forward.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    _right.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));

    _moveDir.set(0, 0, 0);
    _moveDir.addScaledVector(_forward, forwardInput);
    _moveDir.addScaledVector(_right, strafeInput);

    const inputMag = _moveDir.length();
    if (inputMag > 1.0) {
      _moveDir.divideScalar(inputMag);
    }

    const targetVx = _moveDir.x * maxSpeed;
    const targetVz = _moveDir.z * maxSpeed;
    const accel = inputMag > 0.01 ? WORLD_CONFIG.moveAccel : WORLD_CONFIG.moveDecel;
    const blend = 1.0 - Math.exp(-accel * safeDt);

    this.velocity.x += (targetVx - this.velocity.x) * blend;
    this.velocity.y += (targetVz - this.velocity.y) * blend;

    this.position.x += this.velocity.x * safeDt;
    this.position.z += this.velocity.y * safeDt;

    // Prevent stepping through wooden bridge side guardrails while crossing over water
    const bridgeInfo = getBridgeDeckInfo(this.position.x, this.position.z);
    if (bridgeInfo && bridgeInfo.onSpan && Math.abs(bridgeInfo.lateral) > bridgeInfo.maxHalfWidth) {
      const push = bridgeInfo.lateral - Math.sign(bridgeInfo.lateral) * bridgeInfo.maxHalfWidth;
      this.position.x -= bridgeInfo.perpX * push;
      this.position.z -= bridgeInfo.perpZ * push;
      const latVel = this.velocity.x * bridgeInfo.perpX + this.velocity.y * bridgeInfo.perpZ;
      this.velocity.x -= bridgeInfo.perpX * latVel;
      this.velocity.y -= bridgeInfo.perpZ * latVel;
    }

    // Lock cleanly to deterministic terrain + bridge deck elevation (fast follow for 44 m/s slopes)
    const groundY = getWalkHeight(this.position.x, this.position.z);
    const targetBaseY = groundY + WORLD_CONFIG.eyeHeight;
    const heightBlend = 1.0 - Math.exp(-26.0 * safeDt);
    this.baseEyeY += (targetBaseY - this.baseEyeY) * heightBlend;
    if (this.baseEyeY < groundY + WORLD_CONFIG.eyeHeight * 0.72) {
      this.baseEyeY = groundY + WORLD_CONFIG.eyeHeight * 0.72;
    }

    // Subtle walk bob scaled cleanly by horizontal speed (capped at high speed)
    const speed = Math.hypot(this.velocity.x, this.velocity.y);
    let targetBob = 0;
    if (!this.reducedMotion && speed > 0.25) {
      const speedNorm = Math.min(1.6, speed / WORLD_CONFIG.walkSpeed);
      this.bobPhase += safeDt * WORLD_CONFIG.bobFrequency * (0.65 + 0.30 * speedNorm);
      targetBob =
        Math.sin(this.bobPhase) * WORLD_CONFIG.bobAmplitude * Math.min(1.05, speedNorm * 0.76);
    }
    this.bobOffset += (targetBob - this.bobOffset) * (1.0 - Math.exp(-12.0 * safeDt));

    // Dynamic FOV widening during high-speed Sprint exploration
    if (!this.reducedMotion) {
      const sprintBoost = THREE.MathUtils.clamp(
        (speed - WORLD_CONFIG.briskSpeed) /
          Math.max(1, WORLD_CONFIG.sprintSpeed - WORLD_CONFIG.briskSpeed),
        0,
        1,
      );
      const targetFov = WORLD_CONFIG.cameraFov + sprintBoost * 9.0;
      const nextFov = THREE.MathUtils.lerp(
        this.camera.fov,
        targetFov,
        1.0 - Math.exp(-7.5 * safeDt),
      );
      if (Math.abs(nextFov - this.camera.fov) > 0.015) {
        this.camera.fov = nextFov;
        this.camera.updateProjectionMatrix();
      }
    }

    this.position.y = this.baseEyeY + this.bobOffset;
    this.camera.position.copy(this.position);
    this.camera.rotation.set(this.pitch, this.yaw, 0, 'YXZ');

    return {
      x: this.position.x,
      y: this.position.y,
      z: this.position.z,
      groundY,
      speed,
      paceTier,
      isLocked: this.isLocked,
    };
  }

  dispose() {
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    window.removeEventListener('blur', this._onBlur);
    window.removeEventListener('pointerup', this._onPointerUp);
    window.removeEventListener('pointermove', this._onPointerMove);
    window.removeEventListener('touchstart', this._onFirstTouch);
    this.domElement.removeEventListener('pointerdown', this._onPointerDown);
    this.domElement.removeEventListener('contextmenu', this._onContextMenu);
    document.removeEventListener('pointerlockchange', this._onPointerLockChange);

    if (this.stickZone) {
      this.stickZone.removeEventListener('touchstart', this._onStickTouchStart);
      this.stickZone.removeEventListener('touchmove', this._onStickTouchMove);
      this.stickZone.removeEventListener('touchend', this._onStickTouchEnd);
      this.stickZone.removeEventListener('touchcancel', this._onStickTouchEnd);
    }
    if (this.lookZone) {
      this.lookZone.removeEventListener('touchstart', this._onLookTouchStart);
      this.lookZone.removeEventListener('touchmove', this._onLookTouchMove);
      this.lookZone.removeEventListener('touchend', this._onLookTouchEnd);
      this.lookZone.removeEventListener('touchcancel', this._onLookTouchEnd);
    }
    if (this.throwTouchBtn) {
      this.throwTouchBtn.removeEventListener('touchstart', this._onThrowTouchStart);
    }
  }
}
