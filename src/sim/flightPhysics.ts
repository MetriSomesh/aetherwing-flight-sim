import * as THREE from 'three';
import { sampleGroundHeight, sampleWind } from '../core/noise.ts';
import type { AircraftTelemetry, FlightAssist, InputState } from '../core/types.ts';
import { SEA_LEVEL } from '../core/types.ts';

const GRAVITY = 22.0; // Scaled slightly for exhilarating arcade-sim pacing
const MIN_SPEED = 24;
const CRUISE_SPEED = 74;
const MAX_NORMAL_SPEED = 118;
const MAX_BOOST_SPEED = 178;
const STALL_SPEED = 35;

export interface PhysicsCallbacks {
  onCrash?: (x: number, y: number, z: number, intensity: number) => void;
  onBounce?: (x: number, y: number, z: number, overWater: boolean) => void;
}

export class FlightPhysics {
  public readonly position = new THREE.Vector3(0, 82, 100);
  public readonly quaternion = new THREE.Quaternion();
  public readonly velocity = new THREE.Vector3(0, 0, -CRUISE_SPEED);
  public readonly angularVel = new THREE.Vector3(); // pitch, yaw, roll in local space

  public throttle = 0.62;
  public boostEnergy = 1.0;
  public boosting = false;
  public stalling = false;
  public crashed = false;
  public crashTimer = 0;
  public gForce = 1.0;
  public aoaDeg = 0;
  public groundEffect = false;
  public thermalStrength = 0;
  public skimmingWater = false;

  private readonly tmpForward = new THREE.Vector3();
  private readonly tmpUp = new THREE.Vector3();
  private readonly tmpRight = new THREE.Vector3();
  private readonly tmpLocalVel = new THREE.Vector3();
  private readonly tmpInvQuat = new THREE.Quaternion();
  private readonly tmpAccel = new THREE.Vector3();
  private readonly tmpPrevVel = new THREE.Vector3();
  private readonly tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly tmpDeltaQ = new THREE.Quaternion();
  private readonly tmpAxis = new THREE.Vector3();

  public reset(pos: THREE.Vector3, yaw = 0, speed = CRUISE_SPEED): void {
    this.position.copy(pos);
    this.tmpEuler.set(0.02, yaw, 0, 'YXZ');
    this.quaternion.setFromEuler(this.tmpEuler);
    this.tmpForward.set(0, 0, -1).applyQuaternion(this.quaternion);
    this.velocity.copy(this.tmpForward).multiplyScalar(speed);
    this.angularVel.set(0, 0, 0);
    this.throttle = 0.62;
    this.boostEnergy = 1.0;
    this.boosting = false;
    this.stalling = false;
    this.crashed = false;
    this.crashTimer = 0;
    this.gForce = 1.0;
    this.aoaDeg = 2.0;
    this.groundEffect = false;
    this.skimmingWater = false;
  }

