import type { SealId, SpellRecipe } from '../types/game';
import { SEALS } from '../data/grimoire';
import { utSfx } from './utSfx';
import { battleMusic } from './chiptune';
import { BOSS_VOICE } from '../data/bossVoice';

class SpellSynthEngine {
  private ctx: AudioContext | null = null;
  private muted = false;
  private ttsEnabled = false;
  private awardRawBytes: Promise<ArrayBuffer | null> | null = null;
  private awardBuffer: AudioBuffer | null = null;
  private awardDecoding: Promise<AudioBuffer | null> | null = null;
  private activeAwardSource: AudioBufferSourceNode | null = null;
  private fallbackAwardAudio: HTMLAudioElement | null = null;
  private fallbackStopTimer: number | null = null;

  private ensureCtx(): AudioContext | null {
    if (this.muted) return null;
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    if (muted) {
      this.stopAwardCelebration();
    }
  }

  /** Pre-fetch award_audio.aac bytes immediately (no user gesture needed for fetch) */
  preloadAwardAudio(url = './audio/award_audio.aac') {
    if (typeof window === 'undefined') return;
    if (!this.awardRawBytes) {
      this.awardRawBytes = fetch(url)
        .then((res) => (res.ok ? res.arrayBuffer() : null))
        .catch(() => null);
    }
  }

  private async getAwardAudioBuffer(ctx: AudioContext): Promise<AudioBuffer | null> {
    if (this.awardBuffer) return this.awardBuffer;
    if (this.awardDecoding) return this.awardDecoding;
    this.preloadAwardAudio();
    this.awardDecoding = (async () => {
      const raw = await this.awardRawBytes;
      if (!raw) return null;
      try {
        // Slice so original raw bytes stay reusable if AudioContext is recreated
        const decoded = await ctx.decodeAudioData(raw.slice(0));
        this.awardBuffer = decoded;
        return decoded;
      } catch {
        return null;
      }
    })();
    return this.awardDecoding;
  }

  stopAwardCelebration() {
    if (this.activeAwardSource) {
      try {
        this.activeAwardSource.stop();
        this.activeAwardSource.disconnect();
      } catch {
        // already stopped
      }
      this.activeAwardSource = null;
    }
    if (this.fallbackStopTimer !== null) {
      window.clearTimeout(this.fallbackStopTimer);
      this.fallbackStopTimer = null;
    }
    if (this.fallbackAwardAudio) {
      try {
        this.fallbackAwardAudio.pause();
      } catch {
        // ignore
      }
    }
  }

