import * as THREE from 'three';
import type { WeatherConfig } from '../core/settings.ts';

export interface SkyLightingState {
  sunDirection: THREE.Vector3;
  sunColor: THREE.Color;
  zenithColor: THREE.Color;
  horizonColor: THREE.Color;
  groundBounceColor: THREE.Color;
  fogColor: THREE.Color;
  sunIntensity: number;
  hemiIntensity: number;
  starIntensity: number;
  sunElevation: number;
}

const SKY_VERT = /* glsl */ `
  varying vec3 vWorldDir;
  void main() {
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWorldDir = normalize(position);
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const SKY_FRAG = /* glsl */ `
  precision highp float;
  varying vec3 vWorldDir;

  uniform vec3 uSunDir;
  uniform vec3 uZenithColor;
  uniform vec3 uHorizonColor;
  uniform vec3 uSunColor;
  uniform vec3 uNightGlow;
  uniform float uStarIntensity;
  uniform float uTime;
  uniform float uCloudDarkness;

  float hash31(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.yzx + 33.33);
    return fract((p.x + p.y) * p.z);
  }

  void main() {
    vec3 dir = normalize(vWorldDir);
    float h = max(dir.y, 0.0);

    // Rayleigh-like zenith to horizon gradient
    float horizonMix = pow(1.0 - h, 2.8);
    vec3 col = mix(uZenithColor, uHorizonColor, horizonMix);

    // Slight darkening below horizon for seamless ocean reflection
    if (dir.y < 0.0) {
      col = mix(uHorizonColor, uZenithColor * 0.45, clamp(-dir.y * 4.5, 0.0, 1.0));
    }

    // Mie scattering glow around sun
    float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);
    float mieWide = pow(sunDot, 5.0) * 0.32 * (1.0 - uCloudDarkness * 0.55);
    float mieTight = pow(sunDot, 64.0) * 0.72 * (1.0 - uCloudDarkness * 0.72);
    col += uSunColor * (mieWide + mieTight);

    // Crisp sun disc above horizon
    float sunVisible = smoothstep(-0.08, 0.04, uSunDir.y) * (1.0 - uCloudDarkness * 0.85);
    float sunDisc = smoothstep(0.9991, 0.99965, sunDot) * 4.2 * sunVisible;
    col += mix(uSunColor, vec3(1.0, 0.98, 0.94), 0.65) * sunDisc;

    // Horizon warm belt near sunset/sunrise
    float sunsetBand = exp(-abs(dir.y) * 9.0) * pow(sunDot, 2.2) * (1.0 - smoothstep(0.2, 0.65, abs(uSunDir.y)));
    col += uSunColor * sunsetBand * 0.45 * (1.0 - uCloudDarkness * 0.6);

    // Subtle Aurora Borealis curtains at twilight/night (prominent emerald + violet ribbons)
    if (uStarIntensity > 0.05 && dir.y > 0.02) {
      float az = atan(dir.x, -dir.z);
      float band1 = sin(az * 3.8 + uTime * 0.16 + sin(az * 7.0 - uTime * 0.09) * 0.85);
      float band2 = sin(az * 6.2 - uTime * 0.13 + dir.y * 5.0);
      float curtain = smoothstep(0.02, 0.24, dir.y) * (1.0 - smoothstep(0.32, 0.72, dir.y));
      float ribbon = (smoothstep(0.18, 0.96, band1) * 0.75 + smoothstep(0.38, 0.98, band2) * 0.55) * curtain;
      float streak = 0.65 + 0.35 * sin(az * 24.0 + uTime * 0.45);
      vec3 auroraCol = mix(vec3(0.08, 0.96, 0.68), vec3(0.46, 0.32, 1.0), smoothstep(0.1, 0.55, dir.y));
      col += auroraCol * ribbon * streak * uStarIntensity * 0.78;
    }

    // Crisp circular twinkling starfield on clear upper hemisphere at dusk/night
    if (uStarIntensity > 0.02 && dir.y > 0.02) {
      vec3 scaled = dir * 160.0;
      vec3 starGrid = floor(scaled);
      vec3 starFrac = fract(scaled) - 0.5;
      float rnd = hash31(starGrid);
      if (rnd > 0.989) {
        float distFromCenter = length(starFrac);
        float starDot = smoothstep(0.38, 0.05, distFromCenter);
        float twinkle = 0.7 + 0.3 * sin(uTime * (2.2 + rnd * 5.0) + rnd * 90.0);
        float bright = (rnd - 0.989) / 0.011;
        float horizonFade = smoothstep(0.02, 0.26, dir.y);
        col += mix(vec3(0.84, 0.92, 1.0), vec3(1.0, 0.93, 0.78), fract(rnd * 17.3))
          * starDot * (0.45 + bright * 0.9) * twinkle * uStarIntensity * horizonFade * 1.45;
      }
      col += uNightGlow * (1.0 - h) * uStarIntensity * 0.22;
    }

    gl_FragColor = vec4(col, 1.0);
  }
