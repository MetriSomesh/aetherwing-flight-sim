import './style.css';
import * as THREE from 'three';
import {
  isMacPlatform,
  loadBestTimes,
  loadSettings,
  resolveQuality,
  saveBestTime,
  saveSettings,
  WEATHER_PRESETS,
} from './core/settings.ts';
import type {
  CameraMode,
  CourseId,
  GameMode,
  QualityConfig,
  QualityPreset,
  RaceState,
  SimSettings,
  WeatherPreset,
} from './core/types.ts';
import { FlightAudio } from './audio/sound.ts';
import { AircraftModel } from './sim/aircraft.ts';
import { FlightPhysics } from './sim/flightPhysics.ts';
import { ParticleSystem } from './sim/particles.ts';
import { formatTime, HudRenderer } from './ui/hud.ts';
import { InputManager } from './ui/input.ts';
import { type CourseDefinition, CourseRenderer, createCourses } from './world/courses.ts';
import { SkySystem } from './world/sky.ts';
import { TerrainSystem } from './world/terrain.ts';
import { WaterSystem } from './world/water.ts';

const CAMERA_ORDER: CameraMode[] = ['chase', 'far', 'cockpit', 'orbit'];
const CAMERA_LABELS: Record<CameraMode, string> = {
  chase: 'Chase',
  far: 'Wide',
  cockpit: 'Cockpit',
  orbit: 'Orbit',
};
const WEATHER_ORDER: WeatherPreset[] = ['golden', 'noon', 'twilight', 'storm'];

class AetherwingApp {
  private readonly canvas: HTMLCanvasElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly sunLight: THREE.DirectionalLight;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly fog: THREE.FogExp2;

  private readonly sky: SkySystem;
  private readonly water: WaterSystem;
  private readonly terrain: TerrainSystem;
  private readonly aircraft: AircraftModel;
  private readonly physics: FlightPhysics;
  private readonly particles: ParticleSystem;
  private readonly courseRenderer: CourseRenderer;
  private readonly courses: Record<CourseId, CourseDefinition>;
  private readonly audio: FlightAudio;
  private readonly hud: HudRenderer;
  private readonly input: InputManager;

  private settings: SimSettings;
  private quality: QualityConfig;
  private gameMode: GameMode = 'free';
  private selectedLauncherMode: 'free' | CourseId = 'free';
  private activeCourse: CourseDefinition | null = null;
  private cameraMode: CameraMode = 'chase';
  private inFlight = false;
  private paused = false;
  private autopilot = false;
  private tabHidden = false;
  private rafId = 0;
  private lastTs = 0;
  private simTime = 0;
  private camShake = 0;
  private contextLost = false;
  private wasPausedBeforeDialog = false;

  private race: RaceState = {
    active: false,
    courseId: 'coastal',
    courseName: 'Coastal Sprint',
    currentGateIndex: 0,
    totalGates: 0,
    elapsed: 0,
    finished: false,
    bestTime: null,
    lastSplitDelta: null,
    combo: 0,
    comboTimer: 0,
    score: 0,
    ringsMissed: 0,
    countdown: 0,
    nextGateDist: 0,
    nextGateBearingDeg: 0,
    nextGateAltDelta: 0,
    medal: null,
  };

  // Scratch vectors to avoid per-frame GC spikes
  private readonly tmpCamTargetPos = new THREE.Vector3();
  private readonly tmpCamLookAt = new THREE.Vector3();
  private readonly tmpCamOffset = new THREE.Vector3();
  private readonly tmpForward = new THREE.Vector3();
  private readonly tmpUp = new THREE.Vector3();
  private readonly tmpProj = new THREE.Vector3();
  private readonly tmpSunTarget = new THREE.Vector3();

  // Key DOM refs
  private readonly elTitleOverlay = document.getElementById('title-overlay')!;
  private readonly elPauseOverlay = document.getElementById('pause-overlay')!;
  private readonly elSettingsDialog = document.getElementById('settings-dialog') as HTMLDialogElement;
  private readonly elBtnCamera = document.getElementById('btn-camera')!;
  private readonly elBtnAutopilot = document.getElementById('btn-autopilot')!;
  private readonly elBtnMute = document.getElementById('btn-mute')!;
  private readonly elBtnFullscreen = document.getElementById('btn-fullscreen')!;

