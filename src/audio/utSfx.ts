/**
 * Undertale 音效層（取樣自 Undertale，© Toby Fox；見 public/audio/undertale/CREDITS.txt）。
 * 遊戲內所有音效（UI、戰鬥、法術）都由這裡播放。
 */

const SFX_FILES = {
  txt: 'snd_txt1',
  txtBoss: 'snd_txtasg',
  squeak: 'snd_squeak',
  select: 'snd_select',
  noise: 'snd_noise',
  battlefall: 'snd_battlefall',
  laz: 'snd_laz',
  damage: 'snd_damage',
  impact: 'snd_impact',
  glass: 'snd_glassbreak',
  hurt: 'snd_hurt1',
  heal: 'snd_heal_c',
  block: 'snd_block2',
  power: 'snd_power',
  beam: 'mus_sfx_rainbowbeam_1',
  levelup: 'snd_levelup',
  victory: 'snd_dumbvictory',
  break1: 'snd_break1',
  break2: 'snd_break2',
  // 以下取代原本程式合成的法術音效
  bell: 'snd_bell',
  pullback: 'mus_sfx_a_pullback',
  bullet: 'mus_sfx_a_bullet',
  splash: 'snd_splash',
  shock: 'snd_shock',
  spearrise: 'snd_spearrise',
  spellcast: 'mus_sfx_spellcast',
  breakA: 'snd_breaka',
  hit: 'snd_hit',
  screenshake: 'snd_screenshake',
  vanish: 'snd_mysterygo',
} as const;

export type UtSfxName = keyof typeof SFX_FILES;

interface PlayOptions {
  volume?: number;
  /** 播放速率（音高），1 = 原始 */
  rate?: number;
  delayMs?: number;
  /** 同一音效的最短間隔，避免連發疊音 */
  throttleMs?: number;
}

const DEFAULT_VOLUME: Partial<Record<UtSfxName, number>> = {
  txt: 0.45,
  txtBoss: 0.5,
  squeak: 0.5,
  select: 0.55,
  laz: 0.55,
  beam: 0.6,
  victory: 0.7,
  bell: 0.45,
  pullback: 0.45,
  bullet: 0.5,
  splash: 1,
  shock: 0.5,
  spearrise: 0.45,
  spellcast: 0.6,
  breakA: 0.5,
  hit: 0.5,
  screenshake: 0.6,
  vanish: 0.45,
};

class UndertaleSfx {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private buffers = new Map<UtSfxName, AudioBuffer>();
  private loading: Promise<void> | null = null;
  private lastPlayed = new Map<UtSfxName, number>();
  private muted = false;
  private unlockBound = false;

  private ensureCtx(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.9;
      this.master.connect(this.ctx.destination);
    }
    return this.ctx;
  }

  /** 預先下載並解碼全部音效；並在第一次使用者互動時解鎖 AudioContext */
  preload(): Promise<void> {
    if (!this.unlockBound && typeof window !== 'undefined') {
      this.unlockBound = true;
      const unlock = () => {
        const ctx = this.ensureCtx();
        if (!ctx) return;
        const cleanupIfRunning = () => {
          if (ctx.state === 'running') {
            window.removeEventListener('pointerdown', unlock, true);
            window.removeEventListener('keydown', unlock, true);
          }
        };
        if (ctx.state === 'running') {
          cleanupIfRunning();
          return;
        }
        void ctx.resume().then(cleanupIfRunning).catch(() => {});
      };
      window.addEventListener('pointerdown', unlock, true);
      window.addEventListener('keydown', unlock, true);
    }
    if (this.loading) return this.loading;
    const ctx = this.ensureCtx();
    if (!ctx) return Promise.resolve();
    this.loading = Promise.all(
      (Object.keys(SFX_FILES) as UtSfxName[]).map(async (name) => {
        try {
          const res = await fetch(`./audio/undertale/${SFX_FILES[name]}.wav`);
          if (!res.ok) return;
          const buf = await ctx.decodeAudioData(await res.arrayBuffer());
          this.buffers.set(name, buf);
        } catch {
          // 單一音效失敗不影響遊戲
        }
      })
    ).then(() => undefined);
    return this.loading;
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    // 背景音樂也接在 master 上，一起靜音
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(muted ? 0 : 0.9, this.ctx.currentTime, 0.02);
  }

  /** 給背景音樂用的輸出端（與音效共用 AudioContext 與 master） */
  output(): { ctx: AudioContext; dest: AudioNode } | null {
    const ctx = this.ensureCtx();
    if (!ctx || !this.master) return null;
    return { ctx, dest: this.master };
  }

  play(name: UtSfxName, opts: PlayOptions = {}) {
    if (this.muted) return;
    const ctx = this.ensureCtx();
    if (!ctx || !this.master) return;
    if (!this.loading) void this.preload();

    const now = performance.now();
    if (opts.throttleMs) {
      const last = this.lastPlayed.get(name) ?? -Infinity;
      if (now - last < opts.throttleMs) return;
    }
    this.lastPlayed.set(name, now);

    const buf = this.buffers.get(name);
    if (!buf) return;
    if (ctx.state === 'suspended') void ctx.resume();

    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = opts.rate ?? 1;
    const gain = ctx.createGain();
    gain.gain.value = opts.volume ?? DEFAULT_VOLUME[name] ?? 0.8;
    src.connect(gain).connect(this.master);
    src.start(ctx.currentTime + Math.max(0, opts.delayMs ?? 0) / 1000);
  }

  /** 打字機嗶聲：旁白 / 首領各自的「嗓音」，全域節流避免多行同時打字疊音 */
  blip(voice: 'txt' | 'txtBoss' = 'txt') {
    this.play(voice, { throttleMs: 48, rate: voice === 'txt' ? 1 : 0.95 + Math.random() * 0.1 });
  }
}

export const utSfx = new UndertaleSfx();
