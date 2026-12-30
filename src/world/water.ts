import * as THREE from 'three';
import { SEA_LEVEL } from '../core/types.ts';
import type { SkyLightingState } from './sky.ts';

const WATER_VERT = /* glsl */ `
  uniform float uTime;
  uniform float uWaveScale;
  varying vec3 vWorldPos;
  varying float vWaveHeight;

  void main() {
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    float w1 = sin(worldPos.x * 0.032 + uTime * 1.15) * cos(worldPos.z * 0.025 + uTime * 0.85);
    float w2 = sin(worldPos.x * 0.075 - worldPos.z * 0.055 + uTime * 1.9);
    float w = (w1 * 0.65 + w2 * 0.35) * uWaveScale;
    worldPos.y += w;
    vWorldPos = worldPos.xyz;
    vWaveHeight = w;
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

// GLSL ES 1.0 compatible for universal Safari / Mac / Windows GPU compatibility
const WATER_FRAG = /* glsl */ `
  precision highp float;

  uniform float uTime;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uHorizonColor;
  uniform vec3 uZenithColor;
  uniform vec3 uFogColor;
  uniform float uFogDensity;
  uniform vec3 uDeepColor;
  uniform vec3 uShallowColor;
  uniform float uWaveScale;

  varying vec3 vWorldPos;
  varying float vWaveHeight;

  // Irrational rotated multi-directional wave height to prevent striped moire banding
  float waveField(vec2 p, float t) {
    float a = dot(p, vec2(0.083, 0.049));
    float b = dot(p, vec2(-0.067, 0.094));
    float c = dot(p, vec2(0.141, -0.118));
    float d = dot(p, vec2(-0.223, -0.171));
    return sin(a + t * 1.35) * 0.34
         + cos(b - t * 1.12) * 0.28
         + sin(c + t * 1.88) * 0.22
         + cos(d - t * 2.41) * 0.16;
  }

  vec3 waterNormal(vec2 p, float t) {
    float eps = 0.45;
    float h0 = waveField(p, t);
    float hx = waveField(p + vec2(eps, 0.0), t);
    float hz = waveField(p + vec2(0.0, eps), t);
    float strength = 0.36 + uWaveScale * 0.28;
    return normalize(vec3((h0 - hx) * strength / eps, 1.0, (h0 - hz) * strength / eps));
  }

  void main() {
    vec3 viewVec = cameraPosition - vWorldPos;
    float dist = length(viewVec);
    vec3 V = viewVec / max(dist, 0.001);

    // Attenuate micro-ripples in distance to avoid moire aliasing on Retina screens
    float detailFade = 1.0 - smoothstep(250.0, 1900.0, dist);
    vec3 N = mix(vec3(0.0, 1.0, 0.0), waterNormal(vWorldPos.xz, uTime), 0.32 + 0.68 * detailFade);

    // Schlick Fresnel reflection
    float cosTheta = max(dot(N, V), 0.0);
    float fresnel = 0.04 + 0.96 * pow(1.0 - cosTheta, 4.2);

    // Fake sky reflection vector
    vec3 R = reflect(-V, N);
    float skyUp = clamp(R.y, 0.0, 1.0);
    vec3 reflColor = mix(uHorizonColor, uZenithColor, pow(skyUp, 0.65));

    // Sun specular glitter path
    vec3 L = normalize(uSunDir);
    vec3 H = normalize(L + V);
    float sunUp = smoothstep(-0.08, 0.15, L.y);
    float specBroad = pow(max(dot(N, H), 0.0), 42.0) * 0.45 * sunUp;
    float specSharp = pow(max(dot(N, H), 0.0), 260.0) * 1.9 * sunUp;

    // Subtle crest foam
    float crest = smoothstep(0.62, 1.25, vWaveHeight / max(uWaveScale, 0.25)) * detailFade;
    vec3 baseWater = mix(uDeepColor, uShallowColor, pow(1.0 - cosTheta, 2.0) * 0.55 + crest * 0.35);

    vec3 col = mix(baseWater, reflColor, clamp(fresnel * 0.85, 0.0, 0.88));
    col += uSunColor * (specBroad + specSharp);
    col = mix(col, vec3(0.86, 0.93, 0.96), crest * 0.28);

    // Exponential-squared distance fog matching scene FogExp2
    float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * dist * dist);
    col = mix(col, uFogColor, clamp(fogFactor, 0.0, 1.0));

    gl_FragColor = vec4(col, 0.94);
  }
`;

export class WaterSystem {
  public readonly mesh: THREE.Mesh;
  private readonly material: THREE.ShaderMaterial;
  private currentSegments = 0;

  constructor(segments = 80) {
    this.material = new THREE.ShaderMaterial({
      vertexShader: WATER_VERT,
      fragmentShader: WATER_FRAG,
      transparent: true,
      depthWrite: true,
      fog: false,
      uniforms: {
        uTime: { value: 0 },
        uWaveScale: { value: 0.65 },
        uSunDir: { value: new THREE.Vector3(0.35, 0.22, -0.91).normalize() },
        uSunColor: { value: new THREE.Color(0xffcfa0) },
        uHorizonColor: { value: new THREE.Color(0xf4b686) },
        uZenithColor: { value: new THREE.Color(0x285a98) },
        uFogColor: { value: new THREE.Color(0xe6b692) },
        uFogDensity: { value: 0.00052 },
        uDeepColor: { value: new THREE.Color(0x0b3a5c) },
        uShallowColor: { value: new THREE.Color(0x1692a8) },
      },
    });

    const geo = new THREE.PlaneGeometry(6800, 6800, segments, segments);
    geo.rotateX(-Math.PI / 2);
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.position.y = SEA_LEVEL;
    this.mesh.renderOrder = 1;
    this.currentSegments = segments;
  }

  public setSegments(segments: number): void {
    if (segments === this.currentSegments) return;
    this.mesh.geometry.dispose();
    const geo = new THREE.PlaneGeometry(6800, 6800, segments, segments);
    geo.rotateX(-Math.PI / 2);
    this.mesh.geometry = geo;
    this.currentSegments = segments;
  }

  public update(
    time: number,
    cameraPos: THREE.Vector3,
    lighting: SkyLightingState,
    fogDensity: number,
    stormFactor: number
  ): void {
    // Snap plane to coarse grid so vertex waves remain anchored in world space
    const snap = 100;
    this.mesh.position.x = Math.round(cameraPos.x / snap) * snap;
    this.mesh.position.z = Math.round(cameraPos.z / snap) * snap;

    const u = this.material.uniforms;
    u.uTime.value = time;
    u.uWaveScale.value = 0.55 + stormFactor * 1.15;
    u.uSunDir.value.copy(lighting.sunDirection);
    u.uSunColor.value.copy(lighting.sunColor);
    u.uHorizonColor.value.copy(lighting.horizonColor);
    u.uZenithColor.value.copy(lighting.zenithColor);
    u.uFogColor.value.copy(lighting.fogColor);
    u.uFogDensity.value = fogDensity;
  }
}
