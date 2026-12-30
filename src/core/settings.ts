import type { QualityConfig, QualityPreset, SimSettings, WeatherPreset } from './types.ts';

const STORAGE_KEY = 'aetherwing_settings_v1';
const BEST_TIME_KEY = 'aetherwing_best_times_v1';

export const DEFAULT_SETTINGS: SimSettings = {
  flightAssist: 'arcade',
  invertPitch: false,
  mouseSteer: false,
  sensitivity: 1.0,
  quality: 'auto',
  soundEnabled: true,
  volume: 0.65,
  showHud: true,
  showClouds: true,
  weather: 'golden',
  timeOfDay: 16.15,
  units: 'knots',
};

export interface WeatherConfig {
  id: WeatherPreset;
  label: string;
  timeOfDay: number;
  cloudCoverage: number;
  cloudDarkness: number;
  stormFactor: number;
  fogDensity: number;
  starVisibility: number;
  exposure: number;
  ambientBoost: number;
}

export const WEATHER_PRESETS: Record<WeatherPreset, WeatherConfig> = {
  golden: {
    id: 'golden',
    label: 'Golden Hour',
    timeOfDay: 16.15,
    cloudCoverage: 0.56,
    cloudDarkness: 0.02,
    stormFactor: 0.05,
    fogDensity: 0.00046,
    starVisibility: 0.0,
    exposure: 1.12,
    ambientBoost: 1.16,
  },
  noon: {
    id: 'noon',
    label: 'Alpine Noon',
    timeOfDay: 12.6,
    cloudCoverage: 0.48,
    cloudDarkness: 0.0,
    stormFactor: 0.0,
    fogDensity: 0.00042,
    starVisibility: 0.0,
    exposure: 1.0,
    ambientBoost: 1.15,
  },
  twilight: {
    id: 'twilight',
    label: 'Aurora Dusk',
    timeOfDay: 19.6,
    cloudCoverage: 0.56,
    cloudDarkness: 0.35,
    stormFactor: 0.12,
    fogDensity: 0.00062,
    starVisibility: 0.85,
    exposure: 1.18,
    ambientBoost: 0.82,
  },
  storm: {
    id: 'storm',
    label: 'Coastal Gale',
    timeOfDay: 15.2,
    cloudCoverage: 0.86,
    cloudDarkness: 0.62,
    stormFactor: 0.85,
    fogDensity: 0.00095,
    starVisibility: 0.0,
    exposure: 0.94,
    ambientBoost: 0.78,
  },
};

export function detectAutoQuality(): QualityConfig {
  const isMobile = /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent);
  const cores = navigator.hardwareConcurrency || 4;
  const dpr = window.devicePixelRatio || 1;
  const isSafari = /^((?!chrome|android).)*safari/i.test(navigator.userAgent);

  // Respect battery-sensitive integrated graphics / older Intel Macs
  if (isMobile || cores <= 4) {
    return QUALITY_PRESETS.low;
  }
  if (isSafari && dpr >= 2 && cores <= 8) {
    return QUALITY_PRESETS.medium;
  }
  return QUALITY_PRESETS.high;
}

export const QUALITY_PRESETS: Record<Exclude<QualityPreset, 'auto'>, QualityConfig> = {
  low: {
    label: 'Eco (MacBook / Battery)',
    dprCap: 1.25,
    shadowMapSize: 1024,
    shadowsEnabled: false,
    chunkRadius: 4,
    chunkSegments: 22,
    cloudCount: 38,
    propDensity: 0.45,
    particleScale: 0.55,
    waterSegments: 48,
    fogScale: 1.15,
  },
  medium: {
    label: 'Balanced (Retina Safe)',
    dprCap: 1.5,
    shadowMapSize: 1024,
    shadowsEnabled: true,
    chunkRadius: 5,
    chunkSegments: 28,
    cloudCount: 62,
    propDensity: 0.75,
    particleScale: 0.8,
    waterSegments: 72,
    fogScale: 1.0,
  },
  high: {
    label: 'Ultra',
    dprCap: 2.0,
    shadowMapSize: 2048,
    shadowsEnabled: true,
    chunkRadius: 6,
    chunkSegments: 36,
    cloudCount: 88,
    propDensity: 1.0,
    particleScale: 1.0,
    waterSegments: 96,
    fogScale: 0.9,
  },
};

export function resolveQuality(preset: QualityPreset): QualityConfig {
  if (preset === 'auto') {
    return detectAutoQuality();
  }
  return QUALITY_PRESETS[preset];
}

export function loadSettings(): SimSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<SimSettings>;
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      sensitivity: Math.min(1.8, Math.max(0.5, Number(parsed.sensitivity) || 1.0)),
      volume: Math.min(1, Math.max(0, parsed.volume ?? DEFAULT_SETTINGS.volume)),
      timeOfDay: ((Number(parsed.timeOfDay ?? DEFAULT_SETTINGS.timeOfDay) % 24) + 24) % 24,
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: SimSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

export function loadBestTimes(): Record<string, number> {
  try {
    const raw = localStorage.getItem(BEST_TIME_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as Record<string, number>;
  } catch {
    return {};
  }
}

export function saveBestTime(courseId: string, timeSec: number): boolean {
  try {
    const map = loadBestTimes();
    const prev = map[courseId];
    if (prev === undefined || timeSec < prev) {
      map[courseId] = timeSec;
      localStorage.setItem(BEST_TIME_KEY, JSON.stringify(map));
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function isMacPlatform(): boolean {
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  const platform = nav.userAgentData?.platform || navigator.platform || navigator.userAgent;
  return /mac|iphone|ipad/i.test(platform);
}
