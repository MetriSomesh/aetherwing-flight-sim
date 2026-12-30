export type GameMode = 'free' | 'race';
export type CourseId = 'coastal' | 'alpine' | 'spiral';
export type CameraMode = 'chase' | 'far' | 'cockpit' | 'orbit';
export type WeatherPreset = 'golden' | 'noon' | 'twilight' | 'storm';
export type QualityPreset = 'auto' | 'low' | 'medium' | 'high';
export type FlightAssist = 'arcade' | 'sim';

export interface SimSettings {
  flightAssist: FlightAssist;
  invertPitch: boolean;
  mouseSteer: boolean;
  sensitivity: number; // 0.5 - 1.8
  quality: QualityPreset;
  soundEnabled: boolean;
  volume: number; // 0 - 1
  showHud: boolean;
  showClouds: boolean;
  weather: WeatherPreset;
  timeOfDay: number; // 0..24 hours
  units: 'knots' | 'kmh';
}

export interface InputState {
  pitch: number; // -1..1 (positive = nose up)
  roll: number; // -1..1 (positive = roll right)
  yaw: number; // -1..1 (positive = yaw right)
  throttleDelta: number; // -1..1
  boost: boolean;
  brake: boolean;
  freeLookX: number;
  freeLookY: number;
  pointerSteerActive: boolean;
  usingGamepad: boolean;
}

export interface AircraftTelemetry {
  airspeed: number; // m/s
  groundSpeed: number; // m/s
  altitude: number; // m above sea level
  agl: number; // m above ground level
  verticalSpeed: number; // m/s
  headingDeg: number; // 0..360
  pitchDeg: number;
  rollDeg: number;
  aoaDeg: number;
  gForce: number;
  throttle: number; // 0..1
  boostEnergy: number; // 0..1
  boosting: boolean;
  stalling: boolean;
  groundEffect: boolean;
  crashed: boolean;
  crashTimer: number;
  inCloud: boolean;
  skimmingWater: boolean;
  machApprox: number;
  posX: number;
  posY: number;
  posZ: number;
  velX: number;
  velY: number;
  velZ: number;
  thermalStrength: number;
}

export interface RaceState {
  active: boolean;
  courseId: CourseId;
  courseName: string;
  currentGateIndex: number;
  totalGates: number;
  elapsed: number;
  finished: boolean;
  bestTime: number | null;
  lastSplitDelta: number | null;
  combo: number;
  comboTimer: number;
  score: number;
  ringsMissed: number;
  countdown: number;
  nextGateDist: number;
  nextGateBearingDeg: number;
  nextGateAltDelta: number;
  medal: 'platinum' | 'gold' | 'silver' | 'bronze' | null;
}

export interface QualityConfig {
  label: string;
  dprCap: number;
  shadowMapSize: number;
  shadowsEnabled: boolean;
  chunkRadius: number;
  chunkSegments: number;
  cloudCount: number;
  propDensity: number;
  particleScale: number;
  waterSegments: number;
  fogScale: number;
}

export const SEA_LEVEL = 0;
export const CHUNK_SIZE = 260;
export const TERRAIN_HEIGHT_SCALE = 175;
