import * as THREE from 'three';

/**
 * Creates a vibrant golden-hour sky dome that smoothly transitions into a crisp
 * starry moonlit night dome with full moon crater shading, twinkling stars,
 * sparse silver-rimmed night clouds, and misty deep-forest darkness blending.
 */
export function createRealisticSkyDome(sunDir, fogColorHex, moonDir = new THREE.Vector3(0.46, 0.54, -0.70)) {
  const geometry = new THREE.SphereGeometry(4200, 32, 20);
  const fogColor = new THREE.Color(fogColorHex);

  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: sunDir.clone().normalize() },
      uMoonDir: { value: moonDir.clone().normalize() },
      uHorizonColor: { value: fogColor.clone() },
      uLowSkyColor: { value: new THREE.Color(0x95c5ea) },
      uMidSkyColor: { value: new THREE.Color(0x4192e0) },
      uZenithColor: { value: new THREE.Color(0x165ec2) },
      uSunColor: { value: new THREE.Color(0xfff4cf) },
      uSunHazeColor: { value: new THREE.Color(0xffcf88) },
      uCloudTopColor: { value: new THREE.Color(0xffffff) },
      uCloudRimColor: { value: new THREE.Color(0xfff1d8) },
      uCloudShadowColor: { value: new THREE.Color(0x8893a3) },
      uNightMix: { value: 0.0 },
      uForestDarkness: { value: 0.0 },
    },
    vertexShader: `
      varying vec3 vWorldDir;
      void main() {
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec3 vWorldDir;
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uMoonDir;
      uniform vec3 uHorizonColor;
      uniform vec3 uLowSkyColor;
      uniform vec3 uMidSkyColor;
      uniform vec3 uZenithColor;
      uniform vec3 uSunColor;
      uniform vec3 uSunHazeColor;
      uniform vec3 uCloudTopColor;
      uniform vec3 uCloudRimColor;
      uniform vec3 uCloudShadowColor;
      uniform float uNightMix;
      uniform float uForestDarkness;

      float hash21(vec2 p) {
        p = fract(p * vec2(234.34, 435.345));
        p += dot(p, p + 34.23);
        return fract(p.x * p.y);
      }

      vec2 hash22(vec2 p) {
        vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.xx + p3.yz) * p3.zy);
      }

      float noise2(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        float a = hash21(i);
        float b = hash21(i + vec2(1.0, 0.0));
        float c = hash21(i + vec2(0.0, 1.0));
        float d = hash21(i + vec2(1.0, 1.0));
        return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
      }

      float fbm5(vec2 p) {
        float sum = 0.0;
        float amp = 0.50;
        mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
        for (int i = 0; i < 5; i++) {
          sum += amp * noise2(p);
          p = rot * p * 2.06 + vec2(13.7, 29.1);
          amp *= 0.49;
        }
        return sum;
      }

      float fbm3(vec2 p) {
        float sum = 0.0;
        float amp = 0.52;
        mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
        for (int i = 0; i < 3; i++) {
          sum += amp * noise2(p);
          p = rot * p * 2.08 + vec2(17.4, 9.2);
          amp *= 0.48;
        }
        return sum;
      }

      float worleyPuff(vec2 p) {
        vec2 n = floor(p);
        vec2 f = fract(p);
        float minDist = 1.65;
        for (int j = -1; j <= 1; j++) {
          for (int i = -1; i <= 1; i++) {
            vec2 g = vec2(float(i), float(j));
            vec2 o = hash22(n + g);
            vec2 r = g + o - f;
            minDist = min(minDist, dot(r, r));
          }
        }
        return 1.0 - clamp(sqrt(minDist), 0.0, 1.0);
      }

      float sampleCumulus(vec2 uv, float time, out float puffTop) {
        vec2 wind = vec2(time * 0.011, time * 0.004);
        vec2 p = uv + wind;

        float coverage = fbm3(p * 0.46 + vec2(2.3, 5.1));
        float fineFbm = fbm5(p * 1.95 - wind * 0.35);
        float cellPuff = worleyPuff(p * 2.15) * 0.62 + worleyPuff(p * 4.35 + 1.7) * 0.38;

        float base = coverage * 0.56 + fineFbm * 0.34 + cellPuff * 0.22;
        puffTop = clamp((cellPuff * 0.6 + fineFbm * 0.4 - 0.34) * 2.4, 0.0, 1.0);

        float core = smoothstep(0.55, 0.68, base);
        float feather = smoothstep(0.49, 0.62, base) * 0.32;
        return clamp(max(core, feather), 0.0, 1.0);
      }

      vec3 sampleStars(vec2 sphereUV, float scale, float threshold, float time) {
        vec2 gv = sphereUV * scale;
        vec2 id = floor(gv);
        vec2 f = fract(gv) - 0.5;
        vec2 rnd = hash22(id);
        float exists = step(threshold, rnd.x);
        if (exists < 0.5) return vec3(0.0);

        vec2 offset = (rnd - 0.5) * 0.64;
        float dist = length(f - offset);
        float size = mix(0.032, 0.095, fract(rnd.y * 13.7));
        float core = smoothstep(size, 0.0, dist);
        float twinkle = 0.64 + 0.36 * sin(time * (1.8 + rnd.y * 3.4) + rnd.x * 62.83);

        // Realistic stellar temperature mix (cool blue-white, silver, warm amber)
        vec3 warmStar = vec3(1.0, 0.90, 0.72);
        vec3 coolStar = vec3(0.76, 0.87, 1.0);
        vec3 starTint = mix(coolStar, warmStar, fract(rnd.x * 31.1));
        return starTint * core * twinkle * exists;
      }

      void main() {
        vec3 dir = normalize(vWorldDir);
        float h = clamp(dir.y, 0.0, 1.0);
        float sunDot = max(dot(dir, uSunDir), 0.0);
        float moonDot = max(dot(dir, uMoonDir), 0.0);
        float night = clamp(uNightMix, 0.0, 1.0);

        // 1. Daytime Clear Blue Sky vs Midnight Starry Dome
        vec3 daySky = mix(uHorizonColor, uLowSkyColor, smoothstep(0.0, 0.11, h));
        daySky = mix(daySky, uMidSkyColor, smoothstep(0.08, 0.34, h));
        daySky = mix(daySky, uZenithColor, smoothstep(0.28, 0.88, h));

        float sunGlowBand = pow(sunDot, 5.5) * (1.0 - smoothstep(0.05, 0.52, h));
        daySky = mix(daySky, uSunHazeColor, clamp(sunGlowBand * 0.48, 0.0, 0.55));

        vec3 nightLow = vec3(0.06, 0.11, 0.21);
        vec3 nightMid = vec3(0.035, 0.068, 0.145);
        vec3 nightZenith = vec3(0.012, 0.025, 0.065);
        vec3 nightSky = mix(uHorizonColor, nightLow, smoothstep(0.0, 0.14, h));
        nightSky = mix(nightSky, nightMid, smoothstep(0.10, 0.40, h));
        nightSky = mix(nightSky, nightZenith, smoothstep(0.32, 0.90, h));

        // Subtle atmospheric moonlight wash around the moon
        float moonGlowBand = pow(moonDot, 7.0) * (0.28 + 0.32 * smoothstep(0.0, 0.45, h));
        nightSky += vec3(0.16, 0.24, 0.40) * moonGlowBand;

        vec3 sky = mix(daySky, nightSky, night);

        // 2. Clouds (lush daytime cumulus -> sparser silver-rimmed night clouds)
        float cloudAlpha = 0.0;
        vec3 cloudColor = vec3(1.0);
        float sunOcclusion = 0.0;

        if (dir.y > 0.01) {
          float projScale = 1.0 / (dir.y + 0.12);
          vec2 skyUV = dir.xz * projScale * 1.65;

          vec2 cirrusUV = skyUV * vec2(0.32, 0.88) + vec2(uTime * 0.004, -uTime * 0.0015);
          float cirrus = smoothstep(0.58, 0.78, fbm3(cirrusUV * 1.1)) * 0.26 * (1.0 - night * 0.75);
          sky = mix(sky, vec3(0.95, 0.97, 1.0), cirrus * smoothstep(0.05, 0.28, h));

          float puffTop = 0.0;
          float density = sampleCumulus(skyUV, uTime, puffTop);
          // Thin clouds slightly at night so crisp constellations stand out
          density *= mix(1.0, 0.62, night);
          sunOcclusion = density;

          if (density > 0.01) {
            vec2 lightXZ = normalize(mix(uSunDir.xz, uMoonDir.xz, night) + vec2(0.0001)) * 0.11;
            vec2 wind = vec2(uTime * 0.011, uTime * 0.004);
            float shadowCov = fbm3((skyUV + lightXZ + wind) * 0.46 + vec2(2.3, 5.1));
            float shadowDet = fbm3((skyUV + lightXZ + wind) * 1.95);
            float shadowMass = smoothstep(0.52, 0.67, shadowCov * 0.62 + shadowDet * 0.38);

            float litAmt = clamp(1.0 - (shadowMass - density * 0.25) * 1.35, 0.0, 1.0);
            float lightMix = smoothstep(0.06, 0.85, litAmt * 0.62 + puffTop * 0.38);

            float silverRim = pow(sunDot, 4.0) * (1.0 - density * 0.55);
            vec3 litWhite = mix(uCloudTopColor, uCloudRimColor, clamp(silverRim * 0.75, 0.0, 0.8));
            vec3 softGreyUnderside = mix(uCloudShadowColor, uLowSkyColor * 0.92, 0.18);
            vec3 dayCloud = mix(softGreyUnderside, litWhite, lightMix);
            dayCloud += uSunColor * (pow(sunDot, 10.0) * (1.0 - density * 0.6) * 0.32);

            float moonSilverRim = pow(moonDot, 5.0) * (1.0 - density * 0.52);
            vec3 nightCloudDark = vec3(0.045, 0.068, 0.12);
            vec3 nightCloudEdge = vec3(0.22, 0.30, 0.45);
            vec3 nightCloud = mix(nightCloudDark, nightCloudEdge, lightMix * 0.58 + moonSilverRim * 0.65);

            cloudColor = mix(dayCloud, nightCloud, night);

            float horizonFade = smoothstep(0.015, 0.14, dir.y);
            cloudAlpha = clamp(density * 0.96, 0.0, 0.97) * horizonFade * mix(1.0, 0.78, night);
          }
        }

        // 3. Stars & Full Moon in Night Mode
        vec3 starLight = vec3(0.0);
        vec3 moonGlow = vec3(0.0);
        if (night > 0.01 && dir.y > 0.005) {
          vec3 ad = abs(dir);
          vec2 sphereUV = (ad.y > ad.x && ad.y > ad.z)
            ? dir.xz / ad.y
            : (ad.x > ad.z ? dir.zy / ad.x : dir.xy / ad.z);

          float horizonClear = smoothstep(0.015, 0.20, dir.y);
          float starMask = night * horizonClear * (1.0 - cloudAlpha * 0.92) * (1.0 - smoothstep(0.996, 0.999, moonDot));

          starLight += sampleStars(sphereUV, 88.0, 0.965, uTime) * 1.45;
          starLight += sampleStars(sphereUV + vec2(3.1, 7.4), 165.0, 0.942, uTime * 0.85) * 0.85;
          starLight *= starMask;

          // Bright Full Moon disc with subtle crater relief + silver halo
          float moonClearness = exp(-cloudAlpha * 2.2);
          float moonDisc = smoothstep(0.99855, 0.9991, moonDot);
          float moonHalo = pow(moonDot, 22.0) * 0.22 + pow(moonDot, 160.0) * 0.52;

          vec3 moonRight = normalize(cross(vec3(0.0, 1.0, 0.0), uMoonDir));
          vec3 moonUp = cross(uMoonDir, moonRight);
          vec2 moonLocalUV = vec2(dot(dir, moonRight), dot(dir, moonUp)) * 22.0;
          float maria = fbm3(moonLocalUV * 1.45 + vec2(1.2, 3.4));
          vec3 moonSurface = mix(vec3(0.76, 0.82, 0.92), vec3(0.98, 0.99, 1.0), smoothstep(0.32, 0.68, maria));

          moonGlow = (moonSurface * moonDisc * 2.15 + vec3(0.76, 0.86, 1.0) * moonHalo) * moonClearness * night;
        }

        // 4. Sun Disc & Halo during Day
        float sunClearness = exp(-sunOcclusion * 2.5);
        float corona = pow(sunDot, 32.0) * (0.35 + 0.55 * sunClearness);
        float sunDisc = smoothstep(0.9993, 0.99984, sunDot) * 2.8 * sunClearness;
        vec3 sunGlow = uSunColor * (corona + sunDisc) * (1.0 - night);

        vec3 color = sky + starLight + sunGlow * (1.0 - cloudAlpha * 0.78);
        color = mix(color, cloudColor, cloudAlpha);
        color += moonGlow;

        // Seamless horizon lock into current scene.fog (day sunset, midnight slate, or forest gloom)
        float horizonLock = smoothstep(-0.03, 0.038, dir.y);
        color = mix(uHorizonColor, color, horizonLock);

        // Inside Deep Ancient Forest, canopy blocks sky & stars alike
        color = mix(color, uHorizonColor * 0.72, clamp(uForestDarkness * 0.94, 0.0, 0.94));

        gl_FragColor = vec4(color, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'GoldenHourSkyDome';
  mesh.frustumCulled = false;
  return mesh;
}
