import { SEA_LEVEL, TERRAIN_HEIGHT_SCALE } from './types.ts';

// Deterministic Mulberry32 PRNG
function mulberry32(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

// Fast 2D/3D gradient noise tables (deterministic seed)
const PERM = new Uint8Array(512);
const GRAD2_X = new Float32Array(256);
const GRAD2_Y = new Float32Array(256);

(function initNoise(seed = 20261230) {
  const rand = mulberry32(seed);
  const p = new Uint8Array(256);
  for (let i = 0; i < 256; i++) {
    p[i] = i;
    const angle = rand() * Math.PI * 2;
    GRAD2_X[i] = Math.cos(angle);
    GRAD2_Y[i] = Math.sin(angle);
  }
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = p[i];
    p[i] = p[j];
    p[j] = tmp;
  }
  for (let i = 0; i < 512; i++) {
    PERM[i] = p[i & 255];
  }
})();

function fade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function noise2(x: number, y: number): number {
  const xi = Math.floor(x) & 255;
  const yi = Math.floor(y) & 255;
  const xf = x - Math.floor(x);
  const yf = y - Math.floor(y);

  const u = fade(xf);
  const v = fade(yf);

  const aa = PERM[PERM[xi] + yi];
  const ab = PERM[PERM[xi] + yi + 1];
  const ba = PERM[PERM[xi + 1] + yi];
  const bb = PERM[PERM[xi + 1] + yi + 1];

  const x1 = lerp(
    GRAD2_X[aa] * xf + GRAD2_Y[aa] * yf,
    GRAD2_X[ba] * (xf - 1) + GRAD2_Y[ba] * yf,
    u
  );
  const x2 = lerp(
    GRAD2_X[ab] * xf + GRAD2_Y[ab] * (yf - 1),
    GRAD2_X[bb] * (xf - 1) + GRAD2_Y[bb] * (yf - 1),
    u
  );

  return lerp(x1, x2, v);
}

export function fbm2(x: number, y: number, octaves = 5): number {
  let value = 0;
  let amplitude = 0.5;
  let frequency = 1.0;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    value += amplitude * noise2(x * frequency, y * frequency);
    norm += amplitude;
    // Slight octave rotation removes axis-aligned artifacts
    const nx = x * 0.8 - y * 0.6;
    const ny = x * 0.6 + y * 0.8;
    x = nx;
    y = ny;
    frequency *= 2.04;
    amplitude *= 0.49;
  }
  return value / norm;
}

export function ridged2(x: number, y: number, octaves = 4): number {
  let value = 0;
  let amplitude = 0.5;
  let frequency = 1.0;
  let weight = 1.0;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    const n = 1.0 - Math.abs(noise2(x * frequency, y * frequency));
    const signal = n * n * weight;
    weight = Math.min(1, Math.max(0.2, signal * 1.8));
    value += signal * amplitude;
    norm += amplitude;
    const nx = x * 0.8 + y * 0.6;
    const ny = -x * 0.6 + y * 0.8;
    x = nx;
    y = ny;
    frequency *= 2.12;
    amplitude *= 0.5;
  }
  return value / norm;
}

