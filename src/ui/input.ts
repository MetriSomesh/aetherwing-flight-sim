import type { InputState, SimSettings } from '../core/types.ts';

export interface InputCallbacks {
  onFirstGesture?: () => void;
  onCameraCycle?: () => void;
  onReset?: () => void;
  onTogglePause?: () => void;
  onToggleHud?: () => void;
  onToggleAutopilot?: () => void;
  onToggleMouseSteer?: () => void;
  onWeatherHotkey?: (index: number) => void;
}

export class InputManager {
  private readonly keys = new Set<string>();
  private readonly canvas: HTMLElement;
  private readonly callbacks: InputCallbacks;
  private settings: SimSettings;

  // Pointer / Trackpad drag & optional hover steer
  private pointerDown = false;
  private pointerOriginX = 0;
  private pointerOriginY = 0;
  private pointerSteerX = 0;
  private pointerSteerY = 0;
  private mouseNormX = 0;
  private mouseNormY = 0;
  private wheelAccum = 0;
  private enabled = false;

  // Smooth analog output
  private pitchSmoothed = 0;
  private rollSmoothed = 0;
  private yawSmoothed = 0;

  constructor(canvas: HTMLElement, settings: SimSettings, callbacks: InputCallbacks) {
    this.canvas = canvas;
    this.settings = settings;
    this.callbacks = callbacks;
    this.bind();
  }