  /**
   * 首領的真人喊聲 award_audio.aac（「校方欺我太甚……再拔一獎！」）：
   * - intro：進場播完整句（0.00–3.82s）
   * - attack：每次攻擊只播「再拔一獎」（2.50s 起到結尾，約 1.3s）
   *   （經 Whisper 逐字時間軸確認：1.5–2.55s 幾乎無聲，「再拔一獎」在 2.60–3.65s）
   */
  playAwardCelebration(mode: 'intro' | 'attack') {
    if (this.muted || typeof window === 'undefined') return;
    this.stopAwardCelebration();

    // 喊話時把戰鬥配樂壓低，台詞才聽得清楚
    battleMusic.duck(mode === 'intro' ? 3.8 : 1.4, 0.32);
    const offsetSec = mode === 'intro' ? 0 : 2.5;
    const durationSec = mode === 'intro' ? 3.85 : 1.32;
    const rate = mode === 'intro' ? 1.0 : 1.05;
    const vol = mode === 'intro' ? 0.98 : 0.9;

    const ctx = this.ensureCtx();
    if (ctx) {
      void this.getAwardAudioBuffer(ctx).then((buf) => {
        if (this.muted) return;
        if (buf) {
          this.stopAwardCelebration();
          if (ctx.state === 'suspended') {
            void ctx.resume();
          }
          const src = ctx.createBufferSource();
          const gain = ctx.createGain();
          src.buffer = buf;
          src.playbackRate.value = rate;
          gain.gain.setValueAtTime(vol, ctx.currentTime);
          // Smooth micro fade-out at clip tail for attack slice
          if (mode === 'attack') {
            const realDur = durationSec / rate;
            gain.gain.setValueAtTime(vol, ctx.currentTime + Math.max(0.05, realDur - 0.14));
            gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + realDur);
          }
          src.connect(gain).connect(ctx.destination);
          this.activeAwardSource = src;
          src.onended = () => {
            if (this.activeAwardSource === src) {
              this.activeAwardSource = null;
            }
          };
          const safeOffset = Math.min(offsetSec, Math.max(0, buf.duration - 0.05));
          const safeDur = Math.min(durationSec, Math.max(0.05, buf.duration - safeOffset));
          src.start(0, safeOffset, safeDur);
        } else {
          this.playAwardAudioHtmlFallback(offsetSec, durationSec / rate, rate, vol);
        }
      });
    } else {
      this.playAwardAudioHtmlFallback(offsetSec, durationSec / rate, rate, vol);
    }
  }

  private playAwardAudioHtmlFallback(offsetSec: number, realDurSec: number, rate: number, vol: number) {
    if (this.muted || typeof window === 'undefined') return;
    try {
      if (!this.fallbackAwardAudio) {
        this.fallbackAwardAudio = new Audio('./audio/award_audio.aac');
        this.fallbackAwardAudio.preload = 'auto';
      }
      const el = this.fallbackAwardAudio;
      el.playbackRate = rate;
      el.volume = Math.max(0, Math.min(1, vol));
      el.currentTime = offsetSec;
      void el.play().catch(() => {});
      this.fallbackStopTimer = window.setTimeout(() => {
        el.pause();
        this.fallbackStopTimer = null;
      }, Math.round(realDurSec * 1000));
    } catch {
      // ignore fallback errors
    }
  }

  private lineBuffers = new Map<string, Promise<AudioBuffer | null>>();

  private loadVoiceBuffer(ctx: AudioContext, url: string): Promise<AudioBuffer | null> {
    let p = this.lineBuffers.get(url);
    if (!p) {
      p = fetch(url)
        .then((r) => (r.ok ? r.arrayBuffer() : null))
        .then((buf) => (buf ? ctx.decodeAudioData(buf) : null))
        .catch(() => null);
      this.lineBuffers.set(url, p);
    }
    return p;
  }

  /** 先下載、解碼本幕會用到的首領語音，出招時才不會延遲 */
  preloadBossLines(ids: Array<string | undefined>) {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    for (const id of ids) {
      const line = id ? BOSS_VOICE[id] : undefined;
      if (line) void this.loadVoiceBuffer(ctx, line.url);
    }
  }

  /** 首領出招語音（不同招式講不同的話）；找不到就退回「再拔一獎」 */
  playBossLine(id: string) {
    const line = BOSS_VOICE[id];
    if (!line) {
      this.playAwardCelebration('attack');
      return;
    }
    if (this.muted || typeof window === 'undefined') return;
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const rate = line.rate ?? 1;
    battleMusic.duck(line.duration / rate + 0.2, 0.32);
    void this.loadVoiceBuffer(ctx, line.url).then((buf) => {
      if (!buf || this.muted) return;
      this.stopAwardCelebration();
      if (ctx.state === 'suspended') void ctx.resume();
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = rate;
      const gain = ctx.createGain();
      const vol = line.volume ?? 0.9;
      const now = ctx.currentTime;
      const real = line.duration / rate;
      gain.gain.setValueAtTime(vol, now);
      gain.gain.setValueAtTime(vol, now + Math.max(0.05, real - 0.1));
      gain.gain.linearRampToValueAtTime(0.0001, now + real);
      src.connect(gain).connect(ctx.destination);
      this.activeAwardSource = src;
      src.onended = () => {
        if (this.activeAwardSource === src) this.activeAwardSource = null;
      };
      const offset = Math.min(line.offset ?? 0, Math.max(0, buf.duration - 0.05));
      src.start(0, offset, Math.min(line.duration, buf.duration - offset));
    });
  }

  setTtsEnabled(enabled: boolean) {
    this.ttsEnabled = enabled;
  }

  speak(text: string) {
    if (!this.ttsEnabled || this.muted) return;
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'zh-TW';
      u.rate = 1.2;
      u.pitch = 1.05;
      u.volume = 0.72;
      window.speechSynthesis.speak(u);
    } catch {
      // ignore TTS failures
    }
  }

  // ---------------------------------------------------------------------------
  // 法術 / 戰鬥音效：全部改用 Undertale 取樣（見 utSfx）
  // ---------------------------------------------------------------------------

  /** 雙手划開、開始蓄力 */
  playChargeStart(baseHz = 330) {
    utSfx.play('pullback', { rate: Math.max(0.85, Math.min(1.2, baseHz / 360)), throttleMs: 200 });
  }

  /** 結成一印：叮！第 1→3 印音高逐步上升，各元素再微調音高 */
  playSealChime(sealId: SealId, slotIndex: number) {
    const elementRate = Math.max(0.85, Math.min(1.25, SEALS[sealId].pitchHz / 360));
    utSfx.play('bell', { rate: elementRate * (1 + slotIndex * 0.12), throttleMs: 40 });
  }

  /** 施放法術：依元素換音效（斬擊 / 奧義光束另由 useBattleSfx 疊加） */
  playSpellCast(recipe: SpellRecipe, voiceMult: number, isCrit: boolean) {
    // 三印同元素的「極意」：同一元素音效，但更響、音高更低更厚
    const grand = recipe.kind === 'ultimate';
    const loud = Math.min(1.3, Math.max(0.8, voiceMult * (isCrit ? 1.1 : 1) * (grand ? 1.15 : 1)));
    const rate = (isCrit ? 1.08 : 1) * (grand ? 0.88 : 1);
    if (recipe.element === 'arcane') {
      // 禁術・天元破
      utSfx.play('spellcast', { volume: 0.6 * loud });
      return;
    }
    switch (recipe.element) {
      case 'fire':
        utSfx.play('bullet', { volume: 0.5 * loud, rate });
        break;
      case 'water':
        utSfx.play('splash', { volume: Math.min(1, 0.9 * loud), rate });
        break;
      case 'thunder':
        utSfx.play('shock', { volume: 0.5 * loud, rate });
        break;
      default:
        utSfx.play('spearrise', { volume: 0.45 * loud, rate: rate * 0.9 });
    }
  }

  /** 擊破首領的破印法珠 */
  playSealBreak() {
    utSfx.play('breakA', { throttleMs: 60 });
  }

  /** 首領瞬移 */
  playBossBlink() {
    utSfx.play('vanish', { rate: 1.35, throttleMs: 300 });
  }

  /** 首領攻擊命中：重擊時畫面震動聲，一般攻擊短促打擊聲 */
  playBossAttack(heavy: boolean) {
    if (heavy) utSfx.play('screenshake');
    else utSfx.play('hit');
  }
}

export const spellSynth = new SpellSynthEngine();
