import { utSfx } from './utSfx';

/**
 * 原創 8-bit 配樂引擎（Web Audio 即時合成，不用任何音檔）：
 * 方波 / 脈衝波主旋律、三角波低音、脈衝波琶音、噪音合成的鼓組。
 * 序章、主選單、校園冒險各一首，戰鬥三首（每一幕一首）。
 */

type Note = [pitch: string | null, steps: number];
type Wave = 'square' | 'pulse25' | 'pulse12' | 'triangle';

export interface Song {
  name: string;
  bpm: number;
  /** 每拍幾格：2 = 八分音符、4 = 十六分音符 */
  stepsPerBeat: number;
  beatsPerBar: number;
  /** 每小節一個和弦：低音根音 + 琶音三個音 */
  chords: Array<{ bass: string; arp: [string, string, string] }>;
  /** 低音節奏（長度 = 每小節格數）：R 根音、O 高八度、F 五度、. 休止 */
  bass: string;
  /** 琶音節奏：0/1/2 = 和弦第幾個音，. 休止 */
  arp?: string;
  /** 整段主旋律（以格為單位） */
  lead: Note[];
  /** 鼓組（每小節）：x = 打 */
  drums?: { kick: string; snare: string; hat: string };
  leadWave: Wave;
  arpWave: Wave;
  /** 各聲部音量 */
  mix: { lead: number; arp: number; bass: number; drums: number };
  /** 主旋律回音 */
  echo?: boolean;
  /** 整體音量 */
  volume: number;
}

