import { sampleTerrainHeight } from '../core/noise.ts';
import type { AircraftTelemetry, RaceState, SimSettings } from '../core/types.ts';
import { SEA_LEVEL } from '../core/types.ts';
import type { CourseDefinition } from '../world/courses.ts';

export class HudRenderer {
  private readonly horizonCanvas: HTMLCanvasElement;
  private readonly horizonCtx: CanvasRenderingContext2D | null;
  private readonly radarCanvas: HTMLCanvasElement;
  private readonly radarCtx: CanvasRenderingContext2D | null;

  // Offscreen cached radar terrain patch so we only re-sample when moving > 40m
  private readonly radarPatch = document.createElement('canvas');
  private readonly radarPatchCtx: CanvasRenderingContext2D | null;
  private lastRadarX = Number.NaN;
  private lastRadarZ = Number.NaN;
  private readonly radarRange = 1400; // meters radius shown

  // DOM readouts
  private readonly elSpeed: HTMLElement;
  private readonly elSpeedUnit: HTMLElement;
  private readonly elAlt: HTMLElement;
  private readonly elAgl: HTMLElement;
  private readonly elHeading: HTMLElement;
  private readonly elVsi: HTMLElement;
  private readonly elGforce: HTMLElement;
  private readonly elThrottleBar: HTMLElement;
  private readonly elThrottleVal: HTMLElement;
  private readonly elBoostBar: HTMLElement;
  private readonly elBoostVal: HTMLElement;
  private readonly elStatusStack: HTMLElement;
  private readonly elRaceHud: HTMLElement;
  private readonly elRaceTime: HTMLElement;
  private readonly elRaceGate: HTMLElement;
  private readonly elRaceScore: HTMLElement;
  private readonly elRaceDist: HTMLElement;
  private readonly elRaceSplit: HTMLElement;
  private readonly elWaypointArrow: HTMLElement;
  private readonly elSpeedVignette: HTMLElement;
  private readonly elCloudVignette: HTMLElement;
  private readonly elCrashOverlay: HTMLElement;
  private readonly elFinishOverlay: HTMLElement;
  private readonly elFinishTitle: HTMLElement;
  private readonly elFinishTime: HTMLElement;
  private readonly elFinishMedal: HTMLElement;
  private readonly elFinishBest: HTMLElement;
  private readonly elHudRoot: HTMLElement;

  constructor() {
    this.horizonCanvas = document.getElementById('hud-horizon') as HTMLCanvasElement;
    this.horizonCtx = this.horizonCanvas.getContext('2d');
    this.radarCanvas = document.getElementById('hud-radar') as HTMLCanvasElement;
    this.radarCtx = this.radarCanvas.getContext('2d');

    this.radarPatch.width = 96;
    this.radarPatch.height = 96;
    this.radarPatchCtx = this.radarPatch.getContext('2d');

    this.elSpeed = document.getElementById('hud-speed')!;
    this.elSpeedUnit = document.getElementById('hud-speed-unit')!;
    this.elAlt = document.getElementById('hud-alt')!;
    this.elAgl = document.getElementById('hud-agl')!;
    this.elHeading = document.getElementById('hud-heading')!;
    this.elVsi = document.getElementById('hud-vsi')!;
    this.elGforce = document.getElementById('hud-gforce')!;
    this.elThrottleBar = document.getElementById('hud-throttle-fill')!;
    this.elThrottleVal = document.getElementById('hud-throttle-val')!;
    this.elBoostBar = document.getElementById('hud-boost-fill')!;
    this.elBoostVal = document.getElementById('hud-boost-val')!;
    this.elStatusStack = document.getElementById('hud-alerts')!;
    this.elRaceHud = document.getElementById('hud-race')!;
    this.elRaceTime = document.getElementById('race-time')!;
    this.elRaceGate = document.getElementById('race-gate')!;
    this.elRaceScore = document.getElementById('race-score')!;
    this.elRaceDist = document.getElementById('race-dist')!;
    this.elRaceSplit = document.getElementById('race-split')!;
    this.elWaypointArrow = document.getElementById('hud-waypoint-arrow')!;
    this.elSpeedVignette = document.getElementById('fx-speed')!;
    this.elCloudVignette = document.getElementById('fx-cloud')!;
    this.elCrashOverlay = document.getElementById('crash-overlay')!;
    this.elFinishOverlay = document.getElementById('finish-overlay')!;
    this.elFinishTitle = document.getElementById('finish-course')!;
    this.elFinishTime = document.getElementById('finish-time')!;
    this.elFinishMedal = document.getElementById('finish-medal')!;
    this.elFinishBest = document.getElementById('finish-best')!;
    this.elHudRoot = document.getElementById('hud-layer')!;

    this.resize();
  }

