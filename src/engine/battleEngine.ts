import { BOSS_MOVES, pickBossMove } from '../data/bossMoves';
import { BOSSES, REQUIRED_SEALS_TO_CAST, SEALS, SPELL_RECIPES, TRUE_ULTIMATE_RECIPE, resolveSpell } from '../data/grimoire';
import type { SolderBuffTier } from '../data/progression';
import { spellSynth } from '../audio/spellSynth';
import { BOSS_VOICE, pickVoice } from '../data/bossVoice';
import type {
  AimState,
  ArenaParticle,
  BattleSnapshot,
  BossIntent,
  BossIntentKind,
  CombatLogEntry,
  CoopSpellEvent,
  FloatingNumber,
  PitchZone,
  SealId,
  SpellProjectile,
  SpellRecipe,
  SyncedBossState,
} from '../types/game';

export interface ArenaVisualState {
  time: number;
  shake: number;
  bossFlash: number;
  playerFlash: number;
  parryFlash: number;
  ultBeam: number;
  lastCastAt: number;
  lastCastSeal: SealId | null;
  bossIntroSec: number;
  bossIntroDuration: number;
  bossIntroTriggerId: number;
  bossAttackAnimSec: number;
  bossAttackAnimDuration: number;
  bossAttackHeavy: boolean;
  bossAttackName: string;
  /** 首領台詞泡泡：顯示的字與顯示到何時（visual.time） */
  bossLineText: string;
  bossLineUntil: number;
  bossAttackTriggerId: number;
  /** 首領閃避事件（Arena3D 依此播放側閃動畫） */
  bossDodgeTriggerId: number;
  bossDodgeDir: number;
  projectiles: SpellProjectile[];
  particles: ArenaParticle[];
  floats: FloatingNumber[];
}

/** 首領一次命中的附加資訊（多人連線時原樣轉給隊友） */
export interface BossHitOpts {
  /** normal 一般、combo 連擊、rain 從天而降 */
  style?: 'normal' | 'combo' | 'rain';
  /** 連擊的第 2 下之後：不重複喊話 / 出招動畫 */
  quiet?: boolean;
  voice?: string;
  lock?: { seal: SealId; sec: number };
}

export interface BattleEngineHooks {
  onLocalSpellCast?: (payload: {
    spellName: string;
    element: SealId | 'arcane';
    color: string;
    damage: number;
    armorBreak: number;
    isCrit: boolean;
    isUltimate: boolean;
    voiceMult: number;
    healAll: number;
    shieldAll: number;
  }) => void;
  onLocalSealQueued?: (seal: SealId) => void;
  onHostBossAttack?: (damage: number, intentName: string, heavy: boolean, opts: BossHitOpts) => void;
}

export class BattleEngine {
  private state: BattleSnapshot;
  private visual: ArenaVisualState;
  private nextId = 1;
  private intentCounter = 0;
  private guardStartedAt = -10;
  private dodgeCooldownUntil = 0;
  private onChange: (snap: BattleSnapshot) => void;
  private listeners = new Set<(snap: BattleSnapshot) => void>();
  private lastEmitMs = 0;
  private remoteControlled = false;
  private hooks: BattleEngineHooks = {};
  private solderBuff: SolderBuffTier = 'none';
  private drillBuff = false;
  private trueUltUnlocked = false;

  setProgressionBuffs(opts: { solderBuff: SolderBuffTier; drillBuff: boolean; trueUltUnlocked: boolean }) {
    this.solderBuff = opts.solderBuff;
    this.drillBuff = opts.drillBuff;
    this.trueUltUnlocked = opts.trueUltUnlocked;
  }

  constructor(onChange: (snap: BattleSnapshot) => void) {
    this.onChange = onChange;
    spellSynth.preloadAwardAudio();
    this.visual = {
      time: 0,
      shake: 0,
      bossFlash: 0,
      playerFlash: 0,
      parryFlash: 0,
      ultBeam: 0,
      lastCastAt: -10,
      lastCastSeal: null,
      bossIntroSec: 0,
      bossIntroDuration: 3.82,
      bossIntroTriggerId: 0,
      bossAttackAnimSec: 0,
      bossAttackAnimDuration: 1.35,
      bossAttackHeavy: false,
      bossAttackName: '',
      bossLineText: '',
      bossLineUntil: 0,
      bossAttackTriggerId: 0,
      bossDodgeTriggerId: 0,
      bossDodgeDir: 1,
      projectiles: [],
      particles: [],
      floats: [],
    };
    this.state = this.createInitialState(0, 'ready', 1.0);
  }

  setHooks(hooks: BattleEngineHooks) {
    this.hooks = hooks;
  }

  /** 多人連線（房內 2 人以上）：倒下改為觀戰，而不是直接結束 */
  private coop = false;

  setCoop(coop: boolean) {
    this.coop = coop;
  }

  /** 房主確認全員倒下 → 整場落敗 */
  declareSquadDefeat() {
    if (this.state.phase !== 'fighting') return;
    this.state.phase = 'defeat';
    this.addLog('SYSTEM', '全員倒下……調整手勢與護盾節奏再戰！', 'negative');
    this.emit(true);
  }

  setRemoteControlled(remote: boolean) {
    this.remoteControlled = remote;
  }

  private createInitialState(
    bossIndex: number,
    phase: BattleSnapshot['phase'],
    hpScale = 1.0,
    endless = false,
    endlessWave = 1
  ): BattleSnapshot {
    const boss = BOSSES[bossIndex] || BOSSES[0];
    const scaledHp = Math.round(boss.maxHp * hpScale);
    const maxHp = this.solderBuff === 'overclocked' ? 220 : 200;
    const startShield = this.solderBuff === 'overclocked' ? 50 : this.solderBuff === 'calibrated' ? 25 : 0;
    this.intentCounter = 0;
    const buffNotes: string[] = [];
    if (this.solderBuff === 'overclocked') buffNotes.push('過載電容(+25%傷/+50盾/+20HP)');
    else if (this.solderBuff === 'calibrated') buffNotes.push('精密焊點(+15%傷/+25盾)');
    if (this.drillBuff) buffNotes.push('導師特訓(-15%耗魔/+25%蓄能)');
    if (this.trueUltUnlocked) buffNotes.push('真・全獎復權奧義已覺醒');
    return {
      phase,
      bossIndex,
      bossHp: scaledHp,
      bossMaxHp: scaledHp,
      bossShield: Math.round((boss.startingShield || 0) * hpScale),
      bossWeakness: boss.weakness,
      bossStaggerSec: 0,
      bossEnraged: false,
      bossIntroTriggerId: this.visual.bossIntroTriggerId,
      bossOpeningSec: 0,
      bossDodges: 0,
      hpScale,
      intent: this.rollNextIntent(bossIndex, 0),
      playerHp: maxHp,
      playerMaxHp: maxHp,
      playerShield: startShield,
      playerMana: 90,
      playerMaxMana: 100,
      playerReflect: false,
      guarding: false,
      ultGauge: 25,
      sealQueue: [],
      combo: 0,
      maxCombo: 0,
      score: 0,
      totalDamage: 0,
      perfectParries: 0,
      voiceOverdrives: 0,
      spellsCast: 0,
      elapsedSec: 0,
      lastSpellName: null,
      lastVoiceMult: 1.0,
      combatLog: [
        {
          id: this.nextId++,
          timeStr: '00:00',
          tag: 'SYSTEM',
          text: `${endless ? `[無盡第 ${endlessWave} 波] ` : ''}${boss.chapterZh} — ${boss.nameZh}（HP ${scaledHp.toLocaleString()}）降臨！弱點：${SEALS[boss.weakness].nameZh}。${buffNotes.length ? ` 生效增益：${buffNotes.join('、')}` : ''}`,
          highlight: 'hue',
        },
      ],
      playerDown: false,
      sealLock: null,
      voiceCast: null,
      endless,
      endlessWave,
    };
  }

