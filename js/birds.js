import * as THREE from 'three';
import { WORLD_CONFIG } from './config.js';
import { getHeight } from './terrain.js';

const _dummy = new THREE.Object3D();

/**
 * Builds a minimal, low-poly soaring bird silhouette (~12 triangles)
 * whose wingtips flex smoothly in the vertex shader via lateral X distance.
 */
function createBirdGeometry() {
  // Wingtip vertices have |x| > 0.25 so vertex shader flaps smoothly without CPU skinning
  const positions = new Float32Array([
    // Body / fuselage wedge
    0.0, 0.04, 0.42,
    -0.11, 0.0, -0.18,
    0.11, 0.0, -0.18,

    0.0, 0.04, 0.42,
    0.11, 0.0, -0.18,
    0.0, -0.05, -0.10,

    0.0, 0.04, 0.42,
    0.0, -0.05, -0.10,
    -0.11, 0.0, -0.18,

    // Tail fan
    -0.10, 0.0, -0.18,
    -0.20, 0.02, -0.46,
    0.0, 0.01, -0.42,

    -0.10, 0.0, -0.18,
    0.0, 0.01, -0.42,
    0.10, 0.0, -0.18,

    0.10, 0.0, -0.18,
    0.0, 0.01, -0.42,
    0.20, 0.02, -0.46,

    // Left inner wing
    -0.08, 0.02, 0.16,
    -0.62, 0.08, 0.06,
    -0.10, 0.0, -0.16,

    -0.62, 0.08, 0.06,
    -0.54, 0.06, -0.18,
    -0.10, 0.0, -0.16,

    // Left outer wingtip
    -0.62, 0.08, 0.06,
    -1.15, 0.14, -0.14,
    -0.54, 0.06, -0.18,

    // Right inner wing
    0.08, 0.02, 0.16,
    0.10, 0.0, -0.16,
    0.62, 0.08, 0.06,

    0.62, 0.08, 0.06,
    0.10, 0.0, -0.16,
    0.54, 0.06, -0.18,

    // Right outer wingtip
    0.62, 0.08, 0.06,
    0.54, 0.06, -0.18,
    1.15, 0.14, -0.14,
  ]);

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.computeVertexNormals();
  return geom;
}

export class SkyBirds {
  constructor(scene) {
    this.scene = scene;
    this.count = WORLD_CONFIG.birds.count;
    this.elapsed = 0;

    const geometry = createBirdGeometry();
    const phases = new Float32Array(this.count);
    this.flights = [];

    for (let i = 0; i < this.count; i++) {
      phases[i] = Math.random() * Math.PI * 2;
      const radius = 135 + Math.random() * 290;
      const angle = (i / this.count) * Math.PI * 2 + Math.random() * 0.5;
      const speed = (0.045 + Math.random() * 0.04) * (i % 2 === 0 ? 1 : -1);
      const baseAlt =
        WORLD_CONFIG.birds.minAltitude +
        Math.random() * (WORLD_CONFIG.birds.maxAltitude - WORLD_CONFIG.birds.minAltitude);
      const scale = 1.15 + Math.random() * 0.65;
      const centerX = (Math.random() - 0.5) * 180;
      const centerZ = (Math.random() - 0.5) * 180;

      this.flights.push({
        radius,
        angle,
        speed,
        baseAlt,
        bobAmp: 2.5 + Math.random() * 4.0,
        bobFreq: 0.35 + Math.random() * 0.3,
        scale,
        centerX,
        centerZ,
      });
    }

    geometry.setAttribute('aWingPhase', new THREE.InstancedBufferAttribute(phases, 1));

    const material = new THREE.MeshStandardMaterial({
      color: 0x3b3129,
      roughness: 0.85,
      metalness: 0.0,
      side: THREE.DoubleSide,
    });

    material.customProgramCacheKey = () => 'golden_sky_birds_v1';
    material.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = { value: 0 };
      material.userData.shader = shader;

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          attribute float aWingPhase;
          uniform float uTime;`,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          float wingSpan = smoothstep(0.10, 1.15, abs(transformed.x));
          float flapCycle = sin(uTime * 3.6 + aWingPhase);
          // Occasional thermal glide periods mixed with gentle wingbeats
          float glideMask = smoothstep(-0.2, 0.4, sin(uTime * 0.45 + aWingPhase * 2.0));
          transformed.y += wingSpan * flapCycle * 0.34 * glideMask;`,
        );
    };

    this.mesh = new THREE.InstancedMesh(geometry, material, this.count);
    this.mesh.name = 'SkyBirds';
    this.mesh.frustumCulled = false;
    this.scene.add(this.mesh);

    this.update(0, 0, 0);
  }

  update(dt, playerX, playerZ, nightMix = 0) {
    const isVisible = nightMix < 0.75;
    this.mesh.visible = isVisible;
    if (!isVisible) return;

    const safeDt = Math.min(dt, 0.05);
    this.elapsed += safeDt;

    if (this.mesh.material.userData.shader) {
      this.mesh.material.userData.shader.uniforms.uTime.value = this.elapsed;
    }

    // Anchor thermal orbits loosely near player's general region in 400m bands
    const anchorX = Math.round(playerX / 400) * 400;
    const anchorZ = Math.round(playerZ / 400) * 400;
    const baseTerrainY = Math.max(0, getHeight(anchorX, anchorZ));

    for (let i = 0; i < this.count; i++) {
      const f = this.flights[i];
      const theta = f.angle + this.elapsed * f.speed;
      const x = anchorX + f.centerX + Math.cos(theta) * f.radius;
      const z = anchorZ + f.centerZ + Math.sin(theta) * f.radius;
      const y = baseTerrainY + f.baseAlt + Math.sin(this.elapsed * f.bobFreq + i) * f.bobAmp;

      // Tangent heading along circular orbit
      const dirSign = f.speed >= 0 ? 1 : -1;
      const heading = -theta + (dirSign > 0 ? 0 : Math.PI);

      _dummy.position.set(x, y, z);
      _dummy.rotation.set(0, heading, dirSign * -0.18, 'YXZ');
      _dummy.scale.setScalar(f.scale);
      _dummy.updateMatrix();
      this.mesh.setMatrixAt(i, _dummy.matrix);
    }

    this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose() {
    this.scene.remove(this.mesh);
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