  public resize(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const hSize = 320;
    this.horizonCanvas.width = Math.round(hSize * dpr);
    this.horizonCanvas.height = Math.round(hSize * dpr);
    this.horizonCanvas.style.width = `${hSize}px`;
    this.horizonCanvas.style.height = `${hSize}px`;
    if (this.horizonCtx) {
      this.horizonCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    const rSize = 148;
    this.radarCanvas.width = Math.round(rSize * dpr);
    this.radarCanvas.height = Math.round(rSize * dpr);
    this.radarCanvas.style.width = `${rSize}px`;
    this.radarCanvas.style.height = `${rSize}px`;
    if (this.radarCtx) {
      this.radarCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
  }

  public update(
    t: AircraftTelemetry,
    race: RaceState,
    course: CourseDefinition | null,
    settings: SimSettings,
    inFlight: boolean,
    autopilot: boolean,
    waypointScreenPos: { x: number; y: number; inFront: boolean; visible: boolean } | null
  ): void {
    this.elHudRoot.classList.toggle('hud-hidden', !inFlight || !settings.showHud);
    this.elCrashOverlay.hidden = !inFlight || !t.crashed;
    this.elFinishOverlay.hidden = !inFlight || !race.finished;

    // Screen-space atmospheric feedback even if minimal HUD is toggled
    const speedIntensity = inFlight
      ? Math.max(0, Math.min(1, (t.airspeed - 102) / 68)) + (t.boosting ? 0.32 : 0)
      : 0;
    this.elSpeedVignette.style.opacity = `${Math.min(0.85, speedIntensity * 0.72)}`;
    this.elCloudVignette.style.opacity = inFlight && t.inCloud ? '0.52' : '0';

    if (!inFlight || !settings.showHud) {
      this.elWaypointArrow.hidden = true;
      return;
    }

    // Numeric telemetry
    const speedVal = settings.units === 'knots' ? t.airspeed * 1.94384 : t.airspeed * 3.6;
    this.elSpeed.textContent = `${Math.round(speedVal)}`;
    this.elSpeedUnit.textContent = settings.units === 'knots' ? 'KTS' : 'KM/H';
    this.elAlt.textContent = `${Math.round(t.altitude)}`;
    this.elAgl.textContent = `${Math.round(t.agl)}`;
    this.elAgl.classList.toggle('warn', t.agl < 26);

    const hdg = Math.round(t.headingDeg) % 360;
    this.elHeading.textContent = `${hdg.toString().padStart(3, '0')}° ${cardinalOf(hdg)}`;
    const vsiSign = t.verticalSpeed >= 0 ? '+' : '';
    this.elVsi.textContent = `${vsiSign}${t.verticalSpeed.toFixed(1)} m/s`;
    this.elGforce.textContent = `${t.gForce.toFixed(1)}G`;
    this.elGforce.classList.toggle('warn', Math.abs(t.gForce) > 4.5);

    const thPct = Math.round(t.throttle * 100);
    this.elThrottleBar.style.transform = `scaleY(${t.throttle.toFixed(3)})`;
    this.elThrottleVal.textContent = `${thPct}%`;

    const bsPct = Math.round(t.boostEnergy * 100);
    this.elBoostBar.style.transform = `scaleY(${t.boostEnergy.toFixed(3)})`;
    this.elBoostBar.classList.toggle('boosting', t.boosting);
    this.elBoostVal.textContent = `${bsPct}%`;

    // Status pills (only shown when active)
    const pills: string[] = [];
    if (autopilot) pills.push('<span class="status-pill info">AUTOPILOT</span>');
    if (t.boosting) pills.push('<span class="status-pill boost">AFTERBURNER</span>');
    if (t.stalling) pills.push('<span class="status-pill danger">STALL</span>');
    if (t.agl < 22 && !t.skimmingWater && !t.crashed) pills.push('<span class="status-pill danger">PULL UP</span>');
    if (t.skimmingWater) pills.push('<span class="status-pill cyan">WATER SKIM</span>');
    if (t.groundEffect && !t.skimmingWater) pills.push('<span class="status-pill info">GROUND EFFECT</span>');
    if (t.thermalStrength > 2.2) pills.push(`<span class="status-pill green">THERMAL +${t.thermalStrength.toFixed(0)}</span>`);
    const nextHtml = pills.join('');
    if (this.elStatusStack.innerHTML !== nextHtml) {
      this.elStatusStack.innerHTML = nextHtml;
    }

    // Race HUD
    this.elRaceHud.hidden = !race.active;
    if (race.active) {
      this.elRaceTime.textContent = formatTime(race.elapsed);
      this.elRaceGate.textContent = `${Math.min(race.currentGateIndex + 1, race.totalGates)} / ${race.totalGates}`;
      this.elRaceScore.textContent = `${race.score}`;
      this.elRaceDist.textContent = `${Math.round(race.nextGateDist)} m`;
      if (race.combo > 1) {
        this.elRaceSplit.textContent = `${race.combo}x COMBO`;
        this.elRaceSplit.hidden = false;
      } else {
        this.elRaceSplit.hidden = true;
      }
      if (race.finished) {
        this.elFinishTitle.textContent = race.courseName;
        this.elFinishTime.textContent = formatTime(race.elapsed);
        this.elFinishMedal.textContent = race.medal ? race.medal.toUpperCase() : 'COMPLETE';
        this.elFinishMedal.dataset.medal = race.medal ?? 'bronze';
        this.elFinishBest.textContent = race.bestTime !== null ? `Best: ${formatTime(race.bestTime)}` : '';
      }
    }

    // Floating screen-space diamond marker toward next sky ring
    if (race.active && !race.finished && waypointScreenPos?.visible) {
      this.elWaypointArrow.hidden = false;
      this.elWaypointArrow.style.transform = `translate(${waypointScreenPos.x.toFixed(1)}px, ${waypointScreenPos.y.toFixed(1)}px) translate(-50%, -50%)`;
      this.elWaypointArrow.classList.toggle('behind', !waypointScreenPos.inFront);
      this.elWaypointArrow.textContent = `${Math.round(race.nextGateDist)}m`;
    } else {
      this.elWaypointArrow.hidden = true;
    }

    this.drawArtificialHorizon(t);
    this.drawRadar(t, race, course);
  }

  private drawArtificialHorizon(t: AircraftTelemetry): void {
    const ctx = this.horizonCtx;
    if (!ctx) return;
    const size = 320;
    const cx = size / 2;
    const cy = size / 2;
    ctx.clearRect(0, 0, size, size);

    ctx.save();
    ctx.translate(cx, cy);

    // Subtle circular clip for pitch ladder
    ctx.beginPath();
    ctx.arc(0, 0, 126, 0, Math.PI * 2);
    ctx.clip();

    const rollRad = (t.rollDeg * Math.PI) / 180;
    const pitchPxPerDeg = 2.6;
    ctx.rotate(-rollRad);
    ctx.translate(0, t.pitchDeg * pitchPxPerDeg);

    // Horizon reference line
    ctx.strokeStyle = 'rgba(186, 238, 255, 0.72)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(-110, 0);
    ctx.lineTo(-26, 0);
    ctx.moveTo(26, 0);
    ctx.lineTo(110, 0);
    ctx.stroke();

    // Pitch rungs every 10°
    ctx.font = '600 9px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillStyle = 'rgba(224, 244, 255, 0.75)';
    ctx.textBaseline = 'middle';
    for (let deg = -50; deg <= 50; deg += 10) {
      if (deg === 0) continue;
      const y = -deg * pitchPxPerDeg;
      const half = deg % 20 === 0 ? 34 : 22;
      ctx.strokeStyle = deg > 0 ? 'rgba(186, 238, 255, 0.45)' : 'rgba(255, 200, 140, 0.45)';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      if (deg < 0) ctx.setLineDash([4, 3]);
      else ctx.setLineDash([]);
      ctx.moveTo(-half, y);
      ctx.lineTo(-10, y);
      ctx.moveTo(10, y);
      ctx.lineTo(half, y);
      ctx.stroke();
      ctx.setLineDash([]);
      if (Math.abs(deg) <= 40) {
        ctx.textAlign = 'right';
        ctx.fillText(`${deg}`, -half - 4, y);
        ctx.textAlign = 'left';
        ctx.fillText(`${deg}`, half + 4, y);
      }
    }
    ctx.restore();

    // Fixed aircraft bore-sight reticle in center
    ctx.strokeStyle = 'rgba(255, 209, 102, 0.92)';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(cx - 18, cy);
    ctx.lineTo(cx - 7, cy);
    ctx.lineTo(cx - 7, cy + 4);
    ctx.moveTo(cx + 18, cy);
    ctx.lineTo(cx + 7, cy);
    ctx.lineTo(cx + 7, cy + 4);
    ctx.stroke();
    ctx.fillStyle = 'rgba(255, 209, 102, 0.95)';
    ctx.beginPath();
    ctx.arc(cx, cy, 2, 0, Math.PI * 2);
    ctx.fill();

    // Subtle bank angle arc at top
    ctx.save();
    ctx.translate(cx, cy);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(0, 0, 134, -Math.PI * 0.72, -Math.PI * 0.28);
    ctx.stroke();

    const bankPtr = THREE_CLAMP(-rollRad, -0.75, 0.75);
    ctx.rotate(bankPtr);
    ctx.fillStyle = '#ffd166';
    ctx.beginPath();
    ctx.moveTo(0, -134);
    ctx.lineTo(-4, -141);
    ctx.lineTo(4, -141);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  private drawRadar(t: AircraftTelemetry, race: RaceState, course: CourseDefinition | null): void {
    const ctx = this.radarCtx;
    if (!ctx) return;
    const size = 148;
    const r = size / 2;

    // Re-bake terrain elevation patch when moving > 45m
    if (
      Number.isNaN(this.lastRadarX) ||
      Math.hypot(t.posX - this.lastRadarX, t.posZ - this.lastRadarZ) > 45
    ) {
      this.lastRadarX = t.posX;
      this.lastRadarZ = t.posZ;
      this.bakeRadarPatch(t.posX, t.posZ);
    }

    ctx.clearRect(0, 0, size, size);
    ctx.save();
    ctx.beginPath();
    ctx.arc(r, r, r - 2, 0, Math.PI * 2);
    ctx.clip();

    // Draw north-up or heading-up terrain patch
    ctx.save();
    ctx.translate(r, r);
    ctx.rotate((-t.headingDeg * Math.PI) / 180);
    const offsetScale = size / (this.radarRange * 2);
    const dx = (this.lastRadarX - t.posX) * offsetScale;
    const dz = (this.lastRadarZ - t.posZ) * offsetScale;
    ctx.drawImage(this.radarPatch, dx - r, dz - r, size, size);
    ctx.restore();

    // Concentric range rings
    ctx.strokeStyle = 'rgba(186, 238, 255, 0.22)';
    ctx.lineWidth = 1;
    for (const frac of [0.33, 0.66]) {
      ctx.beginPath();
      ctx.arc(r, r, r * frac, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Forward field-of-view cone
    ctx.fillStyle = 'rgba(56, 232, 255, 0.1)';
    ctx.beginPath();
    ctx.moveTo(r, r);
    ctx.arc(r, r, r - 4, -Math.PI * 0.68, -Math.PI * 0.32);
    ctx.closePath();
    ctx.fill();

    // Race gate blips rotated to heading-up
    if (race.active && course) {
      const hRad = (-t.headingDeg * Math.PI) / 180;
      const cosH = Math.cos(hRad);
      const sinH = Math.sin(hRad);
      for (let i = Math.max(0, race.currentGateIndex - 1); i < course.gates.length; i++) {
        const g = course.gates[i];
        const wx = (g.position.x - t.posX) * offsetScale;
        const wz = (g.position.z - t.posZ) * offsetScale;
        const rx = wx * cosH - wz * sinH;
        const ry = wx * sinH + wz * cosH;
        const clampedLen = Math.hypot(rx, ry);
        const maxR = r - 9;
        const px = clampedLen > maxR ? r + (rx / clampedLen) * maxR : r + rx;
        const py = clampedLen > maxR ? r + (ry / clampedLen) * maxR : r + ry;

        if (i === race.currentGateIndex && !race.finished) {
          ctx.fillStyle = '#ffd166';
          ctx.beginPath();
          ctx.arc(px, py, 4.5, 0, Math.PI * 2);
          ctx.fill();
        } else if (i > race.currentGateIndex) {
          ctx.fillStyle = 'rgba(56, 232, 255, 0.78)';
          ctx.beginPath();
          ctx.arc(px, py, 2.8, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    // Center aircraft chevron
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(r, r - 7);
    ctx.lineTo(r + 5, r + 5);
    ctx.lineTo(r, r + 2);
    ctx.lineTo(r - 5, r + 5);
    ctx.closePath();
    ctx.fill();

    // North indicator dot on rim
    const nRad = (-t.headingDeg * Math.PI) / 180 - Math.PI / 2;
    const nx = r + Math.cos(nRad) * (r - 10);
    const ny = r + Math.sin(nRad) * (r - 10);
    ctx.font = '700 9px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = '#ffd166';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('N', nx, ny);

    ctx.restore();

    // Outer bezel
    ctx.strokeStyle = 'rgba(200, 238, 255, 0.42)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(r, r, r - 2, 0, Math.PI * 2);
    ctx.stroke();
  }

  private bakeRadarPatch(centerX: number, centerZ: number): void {
    const pCtx = this.radarPatchCtx;
    if (!pCtx) return;
    const w = this.radarPatch.width;
    const h = this.radarPatch.height;
    const img = pCtx.createImageData(w, h);
    const data = img.data;
    const step = (this.radarRange * 2) / w;

    for (let py = 0; py < h; py++) {
      const wz = centerZ - this.radarRange + py * step;
      for (let px = 0; px < w; px++) {
        const wx = centerX - this.radarRange + px * step;
        const elev = sampleTerrainHeight(wx, wz);
        const idx = (py * w + px) * 4;
        if (elev <= SEA_LEVEL) {
          const depth = Math.min(1, Math.abs(elev) / 60);
          data[idx] = Math.round(12 - depth * 6);
          data[idx + 1] = Math.round(46 - depth * 18);
          data[idx + 2] = Math.round(74 - depth * 20);
          data[idx + 3] = 215;
        } else if (elev < 14) {
          data[idx] = 165;
          data[idx + 1] = 152;
          data[idx + 2] = 112;
          data[idx + 3] = 220;
        } else if (elev < 82) {
          const t = (elev - 14) / 68;
          data[idx] = Math.round(52 + t * 34);
          data[idx + 1] = Math.round(118 + t * 22);
          data[idx + 2] = Math.round(72 - t * 8);
          data[idx + 3] = 230;
        } else if (elev < 126) {
          data[idx] = 118;
          data[idx + 1] = 126;
          data[idx + 2] = 132;
          data[idx + 3] = 235;
        } else {
          data[idx] = 220;
          data[idx + 1] = 230;
          data[idx + 2] = 240;
          data[idx + 3] = 240;
        }
      }
    }
    pCtx.putImageData(img, 0, 0);
  }
}

function THREE_CLAMP(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function cardinalOf(deg: number): string {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  return dirs[Math.round(deg / 45) % 8];
}

export function formatTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  const cs = Math.floor((sec % 1) * 100);
  return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}.${cs.toString().padStart(2, '0')}`;
}
