import type { AircraftTelemetry } from '../core/types.ts';

type WebkitAudioWindow = Window & {
  webkitAudioContext?: typeof AudioContext;
};

export class FlightAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private turbineOsc: OscillatorNode | null = null;
  private turbineSub: OscillatorNode | null = null;
  private turbineGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;
  private enabled = true;
  private volume = 0.65;
  private stallCooldown = 0;
  private initialized = false;

  public unlock(): void {
    if (this.initialized) {
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => undefined);
      }
      return;
    }

    const AudioCtx = window.AudioContext || (window as WebkitAudioWindow).webkitAudioContext;
    if (!AudioCtx) return;

    try {
      const ctx = new AudioCtx();
      this.ctx = ctx;

      const master = ctx.createGain();
      master.gain.value = this.enabled ? this.volume * 0.45 : 0;
      master.connect(ctx.destination);
      this.masterGain = master;

      // Smooth twin-harmonic turbine whine
      const tGain = ctx.createGain();
      tGain.gain.value = 0.08;
      const tFilter = ctx.createBiquadFilter();
      tFilter.type = 'lowpass';
      tFilter.frequency.value = 420;
      tGain.connect(tFilter);
      tFilter.connect(master);

      const osc1 = ctx.createOscillator();
      osc1.type = 'sawtooth';
      osc1.frequency.value = 92;
      osc1.connect(tGain);
      osc1.start();

      const osc2 = ctx.createOscillator();
      osc2.type = 'triangle';
      osc2.frequency.value = 184;
      osc2.connect(tGain);
      osc2.start();

      this.turbineOsc = osc1;
      this.turbineSub = osc2;
      this.turbineGain = tGain;

      // Filtered white noise for jet roar & slipstream wind
      const bufferSize = ctx.sampleRate * 2;
      const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const data = noiseBuffer.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) {
        data[i] = Math.random() * 2 - 1;
      }

      const noise = ctx.createBufferSource();
      noise.buffer = noiseBuffer;
      noise.loop = true;

      const wFilter = ctx.createBiquadFilter();
      wFilter.type = 'bandpass';
      wFilter.frequency.value = 480;
      wFilter.Q.value = 0.7;

      const wGain = ctx.createGain();
      wGain.gain.value = 0.06;

      noise.connect(wFilter);
      wFilter.connect(wGain);
      wGain.connect(master);
      noise.start();

      this.windFilter = wFilter;
      this.windGain = wGain;
      this.initialized = true;

      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => undefined);
      }
    } catch {
      // Audio unavailable (e.g., restricted sandbox)
    }
  }

  public setConfig(enabled: boolean, volume: number): void {
    this.enabled = enabled;
    this.volume = volume;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(enabled ? volume * 0.45 : 0, this.ctx.currentTime, 0.08);
    }
  }

  public pause(): void {
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.06);
    }
  }

  public resume(): void {
    if (this.masterGain && this.ctx && this.enabled) {
      this.masterGain.gain.setTargetAtTime(this.volume * 0.45, this.ctx.currentTime, 0.08);
    }
  }

  public update(telemetry: AircraftTelemetry, dt: number, paused: boolean): void {
    if (!this.initialized || !this.ctx || !this.turbineOsc || !this.turbineSub || !this.turbineGain || !this.windFilter || !this.windGain) {
      return;
    }

    const now = this.ctx.currentTime;
    if (paused || !this.enabled || telemetry.crashed) {
      this.turbineGain.gain.setTargetAtTime(0, now, 0.1);
      this.windGain.gain.setTargetAtTime(0, now, 0.1);
      return;
    }

    const speedNorm = Math.min(1.5, telemetry.airspeed / 115);
    const boostAmt = telemetry.boosting ? 1 : 0;

    this.turbineOsc.frequency.setTargetAtTime(68 + telemetry.throttle * 76 + boostAmt * 42 + speedNorm * 18, now, 0.08);
    this.turbineSub.frequency.setTargetAtTime(136 + telemetry.throttle * 152 + boostAmt * 90, now, 0.08);
    this.turbineGain.gain.setTargetAtTime(0.055 + telemetry.throttle * 0.095 + boostAmt * 0.085, now, 0.08);

    this.windFilter.frequency.setTargetAtTime(280 + speedNorm * 980 + boostAmt * 520, now, 0.08);
    this.windGain.gain.setTargetAtTime(0.03 + speedNorm * 0.22 + boostAmt * 0.16, now, 0.08);

    this.stallCooldown = Math.max(0, this.stallCooldown - dt);
    if (telemetry.stalling && this.stallCooldown <= 0) {
      this.playBeep(740, 0.11, 0.09);
      this.stallCooldown = 0.45;
    }
  }

  public playRingChime(combo: number): void {
    if (!this.ctx || !this.enabled || !this.masterGain) return;
    const base = 440 * Math.pow(1.06, Math.min(combo, 12));
    this.playBeep(base, 0.18, 0.24);
    setTimeout(() => this.playBeep(base * 1.25, 0.22, 0.2), 70);
  }

  public playFinishFanfare(): void {
    if (!this.ctx || !this.enabled || !this.masterGain) return;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, i) => {
      setTimeout(() => this.playBeep(freq, 0.34, 0.22), i * 110);
    });
  }

  public playCrash(): void {
    if (!this.ctx || !this.enabled || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(140, now);
    osc.frequency.exponentialRampToValueAtTime(28, now + 0.55);
    gain.gain.setValueAtTime(0.42, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.6);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.62);
  }

  private playBeep(freq: number, dur: number, amp: number): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(amp, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }
}