// Fast deterministic hash returning [0, 1)
export function hash2(ix: number, iz: number, seed = 0): number {
  let h = (Math.imul(ix | 0, 374761393) + Math.imul(iz | 0, 668265263) + Math.imul(seed | 0, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/**
 * Generates scenic alpine archipelago terrain with dramatic ridges, fjords,
 * open ocean channels, sandy coves, and a clear launch bay along the -Z axis.
 */
export function sampleTerrainHeight(x: number, z: number): number {
  const s = 0.00078;

  // Domain warp for organic coastlines and meandering valleys
  const warpX = fbm2(x * s * 0.9 + 11.4, z * s * 0.9 - 7.1, 3) * 0.72;
  const warpZ = fbm2(x * s * 0.9 - 4.3, z * s * 0.9 + 15.8, 3) * 0.72;
  const wx = x * s + warpX;
  const wz = z * s + warpZ;

  // Broad continent / archipelago mask (-1..1)
  const macro = fbm2(wx * 0.75 + 2.1, wz * 0.75 - 1.7, 4);
  const archipelago = Math.sin(wx * 0.95) * Math.cos(wz * 0.72) * 0.28 + macro * 1.15;

  // Smooth elevation curve: oceans -> sandy shelf -> rolling hills -> soaring peaks
  const landMask = Math.max(-0.55, Math.min(1.0, archipelago + 0.16));

  // Dramatic mountain ridges where land is strong
  const ridge = ridged2(wx * 1.65 + 5.2, wz * 1.65 + 3.4, 4);
  const rolling = fbm2(wx * 2.6 - 8.1, wz * 2.6 + 6.3, 3) * 0.5 + 0.5;
  const micro = noise2(x * 0.011, z * 0.011) * 0.045;

  let h: number;
  if (landMask <= 0) {
    // Seafloor slopes gently downward
    h = landMask * 0.42 - 0.04 + micro * 0.25;
  } else {
    // Smooth coastal ramp followed by alpine peaks
    const coastal = Math.pow(landMask, 1.32);
    const mountains = Math.pow(Math.max(0, ridge), 1.6) * Math.pow(Math.max(0, landMask - 0.06), 1.1) * 1.55;
    h = coastal * 0.46 + rolling * landMask * 0.22 + mountains + micro * landMask;
  }

  // Sculpt a dramatic scenic bay & fjord corridor around the spawn (0, 0) looking down -Z
  const dx = x;
  const dz = z + 420;
  const bayDist = Math.hypot(dx * 1.15, dz * 0.52);
  const bayCarve = Math.exp(-(bayDist * bayDist) / (560 * 560));

  // Raise twin dramatic headlands flanking the spawn vista
  const leftPeakDist = Math.hypot(x + 690, z + 780);
  const rightPeakDist = Math.hypot(x - 740, z + 690);
  const distantPeakDist = Math.hypot(x - 80, z + 1850);
  const twinPeaks =
    Math.exp(-(leftPeakDist * leftPeakDist) / (460 * 460)) * 0.96 +
    Math.exp(-(rightPeakDist * rightPeakDist) / (500 * 500)) * 0.88 +
    Math.exp(-(distantPeakDist * distantPeakDist) / (680 * 680)) * 1.32;

  const finalNorm = h * (1 - bayCarve * 0.78) - bayCarve * 0.22 + twinPeaks;
  return finalNorm * TERRAIN_HEIGHT_SCALE + SEA_LEVEL;
}

export function sampleTerrainNormal(x: number, z: number, step = 4.0): [number, number, number] {
  const hL = sampleTerrainHeight(x - step, z);
  const hR = sampleTerrainHeight(x + step, z);
  const hD = sampleTerrainHeight(x, z - step);
  const hU = sampleTerrainHeight(x, z + step);
  const nx = hL - hR;
  const ny = 2.0 * step;
  const nz = hD - hU;
  const invLen = 1 / Math.hypot(nx, ny, nz);
  return [nx * invLen, ny * invLen, nz * invLen];
}

export function sampleGroundHeight(x: number, z: number): number {
  return Math.max(SEA_LEVEL, sampleTerrainHeight(x, z));
}

export interface WindSample {
  wx: number;
  wy: number;
  wz: number;
  thermal: number;
}

/**
 * Computes ambient wind, light gusts, and ridge/thermal updrafts over warm terrain.
 */
export function sampleWind(x: number, y: number, z: number, time: number, stormFactor = 0): WindSample {
  const gust = noise2(x * 0.002 + time * 0.08, z * 0.002 - time * 0.06);
  const baseSpeed = 4.0 + stormFactor * 12.0;
  const wx = (0.7 + gust * 0.5) * baseSpeed;
  const wz = (0.35 + Math.sin(time * 0.14 + x * 0.001) * 0.4) * baseSpeed;

  // Thermal updrafts rise above sunlit land peaks
  const ground = sampleTerrainHeight(x, z);
  let thermal = 0;
  if (ground > 18 && y > ground && y < ground + 220) {
    const tNoise = noise2(x * 0.0019 + 31.2, z * 0.0019 - 19.7);
    if (tNoise > 0.25) {
      const altFade = 1 - (y - ground) / 220;
      thermal = (tNoise - 0.25) * 10.5 * altFade * (1 - stormFactor * 0.5);
    }
  }

  // Slight ridge lift + turbulence in storm mode
  const turb = stormFactor * noise2(x * 0.015 + time * 1.4, y * 0.015 + z * 0.015) * 5.0;
  return { wx, wy: thermal + turb, wz, thermal };
}
