import * as THREE from 'three';
import { sampleGroundHeight, sampleTerrainHeight, sampleTerrainNormal, sampleWind } from '../core/noise.ts';
import { FlightPhysics } from '../sim/flightPhysics.ts';

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
}

// 1. Determinism check for procedural terrain height
const h1 = sampleTerrainHeight(120, -480);
const h2 = sampleTerrainHeight(120, -480);
assert(h1 === h2, 'Terrain height must be deterministic for identical coordinates');

// 2. Twin headlands framing launch bay should sit well above sea level, bay itself low
const bay = sampleTerrainHeight(0, -420);
const leftPeak = sampleTerrainHeight(-690, -780);
const rightPeak = sampleTerrainHeight(740, -690);
assert(leftPeak > 60, `Expected dramatic left peak (>60m), got ${leftPeak.toFixed(1)}`);
assert(rightPeak > 50, `Expected dramatic right peak (>50m), got ${rightPeak.toFixed(1)}`);
assert(bay < leftPeak, 'Launch bay should be lower than flanking headlands');

// 3. Normal vector unit length
const [nx, ny, nz] = sampleTerrainNormal(250, -700);
const nLen = Math.hypot(nx, ny, nz);
assert(Math.abs(nLen - 1) < 0.01, `Expected unit normal, got length ${nLen}`);

// 4. Wind sample validity
const wind = sampleWind(100, 120, -300, 12.5, 0.2);
assert(Number.isFinite(wind.wx) && Number.isFinite(wind.wy) && Number.isFinite(wind.wz), 'Wind must be finite');

// 5. Flight physics cruise stability + afterburner acceleration + ground clearance
const phys = new FlightPhysics();
phys.reset(new THREE.Vector3(0, 140, 0), 0, 74);

const neutralInput = {
  pitch: 0,
  roll: 0,
  yaw: 0,
  throttleDelta: 0,
  boost: false,
  brake: false,
  freeLookX: 0,
  freeLookY: 0,
  pointerSteerActive: false,
  usingGamepad: false,
};

let tel = phys.buildTelemetry();
for (let i = 0; i < 60; i++) {
  tel = phys.step(1 / 60, i / 60, neutralInput, 'arcade', 0, 1, false);
}
assert(Number.isFinite(tel.posX) && Number.isFinite(tel.posY) && Number.isFinite(tel.posZ), 'Position must be finite');
assert(tel.posZ < -40, `Aircraft should fly forward along -Z, got z=${tel.posZ.toFixed(1)}`);
assert(tel.airspeed > 40, `Aircraft should sustain flight speed, got ${tel.airspeed.toFixed(1)}`);

const speedBeforeBoost = tel.airspeed;
const boostInput = { ...neutralInput, boost: true };
for (let i = 0; i < 90; i++) {
  tel = phys.step(1 / 60, 1 + i / 60, boostInput, 'arcade', 0, 1, false);
}
assert(tel.airspeed > speedBeforeBoost + 18, `Boost should accelerate aircraft (${speedBeforeBoost.toFixed(1)} -> ${tel.airspeed.toFixed(1)})`);
assert(tel.boostEnergy < 1, 'Afterburner should consume boost energy');

// Verify ground height floor check stays >= sea level
assert(sampleGroundHeight(0, -420) >= 0, 'Ground height must be >= sea level');

console.log(
  `PASS — terrain(${leftPeak.toFixed(1)}m / ${rightPeak.toFixed(1)}m peaks, bay=${bay.toFixed(1)}m), ` +
  `normalLen=${nLen.toFixed(4)}, flight(z=${tel.posZ.toFixed(1)}m, boost=${speedBeforeBoost.toFixed(1)}->${tel.airspeed.toFixed(1)}m/s)`
);
