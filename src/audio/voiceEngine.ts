import type { PitchZone, VoiceTelemetry } from '../types/game';

export interface VoiceCallbacks {
  onShoutCast: (powerMultiplier: number, pitchZone: PitchZone) => void;
}

/**
 * 麥克風聲浪分析：只量音量（1.0x–1.75x 傷害倍率）與基頻音高
 * （低音破盾、高音暴擊）。不做語音辨識，也不會自己放招。
 */
export class VoiceChantEngine {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private analyser: AnalyserNode | null = null;
  private timeBuf: Float32Array<ArrayBuffer> | null = null;
  private running = false;
  private rafId = 0;
  private shoutThreshold = 0.12;
  private lastShoutMs = 0;
  private peakRms = 0;
  private simImpulse = 0;

  private callbacks: VoiceCallbacks;
  private telemetry: VoiceTelemetry;
  private onTelemetry: (t: VoiceTelemetry) => void;

  constructor(callbacks: VoiceCallbacks, onTelemetry: (t: VoiceTelemetry) => void) {
    this.callbacks = callbacks;
    this.onTelemetry = onTelemetry;
    this.telemetry = {
      active: false,
      error: null,
      rms: 0,
      peakRms: 0,
      pitchHz: 0,
      pitchZone: 'mid',
      powerMultiplier: 1.0,
      waveform: new Array(40).fill(0),
    };
  }


  setThreshold(threshold: number) {
    this.shoutThreshold = Math.max(0.04, Math.min(0.45, threshold));
  }

  getTelemetry(): VoiceTelemetry {
    return this.telemetry;
  }

  /**
   * Simulates a voice chant waveform & power surge for Keyboard/Mouse mode
   * (so players without a mic still see responsive audio telemetry).
   */
  triggerSimulatedChant(intensity = 0.72, pitchHz = 260) {
    this.simImpulse = Math.min(1, Math.max(0.35, intensity));
    const mult = this.computePowerMultiplier(this.simImpulse * 0.42);
    const zone = this.classifyPitch(pitchHz);
    this.telemetry = {
      ...this.telemetry,
      rms: this.simImpulse * 0.42,
      peakRms: Math.max(this.telemetry.peakRms, this.simImpulse * 0.42),
      pitchHz,
      pitchZone: zone,
      powerMultiplier: mult,
      waveform: Array.from({ length: 40 }, (_, i) =>
        Math.sin(i * 0.55) * this.simImpulse * Math.sin((i / 39) * Math.PI)
      ),
    };
    this.onTelemetry(this.telemetry);
  }


  async start(): Promise<void> {
    if (this.running) return;
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      this.telemetry = { ...this.telemetry, active: false, error: '瀏覽器不支援麥克風擷取，已切換鍵盤詠唱模式。' };
      this.onTelemetry(this.telemetry);
      return;
    }

    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AC();
      const source = this.ctx.createMediaStreamSource(this.stream);
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 2048;
      this.analyser.smoothingTimeConstant = 0.72;
      source.connect(this.analyser);
      this.timeBuf = new Float32Array(new ArrayBuffer(this.analyser.fftSize * 4));
      this.running = true;

      this.telemetry = { ...this.telemetry, active: true, error: null };
      this.onTelemetry(this.telemetry);
      this.loop();
    } catch (err) {
      const msg = err instanceof Error ? err.message : '無法開啟麥克風';
      this.telemetry = {
        ...this.telemetry,
        active: false,
        error: `麥克風未啟用（${msg}），可使用空白鍵或按鈕詠唱。`,
      };
      this.onTelemetry(this.telemetry);
    }
  }

  stop() {
    this.running = false;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
    this.analyser = null;
    this.telemetry = {
      ...this.telemetry,
      active: false,
      rms: 0,
      powerMultiplier: 1.0,
      waveform: new Array(40).fill(0),
    };
    this.onTelemetry(this.telemetry);
  }

  private computePowerMultiplier(rms: number): number {
    if (rms < this.shoutThreshold * 0.6) return 1.0;
    const norm = Math.min(1, (rms - this.shoutThreshold * 0.5) / 0.28);
    return Number((1.0 + norm * 0.75).toFixed(2));
  }

  private classifyPitch(hz: number): PitchZone {
    if (hz <= 0) return 'mid';
    if (hz < 185) return 'low';
    if (hz > 315) return 'high';
    return 'mid';
  }

  /** Fast autocorrelation fundamental pitch estimator (80 Hz - 650 Hz) */
  private estimatePitch(buf: Float32Array, sampleRate: number, rms: number): number {
    if (rms < 0.03) return 0;
    const minLag = Math.floor(sampleRate / 650);
    const maxLag = Math.min(buf.length >> 1, Math.floor(sampleRate / 80));
    let bestLag = -1;
    let bestCorr = 0;

    // Downsample step 2 for speed (~0.1ms per frame)
    for (let lag = minLag; lag < maxLag; lag += 2) {
      let sum = 0;
      let energy = 0;
      for (let i = 0; i < maxLag; i += 2) {
        const a = buf[i];
        const b = buf[i + lag];
        sum += a * b;
        energy += a * a + b * b;
      }
      const corr = energy > 0 ? (2 * sum) / energy : 0;
      if (corr > bestCorr) {
        bestCorr = corr;
        bestLag = lag;
      }
    }

    if (bestLag > 0 && bestCorr > 0.45) {
      return Math.round(sampleRate / bestLag);
    }
    return 0;
  }

  private loop = () => {
    if (!this.running || !this.analyser || !this.timeBuf || !this.ctx) return;

    this.analyser.getFloatTimeDomainData(this.timeBuf);

    let sumSq = 0;
    for (let i = 0; i < this.timeBuf.length; i++) {
      sumSq += this.timeBuf[i] * this.timeBuf[i];
    }
    const rms = Math.sqrt(sumSq / this.timeBuf.length);
    this.peakRms = Math.max(rms, this.peakRms * 0.96);

    const pitchHz = this.estimatePitch(this.timeBuf, this.ctx.sampleRate, rms);
    const pitchZone = pitchHz > 0 ? this.classifyPitch(pitchHz) : this.telemetry.pitchZone;
    const mult = this.computePowerMultiplier(rms);

    // 40-bar compact waveform preview
    const step = Math.floor(this.timeBuf.length / 40);
    const waveform = new Array<number>(40);
    for (let i = 0; i < 40; i++) {
      waveform[i] = Math.max(-1, Math.min(1, this.timeBuf[i * step] * 3.5));
    }

    const now = performance.now();
    if (rms >= this.shoutThreshold && now - this.lastShoutMs > 620) {
      this.lastShoutMs = now;
      this.callbacks.onShoutCast(mult, pitchZone);
    }

    this.telemetry = {
      ...this.telemetry,
      active: true,
      rms,
      peakRms: this.peakRms,
      pitchHz: pitchHz || Math.round(this.telemetry.pitchHz * 0.85),
      pitchZone,
      powerMultiplier: mult,
      waveform,
    };
    this.onTelemetry(this.telemetry);

    this.rafId = requestAnimationFrame(this.loop);
  };
}