  private formatClock(sec: number): string {
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  private addLog(
    tag: CombatLogEntry['tag'],
    text: string,
    highlight: CombatLogEntry['highlight'] = 'neutral'
  ) {
    const entry: CombatLogEntry = {
      id: this.nextId++,
      timeStr: this.formatClock(this.state.elapsedSec),
      tag,
      text,
      highlight,
    };
    this.state.combatLog = [entry, ...this.state.combatLog].slice(0, 20);
  }

  private spawnFloat(x: number, y: number, text: string, color: string, scale = 1, subtext?: string) {
    this.visual.floats.push({
      id: this.nextId++,
      x,
      y,
      text,
      subtext,
      color,
      age: 0,
      maxAge: 1.08,
      scale,
    });
  }

  private spawnBurst(x: number, y: number, color: string, count = 18, speed = 0.24) {
    for (let i = 0; i < count; i++) {
      const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
      const spd = speed * (0.45 + Math.random() * 0.85);
      this.visual.particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        size: 2.2 + Math.random() * 4,
        color,
        alpha: 1,
        age: 0,
        maxAge: 0.42 + Math.random() * 0.35,
      });
    }
  }

  /**
   * 首領出招節奏：一般 / 重擊 / 護壁約快 25%；破印儀式要留時間比手勢，只快 10%。
   * （狂暴時 tick 另外再加速 1.32 倍；最短仍保留完美格擋的 1.35 秒窗口）
   */
  private rollNextIntent(bossIndex: number, step: number): BossIntent {
    const it = this.rollIntentBase(bossIndex, step);
    const ritual = it.kind === 'seal_break';
    const dur = Math.max(ritual ? 4.4 : 2.3, Math.round(it.durationSec * (ritual ? 0.9 : 0.75) * 100) / 100);
    return { ...it, durationSec: dur, remainingSec: dur };
  }

  /** 上一次出招講的話（避免連續講同一句） */
  private lastVoice: string | null = null;
  private voiceCastSeq = 0;
  private lastMoveKind: BossIntentKind | null = null;

  /** 依本幕招式表挑下一招（開場第一招固定是一般攻擊，方便玩家看懂節奏） */
  private rollIntentBase(bossIndex: number, step: number): BossIntent {
    const id = `intent_${bossIndex}_${step}_${this.nextId++}`;
    const rageMult = this.state?.bossEnraged ? 1.25 : 1.0;
    const pool = BOSS_MOVES[bossIndex] ?? BOSS_MOVES[0];
    const move = step === 0 ? pool.find((m) => m.kind === 'attack') ?? pool[0] : pickBossMove(bossIndex, this.lastMoveKind);
    this.lastMoveKind = move.kind;
    let requiredSeals: SealId[] | undefined;
    if (move.kind === 'seal_break') {
      if (move.seals === 'cycle4') {
        const cyc: SealId[] = ['fire', 'water', 'thunder', 'earth'];
        requiredSeals = [0, 1, 2, 3].map((k) => cyc[(step + k) % cyc.length]);
      } else {
        requiredSeals = [...(move.seals ?? ['fire', 'water', 'thunder'])];
      }
    }
    return {
      id,
      kind: move.kind,
      nameZh: move.nameZh,
      damage: Math.round(move.damage * rageMult),
      durationSec: move.durationSec,
      remainingSec: move.durationSec,
      counterHint: move.hint,
      requiredSeals,
      brokenIndices: requiredSeals ? [] : undefined,
      hits: move.hits,
      hitGap: move.hitGap,
      lockSec: move.lockSec,
      voice: (this.lastVoice = pickVoice(move.voice, this.lastVoice) ?? null) ?? undefined,
    };
  }

  getSnapshot(): BattleSnapshot {
    return {
      ...this.state,
      bossIntroTriggerId: this.visual.bossIntroTriggerId,
      sealQueue: [...this.state.sealQueue],
      intent: {
        ...this.state.intent,
        requiredSeals: this.state.intent.requiredSeals ? [...this.state.intent.requiredSeals] : undefined,
        brokenIndices: this.state.intent.brokenIndices ? [...this.state.intent.brokenIndices] : undefined,
      },
      combatLog: [...this.state.combatLog],
    };
  }

  getSyncedBossState(): SyncedBossState {
    return {
      phase: this.state.phase,
      bossIndex: this.state.bossIndex,
      bossHp: this.state.bossHp,
      bossMaxHp: this.state.bossMaxHp,
      bossShield: this.state.bossShield,
      bossWeakness: this.state.bossWeakness,
      bossStaggerSec: this.state.bossStaggerSec,
      intent: {
        ...this.state.intent,
        requiredSeals: this.state.intent.requiredSeals ? [...this.state.intent.requiredSeals] : undefined,
        brokenIndices: this.state.intent.brokenIndices ? [...this.state.intent.brokenIndices] : undefined,
      },
      score: this.state.score,
      combo: this.state.combo,
    };
  }

  applyHostBossSync(bossState: SyncedBossState, hpScale: number) {
    if (!this.remoteControlled) return;
    const prevHp = this.state.bossHp;
    const prevPhase = this.state.phase;
    const prevBossIndex = this.state.bossIndex;
    if (bossState.phase !== 'fighting' && this.state.playerDown) {
      this.state.playerDown = false;
      this.state.playerHp = this.state.playerMaxHp;
    }
    this.state.phase = bossState.phase;
    this.state.bossIndex = bossState.bossIndex;
    this.state.bossHp = bossState.bossHp;
    this.state.bossMaxHp = bossState.bossMaxHp;
    this.state.bossShield = bossState.bossShield;
    this.state.bossWeakness = bossState.bossWeakness;
    this.state.bossStaggerSec = bossState.bossStaggerSec;
    this.state.intent = bossState.intent;
    this.state.score = bossState.score;
    this.state.combo = bossState.combo;
    this.state.hpScale = hpScale;
    if (
      (prevPhase !== 'fighting' && bossState.phase === 'fighting') ||
      (bossState.phase === 'fighting' && bossState.bossIndex !== prevBossIndex)
    ) {
      this.visual.bossIntroSec = this.visual.bossIntroDuration;
      this.visual.bossIntroTriggerId += 1;
      this.state.bossIntroTriggerId = this.visual.bossIntroTriggerId;
      this.visual.bossAttackAnimSec = 0;
      spellSynth.playAwardCelebration('intro');
    }
    if (bossState.bossHp < prevHp) {
      this.visual.bossFlash = Math.max(this.visual.bossFlash, 0.55);
    }
    this.emit(false);
  }

  getVisualState(): ArenaVisualState {
    return this.visual;
  }

  /** Subscribe to event-driven BattleSnapshot updates; delivers initial value once on connect. */
  subscribe(listener: (snap: BattleSnapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * 每幀讀取用（3D 迴圈）：直接回傳內部狀態，不複製陣列，避免每秒 60 次配置記憶體。
   * 呼叫端只能讀，不可修改，也不可跨幀保留這個物件。
   */
  peekSnapshot(): Readonly<BattleSnapshot> {
    this.state.bossIntroTriggerId = this.visual.bossIntroTriggerId;
    return this.state;
  }

  /** 介面實際會顯示的值（計時器取到 0.1 秒）；沒變就不必通知 React 重繪 */
  private uiSignature(): string {
    const s = this.state;
    const it = s.intent;
    return [
      s.phase, s.bossIndex, Math.round(s.bossHp), Math.round(s.bossShield), s.bossEnraged,
      Math.ceil(s.bossStaggerSec * 10), Math.ceil(s.bossOpeningSec * 10), s.bossDodges,
      it.kind, it.nameZh, Math.ceil(it.remainingSec * 10), it.brokenIndices?.length ?? -1,
      Math.round(s.playerHp), Math.round(s.playerShield), Math.round(s.playerMana), s.playerReflect, s.guarding,
      Math.floor(s.ultGauge), s.sealQueue.join(''), s.combo, s.score, s.totalDamage, s.spellsCast,
      s.perfectParries, s.combatLog[0]?.id ?? 0, this.visual.bossIntroTriggerId, s.hpScale,
      s.bossWeakness, s.bossMaxHp, s.playerMaxHp, s.playerMaxMana, s.maxCombo, s.playerDown,
      s.sealLock ? `${s.sealLock.seal}${Math.ceil(s.sealLock.sec * 10)}` : '',
      s.voiceCast ? s.voiceCast.seq : 0,
      s.endless ? `E${s.endlessWave}` : 'N',
    ].join('|');
  }

  private lastUiSignature = '';

  private emit(force = false) {
    const now = performance.now();
    if (force || now - this.lastEmitMs >= 50) {
      this.lastEmitMs = now;
      const sig = this.uiSignature();
      if (!force && sig === this.lastUiSignature) return;
      this.lastUiSignature = sig;
      const snap = this.getSnapshot();
      this.onChange(snap);
      for (const listener of this.listeners) {
        listener(snap);
      }
    }
  }

  startBattle(bossIndex = 0, hpScale = this.state.hpScale || 1.0) {
    const keepScore = bossIndex > 0 && this.state.phase === 'stage_clear' ? this.state.score : 0;
    const keepMaxCombo = bossIndex > 0 && this.state.phase === 'stage_clear' ? this.state.maxCombo : 0;
    const keepDamage = bossIndex > 0 && this.state.phase === 'stage_clear' ? this.state.totalDamage : 0;
    const keepParries = bossIndex > 0 && this.state.phase === 'stage_clear' ? this.state.perfectParries : 0;
    const keepOverdrives = bossIndex > 0 && this.state.phase === 'stage_clear' ? this.state.voiceOverdrives : 0;
    const keepSpells = bossIndex > 0 && this.state.phase === 'stage_clear' ? this.state.spellsCast : 0;

    this.state = this.createInitialState(bossIndex, 'fighting', hpScale);
    spellSynth.preloadBossLines((BOSS_MOVES[bossIndex] ?? []).flatMap((m) => m.voice ?? []));
    this.pendingHits = [];
    this.lastMoveKind = null;
    if (bossIndex > 0 && keepScore > 0) {
      this.state.score = keepScore;
      this.state.maxCombo = keepMaxCombo;
      this.state.totalDamage = keepDamage;
      this.state.perfectParries = keepParries;
      this.state.voiceOverdrives = keepOverdrives;
      this.state.spellsCast = keepSpells;
    }

    this.visual.projectiles = [];
    this.visual.particles = [];
    this.visual.floats = [];
    this.visual.shake = 0;
    this.visual.ultBeam = 0;
    this.visual.bossIntroSec = this.visual.bossIntroDuration;
    this.visual.bossIntroTriggerId += 1;
    this.state.bossIntroTriggerId = this.visual.bossIntroTriggerId;
    this.visual.bossAttackAnimSec = 0;

    spellSynth.playAwardCelebration('intro');
    this.emit(true);
  }

  /** 準備無盡挑戰模式（Boss Rush）：停在準備畫面等待開啟鏡頭/模擬鏡頭 */
  prepareEndlessBattle() {
    this.state = this.createInitialState(0, 'ready', 1.15, true, 1);
    spellSynth.preloadBossLines((BOSS_MOVES[0] ?? []).flatMap((m) => m.voice ?? []));
    this.pendingHits = [];
    this.lastMoveKind = null;
    this.state.bossIntroTriggerId = this.visual.bossIntroTriggerId;
    this.visual.projectiles = [];
    this.visual.particles = [];
    this.visual.floats = [];
    this.visual.shake = 0;
    this.visual.ultBeam = 0;
    this.visual.bossIntroSec = 0;
    this.visual.bossAttackAnimSec = 0;
    spellSynth.stopAwardCelebration();
    this.emit(true);
  }

  /** 開始或延續無盡挑戰模式（波次遞增、強化倍率遞增、玩家 HP 不重置！） */
  startEndlessWave(wave = 1) {
    const bossIndex = (wave - 1) % BOSSES.length;
    const hpScale = Number((1.15 + (wave - 1) * 0.18).toFixed(2));
    const carryOver = wave > 1 && this.state.endless;
    const prevHp = carryOver ? Math.max(1, this.state.playerHp) : 0;
    const prevShield = carryOver ? this.state.playerShield : 0;
    const prevUlt = carryOver ? this.state.ultGauge : 25;
    const prevScore = carryOver ? this.state.score : 0;
    const prevCombo = carryOver ? this.state.combo : 0;
    const prevMaxCombo = carryOver ? this.state.maxCombo : 0;
    const prevDamage = carryOver ? this.state.totalDamage : 0;
    const prevParries = carryOver ? this.state.perfectParries : 0;
    const prevOverdrives = carryOver ? this.state.voiceOverdrives : 0;
    const prevSpells = carryOver ? this.state.spellsCast : 0;

    this.state = this.createInitialState(bossIndex, 'fighting', hpScale, true, wave);
    spellSynth.preloadBossLines((BOSS_MOVES[bossIndex] ?? []).flatMap((m) => m.voice ?? []));
    this.pendingHits = [];
    this.lastMoveKind = null;

    if (carryOver) {
      // 血量不重置，延續上一波殘餘血量與護盾／奧義條／連段分數
      this.state.playerHp = Math.min(this.state.playerMaxHp, prevHp);
      this.state.playerShield = Math.min(180, prevShield);
      this.state.ultGauge = prevUlt;
      this.state.score = prevScore;
      this.state.combo = prevCombo;
      this.state.maxCombo = prevMaxCombo;
      this.state.totalDamage = prevDamage;
      this.state.perfectParries = prevParries;
      this.state.voiceOverdrives = prevOverdrives;
      this.state.spellsCast = prevSpells;
    }

    this.visual.projectiles = [];
    this.visual.particles = [];
    this.visual.floats = [];
    this.visual.shake = 0;
    this.visual.ultBeam = 0;
    this.visual.bossIntroSec = this.visual.bossIntroDuration;
    this.visual.bossIntroTriggerId += 1;
    this.state.bossIntroTriggerId = this.visual.bossIntroTriggerId;
    this.visual.bossAttackAnimSec = 0;

    spellSynth.playAwardCelebration('intro');
    this.emit(true);
  }

  /** 擺好某位首領、停在「準備」畫面（從地圖遭遇進來、或回到主畫面時重置） */
  prepareBattle(bossIndex = 0, hpScale = this.state.hpScale || 1.0) {
    this.state = this.createInitialState(bossIndex, 'ready', hpScale, false, 1);
    spellSynth.preloadBossLines((BOSS_MOVES[bossIndex] ?? []).flatMap((m) => m.voice ?? []));
    this.pendingHits = [];
    this.lastMoveKind = null;
    this.state.bossIntroTriggerId = this.visual.bossIntroTriggerId;
    this.visual.projectiles = [];
    this.visual.particles = [];
    this.visual.floats = [];
    this.visual.shake = 0;
    this.visual.ultBeam = 0;
    this.visual.bossIntroSec = 0;
    this.visual.bossAttackAnimSec = 0;
    spellSynth.stopAwardCelebration();
    this.emit(true);
  }

  setHpScale(hpScale: number) {
    const clamped = Math.max(0.5, Math.min(4.0, hpScale));
    const ratio = this.state.bossMaxHp > 0 ? this.state.bossHp / this.state.bossMaxHp : 1;
    const boss = BOSSES[this.state.bossIndex] || BOSSES[0];
    this.state.hpScale = clamped;
    this.state.bossMaxHp = Math.round(boss.maxHp * clamped);
    this.state.bossHp = Math.max(1, Math.round(this.state.bossMaxHp * ratio));
    this.emit(true);
  }

  nextStage() {
    if (this.state.endless) {
      this.startEndlessWave(this.state.endlessWave + 1);
      return;
    }
    const next = this.state.bossIndex + 1;
    if (next < BOSSES.length) {
      this.startBattle(next, this.state.hpScale);
    } else {
      this.startBattle(0, this.state.hpScale);
    }
  }

  setGuarding(active: boolean) {
    if (this.state.playerDown) active = false;
    if (this.state.guarding === active) return;
    this.state.guarding = active;
    if (active) {
      this.guardStartedAt = this.visual.time;
    }
    this.emit(true);
  }

  /** Apply a seal-break match from local player OR a remote co-op teammate */
  private tryMatchSealBreak(seal: SealId, actorLabel?: string) {
    if (
      this.state.intent.kind !== 'seal_break' ||
      !this.state.intent.requiredSeals ||
      !this.state.intent.brokenIndices
    ) {
      return;
    }
    const nextOrbIdx = this.state.intent.brokenIndices.length;
    if (
      nextOrbIdx < this.state.intent.requiredSeals.length &&
      this.state.intent.requiredSeals[nextOrbIdx] === seal
    ) {
      const def = SEALS[seal];
      this.state.intent.brokenIndices.push(nextOrbIdx);
      spellSynth.playSealBreak();
      this.spawnBurst(0.72, 0.25, def.color, 16, 0.22);
      this.spawnFloat(
        0.72,
        0.24,
        `破印 ${def.kanji}!`,
        def.color,
        1.15,
        actorLabel ? `${actorLabel} 擊破` : undefined
      );

      if (!actorLabel) {
        this.state.playerMana = Math.min(this.state.playerMaxMana, this.state.playerMana + 12);
        this.state.ultGauge = Math.min(100, this.state.ultGauge + 10);
      }

      if (this.state.intent.brokenIndices.length >= this.state.intent.requiredSeals.length) {
        this.state.bossStaggerSec = 4.8;
        this.visual.bossAttackAnimSec = 0;
        spellSynth.stopAwardCelebration();
        this.state.bossShield = Math.max(0, this.state.bossShield - 120);
        this.state.score += 350;
        this.state.combo += 1;
        this.state.maxCombo = Math.max(this.state.maxCombo, this.state.combo);
        this.visual.shake = 0.65;
        this.visual.bossFlash = 1;
        this.spawnFloat(0.74, 0.34, '破防 STAGGER!', '#5b9bff', 1.4, '增傷 +50% · 4.8s');
        this.addLog(
          'BREAK',
          `${actorLabel ? `${actorLabel} 協助` : ''}擊碎「${this.state.intent.nameZh}」！首領進入 4.8 秒破防狀態。`,
          'positive'
        );
        spellSynth.speak('破防成功');
        this.intentCounter++;
        this.state.intent = this.rollNextIntent(this.state.bossIndex, this.intentCounter);
      }
      this.emit(true);
    }
  }

  applyRemoteSealBreak(seal: SealId, fromName: string) {
    if (this.remoteControlled || this.state.phase !== 'fighting') return;
    this.tryMatchSealBreak(seal, fromName);
  }

  /** 給玩家一句短提示（例如語音說了「發射」但印還沒結滿） */
  voiceHint(text: string) {
    this.spawnFloat(0.5, 0.46, text, '#ffd84a', 1.0);
    this.emit(true);
  }

  clearSeals() {
    if (this.state.sealQueue.length === 0) return;
    this.state.sealQueue = [];
    this.emit(true);
  }

  queueSeal(seal: SealId) {
    if (this.state.playerDown) return;
    if (this.state.sealLock && this.state.sealLock.seal === seal) {
      this.spawnFloat(0.3, 0.5, `${SEALS[seal].nameZh}被封住了！`, '#9fd0ff', 1.0, `再 ${this.state.sealLock.sec.toFixed(1)} 秒`);
      this.emit(true);
      return;
    }
    if (this.state.phase === 'ready' && !this.remoteControlled) {
      if (this.state.endless) this.startEndlessWave(this.state.endlessWave || 1);
      else this.startBattle(this.state.bossIndex, this.state.hpScale);
    }
    if (this.state.phase !== 'fighting') return;

    const def = SEALS[seal];
    this.visual.lastCastSeal = seal;

    if (!this.remoteControlled) {
      this.tryMatchSealBreak(seal);
    }
    this.hooks.onLocalSealQueued?.(seal);

    if (this.state.sealQueue.length < 3) {
      this.state.sealQueue.push(seal);
    } else {
      this.state.sealQueue = [...this.state.sealQueue.slice(1), seal];
    }

    spellSynth.playSealChime(seal, this.state.sealQueue.length - 1);
    this.spawnBurst(0.24, 0.52, def.color, 8, 0.14);
    this.emit(true);
  }

  castQueuedSpell(
    voiceMult = 1.0,
    pitchZone: PitchZone = 'mid',
    keyword: string | null = null,
    aim?: AimState
  ): boolean {
    if (this.state.playerDown) return false;
    if (this.state.phase === 'ready' && !this.remoteControlled) {
      if (this.state.endless) this.startEndlessWave(this.state.endlessWave || 1);
      else this.startBattle(this.state.bossIndex, this.state.hpScale);
    }
    if (this.state.phase !== 'fighting') return false;
    if (this.state.sealQueue.length < REQUIRED_SEALS_TO_CAST) {
      const missing = REQUIRED_SEALS_TO_CAST - this.state.sealQueue.length;
      this.spawnFloat(
        0.24,
        0.36,
        `請先結完印 (${this.state.sealQueue.length}/${REQUIRED_SEALS_TO_CAST})`,
        '#f5c451',
        1.02,
        `還差 ${missing} 印才可發射`
      );
      this.emit(true);
      return false;
    }

    // If Ultimate gauge is 100% when casting completed 3 seals, unleash Ultimate Beam!
    if (this.state.ultGauge >= 100) {
      this.state.ultGauge = 0;
      this.state.sealQueue = [];
      this.visual.ultBeam = 1.0;
      const ultRecipe = this.trueUltUnlocked ? TRUE_ULTIMATE_RECIPE : SPELL_RECIPES[0];
      this.executeRecipe(
        ultRecipe,
        Math.max(1.45, voiceMult),
        pitchZone,
        keyword || (this.trueUltUnlocked ? '真・全獎復權' : '結印奧義'),
        true,
        aim
      );
      return true;
    }

    let recipe = resolveSpell(this.state.sealQueue);
    if (!recipe) return false;
    if (this.trueUltUnlocked && recipe.kind === 'ultimate') {
      recipe = TRUE_ULTIMATE_RECIPE;
    }

    const effectiveManaCost = this.drillBuff ? Math.max(4, Math.round(recipe.manaCost * 0.85)) : recipe.manaCost;
    if (this.state.playerMana < effectiveManaCost) {
      this.spawnFloat(0.24, 0.36, '魔力不足!', '#c4242a', 1.05, `需要 ${effectiveManaCost} MP`);
      this.emit(true);
      return false;
    }

    this.state.playerMana = Math.max(0, this.state.playerMana - effectiveManaCost);
    this.state.sealQueue = [];
    this.executeRecipe(recipe, voiceMult, pitchZone, keyword, false, aim);
    return true;
  }

  /**
   * 首領閃避判定（有明確的反制窗口，不會讓玩家覺得是純運氣）：
   * - 禁術・天元破、純護盾法術不會被閃避
   * - 破防中、完美格擋後的「破綻」、破印儀式、出招動畫中、出招前 1 秒的蓄力期都無法閃避
   * - 閃避後 2.8 秒冷卻，不會連續閃
   * - 雷系法術速度快，閃避率減半；首領有護盾時傾向硬吃
   */
  private rollBossDodge(recipe: SpellRecipe, isUltimateTrigger: boolean): boolean {
    if (isUltimateTrigger || recipe.kind === 'ultimate' || recipe.basePower <= 0) return false;
    if (this.state.phase !== 'fighting') return false;
    if (this.visual.bossIntroSec > 0 || this.visual.bossAttackAnimSec > 0) return false;
    if (this.state.bossStaggerSec > 0 || this.state.bossOpeningSec > 0) return false;
    const intent = this.state.intent;
    if (intent.kind === 'seal_break') return false;
    if ((intent.kind === 'attack' || intent.kind === 'heavy') && intent.remainingSec <= 1.0) return false;
    if (this.visual.time < this.dodgeCooldownUntil) return false;

    let chance = [0.16, 0.22, 0.28][this.state.bossIndex] ?? 0.22;
    if (this.state.bossEnraged) chance += 0.1;
    if (recipe.element === 'thunder') chance *= 0.5;
    if (this.state.bossShield > 0) chance *= 0.6;
    return Math.random() < chance;
  }

  private executeRecipe(
    recipe: SpellRecipe,
    rawVoiceMult: number,
    pitchZone: PitchZone,
    keyword: string | null,
    isUltimateTrigger: boolean,
    aim?: AimState
  ) {
    const boss = BOSSES[this.state.bossIndex] || BOSSES[0];
    const voiceMult = Math.max(1.0, Math.min(1.75, rawVoiceMult));
    const isOverdrive = voiceMult >= 1.32;
    // 大字提示：只要這一招有吃到聲音（音量倍率或口令）就跳出來
    if (voiceMult > 1.02 || keyword) {
      this.state.voiceCast = {
        seq: ++this.voiceCastSeq,
        mult: voiceMult,
        zone: pitchZone,
        keyword: keyword ?? null,
        ultimate: isUltimateTrigger,
      };
    }
    const isHighPitch = pitchZone === 'high';
    const isLowPitch = pitchZone === 'low';

    const aimQuality = isUltimateTrigger || recipe.kind === 'shield' ? 'body' : aim?.quality || 'body';
    const aimMiss = recipe.basePower > 0 && aimQuality === 'miss';
    const isDodged = !aimMiss && this.rollBossDodge(recipe, isUltimateTrigger);
    const isMiss = aimMiss || isDodged;
    const isCoreLock = recipe.basePower > 0 && aimQuality === 'core';

    const critChance = 0.14 + (isHighPitch ? 0.32 : 0) + (isOverdrive ? 0.15 : 0);
    const isCrit = isUltimateTrigger || isCoreLock || Math.random() < critChance;

    let dmg = isMiss ? 0 : recipe.basePower * voiceMult;
    const tags: string[] = [];

    if (!isMiss && dmg > 0 && this.solderBuff !== 'none') {
      const mult = this.solderBuff === 'overclocked' ? 1.25 : 1.15;
      dmg *= mult;
      tags.push(this.solderBuff === 'overclocked' ? '過載電容 +25%' : '精密焊點 +15%');
    }

    if (isCoreLock) {
      dmg *= 1.35;
      tags.push('◎ 核心鎖定 +35%');
    }
    if (isOverdrive) {
      this.state.voiceOverdrives += 1;
      tags.push(`聲浪過載 ${voiceMult.toFixed(2)}x`);
    }
    if (keyword) {
      dmg *= 1.12;
      tags.push(`詠唱「${keyword}」`);
    }
    if (recipe.basePower > 0 && !isMiss) {
      if (recipe.element === this.state.bossWeakness || recipe.element === 'arcane') {
        dmg *= 1.42;
        tags.push('弱點 WEAK');
      } else if (boss.resistance && recipe.element === boss.resistance) {
        dmg *= 0.72;
        tags.push('抗性 RESIST');
      }
      if (this.state.bossStaggerSec > 0) {
        dmg *= 1.5;
        tags.push('破防 +50%');
      }
      if (isCrit && !isCoreLock) {
        dmg *= 1.3;
        tags.push(isHighPitch ? '高音暴擊 CRIT' : '暴擊 CRIT');
      }
    }

    const finalDmg = Math.round(dmg);
    const armorBreakBonus = Math.round((recipe.armorBreak || 25) * (isLowPitch ? 1.4 : 1.0) * voiceMult);

    let shieldGain = 0;
    let healGain = 0;
    if (recipe.shieldGain > 0) {
      shieldGain = Math.round(recipe.shieldGain * (0.85 + voiceMult * 0.2));
      this.state.playerShield = Math.min(180, this.state.playerShield + shieldGain);
      this.spawnFloat(0.24, 0.34, `+${shieldGain} 盾`, '#1d5fbf', 1.05);
    }
    if (recipe.healAmount > 0) {
      healGain = Math.round(recipe.healAmount * (0.85 + voiceMult * 0.2));
      this.state.playerHp = Math.min(this.state.playerMaxHp, this.state.playerHp + healGain);
      this.spawnFloat(0.24, 0.28, `+${healGain} HP`, '#2e7d32', 1.15);
    }
    if (recipe.reflectNext) {
      this.state.playerReflect = true;
    }

    this.visual.lastCastAt = this.visual.time;

    if (isMiss) {
      // Refund 50% mana on miss and fly projectile toward aimed 3D point!
      this.state.playerMana = Math.min(this.state.playerMaxMana, this.state.playerMana + Math.round(recipe.manaCost * 0.5));
      this.visual.projectiles.push({
        id: this.nextId++,
        kind: recipe.kind,
        element: recipe.element,
        color: recipe.color,
        progress: 0,
        powerScale: voiceMult,
        isCrit: false,
        missed: isDodged,
        targetX: aim?.worldX,
        targetY: aim?.worldY,
        targetZ: aim?.worldZ,
      });
      if (isDodged) {
        this.state.bossDodges += 1;
        this.state.combo = 0;
        this.dodgeCooldownUntil = this.visual.time + 2.8;
        this.visual.bossDodgeTriggerId += 1;
        this.visual.bossDodgeDir = Math.random() < 0.5 ? -1 : 1;
        this.spawnFloat(0.74, 0.36, 'MISS', '#c0c0c0', 1.3, '首領閃開了！');
        this.addLog('BOSS', `${boss.nameZh} 閃開了 ${recipe.nameZh}！格擋反彈或打破護盾可製造破綻。`, 'negative');
      } else {
        this.spawnFloat(0.58, 0.36, 'MISS!', '#94a3b8', 1.15, '準星偏離首領');
        this.addLog('SPELL', `${recipe.nameZh} 偏離目標！請將準星對準首領。`, 'neutral');
      }
    } else if (finalDmg > 0) {
      if (!this.remoteControlled) {
        this.applyDamageToBoss(finalDmg, armorBreakBonus, recipe.nameZh);
      } else {
        this.state.totalDamage += finalDmg;
      }

      this.visual.projectiles.push({
        id: this.nextId++,
        kind: recipe.kind,
        element: recipe.element,
        color: recipe.color,
        progress: 0,
        powerScale: voiceMult,
        isCrit,
        targetX: aim?.worldX,
        targetY: aim?.worldY,
        targetZ: aim?.worldZ,
      });

      this.visual.bossFlash = 0.85;
      this.visual.shake = Math.min(1, 0.22 + (isCrit ? 0.25 : 0) + (recipe.kind === 'ultimate' ? 0.45 : 0));
      this.spawnFloat(
        0.74 + (Math.random() - 0.5) * 0.08,
        0.38,
        `-${finalDmg}`,
        isCoreLock ? '#ffd166' : isCrit ? '#f59e0b' : recipe.color,
        isCoreLock ? 1.48 : isCrit ? 1.35 : 1.12,
        tags.slice(0, 2).join(' · ')
      );
    }

    if (!isUltimateTrigger) {
      const baseUltGain = 10 + recipe.seals.length * 5 + (isOverdrive ? 6 : 0);
      const ultGain = this.drillBuff ? Math.round(baseUltGain * 1.25) : baseUltGain;
      this.state.ultGauge = Math.min(100, this.state.ultGauge + ultGain);
    }

    this.state.spellsCast += 1;
    this.state.lastSpellName = recipe.nameZh;
    this.state.lastVoiceMult = voiceMult;

    spellSynth.playSpellCast(recipe, voiceMult, isCrit);
    if (isUltimateTrigger) {
      spellSynth.speak('禁術，天元破！');
    }

    this.addLog(
      isOverdrive ? 'VOICE' : 'SPELL',
      `${recipe.nameZh}${finalDmg > 0 ? ` 造成 ${finalDmg} 傷害` : ''}${tags.length ? `（${tags.join('、')}）` : ''}`,
      isCrit || isOverdrive ? 'hue' : 'neutral'
    );

    // Notify multiplayer room of our cast (Sanctuary / Spirit spells also share 45% heal/shield to squad!)
    this.hooks.onLocalSpellCast?.({
      spellName: recipe.nameZh,
      element: recipe.element,
      color: recipe.color,
      damage: finalDmg,
      armorBreak: armorBreakBonus,
      isCrit,
      isUltimate: isUltimateTrigger,
      voiceMult,
      healAll: healGain > 0 ? Math.round(healGain * 0.45) : 0,
      shieldAll: shieldGain > 0 && recipe.kind === 'shield' ? Math.round(shieldGain * 0.4) : 0,
    });

    this.emit(true);
  }

  private applyDamageToBoss(finalDmg: number, armorBreakBonus: number, spellName: string, isTeammate = false) {
    let remaining = finalDmg;
    if (this.state.bossShield > 0) {
      const shieldDmg = Math.round(remaining + armorBreakBonus);
      const absorbed = Math.min(this.state.bossShield, shieldDmg);
      this.state.bossShield -= absorbed;
      // Active Boss Shield now blocks 75% of raw damage until shattered!
      remaining = Math.max(0, Math.round(finalDmg * 0.25));
      if (this.state.bossShield === 0) {
        this.state.bossStaggerSec = Math.max(this.state.bossStaggerSec, 3.2);
        this.spawnFloat(0.74, 0.28, '護盾擊碎!', '#5b9bff', 1.35);
        this.addLog('BREAK', `${spellName} 擊碎首領護盾！`, 'positive');
      }
    }

    this.state.bossHp = Math.max(0, this.state.bossHp - remaining);
    if (!isTeammate) {
      this.state.totalDamage += remaining;
    }
    this.state.combo += 1;
    this.state.maxCombo = Math.max(this.state.maxCombo, this.state.combo);
    this.state.score += Math.round(remaining * (1 + Math.min(1, this.state.combo * 0.05)));

    // Trigger ENRAGED Phase 2 once Boss drops below 50% HP!
    if (!this.state.bossEnraged && this.state.bossHp > 0 && this.state.bossHp <= this.state.bossMaxHp * 0.5) {
      const boss = BOSSES[this.state.bossIndex] || BOSSES[0];
      this.state.bossEnraged = true;
      const rageShield = Math.round((150 + this.state.bossIndex * 60) * this.state.hpScale);
      this.state.bossShield += rageShield;
      this.visual.shake = 0.78;
      this.spawnFloat(0.74, 0.26, '🔥 怒氣狂暴 ENRAGED!', '#ec5f74', 1.42, `攻速 +32% · +${rageShield} 護盾`);
      this.addLog('BOSS', `${boss.nameZh} 進入狂暴階段！${boss.enrageQuoteZh}`, 'negative');
    }

    if (this.state.bossHp <= 0) {
      this.handleBossDefeated();
    }
  }

  /** Apply a remote co-op teammate's 3D spell projectile + Boss damage (Host authoritative) */
  applyRemoteTeammateSpell(ev: CoopSpellEvent) {
    if (this.state.phase !== 'fighting') return;

    if (ev.damage > 0) {
      this.visual.projectiles.push({
        id: this.nextId++,
        kind: ev.isUltimate ? 'ultimate' : 'attack',
        element: ev.element,
        color: ev.color,
        progress: 0,
        powerScale: ev.voiceMult,
        isCrit: ev.isCrit,
        fromSlot: ev.fromSlot,
      });
      this.visual.bossFlash = Math.max(this.visual.bossFlash, 0.72);
      if (ev.isUltimate) {
        this.visual.shake = Math.max(this.visual.shake, 0.5);
      }

      if (!this.remoteControlled) {
        this.applyDamageToBoss(ev.damage, ev.armorBreak, `${ev.fromName} 的 ${ev.spellName}`, true);
      }

      this.spawnFloat(
        0.74 + (Math.random() - 0.5) * 0.14,
        0.36,
        `-${ev.damage}`,
        ev.color,
        ev.isCrit ? 1.25 : 1.0,
        `${ev.fromName} · ${ev.spellName}`
      );
      this.addLog('COOP', `[${ev.fromName}] 施放 ${ev.spellName} 造成 ${ev.damage} 傷害！`, 'hue');
    }

    if (ev.healAll && ev.healAll > 0) {
      this.state.playerHp = Math.min(this.state.playerMaxHp, this.state.playerHp + ev.healAll);
      this.spawnFloat(0.24, 0.28, `+${ev.healAll} HP`, '#3fc07a', 1.05, `${ev.fromName} 隊伍治癒`);
    }
    if (ev.shieldAll && ev.shieldAll > 0) {
      this.state.playerShield = Math.min(180, this.state.playerShield + ev.shieldAll);
      this.spawnFloat(0.24, 0.34, `+${ev.shieldAll} 盾`, '#5b9bff', 1.0, `${ev.fromName} 結界庇護`);
    }

    this.emit(true);
  }

  /** Receives Boss damage on local player (called by Host directly or via WS broadcast on Guest) */
  receiveBossAttack(rawDamage: number, intentName: string, heavy: boolean, opts: BossHitOpts = {}) {
    if (this.state.phase !== 'fighting' || rawDamage <= 0) return;
    const boss = BOSSES[this.state.bossIndex] || BOSSES[0];
    const rain = opts.style === 'rain';

    // 連擊的第 2 下之後不再重複喊話與出招動畫
    if (!opts.quiet) {
      this.visual.bossAttackAnimSec = this.visual.bossAttackAnimDuration;
      this.visual.bossAttackHeavy = heavy;
      this.visual.bossAttackName = intentName;
      this.visual.bossAttackTriggerId += 1;
      const line = opts.voice ? BOSS_VOICE[opts.voice] : undefined;
      if (line && opts.voice) {
        spellSynth.playBossLine(opts.voice);
        this.visual.bossLineText = line.text;
        this.visual.bossLineUntil = this.visual.time + Math.max(1.2, line.duration / (line.rate ?? 1) + 0.25);
      } else {
        spellSynth.playAwardCelebration('attack');
        this.visual.bossLineText = '再拔一獎！';
        this.visual.bossLineUntil = this.visual.time + 1.22;
      }
    }

    // Tighter tactical Perfect Parry window (1.35s before hit) so holding fist forever only blocks 50%!
    // 從天而降的攻擊沒有對準首領的反彈路徑：只能握拳減傷
    const isRecentGuard = this.state.guarding && this.visual.time - this.guardStartedAt < 1.35;
    const isPerfectParry = !rain && (this.state.playerReflect || isRecentGuard);

    this.visual.projectiles.push({
      id: this.nextId++,
      kind: heavy ? 'ultimate' : 'attack',
      element: boss.weakness,
      color: boss.color,
      progress: 0,
      powerScale: heavy ? 1.35 : rain ? 0.7 : 1.0,
      isCrit: heavy,
      fromBoss: true,
      fromSky: rain || undefined,
    });

    // 封印：所有玩家的這個印記暫時不能用
    if (opts.lock && !this.state.playerDown) {
      this.state.sealLock = { seal: opts.lock.seal, sec: opts.lock.sec };
      this.spawnFloat(0.3, 0.46, `${SEALS[opts.lock.seal].nameZh}被封印了！`, '#9fd0ff', 1.2, `${opts.lock.sec} 秒內無法使用`);
      this.addLog('BOSS', `${boss.nameZh} 封住了你的${SEALS[opts.lock.seal].nameZh}（${opts.lock.sec} 秒）！`, 'negative');
    }

    // 已倒下（觀戰中）：看得到首領出招，但不再受傷
    if (this.state.playerDown) {
      this.emit(true);
      return;
    }

    if (isPerfectParry) {
      const reflectDmg = Math.round(rawDamage * (this.state.playerReflect ? 2.2 : 1.55));
      this.state.playerReflect = false;
      this.state.perfectParries += 1;
      this.state.playerMana = Math.min(this.state.playerMaxMana, this.state.playerMana + 24);
      this.state.ultGauge = Math.min(100, this.state.ultGauge + 22);
      this.visual.parryFlash = 1.0;
      this.visual.shake = 0.5;
      this.state.bossOpeningSec = 3.0;
      this.spawnFloat(0.26, 0.34, 'PERFECT PARRY!', '#3fc07a', 1.3, `反彈 ${reflectDmg} 傷害 · +24 MP`);
      this.spawnFloat(0.74, 0.42, `-${reflectDmg}`, '#3fc07a', 1.2);
      this.addLog('PARRY', `完美格擋「${intentName}」，反彈 ${reflectDmg} 傷害並回復魔力！`, 'positive');

      if (!this.remoteControlled) {
        this.applyDamageToBoss(reflectDmg, 30, '完美格擋反彈', false);
      } else {
        this.state.totalDamage += reflectDmg;
        this.hooks.onLocalSpellCast?.({
          spellName: '完美格擋反彈',
          element: 'earth',
          color: '#3fc07a',
          damage: reflectDmg,
          armorBreak: 30,
          isCrit: true,
          isUltimate: false,
          voiceMult: 1.25,
          healAll: 0,
          shieldAll: 0,
        });
      }
    } else {
      let incoming = this.state.guarding ? Math.round(rawDamage * 0.45) : rawDamage;
      const shielded = Math.min(this.state.playerShield, incoming);
      this.state.playerShield -= shielded;
      incoming -= shielded;

      this.state.playerHp = Math.max(0, this.state.playerHp - incoming);
      if (incoming > 0) {
        this.state.combo = 0;
        this.visual.playerFlash = 0.9;
        this.visual.shake = heavy ? 0.72 : 0.38;
      }
      spellSynth.playBossAttack(heavy);
      this.spawnFloat(
        0.24,
        0.36,
        incoming > 0 ? `-${incoming} HP` : '護盾吸收!',
        incoming > 0 ? '#c4242a' : '#1d5fbf',
        1.2,
        shielded > 0 ? `護盾抵擋 ${shielded}` : undefined
      );
      this.addLog(
        'BOSS',
        `${boss.nameZh} 施放「${intentName}」，造成 ${incoming} 傷害${shielded > 0 ? `（護盾吸收 ${shielded}）` : ''}。`,
        incoming > 0 ? 'negative' : 'neutral'
      );

      if (this.state.playerHp <= 0 && (this.coop || this.remoteControlled)) {
        // 多人連線：倒下後觀戰，隊友繼續打；全員倒下時由房主宣告落敗
        this.state.playerHp = 0;
        this.state.playerDown = true;
        this.state.guarding = false;
        this.state.playerReflect = false;
        this.state.sealQueue = [];
        this.spawnFloat(0.5, 0.42, '你倒下了', '#ff4040', 1.3, '觀戰中：隊友還在奮戰');
        this.addLog('COOP', '你倒下了……轉為觀戰，為隊友加油！', 'negative');
      } else if (this.state.playerHp <= 0) {
        this.state.phase = 'defeat';
        this.addLog('SYSTEM', '魔力耗盡倒下……調整手勢與護盾節奏再戰！', 'negative');
      }
    }

    this.emit(true);
  }

  private handleBossDefeated() {
    const boss = BOSSES[this.state.bossIndex] || BOSSES[0];
    const waveMult = this.state.endless ? this.state.endlessWave : this.state.bossIndex + 1;
    this.state.score += 1000 * waveMult;
    this.visual.shake = 0.85;
    this.visual.bossIntroSec = 0;
    this.visual.bossAttackAnimSec = 0;
    spellSynth.stopAwardCelebration();
    // 過關 / 全破音效由 useBattleSfx 依階段變化播放

    if (this.state.endless) {
      this.state.phase = 'stage_clear';
      this.addLog(
        'SYSTEM',
        `無盡第 ${this.state.endlessWave} 波突破！擊敗 ${boss.nameZh}，剩餘 HP ${Math.round(this.state.playerHp)}/${this.state.playerMaxHp}（血量將延續至下一波）。`,
        'positive'
      );
      spellSynth.speak(`第${this.state.endlessWave}波突破`);
      return;
    }

    if (this.state.bossIndex < BOSSES.length - 1) {
      this.state.phase = 'stage_clear';
      this.addLog('SYSTEM', `擊敗 ${boss.nameZh}！準備迎戰下一位首領。`, 'positive');
      spellSynth.speak(`擊敗${boss.nameZh}`);
    } else {
      this.state.phase = 'victory';
      this.addLog('SYSTEM', `全三關制霸！最終總分 ${this.state.score.toLocaleString()}。`, 'positive');
      spellSynth.speak('恭喜通關，全首領制霸');
    }
  }

  /** 連擊 / 落雨的後續段數（房主端排程） */
  private pendingHits: Array<{ at: number; damage: number; name: string; opts: BossHitOpts }> = [];

  private fireBossHit(damage: number, name: string, heavy: boolean, opts: BossHitOpts) {
    this.hooks.onHostBossAttack?.(damage, name, heavy, opts);
    this.receiveBossAttack(damage, name, heavy, opts);
  }

  private executeBossIntent() {
    const intent = this.state.intent;
    const boss = BOSSES[this.state.bossIndex] || BOSSES[0];

    if (intent.kind === 'barrier') {
      const gain = Math.round((this.state.bossIndex === 2 ? 230 : 170) * this.state.hpScale);
      this.state.bossShield += gain;
      if (boss.adaptive) {
        const pool: SealId[] = ['fire', 'water', 'thunder'];
        const nextWeak = pool[(this.intentCounter + 1) % pool.length];
        this.state.bossWeakness = nextWeak;
        this.addLog('BOSS', `${boss.nameZh} 重構屬性！新弱點：${SEALS[nextWeak].nameZh}，獲得 ${gain} 護盾。`, 'hue');
      } else {
        this.addLog('BOSS', `${boss.nameZh} 展開 ${gain} 點護盾！`, 'neutral');
      }
      this.spawnFloat(0.74, 0.34, `+${gain} 護盾`, boss.accent, 1.15);
    } else if (intent.kind === 'seal_break') {
      // Punish failed Seal-Break Trial: Boss recovers HP + gains emergency Shield!
      const healBoss = Math.round(140 * this.state.hpScale);
      const shieldBoss = Math.round(180 * this.state.hpScale);
      this.state.bossHp = Math.min(this.state.bossMaxHp, this.state.bossHp + healBoss);
      this.state.bossShield += shieldBoss;
      this.spawnFloat(0.74, 0.30, '破印失敗！', '#ec5f74', 1.3, `首領回血 +${healBoss} · 護盾 +${shieldBoss}`);
      this.addLog('BOSS', `未能及時中斷「${intent.nameZh}」！首領回復 ${healBoss} HP 並展開 ${shieldBoss} 護盾！`, 'negative');
    }

    if (intent.damage > 0) {
      const style: BossHitOpts['style'] = intent.kind === 'rain' ? 'rain' : intent.kind === 'combo' ? 'combo' : 'normal';
      const heavy = intent.kind === 'heavy' || intent.kind === 'dash';
      const lock = intent.kind === 'lock' ? { seal: this.state.bossWeakness, sec: intent.lockSec ?? 5 } : undefined;
      this.fireBossHit(intent.damage, intent.nameZh, heavy, { style, voice: intent.voice, lock });
      const hits = intent.hits ?? 1;
      for (let k = 1; k < hits; k++) {
        this.pendingHits.push({
          at: this.visual.time + k * (intent.hitGap ?? 0.4),
          damage: intent.damage,
          name: intent.nameZh,
          opts: { style, quiet: true },
        });
      }
    }

    if (this.state.phase === 'fighting') {
      this.intentCounter++;
      this.state.intent = this.rollNextIntent(this.state.bossIndex, this.intentCounter);
    }
    this.emit(true);
  }

  tick(dtSec: number) {
    const dt = Math.min(0.08, Math.max(0.001, dtSec));
    this.visual.time += dt;
    this.visual.shake = Math.max(0, this.visual.shake - dt * 2.4);
    this.visual.bossFlash = Math.max(0, this.visual.bossFlash - dt * 3.2);
    this.visual.playerFlash = Math.max(0, this.visual.playerFlash - dt * 3.0);
    this.visual.parryFlash = Math.max(0, this.visual.parryFlash - dt * 2.5);
    this.visual.ultBeam = Math.max(0, this.visual.ultBeam - dt * 1.45);
    this.visual.bossIntroSec = Math.max(0, this.visual.bossIntroSec - dt);
    this.visual.bossAttackAnimSec = Math.max(0, this.visual.bossAttackAnimSec - dt);

    for (let i = this.visual.projectiles.length - 1; i >= 0; i--) {
      const p = this.visual.projectiles[i];
      p.progress += dt * (p.kind === 'ultimate' ? 2.2 : 3.0);
      if (p.progress >= 1) {
        this.visual.projectiles.splice(i, 1);
      }
    }

    for (let i = this.visual.particles.length - 1; i >= 0; i--) {
      const pt = this.visual.particles[i];
      pt.age += dt;
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.vx *= 0.94;
      pt.vy *= 0.94;
      pt.alpha = Math.max(0, 1 - pt.age / pt.maxAge);
      if (pt.age >= pt.maxAge) {
        this.visual.particles.splice(i, 1);
      }
    }

    for (let i = this.visual.floats.length - 1; i >= 0; i--) {
      const f = this.visual.floats[i];
      f.age += dt;
      f.y -= dt * 0.08;
      if (f.age >= f.maxAge) {
        this.visual.floats.splice(i, 1);
      }
    }

    if (this.state.phase !== 'fighting') return;

    this.state.elapsedSec += dt;
    this.state.bossOpeningSec = Math.max(0, this.state.bossOpeningSec - dt);
    const manaRegen = this.state.guarding ? 4.2 : 7.6;
    this.state.playerMana = Math.min(this.state.playerMaxMana, this.state.playerMana + manaRegen * dt);

    // 封印倒數（每位玩家各自計時）
    if (this.state.sealLock) {
      this.state.sealLock.sec -= dt;
      if (this.state.sealLock.sec <= 0) {
        this.state.sealLock = null;
        this.spawnFloat(0.3, 0.5, '封印解除', '#9fd0ff', 1.0);
        this.emit(true);
      }
    }

    // 連擊 / 落雨的後續段數
    if (this.pendingHits.length && !this.remoteControlled) {
      if (this.state.phase !== 'fighting') this.pendingHits = [];
      else {
        const due = this.pendingHits.filter((h) => h.at <= this.visual.time);
        if (due.length) {
          this.pendingHits = this.pendingHits.filter((h) => h.at > this.visual.time);
          for (const h of due) this.fireBossHit(h.damage, h.name, false, h.opts);
        }
      }
    }

    if (!this.remoteControlled) {
      if (this.visual.bossIntroSec > 0) {
        // Hold first attack countdown while Boss completes its 3.82s 「再拔一獎」 entrance
      } else if (this.state.bossStaggerSec > 0) {
        this.state.bossStaggerSec = Math.max(0, this.state.bossStaggerSec - dt);
      } else {
        // Enraged Boss attacks 32% faster!
        const pace = this.state.bossEnraged ? 1.32 : 1.0;
        this.state.intent.remainingSec -= dt * pace;
        if (this.state.intent.remainingSec <= 0) {
          this.executeBossIntent();
        }
      }
    }

    this.emit(false);
  }
}