  constructor() {
    this.canvas = document.getElementById('scene-canvas') as HTMLCanvasElement;
    this.settings = loadSettings();
    this.quality = resolveQuality(this.settings.quality);

    // Safe WebGL init with graceful fallback
    try {
      this.renderer = new THREE.WebGLRenderer({
        canvas: this.canvas,
        antialias: true,
        powerPreference: 'high-performance',
        alpha: false,
      });
    } catch {
      document.getElementById('webgl-error')!.hidden = false;
      throw new Error('WebGL context creation failed');
    }

    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = WEATHER_PRESETS[this.settings.weather].exposure;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = this.quality.shadowsEnabled;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.quality.dprCap));
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);

    this.scene = new THREE.Scene();
    this.fog = new THREE.FogExp2(0xe6b692, WEATHER_PRESETS[this.settings.weather].fogDensity * this.quality.fogScale);
    this.scene.fog = this.fog;

    this.camera = new THREE.PerspectiveCamera(62, window.innerWidth / Math.max(1, window.innerHeight), 0.4, 5200);

    // Dynamic lighting rig
    this.hemiLight = new THREE.HemisphereLight(0x88bbee, 0x4b5f70, 0.9);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xffcfa0, 2.3);
    this.sunLight.castShadow = this.quality.shadowsEnabled;
    this.sunLight.shadow.mapSize.set(this.quality.shadowMapSize, this.quality.shadowMapSize);
    this.sunLight.shadow.camera.near = 10;
    this.sunLight.shadow.camera.far = 360;
    const sBounds = 72;
    this.sunLight.shadow.camera.left = -sBounds;
    this.sunLight.shadow.camera.right = sBounds;
    this.sunLight.shadow.camera.top = sBounds;
    this.sunLight.shadow.camera.bottom = -sBounds;
    this.sunLight.shadow.bias = -0.0005;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // Build simulation & world systems
    this.sky = new SkySystem();
    this.scene.add(this.sky.dome, this.sky.cloudGroup);
    this.sky.applyQuality(this.quality.cloudCount, this.settings.showClouds);

    this.water = new WaterSystem(this.quality.waterSegments);
    this.scene.add(this.water.mesh);

    this.terrain = new TerrainSystem(
      this.quality.chunkRadius,
      this.quality.chunkSegments,
      this.quality.propDensity
    );
    this.scene.add(this.terrain.group);

    this.aircraft = new AircraftModel();
    this.scene.add(this.aircraft.root, this.aircraft.trailGroup);

    this.particles = new ParticleSystem();
    this.particles.setBudgetScale(this.quality.particleScale);
    this.scene.add(this.particles.points);

    this.courses = createCourses();
    this.courseRenderer = new CourseRenderer();
    this.scene.add(this.courseRenderer.group);

    this.physics = new FlightPhysics();
    this.physics.reset(new THREE.Vector3(0, 88, 120), 0, 74);
    this.terrain.prewarm(this.physics.position.x, this.physics.position.z);

    this.audio = new FlightAudio();
    this.audio.setConfig(this.settings.soundEnabled, this.settings.volume);

    this.hud = new HudRenderer();
    this.input = new InputManager(this.canvas, this.settings, {
      onFirstGesture: () => this.audio.unlock(),
      onCameraCycle: () => {
        if (this.inFlight) this.cycleCamera();
      },
      onReset: () => {
        if (this.inFlight) this.relaunch();
      },
      onTogglePause: () => {
        if (this.inFlight && !this.elSettingsDialog.open) this.togglePause();
      },
      onToggleHud: () => {
        if (!this.inFlight) return;
        this.settings.showHud = !this.settings.showHud;
        saveSettings(this.settings);
      },
      onToggleAutopilot: () => {
        if (!this.inFlight) return;
        this.autopilot = !this.autopilot;
        this.elBtnAutopilot.classList.toggle('active', this.autopilot);
      },
      onToggleMouseSteer: () => {
        this.settings.mouseSteer = !this.settings.mouseSteer;
        this.input.updateSettings(this.settings);
        saveSettings(this.settings);
        this.syncSettingsUI();
      },
      onWeatherHotkey: (idx) => {
        const preset = WEATHER_ORDER[idx];
        if (preset) this.setWeather(preset);
      },
    });

    this.bindUI();
    this.bindPlatformEvents();
    this.refreshBestTimes();
    this.syncSettingsUI();

    // Start live autopilot showcase immediately behind the launcher card
    this.lastTs = performance.now();
    this.loop(this.lastTs);
  }

  private bindPlatformEvents(): void {
    window.addEventListener('resize', this.handleResize);
    document.addEventListener('visibilitychange', () => {
      this.tabHidden = document.hidden;
      if (this.tabHidden) {
        this.audio.pause();
      } else {
        this.lastTs = performance.now();
        if (!this.paused) this.audio.resume();
      }
    });

    // Safe WebGL context loss/restore handling across Mac & Windows GPU switches
    this.canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.contextLost = true;
    });
    this.canvas.addEventListener('webglcontextrestored', () => {
      this.contextLost = false;
      this.lastTs = performance.now();
    });

    // Tailor platform label slightly for MacBook vs Windows
    if (isMacPlatform()) {
      const hintEl = document.getElementById('platform-hints');
      if (hintEl) {
        hintEl.innerHTML =
          '<span><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> / <kbd>↑</kbd><kbd>↓</kbd><kbd>←</kbd><kbd>→</kbd> Pitch &amp; Bank</span>' +
          '<span><kbd>Q</kbd><kbd>E</kbd> Rudder</span>' +
          '<span><kbd>⇧</kbd> / <kbd>Space</kbd> Boost</span>' +
          '<span><kbd>B</kbd> Airbrake</span>' +
          '<span><kbd>C</kbd> Camera</span>' +
          '<span><kbd>R</kbd> Relaunch</span>' +
          '<span>Trackpad drag / two-finger throttle</span>';
      }
    }

    // Modern Web Guidance fallback for <dialog closedby="any"> on Safari
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      let pressedOutside = false;
      const outside = (e: PointerEvent) => {
        const r = this.elSettingsDialog.getBoundingClientRect();
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
      };
      this.elSettingsDialog.addEventListener('pointerdown', (e) => {
        pressedOutside = outside(e);
      });
      this.elSettingsDialog.addEventListener('pointerup', (e) => {
        if (pressedOutside && outside(e)) {
          this.elSettingsDialog.close();
        }
      });
    }
    this.elSettingsDialog.addEventListener('close', () => {
      this.elSettingsDialog.returnValue = '';
      if (this.inFlight && !this.wasPausedBeforeDialog) {
        this.paused = false;
        this.audio.resume();
        this.lastTs = performance.now();
      }
      if (this.inFlight && !this.paused) {
        this.canvas.focus();
      }
    });
  }

  private handleResize = (): void => {
    const w = window.innerWidth;
    const h = Math.max(1, window.innerHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.quality.dprCap));
    this.renderer.setSize(w, h, false);
    this.hud.resize();
  };

  private bindUI(): void {
    // Launcher mode selector
    const modeBtns = document.querySelectorAll<HTMLButtonElement>('.mode-btn');
    modeBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        this.audio.unlock();
        modeBtns.forEach((b) => b.classList.remove('selected'));
        btn.classList.add('selected');
        this.selectedLauncherMode = (btn.dataset.mode as 'free' | CourseId) || 'free';
      });
    });

    document.getElementById('btn-launch')!.addEventListener('click', () => {
      this.audio.unlock();
      this.startMode(this.selectedLauncherMode);
    });
    document.getElementById('btn-open-settings-title')!.addEventListener('click', () => {
      this.audio.unlock();
      this.wasPausedBeforeDialog = this.paused;
      this.syncSettingsUI();
      this.elSettingsDialog.showModal();
    });

    // HUD top bar
    document.getElementById('btn-menu')!.addEventListener('click', () => this.returnToMenu());
    this.elBtnCamera.addEventListener('click', () => this.cycleCamera());
    this.elBtnAutopilot.addEventListener('click', () => {
      this.autopilot = !this.autopilot;
      this.elBtnAutopilot.classList.toggle('active', this.autopilot);
    });
    this.elBtnMute.addEventListener('click', () => {
      this.audio.unlock();
      this.settings.soundEnabled = !this.settings.soundEnabled;
      this.audio.setConfig(this.settings.soundEnabled, this.settings.volume);
      saveSettings(this.settings);
      this.syncSettingsUI();
    });
    this.elBtnFullscreen.addEventListener('click', () => this.toggleFullscreen());
    document.getElementById('btn-settings')!.addEventListener('click', () => {
      this.wasPausedBeforeDialog = this.paused;
      if (this.inFlight) {
        this.paused = true;
        this.audio.pause();
      }
      this.syncSettingsUI();
      this.elSettingsDialog.showModal();
    });

    // Weather quick chips
    document.querySelectorAll<HTMLButtonElement>('.weather-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        this.audio.unlock();
        const preset = chip.dataset.weather as WeatherPreset;
        if (preset) this.setWeather(preset);
      });
    });

    // Crash / Finish / Pause buttons
    document.getElementById('btn-crash-relaunch')!.addEventListener('click', () => this.relaunch());
    document.getElementById('btn-crash-menu')!.addEventListener('click', () => this.returnToMenu());
    document.getElementById('btn-race-retry')!.addEventListener('click', () => this.relaunch());
    document.getElementById('btn-race-menu')!.addEventListener('click', () => this.returnToMenu());
    document.getElementById('btn-resume')!.addEventListener('click', () => this.togglePause());
    document.getElementById('btn-pause-menu')!.addEventListener('click', () => this.returnToMenu());

    // Settings dialog segmented groups
    this.bindSegmented('seg-assist', (val) => {
      this.settings.flightAssist = val === 'sim' ? 'sim' : 'arcade';
      this.input.updateSettings(this.settings);
      saveSettings(this.settings);
    });
    this.bindSegmented('seg-quality', (val) => {
      this.settings.quality = val as QualityPreset;
      this.applyQualityPreset(this.settings.quality);
      saveSettings(this.settings);
    });
    this.bindSegmented('seg-units', (val) => {
      this.settings.units = val === 'kmh' ? 'kmh' : 'knots';
      saveSettings(this.settings);
    });

    // Sliders (syncing CSS vars for cross-browser Safari/Chrome/Firefox track fill!)
    const todSlider = document.getElementById('opt-tod') as HTMLInputElement;
    todSlider.addEventListener('input', () => {
      this.settings.timeOfDay = parseFloat(todSlider.value);
      this.syncSliderStyle(todSlider);
      this.updateTodLabel();
      saveSettings(this.settings);
    });

    const sensSlider = document.getElementById('opt-sens') as HTMLInputElement;
    sensSlider.addEventListener('input', () => {
      this.settings.sensitivity = parseFloat(sensSlider.value);
      this.syncSliderStyle(sensSlider);
      document.getElementById('val-sens')!.textContent = `${this.settings.sensitivity.toFixed(2)}x`;
      saveSettings(this.settings);
    });

    const volSlider = document.getElementById('opt-vol') as HTMLInputElement;
    volSlider.addEventListener('input', () => {
      this.settings.volume = parseFloat(volSlider.value);
      this.settings.soundEnabled = this.settings.volume > 0;
      this.audio.unlock();
      this.audio.setConfig(this.settings.soundEnabled, this.settings.volume);
      this.syncSliderStyle(volSlider);
      document.getElementById('val-vol')!.textContent = `${Math.round(this.settings.volume * 100)}%`;
      this.syncSettingsUI();
      saveSettings(this.settings);
    });

    const invertCheck = document.getElementById('opt-invert') as HTMLInputElement;
    invertCheck.addEventListener('change', () => {
      this.settings.invertPitch = invertCheck.checked;
      this.input.updateSettings(this.settings);
      saveSettings(this.settings);
    });

    const mouseCheck = document.getElementById('opt-mouse') as HTMLInputElement;
    mouseCheck.addEventListener('change', () => {
      this.settings.mouseSteer = mouseCheck.checked;
      this.input.updateSettings(this.settings);
      saveSettings(this.settings);
    });

    const cloudsCheck = document.getElementById('opt-clouds') as HTMLInputElement;
    cloudsCheck.addEventListener('change', () => {
      this.settings.showClouds = cloudsCheck.checked;
      this.sky.applyQuality(this.quality.cloudCount, this.settings.showClouds);
      saveSettings(this.settings);
    });
  }

  private bindSegmented(containerId: string, onSelect: (val: string) => void): void {
    const group = document.getElementById(containerId);
    if (!group) return;
    const buttons = group.querySelectorAll<HTMLButtonElement>('button');
    buttons.forEach((btn) => {
      btn.addEventListener('click', () => {
        buttons.forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        onSelect(btn.dataset.val ?? '');
      });
    });
  }

  private syncSliderStyle(slider: HTMLInputElement): void {
    slider.style.setProperty('--attr-min', slider.min || '0');
    slider.style.setProperty('--attr-max', slider.max || '100');
    slider.style.setProperty('--control-value', slider.value);
  }

  private updateTodLabel(): void {
    const totalMins = Math.round(this.settings.timeOfDay * 60) % 1440;
    const hh = Math.floor(totalMins / 60).toString().padStart(2, '0');
    const mm = (totalMins % 60).toString().padStart(2, '0');
    document.getElementById('val-tod')!.textContent = `${hh}:${mm}`;
  }

  private syncSettingsUI(): void {
    const setSeg = (id: string, val: string) => {
      document.querySelectorAll<HTMLButtonElement>(`#${id} button`).forEach((b) => {
        b.classList.toggle('active', b.dataset.val === val);
      });
    };
    setSeg('seg-assist', this.settings.flightAssist);
    setSeg('seg-quality', this.settings.quality);
    setSeg('seg-units', this.settings.units);

    const todSlider = document.getElementById('opt-tod') as HTMLInputElement;
    todSlider.value = `${this.settings.timeOfDay}`;
    this.syncSliderStyle(todSlider);
    this.updateTodLabel();

    const sensSlider = document.getElementById('opt-sens') as HTMLInputElement;
    sensSlider.value = `${this.settings.sensitivity}`;
    this.syncSliderStyle(sensSlider);
    document.getElementById('val-sens')!.textContent = `${this.settings.sensitivity.toFixed(2)}x`;

    const volSlider = document.getElementById('opt-vol') as HTMLInputElement;
    volSlider.value = `${this.settings.volume}`;
    this.syncSliderStyle(volSlider);
    document.getElementById('val-vol')!.textContent = `${Math.round(this.settings.volume * 100)}%`;

    (document.getElementById('opt-invert') as HTMLInputElement).checked = this.settings.invertPitch;
    (document.getElementById('opt-mouse') as HTMLInputElement).checked = this.settings.mouseSteer;
    (document.getElementById('opt-clouds') as HTMLInputElement).checked = this.settings.showClouds;

    this.elBtnMute.textContent = this.settings.soundEnabled ? 'Audio' : 'Muted';
    this.elBtnMute.classList.toggle('active', this.settings.soundEnabled);

    document.querySelectorAll<HTMLButtonElement>('.weather-chip').forEach((chip) => {
      chip.classList.toggle('active', chip.dataset.weather === this.settings.weather);
    });
  }

  private refreshBestTimes(): void {
    const times = loadBestTimes();
    (['coastal', 'alpine', 'spiral'] as CourseId[]).forEach((id) => {
      const el = document.querySelector<HTMLElement>(`[data-best="${id}"]`);
      if (!el) return;
      const best = times[id];
      el.textContent = best !== undefined ? `Best ${formatTime(best)}` : `${this.courses[id].gates.length} Gates`;
    });
  }

  private applyQualityPreset(preset: QualityPreset): void {
    this.quality = resolveQuality(preset);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.quality.dprCap));
    this.renderer.shadowMap.enabled = this.quality.shadowsEnabled;
    this.sunLight.castShadow = this.quality.shadowsEnabled;
    if (this.sunLight.shadow.mapSize.x !== this.quality.shadowMapSize) {
      this.sunLight.shadow.mapSize.set(this.quality.shadowMapSize, this.quality.shadowMapSize);
      this.sunLight.shadow.map?.dispose();
      this.sunLight.shadow.map = null;
    }
    this.sky.applyQuality(this.quality.cloudCount, this.settings.showClouds);
    this.water.setSegments(this.quality.waterSegments);
    this.terrain.applyQuality(this.quality.chunkRadius, this.quality.chunkSegments, this.quality.propDensity);
    this.terrain.prewarm(this.physics.position.x, this.physics.position.z);
    this.particles.setBudgetScale(this.quality.particleScale);
  }

  private setWeather(preset: WeatherPreset): void {
    this.settings.weather = preset;
    this.settings.timeOfDay = WEATHER_PRESETS[preset].timeOfDay;
    this.renderer.toneMappingExposure = WEATHER_PRESETS[preset].exposure;
    saveSettings(this.settings);
    this.syncSettingsUI();
  }

  private cycleCamera(): void {
    const idx = CAMERA_ORDER.indexOf(this.cameraMode);
    this.cameraMode = CAMERA_ORDER[(idx + 1) % CAMERA_ORDER.length];
    this.elBtnCamera.textContent = CAMERA_LABELS[this.cameraMode];
    this.aircraft.setCockpitVisibility(this.cameraMode === 'cockpit');
  }

  private togglePause(): void {
    this.paused = !this.paused;
    this.elPauseOverlay.hidden = !this.paused;
    if (this.paused) {
      this.audio.pause();
    } else {
      this.audio.resume();
      this.lastTs = performance.now();
    }
  }

  private toggleFullscreen(): void {
    const doc = document as Document & { webkitFullscreenElement?: Element; webkitExitFullscreen?: () => Promise<void> };
    const el = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => Promise<void> };
    if (!document.fullscreenElement && !doc.webkitFullscreenElement) {
      (el.requestFullscreen?.() ?? el.webkitRequestFullscreen?.())?.catch(() => undefined);
    } else {
      (document.exitFullscreen?.() ?? doc.webkitExitFullscreen?.())?.catch(() => undefined);
    }
  }

  private startMode(mode: 'free' | CourseId): void {
    this.selectedLauncherMode = mode;
    this.inFlight = true;
    this.paused = false;
    this.autopilot = false;
    this.elBtnAutopilot.classList.remove('active');
    this.elTitleOverlay.classList.add('hidden');
    this.elPauseOverlay.hidden = true;
    this.input.setEnabled(true);
    this.canvas.focus();

    if (mode === 'free') {
      this.gameMode = 'free';
      this.activeCourse = null;
      this.race.active = false;
      this.race.finished = false;
      this.courseRenderer.clear();
      this.physics.reset(new THREE.Vector3(0, 86, 120), 0, 74);
    } else {
      this.gameMode = 'race';
      const course = this.courses[mode];
      this.activeCourse = course;
      this.courseRenderer.loadCourse(course, true);
      const bests = loadBestTimes();
      this.race = {
        active: true,
        courseId: mode,
        courseName: course.name,
        currentGateIndex: 0,
        totalGates: course.gates.length,
        elapsed: 0,
        finished: false,
        bestTime: bests[mode] ?? null,
        lastSplitDelta: null,
        combo: 0,
        comboTimer: 0,
        score: 0,
        ringsMissed: 0,
        countdown: 0,
        nextGateDist: 0,
        nextGateBearingDeg: 0,
        nextGateAltDelta: 0,
        medal: null,
      };
      this.physics.reset(course.spawnPos, course.spawnYaw, 80);
    }
    this.aircraft.resetTrails();
    this.particles.clear();
    this.cameraMode = 'chase';
    this.elBtnCamera.textContent = CAMERA_LABELS.chase;
    this.aircraft.setCockpitVisibility(false);
    this.terrain.prewarm(this.physics.position.x, this.physics.position.z);
  }

  private relaunch(): void {
    this.startMode(this.gameMode === 'free' ? 'free' : this.race.courseId);
  }

  private returnToMenu(): void {
    this.inFlight = false;
    this.paused = false;
    this.autopilot = false;
    this.race.active = false;
    this.race.finished = false;
    this.elTitleOverlay.classList.remove('hidden');
    this.elPauseOverlay.hidden = true;
    this.input.setEnabled(false);
    this.courseRenderer.setVisible(false);
    this.cameraMode = 'chase';
    this.aircraft.setCockpitVisibility(false);
    this.refreshBestTimes();
    if (this.physics.crashed) {
      this.physics.reset(new THREE.Vector3(0, 88, 120), 0, 74);
      this.aircraft.resetTrails();
    }
  }

  private updateRace(dt: number): void {
    if (!this.race.active || !this.activeCourse || this.race.finished || !this.inFlight) return;

    this.race.elapsed += dt;
    if (this.race.comboTimer > 0) {
      this.race.comboTimer = Math.max(0, this.race.comboTimer - dt);
      if (this.race.comboTimer === 0) this.race.combo = 0;
    }

    const gate = this.activeCourse.gates[this.race.currentGateIndex];
    if (!gate) return;

    const dist = this.physics.position.distanceTo(gate.position);
    this.race.nextGateDist = dist;
    this.race.nextGateAltDelta = gate.position.y - this.physics.position.y;

    // Generous trigger radius for joyful high-speed dives through rings
    if (dist < gate.radius + 9.5) {
      this.race.combo = this.race.comboTimer > 0 ? this.race.combo + 1 : 1;
      this.race.comboTimer = 9.0;
      const bonus = Math.round(100 * this.race.combo + (this.physics.boosting ? 75 : 0));
      this.race.score += bonus;
      this.physics.boostEnergy = Math.min(1, this.physics.boostEnergy + 0.35);

      this.particles.emitBurst(gate.position.x, gate.position.y, gate.position.z, 64, 0xffd166, 38);
      this.audio.playRingChime(this.race.combo);
      this.camShake = Math.max(this.camShake, 0.35);

      this.race.currentGateIndex += 1;
      if (this.race.currentGateIndex >= this.activeCourse.gates.length) {
        this.race.finished = true;
        const m = this.activeCourse.medals;
        if (this.race.elapsed <= m.platinum) this.race.medal = 'platinum';
        else if (this.race.elapsed <= m.gold) this.race.medal = 'gold';
        else if (this.race.elapsed <= m.silver) this.race.medal = 'silver';
        else this.race.medal = 'bronze';

        const isNewBest = saveBestTime(this.activeCourse.id, this.race.elapsed);
        if (isNewBest || this.race.bestTime === null) {
          this.race.bestTime = this.race.elapsed;
        }
        this.audio.playFinishFanfare();
        this.refreshBestTimes();
      }
    }
  }

  private computeWaypointScreenPos(): { x: number; y: number; inFront: boolean; visible: boolean } | null {
    if (!this.race.active || !this.activeCourse || this.race.finished) return null;
    const gate = this.activeCourse.gates[this.race.currentGateIndex];
    if (!gate) return null;

    this.tmpProj.copy(gate.position).project(this.camera);
    const inFront = this.tmpProj.z < 1;
    const w = window.innerWidth;
    const h = window.innerHeight;
    let sx = (this.tmpProj.x * 0.5 + 0.5) * w;
    let sy = (-this.tmpProj.y * 0.5 + 0.5) * h;

    if (!inFront) {
      sx = w - sx;
      sy = h - sy;
    }

    const margin = 48;
    const onScreen = inFront && sx > margin && sx < w - margin && sy > margin && sy < h - margin;
    if (!inFront) {
      // Pin behind-aircraft marker cleanly to the bottom edge so it never covers the tail
      sx = Math.max(margin + 120, Math.min(w - margin - 120, sx));
      sy = h - margin - 26;
    } else {
      sx = Math.max(margin, Math.min(w - margin, sx));
      sy = Math.max(margin + 42, Math.min(h - margin, sy));
    }
    return { x: sx, y: sy, inFront, visible: !onScreen };
  }

  private updateCamera(dt: number, boost: boolean, speed: number, inputX: number): void {
    const pos = this.physics.position;
    const q = this.physics.quaternion;
    this.tmpForward.set(0, 0, -1).applyQuaternion(q);
    this.tmpUp.set(0, 1, 0).applyQuaternion(q);

    if (!this.inFlight) {
      // Sweeping hero camera framing the full aircraft clearly above the bottom launcher card
      const ang = Math.sin(this.simTime * 0.22) * 0.38;
      this.tmpCamOffset.set(Math.sin(ang) * 15, 2.8, Math.cos(ang) * 17);
      this.tmpCamOffset.applyQuaternion(q);
      this.tmpCamTargetPos.copy(pos).add(this.tmpCamOffset);
      this.tmpCamLookAt.copy(pos).addScaledVector(this.tmpForward, 14).addScaledVector(this.tmpUp, -8.5);
      this.camera.position.lerp(this.tmpCamTargetPos, 1 - Math.exp(-3.5 * dt));
      this.camera.lookAt(this.tmpCamLookAt);
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, 58, dt * 3);
      this.camera.updateProjectionMatrix();
      return;
    }

    const targetFov = THREE.MathUtils.clamp(60 + (speed - 65) * 0.16 + (boost ? 9 : 0), 58, 84);
    this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, targetFov, 1 - Math.exp(-6 * dt));
    this.camera.updateProjectionMatrix();

    if (this.cameraMode === 'cockpit') {
      this.tmpCamOffset.copy(this.aircraft.cockpitAnchor).applyQuaternion(q);
      this.camera.position.copy(pos).add(this.tmpCamOffset);
      this.tmpCamLookAt.copy(this.camera.position).addScaledVector(this.tmpForward, 120);
      this.camera.up.copy(this.tmpUp);
      this.camera.lookAt(this.tmpCamLookAt);
    } else if (this.cameraMode === 'orbit') {
      const ang = this.simTime * 0.32 + inputX * 2.2;
      this.tmpCamTargetPos.set(
        pos.x + Math.sin(ang) * 28,
        pos.y + 8.5,
        pos.z + Math.cos(ang) * 28
      );
      this.camera.position.lerp(this.tmpCamTargetPos, 1 - Math.exp(-5 * dt));
      this.camera.up.set(0, 1, 0);
      this.camera.lookAt(pos);
    } else {
      const dist = this.cameraMode === 'far' ? 28 : 17.5;
      const lift = this.cameraMode === 'far' ? 7.2 : 4.8;
      this.tmpCamTargetPos
        .copy(pos)
        .addScaledVector(this.tmpForward, -dist)
        .addScaledVector(this.tmpUp, lift);
      const followRate = 1 - Math.exp(-7.8 * dt);
      this.camera.position.lerp(this.tmpCamTargetPos, followRate);
      this.tmpCamLookAt.copy(pos).addScaledVector(this.tmpForward, 26);
      this.camera.up.set(0, 1, 0).lerp(this.tmpUp, 0.22).normalize();
      this.camera.lookAt(this.tmpCamLookAt);
    }

    // Subtle tactile camera vibration during afterburner, turbulence, or impact
    const shakeMag = this.camShake + (boost ? 0.09 : 0);
    if (shakeMag > 0.005) {
      this.camera.position.x += (Math.random() - 0.5) * shakeMag * 0.8;
      this.camera.position.y += (Math.random() - 0.5) * shakeMag * 0.8;
      this.camShake = Math.max(0, this.camShake - dt * 1.8);
    }
  }

  private loop = (ts: number): void => {
    this.rafId = requestAnimationFrame(this.loop);
    if (this.tabHidden || this.contextLost) return;

    const rawDt = (ts - this.lastTs) / 1000;
    this.lastTs = ts;
    const dt = Math.min(0.05, Math.max(0.001, rawDt));

    const weather = WEATHER_PRESETS[this.settings.weather];
    const isAuto = !this.inFlight || this.autopilot || this.race.finished;
    const inputState = this.input.poll(dt);

    if (!this.paused) {
      this.simTime += dt;
      const telemetry = this.physics.step(
        dt,
        this.simTime,
        inputState,
        this.settings.flightAssist,
        weather.stormFactor,
        this.settings.sensitivity,
        isAuto,
        {
          onBounce: (x, y, z, overWater) => {
            this.particles.emitBurst(x, y, z, 24, overWater ? 0xbceeff : 0xd2bc8c, 18);
            this.camShake = Math.max(this.camShake, 0.5);
          },
          onCrash: (x, y, z) => {
            this.particles.emitBurst(x, y, z, 95, 0xff7b29, 44);
            this.particles.emitBurst(x, y, z, 40, 0x333333, 22);
            this.audio.playCrash();
            this.camShake = 1.6;
          },
        }
      );

      // Update aircraft model & exhaust/water FX
      this.aircraft.root.position.copy(this.physics.position);
      this.aircraft.root.quaternion.copy(this.physics.quaternion);
      telemetry.inCloud = this.sky.isPointInCloud(telemetry.posX, telemetry.posY, telemetry.posZ);

      this.aircraft.updateVisuals(
        this.simTime,
        dt,
        inputState.pitch,
        inputState.roll,
        inputState.yaw,
        telemetry.throttle,
        telemetry.boosting,
        telemetry.airspeed,
        telemetry.gForce,
        telemetry.inCloud,
        telemetry.crashed
      );

      // Emit turbine sparks & low-altitude ocean spray
      if (!telemetry.crashed) {
        this.tmpForward.set(0, 0, -1).applyQuaternion(this.physics.quaternion);
        this.particles.emitExhaust(
          telemetry.posX - this.tmpForward.x * 3.4,
          telemetry.posY - this.tmpForward.y * 3.4,
          telemetry.posZ - this.tmpForward.z * 3.4,
          this.tmpForward.x,
          this.tmpForward.y,
          this.tmpForward.z,
          telemetry.boosting
        );
        if (telemetry.skimmingWater) {
          this.particles.emitWaterSpray(telemetry.posX, telemetry.posZ, telemetry.velX, telemetry.velZ);
        }
      }

      this.particles.update(dt);
      this.updateRace(dt);
      this.courseRenderer.update(this.simTime, this.race.currentGateIndex, this.race.finished);
      this.updateCamera(dt, telemetry.boosting, telemetry.airspeed, inputState.freeLookX);

      // Update streaming procedural terrain & props around aircraft
      this.terrain.update(telemetry.posX, telemetry.posZ, this.simTime, dt);

      // Dynamic sky, sun arc, clouds & matching fog
      const lighting = this.sky.update(this.simTime, dt, this.camera.position, this.settings.timeOfDay, weather);
      this.fog.color.copy(lighting.fogColor);
      this.fog.density = weather.fogDensity * this.quality.fogScale;
      this.hemiLight.color.copy(lighting.horizonColor).lerp(new THREE.Color(0xffffff), 0.35);
      this.hemiLight.groundColor.copy(lighting.groundBounceColor);
      this.hemiLight.intensity = lighting.hemiIntensity;

      this.sunLight.color.copy(lighting.sunColor);
      this.sunLight.intensity = lighting.sunIntensity;
      // Anchor shadow camera cleanly around aircraft
      this.tmpSunTarget.copy(this.physics.position);
      this.sunLight.target.position.copy(this.tmpSunTarget);
      this.sunLight.position.copy(this.tmpSunTarget).addScaledVector(lighting.sunDirection, 190);

      // Animated Fresnel ocean plane
      this.water.update(this.simTime, this.camera.position, lighting, this.fog.density, weather.stormFactor);

      // Audio & HUD
      this.audio.update(telemetry, dt, this.paused);
      this.hud.update(
        telemetry,
        this.race,
        this.activeCourse,
        this.settings,
        this.inFlight,
        this.autopilot,
        this.computeWaypointScreenPos()
      );
    } else {
      // Keep lighting/sky/clouds responsive while scrubbing Time-of-Day inside paused Settings!
      const lighting = this.sky.update(this.simTime, 0, this.camera.position, this.settings.timeOfDay, weather);
      this.fog.color.copy(lighting.fogColor);
      this.fog.density = weather.fogDensity * this.quality.fogScale;
      this.hemiLight.color.copy(lighting.horizonColor).lerp(new THREE.Color(0xffffff), 0.35);
      this.hemiLight.groundColor.copy(lighting.groundBounceColor);
      this.hemiLight.intensity = lighting.hemiIntensity;
      this.sunLight.color.copy(lighting.sunColor);
      this.sunLight.intensity = lighting.sunIntensity;
      this.tmpSunTarget.copy(this.physics.position);
      this.sunLight.target.position.copy(this.tmpSunTarget);
      this.sunLight.position.copy(this.tmpSunTarget).addScaledVector(lighting.sunDirection, 190);
      this.water.update(this.simTime, this.camera.position, lighting, this.fog.density, weather.stormFactor);
    }

    this.renderer.render(this.scene, this.camera);
  };

  public dispose(): void {
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.handleResize);
    this.input.dispose();
    this.renderer.dispose();
  }
}

window.addEventListener('DOMContentLoaded', () => {
  new AetherwingApp();
});