  public step(
    dt: number,
    time: number,
    input: InputState,
    assist: FlightAssist,
    stormFactor: number,
    sensitivity: number,
    autopilot: boolean,
    callbacks?: PhysicsCallbacks
  ): AircraftTelemetry {
    if (this.crashed) {
      this.crashTimer += dt;
      // Gentle tumble/settle
      this.velocity.multiplyScalar(Math.max(0, 1 - dt * 2.5));
      this.position.addScaledVector(this.velocity, dt);
      const ground = sampleGroundHeight(this.position.x, this.position.z);
      if (this.position.y < ground + 2.0) {
        this.position.y = ground + 2.0;
        this.velocity.y = 0;
      }
      return this.buildTelemetry();
    }

    // Throttle & airbrake
    if (Math.abs(input.throttleDelta) > 0.01) {
      this.throttle = THREE.MathUtils.clamp(this.throttle + input.throttleDelta * dt * 0.68, 0.14, 1.0);
    }

    // Afterburner energy management
    const wantsBoost = input.boost && !input.brake && this.boostEnergy > 0.05;
    if (wantsBoost) {
      this.boosting = true;
      this.boostEnergy = Math.max(0, this.boostEnergy - dt * 0.34);
    } else {
      this.boosting = false;
      this.boostEnergy = Math.min(1, this.boostEnergy + dt * 0.21);
    }

    // Control inputs (or serene autopilot cruise)
    let pitchIn = input.pitch * sensitivity;
    let rollIn = input.roll * sensitivity;
    let yawIn = input.yaw * sensitivity;

    if (autopilot) {
      const groundAhead = sampleGroundHeight(
        this.position.x + this.velocity.x * 2.0,
        this.position.z + this.velocity.z * 2.0
      );
      const targetAlt = Math.max(110, groundAhead + 70);
      this.tmpEuler.setFromQuaternion(this.quaternion, 'YXZ');
      pitchIn = THREE.MathUtils.clamp((targetAlt - this.position.y) * 0.025 - this.tmpEuler.x * 2.0, -0.45, 0.5);
      rollIn = THREE.MathUtils.clamp(Math.sin(time * 0.22) * 0.28 - this.tmpEuler.z, -0.35, 0.35);
      yawIn = 0;
    }

    pitchIn = THREE.MathUtils.clamp(pitchIn, -1.2, 1.2);
    rollIn = THREE.MathUtils.clamp(rollIn, -1.2, 1.2);
    yawIn = THREE.MathUtils.clamp(yawIn, -1.2, 1.2);

    // Local axes
    this.tmpForward.set(0, 0, -1).applyQuaternion(this.quaternion);
    this.tmpUp.set(0, 1, 0).applyQuaternion(this.quaternion);
    this.tmpRight.set(1, 0, 0).applyQuaternion(this.quaternion);

    // Wind & thermal updrafts
    const wind = sampleWind(this.position.x, this.position.y, this.position.z, time, stormFactor);
    this.thermalStrength = wind.thermal;

    // Airspeed relative to air mass
    const relVx = this.velocity.x - wind.wx * 0.35;
    const relVy = this.velocity.y - wind.wy * 0.35;
    const relVz = this.velocity.z - wind.wz * 0.35;
    const airspeed = Math.hypot(relVx, relVy, relVz);
    const controlAuthority = THREE.MathUtils.clamp(airspeed / 48, 0.42, 1.25);

    // Angular response rates
    const isArcade = assist === 'arcade';
    const pitchRate = (isArcade ? 1.55 : 1.85) * controlAuthority;
    const rollRate = (isArcade ? 2.6 : 3.2) * controlAuthority;
    const yawRate = (isArcade ? 1.05 : 1.15) * controlAuthority;

    this.tmpEuler.setFromQuaternion(this.quaternion, 'YXZ');

    // Subtle auto-level assist in Arcade mode when user releases roll
    let autoRoll = 0;
    if (isArcade && Math.abs(rollIn) < 0.04) {
      autoRoll = THREE.MathUtils.clamp(-this.tmpEuler.z * 0.95, -0.55, 0.55);
    }

    // Coordinated bank-to-turn yaw (feels effortless & authentic!)
    const bankSin = -Math.sin(this.tmpEuler.z);
    const coordYaw = bankSin * (isArcade ? 0.92 : 0.68) * THREE.MathUtils.clamp(airspeed / 65, 0.4, 1.15);

    const targetPitchVel = pitchIn * pitchRate;
    const targetRollVel = -rollIn * rollRate + autoRoll;
    const targetYawVel = -yawIn * yawRate + coordYaw;

    const angSmooth = 1 - Math.exp(-(isArcade ? 9.5 : 7.0) * dt);
    this.angularVel.x = THREE.MathUtils.lerp(this.angularVel.x, targetPitchVel, angSmooth);
    this.angularVel.z = THREE.MathUtils.lerp(this.angularVel.z, targetRollVel, angSmooth);
    this.angularVel.y = THREE.MathUtils.lerp(this.angularVel.y, targetYawVel, angSmooth);

    // Apply local rotation increments
    this.tmpDeltaQ.setFromAxisAngle(this.tmpAxis.set(0, 1, 0), this.angularVel.y * dt);
    this.quaternion.premultiply(this.tmpDeltaQ); // World-up yaw avoids dizzy corkscrew drift in turns

    this.tmpDeltaQ.setFromAxisAngle(this.tmpAxis.set(1, 0, 0), this.angularVel.x * dt);
    this.quaternion.multiply(this.tmpDeltaQ);

    this.tmpDeltaQ.setFromAxisAngle(this.tmpAxis.set(0, 0, 1), this.angularVel.z * dt);
    this.quaternion.multiply(this.tmpDeltaQ);
    this.quaternion.normalize();

    // Prevent harsh inverted spin in Arcade assist
    if (isArcade) {
      this.tmpEuler.setFromQuaternion(this.quaternion, 'YXZ');
      this.tmpEuler.x = THREE.MathUtils.clamp(this.tmpEuler.x, -1.18, 1.18);
      this.tmpEuler.z = THREE.MathUtils.clamp(this.tmpEuler.z, -1.32, 1.32);
      this.quaternion.setFromEuler(this.tmpEuler);
    }

    // Recompute basis after rotation
    this.tmpForward.set(0, 0, -1).applyQuaternion(this.quaternion);
    this.tmpUp.set(0, 1, 0).applyQuaternion(this.quaternion);
    this.tmpRight.set(1, 0, 0).applyQuaternion(this.quaternion);

    // Velocity in aircraft local frame to compute true Angle of Attack & sideslip
    this.tmpInvQuat.copy(this.quaternion).invert();
    this.tmpLocalVel.set(relVx, relVy, relVz).applyQuaternion(this.tmpInvQuat);
    const forwardSpeed = Math.max(0.1, -this.tmpLocalVel.z);
    const aoaRad = Math.atan2(-this.tmpLocalVel.y, forwardSpeed);
    this.aoaDeg = THREE.MathUtils.radToDeg(aoaRad);

    // Ground effect cushions lift when skimming within 28m of terrain/water
    const groundY = sampleGroundHeight(this.position.x, this.position.z);
    const agl = this.position.y - groundY;
    this.groundEffect = agl > 0 && agl < 28;
    const geBoost = this.groundEffect ? 1 + (1 - agl / 28) * 0.32 : 1.0;

    // Lift & Stall physics
    const stallCheck = airspeed < STALL_SPEED && !this.boosting && agl > 16;
    this.stalling = !isArcade ? stallCheck || Math.abs(this.aoaDeg) > 22 : stallCheck;

    const baseLiftFactor = THREE.MathUtils.clamp((airspeed / CRUISE_SPEED) ** 2, 0.15, 2.6);
    const aoaLift = THREE.MathUtils.clamp(0.32 + aoaRad * 2.1, -0.8, 1.55);
    const stallDrop = this.stalling ? 0.52 : 1.0;
    const liftAccel = GRAVITY * baseLiftFactor * aoaLift * geBoost * stallDrop;

    // Thrust & Drag
    const targetCruise = this.boosting
      ? MAX_BOOST_SPEED
      : THREE.MathUtils.lerp(MIN_SPEED, MAX_NORMAL_SPEED, this.throttle);
    const speedErr = targetCruise - airspeed;
    const thrustAccel = Math.max(-28, speedErr * (this.boosting ? 2.4 : 1.35)) + (this.boosting ? 32 : 0);
    const brakeDecel = input.brake ? 36 : 0;
    const inducedDrag = 0.0022 * Math.abs(aoaRad) * airspeed * airspeed;

    this.tmpPrevVel.copy(this.velocity);
    this.tmpAccel.set(0, -GRAVITY + wind.wy * 0.65, 0);
    this.tmpAccel.addScaledVector(this.tmpForward, thrustAccel - brakeDecel - inducedDrag);
    this.tmpAccel.addScaledVector(this.tmpUp, liftAccel);

    // Subtle nose-down pitch recovery during deep stall
    if (this.stalling && !isArcade) {
      this.angularVel.x -= dt * 1.4;
    }

    this.velocity.addScaledVector(this.tmpAccel, dt);

    // Weathervane alignment: aircraft velocity naturally tracks nose with slight cinematic drift
    const speedAfter = Math.min(MAX_BOOST_SPEED + 16, Math.max(12, this.velocity.length()));
    const alignRate = 1 - Math.exp(-(isArcade ? 5.2 : 2.9) * dt);
    const forwardVelDir = this.velocity.clone().normalize().lerp(this.tmpForward, alignRate).normalize();
    this.velocity.copy(forwardVelDir).multiplyScalar(speedAfter);

    // Hard ceiling cushion keeps players inside atmospheric dome
    if (this.position.y > 760) {
      this.velocity.y -= (this.position.y - 760) * dt * 2.5;
    }

    // Integrate position
    this.position.addScaledVector(this.velocity, dt);

    // G-force telemetry
    const dvY = (this.velocity.y - this.tmpPrevVel.y) / Math.max(dt, 0.001);
    const rawG = 1 + (dvY + Math.abs(this.angularVel.x) * speedAfter * 0.28) / GRAVITY;
    this.gForce = THREE.MathUtils.lerp(this.gForce, THREE.MathUtils.clamp(rawG, -2.5, 9.5), 0.14);

    // Terrain / Ocean collision & soft belly-skim bounce
    const newGround = sampleGroundHeight(this.position.x, this.position.z);
    const overWater = newGround <= SEA_LEVEL + 0.05;
    this.skimmingWater = overWater && this.position.y < SEA_LEVEL + 13.5 && this.position.y > SEA_LEVEL + 0.8;

    const minClearance = 3.2;
    if (this.position.y < newGround + minClearance) {
      const impactRate = -this.velocity.y;
      if (isArcade && impactRate < 26) {
        // Forgiving belly skim / splash bounce in arcade mode
        this.position.y = newGround + minClearance + 0.4;
        this.velocity.y = Math.max(8, Math.abs(this.velocity.y) * 0.55);
        this.tmpEuler.setFromQuaternion(this.quaternion, 'YXZ');
        if (this.tmpEuler.x < 0.08) {
          this.tmpEuler.x = 0.08;
          this.quaternion.setFromEuler(this.tmpEuler);
        }
        callbacks?.onBounce?.(this.position.x, this.position.y - 2, this.position.z, overWater);
      } else {
        this.position.y = newGround + minClearance;
        this.crashed = true;
        this.crashTimer = 0;
        callbacks?.onCrash?.(this.position.x, this.position.y, this.position.z, impactRate / 40);
      }
    }

    return this.buildTelemetry();
  }

