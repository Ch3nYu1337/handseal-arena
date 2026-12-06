import type { PitchZone, SealId, VoiceTelemetry } from '../types/game';
import { CAST_VOICE_KEYWORDS, SEALS, SEAL_ORDER } from '../data/grimoire';
import { keywordPinyin, loadPinyin, loosePinyinMatch, normalizeVoiceText, toPinyinSyllables, toPinyinStream } from '../data/voiceAliases';

export interface VoiceCallbacks {
  onShoutCast: (powerMultiplier: number, pitchZone: PitchZone, keyword: string | null) => void;
  onVoiceSealHint?: (seal: SealId, transcript: string) => void;
  /** 用「說」的結印：聽到屬性口令（火、水、雷、盾） */
  onVoiceSeal?: (seal: SealId, transcript: string) => void;
  /** 用「說」的放招：聽到「發射」「去吧」「奧義」等指令 */
  onVoiceCast?: (transcript: string) => void;
  /** 說「取消」「重來」清空已結的印 */
  onVoiceCancel?: (transcript: string) => void;
}

interface SpeechAlternative {
  transcript: string;
}
interface SpeechResult {
  isFinal?: boolean;
  length: number;
  [index: number]: SpeechAlternative;
}
interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives?: number;
  onstart: (() => void) | null;
  onresult: ((ev: { results: ArrayLike<SpeechResult> }) => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

/**
 * Real-time microphone acoustic analyzer + Web Speech incantation detector.
 * Measures RMS energy (volume -> power multiplier 1.0x..1.75x) and fundamental
 * pitch (Hz -> low: armor break, mid: balanced, high: crit surge), and triggers
 * spell casts on vocalization peaks or spoken keywords.
 */
export class VoiceChantEngine {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private analyser: AnalyserNode | null = null;
  private timeBuf: Float32Array<ArrayBuffer> | null = null;
  private recognition: SpeechRecognitionLike | null = null;
  private running = false;
  private rafId = 0;

  private shoutThreshold = 0.12;
  private lastShoutMs = 0;
  /** 最近一次喊出的口令（只在幾秒內、且只給一次放招加成） */
  private recentKeyword: string | null = null;
  private keywordAt = 0;
  private keywordResultIdx = -1;
  private consumedResultIdx = -1;
  /** 語音結印／發射的節流：同一段辨識結果不要重複排印 */
  private lastSealAt = 0;
  private lastSealResultIdx = -1;
  private lastVoiceCastAt = 0;
  private simIdx = -10;
  /** 已經處理到第幾個辨識結果（避免同一句被重複排印） */
  private lastResultCount = 0;
  /** 語音辨識語言：zh-TW 不行時改試 zh-CN 一次 */
  private speechLang: 'zh-TW' | 'zh-CN' = 'zh-TW';
  private speechRetryUsed = false;
  private speechRetryTimer = 0;
  private speechRestartTimer = 0;
  private speechKeepAlive = 0;
  private lastSpeechResultAt = 0;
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
      speechSupported: this.detectSpeechSupport(),
      speechActive: false,
      rms: 0,
      peakRms: 0,
      pitchHz: 0,
      pitchZone: 'mid',
      powerMultiplier: 1.0,
      lastTranscript: '',
      lastMatchedKeyword: null,
      keywordAt: 0,
      waveform: new Array(40).fill(0),
    };
  }

  private detectSpeechSupport(): boolean {
    if (typeof window === 'undefined') return false;
    const w = window as unknown as Record<string, unknown>;
    return Boolean(w.SpeechRecognition || w.webkitSpeechRecognition);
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
      lastTranscript: '鍵盤詠唱觸發 (Simulated Chant)',
      lastMatchedKeyword: '詠唱',
      keywordAt: performance.now(),
      waveform: Array.from({ length: 40 }, (_, i) =>
        Math.sin(i * 0.55) * this.simImpulse * Math.sin((i / 39) * Math.PI)
      ),
    };
    this.recentKeyword = '詠唱';
    this.keywordAt = performance.now();
    this.keywordResultIdx = -2;
    this.onTelemetry(this.telemetry);
  }

  /**
   * 放招時取用口令加成：只有最近幾秒內喊過口令才算，而且用過一次就清掉，
   * 不會因為很久以前喊過一次就每一招都有加成。
   */
  takeKeyword(windowMs = 3000): string | null {
    const kw = this.recentKeyword;
    const fresh = kw !== null && performance.now() - this.keywordAt <= windowMs;
    this.recentKeyword = null;
    if (!fresh) return null;
    if (this.keywordResultIdx >= 0) this.consumedResultIdx = this.keywordResultIdx;
    return kw;
  }

  async start(): Promise<void> {
    if (this.running) return;
    // 拼音比對（同音就算）跟著麥克風一起載入；失敗也沒關係，還有同音字表
    void loadPinyin();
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

      this.startSpeechRecognition();
      window.clearInterval(this.speechKeepAlive);
      this.lastSpeechResultAt = performance.now();
      this.speechKeepAlive = window.setInterval(() => {
        if (!this.running) return;
        if (!this.recognition) {
          this.startSpeechRecognition();
          return;
        }
        // 連續 20 秒完全沒有辨識結果：多半是連線卡住，重建一個
        if (this.telemetry.speechActive && performance.now() - this.lastSpeechResultAt > 20000) {
          this.lastSpeechResultAt = performance.now();
          try {
            this.recognition.stop();
          } catch {
            // ignore
          }
          this.recognition = null;
          this.startSpeechRecognition();
        }
      }, 4000);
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
    this.recentKeyword = null;
    this.speechRetryUsed = false;
    this.speechLang = 'zh-TW';
    window.clearTimeout(this.speechRetryTimer);
    window.clearTimeout(this.speechRestartTimer);
    window.clearInterval(this.speechKeepAlive);
    this.speechKeepAlive = 0;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    if (this.recognition) {
      try {
        this.recognition.onend = null;
        this.recognition.stop();
      } catch {
        // ignore
      }
      this.recognition = null;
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
      speechActive: false,
      rms: 0,
      powerMultiplier: 1.0,
      waveform: new Array(40).fill(0),
    };
    this.onTelemetry(this.telemetry);
  }

  private startSpeechRecognition() {
    if (!this.detectSpeechSupport()) return;
    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const SR = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SR) return;

    try {
      const rec = new SR();
      rec.lang = this.speechLang;
      rec.continuous = true;
      rec.interimResults = true;
      // 多要幾個辨識候選：第一個聽錯，第二、三個常常是對的
      rec.maxAlternatives = 3;

      rec.onstart = () => {
        // 每次重新開始辨識，結果編號都從 0 算起
        this.lastResultCount = 0;
        this.telemetry = { ...this.telemetry, speechActive: true, error: null };
        this.onTelemetry(this.telemetry);
      };

      rec.onresult = (event) => {
        if (this.lastResultCount > event.results.length) this.lastResultCount = 0;
        for (let i = this.lastResultCount; i < event.results.length; i++) {
          const result = event.results[i];
          let hit = false;
          for (let a = 0; a < (result?.length || 0) && !hit; a++) {
            const transcript = (result[a]?.transcript || '').trim();
            if (transcript) hit = this.handleTranscript(transcript, i * 10 + a);
          }
          if (hit) break;
        }
        this.lastResultCount = event.results.length;
        this.lastSpeechResultAt = performance.now();
      };

      rec.onerror = (ev) => {
        // 只有「真的不能辨識」才提示，其餘（沒聽到聲音、中途取消）靜靜恢復
        const reason = String(ev?.error || '');
        const embedded = (() => {
          try {
            return window.top !== window.self;
          } catch {
            return true;
          }
        })();
        if (reason === 'not-allowed' || reason === 'service-not-allowed') {
          this.telemetry = {
            ...this.telemetry,
            speechActive: false,
            error: embedded
              ? '這個預覽框不能使用語音辨識，請開平台上的「獨立網址」'
              : '麥克風或語音辨識被瀏覽器拒絕（請確認已允許麥克風）',
          };
          this.onTelemetry(this.telemetry);
          return;
        }
        if (reason === 'network' || reason === 'language-not-supported' || reason === 'service-not-allowed') {
          // 換一種中文再試一次，仍失敗才顯示訊息
          if (!this.speechRetryUsed) {
            this.speechRetryUsed = true;
            this.speechLang = this.speechLang === 'zh-TW' ? 'zh-CN' : 'zh-TW';
            this.telemetry = { ...this.telemetry, error: `語音辨識連線失敗，改用 ${this.speechLang} 重試……` };
            this.onTelemetry(this.telemetry);
            window.clearTimeout(this.speechRetryTimer);
            this.speechRetryTimer = window.setTimeout(() => {
              if (!this.running) return;
              try {
                this.recognition?.stop();
              } catch {
                // ignore
              }
              this.recognition = null;
              this.startSpeechRecognition();
            }, 1500);
            return;
          }
          this.telemetry = {
            ...this.telemetry,
            speechActive: false,
            error: '語音辨識連不上（需要 Chrome／Edge 與網路）。音量與音高加成仍可使用。',
          };
          this.onTelemetry(this.telemetry);
        }
      };

      rec.onend = () => {
        // 重新開始辨識後結果編號會從 0 算起
        this.consumedResultIdx = -1;
        this.keywordResultIdx = -1;
        this.lastSealResultIdx = -1;
        this.lastResultCount = 0;
        if (!this.running || this.recognition !== rec) return;
        // 立刻重啟常常會撞到還沒收乾淨的舊連線（InvalidStateError），等一下再開
        window.clearTimeout(this.speechRestartTimer);
        this.speechRestartTimer = window.setTimeout(() => {
          if (!this.running || this.recognition !== rec) return;
          try {
            rec.start();
          } catch {
            // 還是開不起來就交給 keepalive 重建一個
            this.recognition = null;
          }
        }, 350);
      };

      rec.start();
      this.recognition = rec;
      this.telemetry = { ...this.telemetry, speechActive: true, error: null };
      this.onTelemetry(this.telemetry);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '語音辨識無法啟動';
      this.telemetry = { ...this.telemetry, speechActive: false, error: `語音辨識無法啟動（${msg}）` };
      this.onTelemetry(this.telemetry);
    }
  }


  /** 一句辨識結果的處理（真的語音與測試／示範共用同一套判斷） */
  /** 比對一個詞：先比字，再比拼音（鹽＝炎、累＝雷、貨＝火……），最後容許差一個音 */
  private hitKeyword(lower: string, stream: string | null, keyword: string, syllables: string[] | null = null): boolean {
    if (lower.includes(keyword)) return true;
    if (!stream) return false;
    const p = keywordPinyin(keyword);
    if (p && stream.includes(p)) return true;
    return loosePinyinMatch(syllables, keyword);
  }

  private handleTranscript(transcript: string, idx: number): boolean {
    // 先做同音校正（炎→鹽、雷→累…），玩家唸對音就好
    const lower = normalizeVoiceText(transcript).toLowerCase();
    const stream = toPinyinStream(transcript);
    const syllables = toPinyinSyllables(transcript);

    // 找屬性前先把「放」「發射」這類指令字拿掉：不然「放火」的「放」會被聽成「防」（盾）
    let sealText = transcript;
    for (const w of CAST_VOICE_KEYWORDS) {
      if (w.length >= 1 && sealText.includes(w)) sealText = sealText.split(w).join('');
    }
    const sealLower = normalizeVoiceText(sealText).toLowerCase();
    const sealStream = toPinyinStream(sealText);
    const sealSyllables = toPinyinSyllables(sealText);

        // Check cast keywords first
        const castHit = CAST_VOICE_KEYWORDS.find((kw) => this.hitKeyword(lower, stream, kw, syllables));
        // Check elemental seal keywords（一句話裡可以有好幾個：火水雷）
        const sealMatches: Array<{ id: SealId; kw: string; at: number }> = [];
        for (const sId of SEAL_ORDER) {
          const kw = SEALS[sId].voiceKeywords.find((k) => this.hitKeyword(sealLower, sealStream, k, sealSyllables));
          if (!kw) continue;
          const at = lower.indexOf(kw) >= 0 ? lower.indexOf(kw) : 900 + SEAL_ORDER.indexOf(sId);
          sealMatches.push({ id: sId, kw, at });
        }
        sealMatches.sort((x, y) => x.at - y.at);
        const sealHit: SealId | null = sealMatches[0]?.id ?? null;
        const sealKw: string | null = sealMatches[0]?.kw ?? null;

        const matched = castHit || sealKw;
        this.telemetry = {
          ...this.telemetry,
          lastTranscript: transcript.slice(-24),
          lastMatchedKeyword: matched || this.telemetry.lastMatchedKeyword,
          keywordAt: matched ? performance.now() : this.telemetry.keywordAt,
        };
        // 同一句話（同一個辨識結果）被拿去加成過，就不再重複給
        if (matched && idx !== this.consumedResultIdx) {
          this.recentKeyword = matched;
          this.keywordAt = performance.now();
          this.keywordResultIdx = idx;
        }

        const now = performance.now();

        // 語音施法：一句話裡有「發射」就直接放招；否則聽到屬性口令就排一個印
        const isCastWord = Boolean(
          castHit &&
            ['發射', '去吧', '大招', '奧義', '放招', '出擊', '開火', 'cast', 'burst', 'release', 'strike', 'boom', 'ult'].some((w) =>
              this.hitKeyword(lower, stream, w, syllables)
            )
        );
        // 取消：說「取消」「重來」就清空已結的印
        if (!isCastWord && ['取消', '清除', '重來', '收回', '算了'].some((w) => this.hitKeyword(lower, stream, w, syllables))) {
          if (now - this.lastVoiceCastAt > 700) {
            this.lastVoiceCastAt = now;
            this.callbacks.onVoiceCancel?.(transcript);
          }
        }

        // 一句話講「火水雷」就依序排三個印；同一段辨識結果只算一次
        if (sealMatches.length > 0 && idx !== this.lastSealResultIdx && now - this.lastSealAt > 250) {
          this.lastSealResultIdx = idx;
          this.lastSealAt = now;
          for (const m of sealMatches.slice(0, 3)) this.callbacks.onVoiceSeal?.(m.id, transcript);
        }
        // 同一句裡連「發射」一起喊也可以：先排印，再放招
        if (isCastWord && now - this.lastVoiceCastAt > 900) {
          this.lastVoiceCastAt = now;
          this.callbacks.onVoiceCast?.(transcript);
        }

        if (sealHit && this.callbacks.onVoiceSealHint) {
          this.callbacks.onVoiceSealHint(sealHit, transcript);
        }

        if ((castHit || sealHit) && now - this.lastShoutMs > 620) {
          this.lastShoutMs = now;
          const mult = Math.max(1.22, this.telemetry.powerMultiplier + 0.15);
          this.callbacks.onShoutCast(
            Math.min(1.75, mult),
            this.telemetry.pitchZone,
            matched || transcript.slice(-6)
          );
        }
    return Boolean(castHit || sealMatches.length > 0);
  }

  /** 測試或示範用：直接把一句話丟進辨識流程 */
  simulateSpeech(transcript: string) {
    return this.handleTranscript(transcript.trim(), this.simIdx--);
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
      this.callbacks.onShoutCast(mult, pitchZone, null);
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