const SEMI: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
function freq(note: string, octaveShift = 0): number {
  const m = /^([A-G])(#?)(\d)$/.exec(note);
  if (!m) return 440;
  const midi = (Number(m[3]) + 1 + octaveShift) * 12 + SEMI[m[1]] + (m[2] ? 1 : 0);
  return 440 * Math.pow(2, (midi - 69) / 12);
}

// ---------------------------------------------------------------------------
// 曲目
// ---------------------------------------------------------------------------

/** 序章：D 小調、80 BPM，安靜的八分音符小曲 */
export const PROLOGUE_SONG: Song = {
  name: 'prologue',
  bpm: 80,
  stepsPerBeat: 2,
  beatsPerBar: 4,
  chords: [
    { bass: 'D3', arp: ['D4', 'F4', 'A4'] },
    { bass: 'A#2', arp: ['A#3', 'D4', 'F4'] },
    { bass: 'F2', arp: ['F4', 'A4', 'C5'] },
    { bass: 'C3', arp: ['C4', 'E4', 'G4'] },
    { bass: 'D3', arp: ['D4', 'F4', 'A4'] },
    { bass: 'A#2', arp: ['A#3', 'D4', 'F4'] },
    { bass: 'G2', arp: ['G3', 'A#3', 'D4'] },
    { bass: 'A2', arp: ['A3', 'C#4', 'E4'] },
  ],
  bass: 'R...R...',
  arp: '01210121',
  lead: [
    ['A4', 2], ['D5', 2], ['F5', 4],
    ['D5', 3], ['C5', 1], ['A#4', 2], ['D5', 2],
    ['C5', 2], ['A4', 2], ['C5', 2], ['F5', 2],
    ['E5', 6], [null, 2],
    ['A4', 2], ['D5', 2], ['F5', 3], ['G5', 1],
    ['A5', 4], ['G5', 2], ['F5', 2],
    ['G5', 2], ['F5', 2], ['D5', 2], ['A#4', 2],
    ['A4', 2], ['C#5', 2], ['E5', 4],
  ],
  leadWave: 'square',
  arpWave: 'pulse25',
  mix: { lead: 0.045, arp: 0.022, bass: 0.16, drums: 0 },
  echo: true,
  volume: 0.8,
};

/** 第一幕《怒炎》：D 小調、152 BPM，八分音符推進的低音 + 跳躍的主旋律 */
const BATTLE_FIRE: Song = {
  name: 'battle-fire',
  bpm: 152,
  stepsPerBeat: 4,
  beatsPerBar: 4,
  chords: [
    { bass: 'D2', arp: ['D4', 'F4', 'A4'] },
    { bass: 'D2', arp: ['D4', 'F4', 'A4'] },
    { bass: 'A#1', arp: ['A#3', 'D4', 'F4'] },
    { bass: 'C2', arp: ['C4', 'E4', 'G4'] },
    { bass: 'D2', arp: ['D4', 'F4', 'A4'] },
    { bass: 'D2', arp: ['D4', 'F4', 'A4'] },
    { bass: 'A#1', arp: ['A#3', 'D4', 'F4'] },
    { bass: 'A1', arp: ['A3', 'C#4', 'E4'] },
  ],
  bass: 'R.O.R.O.R.O.R.O.',
  arp: '0120012001200120',
  lead: [
    ['D5', 2], ['D5', 2], ['F5', 2], ['A5', 4], ['G5', 2], ['F5', 2], ['E5', 2],
    ['F5', 4], ['D5', 4], ['A4', 4], [null, 4],
    ['D5', 2], ['D5', 2], ['F5', 2], ['A#5', 4], ['A5', 2], ['G5', 2], ['F5', 2],
    ['G5', 4], ['E5', 4], ['C5', 4], ['E5', 4],
    ['A5', 2], ['A5', 2], ['G5', 2], ['F5', 2], ['G5', 2], ['F5', 2], ['E5', 2], ['D5', 2],
    ['F5', 6], ['E5', 2], ['D5', 8],
    ['D5', 2], ['F5', 2], ['A#5', 2], ['D6', 2], ['C6', 2], ['A#5', 2], ['A5', 2], ['G5', 2],
    ['A5', 6], ['G5', 2], ['E5', 4], ['C#5', 4],
  ],
  drums: { kick: 'x.......x.......', snare: '....x.......x...', hat: 'x.x.x.x.x.x.x.x.' },
  leadWave: 'square',
  arpWave: 'pulse12',
  mix: { lead: 0.05, arp: 0.016, bass: 0.2, drums: 0.5 },
  volume: 0.62,
};

/** 第二幕《雷罰》：E 小調、164 BPM，十六分音符的急促鈸聲 */
const BATTLE_THUNDER: Song = {
  name: 'battle-thunder',
  bpm: 164,
  stepsPerBeat: 4,
  beatsPerBar: 4,
  chords: [
    { bass: 'E2', arp: ['E4', 'G4', 'B4'] },
    { bass: 'C2', arp: ['C4', 'E4', 'G4'] },
    { bass: 'G2', arp: ['G3', 'B3', 'D4'] },
    { bass: 'D2', arp: ['D4', 'F#4', 'A4'] },
    { bass: 'E2', arp: ['E4', 'G4', 'B4'] },
    { bass: 'C2', arp: ['C4', 'E4', 'G4'] },
    { bass: 'A1', arp: ['A3', 'C4', 'E4'] },
    { bass: 'B1', arp: ['B3', 'D#4', 'F#4'] },
  ],
  bass: 'R.R.O.R.R.R.O.O.',
  arp: '0121012101210121',
  lead: [
    ['E5', 2], ['G5', 2], ['B5', 2], ['E6', 2], ['D6', 2], ['B5', 2], ['G5', 2], ['B5', 2],
    ['C6', 4], ['B5', 2], ['G5', 2], ['E5', 4], ['G5', 4],
    ['D6', 2], ['B5', 2], ['G5', 2], ['D5', 2], ['G5', 2], ['B5', 2], ['D6', 4],
    ['F#5', 4], ['A5', 4], ['D6', 4], ['C6', 2], ['A5', 2],
    ['B5', 2], ['B5', 2], ['E6', 2], ['B5', 2], ['G5', 2], ['A5', 2], ['B5', 4],
    ['G5', 2], ['E5', 2], ['G5', 2], ['C6', 2], ['B5', 4], ['G5', 4],
    ['A5', 2], ['C6', 2], ['E6', 2], ['C6', 2], ['A5', 2], ['G5', 2], ['E5', 4],
    ['D#5', 4], ['F#5', 4], ['B5', 8],
  ],
  drums: { kick: 'x.....x...x.....', snare: '....x.......x..x', hat: 'xxxxxxxxxxxxxxxx' },
  leadWave: 'pulse25',
  arpWave: 'pulse12',
  mix: { lead: 0.055, arp: 0.015, bass: 0.2, drums: 0.45 },
  volume: 0.6,
};

/** 最終幕《真相》：G 小調、172 BPM，四四拍大鼓、最激烈的一首 */
const BATTLE_FINAL: Song = {
  name: 'battle-final',
  bpm: 172,
  stepsPerBeat: 4,
  beatsPerBar: 4,
  chords: [
    { bass: 'G1', arp: ['G3', 'A#3', 'D4'] },
    { bass: 'D#2', arp: ['D#4', 'G4', 'A#4'] },
    { bass: 'A#1', arp: ['A#3', 'D4', 'F4'] },
    { bass: 'F2', arp: ['F3', 'A3', 'C4'] },
    { bass: 'G1', arp: ['G3', 'A#3', 'D4'] },
    { bass: 'D#2', arp: ['D#4', 'G4', 'A#4'] },
    { bass: 'C2', arp: ['C4', 'D#4', 'G4'] },
    { bass: 'D2', arp: ['D4', 'F#4', 'A4'] },
  ],
  bass: 'R.O.R.O.RRO.R.O.',
  arp: '0120210201202102',
  lead: [
    ['G5', 2], ['A#5', 2], ['D6', 4], ['C6', 2], ['A#5', 2], ['A5', 2], ['A#5', 2],
    ['G5', 6], ['D#5', 2], ['G5', 4], ['A#5', 4],
    ['D6', 2], ['F6', 2], ['D6', 2], ['A#5', 2], ['F5', 4], ['A#5', 4],
    ['A5', 4], ['C6', 4], ['F6', 4], ['D#6', 2], ['D6', 2],
    ['D6', 2], ['D6', 2], ['A#5', 2], ['G5', 2], ['A#5', 2], ['C6', 2], ['D6', 4],
    ['D#6', 4], ['D6', 2], ['C6', 2], ['A#5', 4], ['G5', 4],
    ['C6', 2], ['D#6', 2], ['G6', 2], ['D#6', 2], ['D6', 2], ['C6', 2], ['A#5', 2], ['A5', 2],
    ['F#5', 4], ['A5', 4], ['D6', 4], ['C6', 4],
  ],
  drums: { kick: 'x...x...x...x...', snare: '....x.......x.x.', hat: '..x...x...x...x.' },
  leadWave: 'square',
  arpWave: 'pulse25',
  mix: { lead: 0.052, arp: 0.014, bass: 0.22, drums: 0.5 },
  volume: 0.62,
};

/** 主選單《結印法師・畢典風暴》：D 小調／F 大調、118 BPM，輕快帶點熱血與魔導氣息的主題曲 */
export const TITLE_SONG: Song = {
  name: 'title',
  bpm: 118,
  stepsPerBeat: 4,
  beatsPerBar: 4,
  chords: [
    { bass: 'D2', arp: ['D4', 'F4', 'A4'] },
    { bass: 'A#1', arp: ['A#3', 'D4', 'F4'] },
    { bass: 'C2', arp: ['C4', 'E4', 'G4'] },
    { bass: 'A1', arp: ['A3', 'C#4', 'E4'] },
    { bass: 'D2', arp: ['D4', 'F4', 'A4'] },
    { bass: 'A#1', arp: ['A#3', 'D4', 'F4'] },
    { bass: 'G2', arp: ['G3', 'A#3', 'D4'] },
    { bass: 'A1', arp: ['A3', 'C#4', 'E4'] },
    { bass: 'F2', arp: ['F4', 'A4', 'C5'] },
    { bass: 'C2', arp: ['C4', 'E4', 'G4'] },
    { bass: 'D2', arp: ['D4', 'F4', 'A4'] },
    { bass: 'A#1', arp: ['A#3', 'D4', 'F4'] },
    { bass: 'G2', arp: ['G3', 'A#3', 'D4'] },
    { bass: 'C2', arp: ['C4', 'E4', 'G4'] },
    { bass: 'A#1', arp: ['A#3', 'D4', 'F4'] },
    { bass: 'A1', arp: ['A3', 'C#4', 'E4'] },
  ],
  bass: 'R.O.R.O.R.F.O.R.',
  arp: '0121021201210212',
  lead: [
    ['D5', 2], ['F5', 2], ['A5', 4], ['G5', 2], ['F5', 2], ['E5', 2], ['D5', 2],
    ['F5', 4], ['D5', 4], ['A#4', 4], ['D5', 4],
    ['C5', 2], ['E5', 2], ['G5', 4], ['F5', 2], ['E5', 2], ['D5', 2], ['C5', 2],
    ['E5', 6], ['C#5', 2], ['A4', 4], [null, 4],
    ['D5', 2], ['F5', 2], ['A5', 4], ['D6', 4], ['C6', 2], ['A5', 2],
    ['A#5', 4], ['A5', 2], ['G5', 2], ['F5', 4], ['D5', 4],
    ['G5', 2], ['A#5', 2], ['A5', 2], ['G5', 2], ['F5', 4], ['D5', 4],
    ['E5', 6], ['F5', 2], ['E5', 4], ['C#5', 4],
    ['F5', 4], ['A5', 2], ['C6', 2], ['A5', 4], ['F5', 4],
    ['G5', 4], ['E5', 2], ['G5', 2], ['C6', 4], ['G5', 4],
    ['A5', 2], ['A#5', 2], ['A5', 2], ['G5', 2], ['F5', 4], ['D5', 4],
    ['F5', 2], ['G5', 2], ['A5', 4], ['F5', 4], ['D5', 4],
    ['G5', 2], ['A5', 2], ['A#5', 4], ['D6', 4], ['A#5', 4],
    ['C6', 4], ['G5', 2], ['E5', 2], ['G5', 4], ['C6', 4],
    ['D6', 4], ['C6', 2], ['A#5', 2], ['A5', 4], ['F5', 4],
    ['E5', 6], ['D5', 2], ['C#5', 4], [null, 4],
  ],
  drums: { kick: 'x.....x...x.....', snare: '....x.......x...', hat: 'x.x.x.x.x.x.x.x.' },
  leadWave: 'pulse25',
  arpWave: 'pulse12',
  mix: { lead: 0.048, arp: 0.015, bass: 0.17, drums: 0.34 },
  echo: true,
  volume: 0.68,
};

/** 開始冒險《午後校園》：G 大調／E 小調、106 BPM，溫暖帶點懷舊感的小鎮散步曲 */
export const OVERWORLD_SONG: Song = {
  name: 'overworld',
  bpm: 106,
  stepsPerBeat: 2,
  beatsPerBar: 4,
  chords: [
    { bass: 'G2', arp: ['G4', 'B4', 'D5'] },
    { bass: 'D2', arp: ['F#4', 'A4', 'D5'] },
    { bass: 'E2', arp: ['E4', 'G4', 'B4'] },
    { bass: 'B1', arp: ['D4', 'F#4', 'B4'] },
    { bass: 'C2', arp: ['C4', 'E4', 'G4'] },
    { bass: 'G2', arp: ['G4', 'B4', 'D5'] },
    { bass: 'A1', arp: ['A3', 'C4', 'E4'] },
    { bass: 'D2', arp: ['D4', 'F#4', 'A4'] },
    { bass: 'E2', arp: ['E4', 'G4', 'B4'] },
    { bass: 'B1', arp: ['D4', 'F#4', 'B4'] },
    { bass: 'C2', arp: ['C4', 'E4', 'G4'] },
    { bass: 'G2', arp: ['G4', 'B4', 'D5'] },
    { bass: 'A1', arp: ['A3', 'C4', 'E4'] },
    { bass: 'D2', arp: ['D4', 'F#4', 'A4'] },
    { bass: 'C2', arp: ['C4', 'E4', 'G4'] },
    { bass: 'D2', arp: ['D4', 'F#4', 'A4'] },
  ],
  bass: 'R..FR.O.',
  arp: '01210121',
  lead: [
    ['D5', 2], ['G5', 2], ['B5', 2], ['A5', 2],
    ['F#5', 3], ['E5', 1], ['D5', 4],
    ['E5', 2], ['G5', 2], ['B5', 2], ['G5', 2],
    ['F#5', 4], ['D5', 2], [null, 2],
    ['E5', 2], ['G5', 2], ['C6', 2], ['B5', 2],
    ['B5', 2], ['A5', 2], ['G5', 4],
    ['A5', 2], ['E5', 2], ['G5', 2], ['E5', 2],
    ['F#5', 6], [null, 2],
    ['G5', 2], ['B5', 2], ['E6', 2], ['D6', 2],
    ['B5', 3], ['A5', 1], ['F#5', 4],
    ['G5', 2], ['A5', 2], ['C6', 2], ['B5', 2],
    ['B5', 4], ['G5', 4],
    ['E5', 2], ['G5', 2], ['A5', 2], ['C6', 2],
    ['B5', 2], ['A5', 2], ['F#5', 4],
    ['G5', 2], ['E5', 2], ['G5', 2], ['B5', 2],
    ['A5', 4], ['F#5', 2], [null, 2],
  ],
  drums: { kick: 'x...x...', snare: '........', hat: '..x...x.' },
  leadWave: 'square',
  arpWave: 'pulse25',
  mix: { lead: 0.038, arp: 0.016, bass: 0.16, drums: 0.16 },
  echo: true,
  volume: 0.66,
};

export const BATTLE_SONGS: Song[] = [BATTLE_FIRE, BATTLE_THUNDER, BATTLE_FINAL];

// ---------------------------------------------------------------------------
// 播放引擎
// ---------------------------------------------------------------------------

interface Compiled {
  song: Song;
  stepsPerBar: number;
  totalSteps: number;
  lead: Map<number, { note: string; len: number }>;
  bass: Map<number, { note: string; octave: number; len: number }>;
}

function compile(song: Song): Compiled {
  const stepsPerBar = song.stepsPerBeat * song.beatsPerBar;
  const totalSteps = stepsPerBar * song.chords.length;
  const lead = new Map<number, { note: string; len: number }>();
  let at = 0;
  for (const [note, len] of song.lead) {
    if (note) lead.set(at % totalSteps, { note, len });
    at += len;
  }
  const bass = new Map<number, { note: string; octave: number; len: number }>();
  const hits: number[] = [];
  for (let i = 0; i < song.bass.length; i++) if (song.bass[i] !== '.') hits.push(i);
  song.chords.forEach((ch, bar) => {
    hits.forEach((h, k) => {
      const next = k + 1 < hits.length ? hits[k + 1] : stepsPerBar;
      const c = song.bass[h];
      const fifth = c === 'F';
      bass.set(bar * stepsPerBar + h, {
        note: fifth ? ch.arp[2] : ch.bass,
        octave: c === 'O' ? 1 : fifth ? -1 : 0,
        len: next - h,
      });
    });
  });
  return { song, stepsPerBar, totalSteps, lead, bass };
}

function pulseWave(ctx: AudioContext, duty: number): PeriodicWave {
  const n = 48;
  const real = new Float32Array(n);
  const imag = new Float32Array(n);
  for (let k = 1; k < n; k++) {
    real[k] = Math.sin(2 * Math.PI * k * duty) / (k * Math.PI);
    imag[k] = (1 - Math.cos(2 * Math.PI * k * duty)) / (k * Math.PI);
  }
  return ctx.createPeriodicWave(real, imag);
}

export class ChiptunePlayer {
  private ctx: AudioContext | null = null;
  private bus: GainNode | null = null;
  private duckGain: GainNode | null = null;
  private filter: BiquadFilterNode | null = null;
  private leadBus: GainNode | null = null;
  private timer: number | null = null;
  private cur: Compiled | null = null;
  private step = 0;
  private nextTime = 0;
  private tempoScale = 1;
  private waves = new Map<Wave, PeriodicWave>();
  private noise: AudioBuffer | null = null;

  constructor(private readonly defaultSong?: Song) {}

  get playing() {
    return this.timer !== null;
  }

  get songName() {
    return this.cur?.song.name ?? null;
  }

  /** 播放（同一首正在播就不重來）；換曲時直接切換 */
  play(song: Song | undefined = this.defaultSong, fadeIn = 1.2) {
    if (!song) return;
    if (this.timer !== null && this.cur?.song === song) return;
    if (this.timer !== null) this.stop(0.25);
    const out = utSfx.output();
    if (!out) return;
    const { ctx, dest } = out;
    if (ctx.state === 'suspended') void ctx.resume();
    this.ctx = ctx;
    if (!this.noise) {
      const len = Math.floor(ctx.sampleRate * 0.25);
      this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
      const d = this.noise.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    }

    const now = ctx.currentTime;
    const bus = ctx.createGain();
    bus.gain.setValueAtTime(0, now);
    bus.gain.linearRampToValueAtTime(song.volume, now + fadeIn);
    const duck = ctx.createGain();
    duck.gain.value = 1;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 18000;
    bus.connect(duck).connect(filter).connect(dest);

    const leadBus = ctx.createGain();
    leadBus.connect(bus);
    if (song.echo) {
      const delay = ctx.createDelay(1);
      delay.delayTime.value = (60 / song.bpm / song.stepsPerBeat) * 3;
      const fb = ctx.createGain();
      fb.gain.value = 0.28;
      const wet = ctx.createGain();
      wet.gain.value = 0.35;
      leadBus.connect(delay);
      delay.connect(fb).connect(delay);
      delay.connect(wet).connect(bus);
    }
    this.bus = bus;
    this.duckGain = duck;
    this.filter = filter;
    this.leadBus = leadBus;
    this.cur = compile(song);
    this.step = 0;
    this.tempoScale = 1;
    this.nextTime = now + 0.06;
    this.schedule();
    this.timer = window.setInterval(() => this.schedule(), 50);
  }

  stop(fadeSec = 1.2) {
    if (this.timer !== null) window.clearInterval(this.timer);
    this.timer = null;
    const ctx = this.ctx;
    const bus = this.bus;
    const filter = this.filter;
    this.bus = null;
    this.duckGain = null;
    this.filter = null;
    this.leadBus = null;
    this.cur = null;
    if (!ctx || !bus) return;
    const now = ctx.currentTime;
    bus.gain.cancelScheduledValues(now);
    bus.gain.setValueAtTime(bus.gain.value, now);
    bus.gain.linearRampToValueAtTime(0, now + Math.max(0.02, fadeSec));
    window.setTimeout(() => {
      bus.disconnect();
      filter?.disconnect();
    }, fadeSec * 1000 + 600);
  }

  /** 暫時壓低音量（例如首領喊話時） */
  duck(seconds: number, level = 0.3) {
    const ctx = this.ctx;
    const g = this.duckGain;
    if (!ctx || !g) return;
    const now = ctx.currentTime;
    g.gain.cancelScheduledValues(now);
    g.gain.setTargetAtTime(level, now, 0.05);
    g.gain.setTargetAtTime(1, now + seconds, 0.25);
  }

  /** 悶住（觀戰時像隔著一層水聽） */
  setMuffled(on: boolean) {
    const ctx = this.ctx;
    if (!ctx || !this.filter) return;
    this.filter.frequency.setTargetAtTime(on ? 700 : 18000, ctx.currentTime, 0.2);
  }

  /** 節奏倍率（首領狂暴時加快） */
  setTempo(scale: number) {
    this.tempoScale = Math.max(0.5, Math.min(1.5, scale));
  }

  private stepDur(): number {
    const s = this.cur!.song;
    return 60 / (s.bpm * this.tempoScale) / s.stepsPerBeat;
  }

  private schedule() {
    const ctx = this.ctx;
    if (!ctx || !this.bus || !this.cur) return;
    while (this.nextTime < ctx.currentTime + 0.3) {
      this.playStep(this.step, this.nextTime);
      this.nextTime += this.stepDur();
      this.step = (this.step + 1) % this.cur.totalSteps;
    }
  }

  private playStep(step: number, t: number) {
    const c = this.cur!;
    const s = c.song;
    const sd = this.stepDur();
    const bar = Math.floor(step / c.stepsPerBar);
    const pos = step % c.stepsPerBar;
    const chord = s.chords[bar];

    const b = c.bass.get(step);
    if (b) this.tone('triangle', freq(b.note, b.octave), t, b.len * sd * 0.85, s.mix.bass, this.bus);

    if (s.arp) {
      const a = s.arp[pos];
      if (a && a !== '.') this.tone(s.arpWave, freq(chord.arp[Number(a)]), t, sd * 0.7, s.mix.arp, this.bus);
    }

    const l = c.lead.get(step);
    if (l) this.tone(s.leadWave, freq(l.note), t, l.len * sd * 0.9, s.mix.lead, this.leadBus, l.len * sd >= 0.3);

    if (s.drums && s.mix.drums > 0) {
      if (s.drums.kick[pos] === 'x') this.kick(t, s.mix.drums);
      if (s.drums.snare[pos] === 'x') this.snare(t, s.mix.drums);
      if (s.drums.hat[pos] === 'x') this.hat(t, s.mix.drums);
    }
  }

  private wave(w: Wave): PeriodicWave | null {
    const ctx = this.ctx;
    if (!ctx || w === 'triangle') return null;
    let pw = this.waves.get(w);
    if (!pw) {
      pw = pulseWave(ctx, w === 'square' ? 0.5 : w === 'pulse25' ? 0.25 : 0.125);
      this.waves.set(w, pw);
    }
    return pw;
  }

  private tone(w: Wave, hz: number, t: number, dur: number, vol: number, dest: AudioNode | null, vibrato = false) {
    const ctx = this.ctx;
    if (!ctx || !dest) return;
    const osc = ctx.createOscillator();
    const pw = this.wave(w);
    if (pw) osc.setPeriodicWave(pw);
    else osc.type = 'triangle';
    osc.frequency.setValueAtTime(hz, t);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.008);
    g.gain.setTargetAtTime(vol * 0.62, t + 0.008, Math.max(0.02, dur * 0.35));
    g.gain.setTargetAtTime(0, t + dur, 0.025);
    osc.connect(g).connect(dest);
    osc.start(t);
    osc.stop(t + dur + 0.15);
    if (vibrato) {
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 5.5;
      const depth = ctx.createGain();
      depth.gain.setValueAtTime(0, t);
      depth.gain.linearRampToValueAtTime(hz * 0.007, t + dur * 0.6);
      lfo.connect(depth).connect(osc.frequency);
      lfo.start(t);
      lfo.stop(t + dur + 0.15);
    }
  }

  private kick(t: number, vol: number) {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(150, t);
    osc.frequency.exponentialRampToValueAtTime(42, t + 0.11);
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol * 0.9, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
    osc.connect(g).connect(this.bus!);
    osc.start(t);
    osc.stop(t + 0.18);
  }

  private noiseHit(t: number, vol: number, hp: number, dur: number) {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = 'highpass';
    f.frequency.value = hp;
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(f).connect(g).connect(this.bus!);
    src.start(t);
    src.stop(t + dur + 0.02);
  }

  private snare(t: number, vol: number) {
    this.noiseHit(t, vol * 0.5, 1400, 0.13);
    this.tone('triangle', 190, t, 0.06, vol * 0.25, this.bus);
  }

  private hat(t: number, vol: number) {
    this.noiseHit(t, vol * 0.16, 7500, 0.035);
  }
}

/** 序章配樂 */
export const prologueMusic = new ChiptunePlayer(PROLOGUE_SONG);
/** 主選單／校園冒險配樂 */
export const sceneMusic = new ChiptunePlayer();
/** 戰鬥配樂（依幕切換曲目） */
export const battleMusic = new ChiptunePlayer();