  public updateSettings(settings: SimSettings): void {
    this.settings = settings;
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.keys.clear();
      this.pointerDown = false;
      this.pointerSteerX = 0;
      this.pointerSteerY = 0;
    }
  }

  private bind(): void {
    window.addEventListener('keydown', this.handleKeyDown, { passive: false });
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);

    this.canvas.addEventListener('pointerdown', this.handlePointerDown);
    window.addEventListener('pointermove', this.handlePointerMove);
    window.addEventListener('pointerup', this.handlePointerUp);
    window.addEventListener('pointercancel', this.handlePointerUp);
    this.canvas.addEventListener('wheel', this.handleWheel, { passive: false });
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleBlur);
    this.canvas.removeEventListener('pointerdown', this.handlePointerDown);
    window.removeEventListener('pointermove', this.handlePointerMove);
    window.removeEventListener('pointerup', this.handlePointerUp);
    window.removeEventListener('pointercancel', this.handlePointerUp);
    this.canvas.removeEventListener('wheel', this.handleWheel);
  }

  private isTypingInControl(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;
    const tag = target.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
  }

  private handleKeyDown = (e: KeyboardEvent): void => {
    this.callbacks.onFirstGesture?.();

    // Never hijack OS shortcuts like Cmd+R / Cmd+W / Ctrl+R / Ctrl+Shift+I
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (this.isTypingInControl(e.target)) return;

    const code = e.code;
    if (
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight' ||
      code === 'Space'
    ) {
      e.preventDefault();
    }

    if (!e.repeat) {
      if (code === 'KeyC') this.callbacks.onCameraCycle?.();
      else if (code === 'KeyR') this.callbacks.onReset?.();
      else if (code === 'KeyP') this.callbacks.onTogglePause?.();
      else if (code === 'KeyH') this.callbacks.onToggleHud?.();
      else if (code === 'KeyG' || code === 'KeyL') this.callbacks.onToggleAutopilot?.();
      else if (code === 'KeyM') this.callbacks.onToggleMouseSteer?.();
      else if (code === 'Digit1') this.callbacks.onWeatherHotkey?.(0);
      else if (code === 'Digit2') this.callbacks.onWeatherHotkey?.(1);
      else if (code === 'Digit3') this.callbacks.onWeatherHotkey?.(2);
      else if (code === 'Digit4') this.callbacks.onWeatherHotkey?.(3);
    }

    this.keys.add(code);
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private handleBlur = (): void => {
    this.keys.clear();
    this.pointerDown = false;
    this.pointerSteerX = 0;
    this.pointerSteerY = 0;
  };

  private handlePointerDown = (e: PointerEvent): void => {
    this.callbacks.onFirstGesture?.();
    if (!this.enabled || e.button !== 0) return;
    this.pointerDown = true;
    this.pointerOriginX = e.clientX;
    this.pointerOriginY = e.clientY;
    this.pointerSteerX = 0;
    this.pointerSteerY = 0;
  };

  private handlePointerMove = (e: PointerEvent): void => {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    this.mouseNormX = ((e.clientX / w) * 2 - 1);
    this.mouseNormY = ((e.clientY / h) * 2 - 1);

    if (this.pointerDown && this.enabled) {
      const maxDrag = Math.min(w, h) * 0.16;
      this.pointerSteerX = Math.max(-1, Math.min(1, (e.clientX - this.pointerOriginX) / maxDrag));
      this.pointerSteerY = Math.max(-1, Math.min(1, (e.clientY - this.pointerOriginY) / maxDrag));
    }
  };

  private handlePointerUp = (): void => {
    this.pointerDown = false;
    this.pointerSteerX = 0;
    this.pointerSteerY = 0;
  };

  private handleWheel = (e: WheelEvent): void => {
    if (!this.enabled) return;
    e.preventDefault();
    // Smoothly handle both Windows notched wheel and MacBook inertial two-finger scroll
    const delta = Math.max(-60, Math.min(60, -e.deltaY));
    this.wheelAccum += delta * 0.018;
  };

  public poll(dt: number): InputState {
    const inv = this.settings.invertPitch ? -1 : 1;

    let rawPitch = 0;
    let rawRoll = 0;
    let rawYaw = 0;
    let throttleDelta = 0;
    let boost = false;
    let brake = false;
    let usingGamepad = false;

    if (this.enabled) {
      // Standard intuitive mapping: W/ArrowUp noses down in sim OR climbs in arcade unless inverted
      const upPressed = this.keys.has('KeyW') || this.keys.has('ArrowUp');
      const downPressed = this.keys.has('KeyS') || this.keys.has('ArrowDown');
      const leftPressed = this.keys.has('KeyA') || this.keys.has('ArrowLeft');
      const rightPressed = this.keys.has('KeyD') || this.keys.has('ArrowRight');

      if (upPressed) rawPitch -= 1;
      if (downPressed) rawPitch += 1;
      if (leftPressed) rawRoll -= 1;
      if (rightPressed) rawRoll += 1;

      if (this.keys.has('KeyQ')) rawYaw -= 1;
      if (this.keys.has('KeyE')) rawYaw += 1;

      if (this.keys.has('Equal') || this.keys.has('NumpadAdd') || this.keys.has('KeyT')) throttleDelta += 1;
      if (this.keys.has('Minus') || this.keys.has('NumpadSubtract') || this.keys.has('KeyF')) throttleDelta -= 1;

      boost = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || this.keys.has('Space');
      brake = this.keys.has('KeyB') || this.keys.has('KeyX');

      // Apply mouse/trackpad drag steering
      if (this.pointerDown) {
        rawRoll += this.pointerSteerX;
        rawPitch += this.pointerSteerY;
      } else if (this.settings.mouseSteer) {
        // Optional virtual joystick around screen center with gentle deadzone
        const dz = 0.08;
        const mx = Math.abs(this.mouseNormX) < dz ? 0 : (this.mouseNormX - Math.sign(this.mouseNormX) * dz) / (1 - dz);
        const my = Math.abs(this.mouseNormY) < dz ? 0 : (this.mouseNormY - Math.sign(this.mouseNormY) * dz) / (1 - dz);
        rawRoll += mx;
        rawPitch += my;
      }

      // Apply wheel throttle impulse
      if (Math.abs(this.wheelAccum) > 0.001) {
        throttleDelta += this.wheelAccum * 6;
        this.wheelAccum *= Math.max(0, 1 - dt * 10);
      }

      // Cross-platform Gamepad API (Xbox / DualSense / Flight stick on Mac & Windows)
      const gamepads = navigator.getGamepads ? navigator.getGamepads() : [];
      for (const gp of gamepads) {
        if (!gp) continue;
        const dead = (v: number) => (Math.abs(v) < 0.12 ? 0 : v);
        const gx = dead(gp.axes[0] ?? 0);
        const gy = dead(gp.axes[1] ?? 0);
        const gz = dead(gp.axes[2] ?? 0);
        if (gx !== 0 || gy !== 0 || gz !== 0) {
          usingGamepad = true;
          rawRoll += gx;
          rawPitch += gy;
          rawYaw += gz * 0.85;
        }
        if (gp.buttons[7]?.pressed || gp.buttons[0]?.pressed) boost = true;
        if (gp.buttons[6]?.pressed || gp.buttons[1]?.pressed) brake = true;
        if (gp.buttons[4]?.pressed) rawYaw -= 1;
        if (gp.buttons[5]?.pressed) rawYaw += 1;
        break;
      }

      // Apply invert pitch preference cleanly (default: W/Up = nose down in sim, or intuitive pitch up in arcade)
      const defaultSign = this.settings.flightAssist === 'arcade' ? -1 : 1;
      rawPitch *= inv * defaultSign;
    }

    // Clamp & smooth inputs so keyboard taps feel velvety rather than twitchy
    rawPitch = Math.max(-1, Math.min(1, rawPitch));
    rawRoll = Math.max(-1, Math.min(1, rawRoll));
    rawYaw = Math.max(-1, Math.min(1, rawYaw));

    const smooth = 1 - Math.exp(-12 * dt);
    this.pitchSmoothed += (rawPitch - this.pitchSmoothed) * smooth;
    this.rollSmoothed += (rawRoll - this.rollSmoothed) * smooth;
    this.yawSmoothed += (rawYaw - this.yawSmoothed) * smooth;

    return {
      pitch: this.pitchSmoothed,
      roll: this.rollSmoothed,
      yaw: this.yawSmoothed,
      throttleDelta: Math.max(-1.6, Math.min(1.6, throttleDelta)),
      boost,
      brake,
      freeLookX: this.mouseNormX,
      freeLookY: this.mouseNormY,
      pointerSteerActive: this.pointerDown || this.settings.mouseSteer,
      usingGamepad,
    };
  }
}