  public buildTelemetry(): AircraftTelemetry {
    this.tmpEuler.setFromQuaternion(this.quaternion, 'YXZ');
    const ground = sampleGroundHeight(this.position.x, this.position.z);
    const speed = this.velocity.length();
    const groundSpeed = Math.hypot(this.velocity.x, this.velocity.z);
    // Forward is -Z, so heading 0 deg = North (-Z), 90 deg = East (+X)
    const headingRad = Math.atan2(-this.tmpEuler.y === 0 ? 0 : -Math.sin(this.tmpEuler.y), Math.cos(this.tmpEuler.y));
    const headingDeg = ((THREE.MathUtils.radToDeg(headingRad) % 360) + 360) % 360;

    return {
      airspeed: speed,
      groundSpeed,
      altitude: this.position.y,
      agl: Math.max(0, this.position.y - ground),
      verticalSpeed: this.velocity.y,
      headingDeg,
      pitchDeg: THREE.MathUtils.radToDeg(this.tmpEuler.x),
      rollDeg: -THREE.MathUtils.radToDeg(this.tmpEuler.z),
      aoaDeg: this.aoaDeg,
      gForce: this.gForce,
      throttle: this.throttle,
      boostEnergy: this.boostEnergy,
      boosting: this.boosting,
      stalling: this.stalling,
      groundEffect: this.groundEffect,
      crashed: this.crashed,
      crashTimer: this.crashTimer,
      inCloud: false,
      skimmingWater: this.skimmingWater,
      machApprox: speed / 340,
      posX: this.position.x,
      posY: this.position.y,
      posZ: this.position.z,
      velX: this.velocity.x,
      velY: this.velocity.y,
      velZ: this.velocity.z,
      thermalStrength: this.thermalStrength,
    };
  }
}