`;

export class SkySystem {
  public readonly dome: THREE.Mesh;
  public readonly cloudGroup: THREE.Group;
  public readonly material: THREE.ShaderMaterial;
  public readonly lighting: SkyLightingState;

  private readonly cloudMaterial: THREE.MeshStandardMaterial;
  private readonly clouds: {
    group: THREE.Group;
    x: number;
    y: number;
    z: number;
    speed: number;
    radius: number;
  }[] = [];
  private cloudArea = 3400;
  private maxClouds = 88;
  private tmpColorA = new THREE.Color();
  private tmpColorB = new THREE.Color();

  constructor() {
    this.lighting = {
      sunDirection: new THREE.Vector3(0.35, 0.22, -0.91).normalize(),
      sunColor: new THREE.Color(0xffcfa0),
      zenithColor: new THREE.Color(0x285a98),
      horizonColor: new THREE.Color(0xf4b686),
      groundBounceColor: new THREE.Color(0x4b5f70),
      fogColor: new THREE.Color(0xe6b692),
      sunIntensity: 2.3,
      hemiIntensity: 0.9,
      starIntensity: 0.1,
      sunElevation: 0.22,
    };

    const geo = new THREE.SphereGeometry(4200, 32, 20);
    this.material = new THREE.ShaderMaterial({
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        uSunDir: { value: this.lighting.sunDirection.clone() },
        uZenithColor: { value: this.lighting.zenithColor.clone() },
        uHorizonColor: { value: this.lighting.horizonColor.clone() },
        uSunColor: { value: this.lighting.sunColor.clone() },
        uNightGlow: { value: new THREE.Color(0x1b3058) },
        uStarIntensity: { value: 0.1 },
        uTime: { value: 0 },
        uCloudDarkness: { value: 0.08 },
      },
    });
    this.dome = new THREE.Mesh(geo, this.material);
    this.dome.frustumCulled = false;
    this.dome.renderOrder = -10;

    this.cloudGroup = new THREE.Group();
    this.cloudMaterial = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: new THREE.Color(0xcadcf0),
      emissiveIntensity: 0.42,
      roughness: 0.95,
      metalness: 0.0,
      transparent: true,
      opacity: 0.82,
      depthWrite: false,
    });
    this.buildClouds(this.maxClouds);
  }

  private buildClouds(count: number): void {
    // Smooth sculpted cumulus puff geometry (eliminates harsh flat-poly dark walls)
    const puffGeo = new THREE.SphereGeometry(1, 14, 10);

    // Deterministic LCG
    let seed = 4219;
    const rand = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    for (let i = 0; i < count; i++) {
      const g = new THREE.Group();
      const puffs = 4 + Math.floor(rand() * 4);
      const baseScale = 22 + rand() * 30;
      for (let p = 0; p < puffs; p++) {
        const m = new THREE.Mesh(puffGeo, this.cloudMaterial);
        const angle = (p / puffs) * Math.PI * 2 + rand() * 0.8;
        const spread = p === 0 ? 0 : baseScale * (0.48 + rand() * 0.62);
        m.position.set(
          Math.cos(angle) * spread,
          (p === 0 ? baseScale * 0.18 : -baseScale * 0.05) + (rand() - 0.5) * baseScale * 0.2,
          Math.sin(angle) * spread * 0.82
        );
        const sx = baseScale * (p === 0 ? 1.15 : 0.68 + rand() * 0.42);
        const sy = baseScale * (p === 0 ? 0.42 : 0.28 + rand() * 0.18);
        const sz = baseScale * (0.7 + rand() * 0.4);
        m.scale.set(sx, sy, sz);
        g.add(m);
      }

      const x = (rand() - 0.5) * this.cloudArea;
      const z = (rand() - 0.5) * this.cloudArea;
      // Keep cloud deck scenic & lofty so low/mid flight vistas remain wide open
      const y = 295 + rand() * 205;
      g.position.set(x, y, z);
      this.cloudGroup.add(g);
      this.clouds.push({
        group: g,
        x,
        y,
        z,
        speed: 4 + rand() * 6,
        radius: baseScale * 1.45,
      });
    }
  }

  public applyQuality(cloudCount: number, visible: boolean): void {
    this.cloudGroup.visible = visible;
    for (let i = 0; i < this.clouds.length; i++) {
      this.clouds[i].group.visible = visible && i < cloudCount;
    }
  }

  public update(
    time: number,
    dt: number,
    cameraPos: THREE.Vector3,
    timeOfDay: number,
    weather: WeatherConfig
  ): SkyLightingState {
    // Sun arc: 6:00 sunrise -> 12:00 zenith -> 18:00 sunset -> 0:00 midnight
    const dayPhase = ((timeOfDay - 6) / 24) * Math.PI * 2;
    const elevation = Math.sin(dayPhase);
    // Keep sun visually near the forward vista during golden hour (-Z hemisphere)
    const azimuth = -Math.PI * 0.5 + Math.cos(dayPhase) * 0.88 + 0.26;
    const horiz = Math.cos(Math.asin(Math.max(-0.98, Math.min(0.98, elevation))));
    this.lighting.sunDirection.set(
      Math.cos(azimuth) * horiz,
      elevation,
      Math.sin(azimuth) * horiz
    ).normalize();
    this.lighting.sunElevation = elevation;

    const sunUp = THREE.MathUtils.clamp((elevation + 0.08) / 0.45, 0, 1);
    const goldenBand = Math.exp(-Math.pow((elevation - 0.1) / 0.19, 2));
    const nightAmt = THREE.MathUtils.clamp((-elevation + 0.02) / 0.24, 0, 1);

    // Zenith color blend: night indigo -> dusk cobalt -> crisp alpine blue
    this.tmpColorA.setHex(0x0b1630);
    this.tmpColorB.setHex(0x1e60a8);
    this.lighting.zenithColor.copy(this.tmpColorA).lerp(this.tmpColorB, sunUp);
    this.lighting.zenithColor.lerp(this.tmpColorA.setHex(0x283e6e), goldenBand * 0.35);

    // Horizon color blend: deep violet -> warm amber/peach -> pale cyan
    this.tmpColorA.setHex(0x13203b);
    this.tmpColorB.setHex(0x9fc9ec);
    this.lighting.horizonColor.copy(this.tmpColorA).lerp(this.tmpColorB, sunUp);
    this.lighting.horizonColor.lerp(this.tmpColorA.setHex(0xf6a975), goldenBand * 0.72);

    // Sun color
    this.lighting.sunColor.setHex(0xfff6e5).lerp(this.tmpColorA.setHex(0xff8e47), goldenBand * 0.85);
    if (nightAmt > 0.5) {
      this.lighting.sunColor.lerp(this.tmpColorA.setHex(0x88b4ff), (nightAmt - 0.5) * 1.6);
    }

    // Storm desaturation / overcast mood
    const dark = weather.cloudDarkness;
    if (dark > 0.01) {
      this.lighting.zenithColor.lerp(this.tmpColorA.setHex(0x2c3642), dark * 0.78);
      this.lighting.horizonColor.lerp(this.tmpColorA.setHex(0x5b6a78), dark * 0.75);
      this.lighting.sunColor.lerp(this.tmpColorA.setHex(0xbcc9d6), dark * 0.6);
    }

    this.lighting.fogColor.copy(this.lighting.horizonColor);
    this.lighting.groundBounceColor
      .setHex(0x2e4254)
      .lerp(this.tmpColorA.setHex(0x5b6d5e), sunUp * 0.55)
      .lerp(this.tmpColorA.setHex(0x202c3d), dark * 0.5);

    // Intensities
    this.lighting.sunIntensity = (THREE.MathUtils.lerp(0.32, 2.55, sunUp) * (1 - dark * 0.52));
    this.lighting.hemiIntensity = THREE.MathUtils.lerp(0.45, 1.08, sunUp) * weather.ambientBoost;
    this.lighting.starIntensity = Math.max(weather.starVisibility * nightAmt, nightAmt * 0.95) * (1 - dark * 0.65);

    // Push uniforms
    this.material.uniforms.uSunDir.value.copy(this.lighting.sunDirection);
    this.material.uniforms.uZenithColor.value.copy(this.lighting.zenithColor);
    this.material.uniforms.uHorizonColor.value.copy(this.lighting.horizonColor);
    this.material.uniforms.uSunColor.value.copy(this.lighting.sunColor);
    this.material.uniforms.uStarIntensity.value = this.lighting.starIntensity;
    this.material.uniforms.uTime.value = time;
    this.material.uniforms.uCloudDarkness.value = dark;

    // Luminous sunlit clouds with warm horizon-bounced undersides (no dark charcoal mud)
    this.cloudMaterial.color
      .setHex(0xfffaf4)
      .lerp(this.lighting.horizonColor, 0.25 + nightAmt * 0.35)
      .lerp(this.tmpColorA.setHex(0x6e7d8f), dark * 0.48);
    this.cloudMaterial.emissive
      .copy(this.lighting.horizonColor)
      .lerp(this.tmpColorA.setHex(0xeaf4ff), sunUp * 0.42)
      .lerp(this.tmpColorA.setHex(0x2d4363), dark * 0.4 + nightAmt * 0.45);
    this.cloudMaterial.emissiveIntensity = THREE.MathUtils.lerp(0.28, 0.58, sunUp) * (1 - dark * 0.38);
    this.cloudMaterial.opacity = 0.5 + weather.cloudCoverage * 0.32;

    // Keep dome centered around camera
    this.dome.position.copy(cameraPos);

    // Drift & wrap clouds endlessly around aircraft
    const half = this.cloudArea * 0.5;
    const windDrift = 1 + weather.stormFactor * 1.8;
    for (let i = 0; i < this.clouds.length; i++) {
      const c = this.clouds[i];
      if (!c.group.visible) continue;
      c.x += c.speed * windDrift * dt;
      c.z += c.speed * 0.35 * windDrift * dt;

      if (c.x - cameraPos.x > half) c.x -= this.cloudArea;
      else if (c.x - cameraPos.x < -half) c.x += this.cloudArea;
      if (c.z - cameraPos.z > half) c.z -= this.cloudArea;
      else if (c.z - cameraPos.z < -half) c.z += this.cloudArea;

      c.group.position.set(c.x, c.y, c.z);
    }

    return this.lighting;
  }

  public isPointInCloud(x: number, y: number, z: number): boolean {
    if (!this.cloudGroup.visible || y < 260 || y > 540) return false;
    for (let i = 0; i < this.clouds.length; i++) {
      const c = this.clouds[i];
      if (!c.group.visible) continue;
      const dx = x - c.x;
      const dz = z - c.z;
      const dy = (y - c.y) * 2.2;
      if (dx * dx + dy * dy + dz * dz < c.radius * c.radius) {
        return true;
      }
    }
    return false;
  }
}
