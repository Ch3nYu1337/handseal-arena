export type SealId = 'fire' | 'water' | 'thunder' | 'earth';

export type CameraMode = 'first' | 'third';

export type AimQuality = 'core' | 'body' | 'miss';

export interface AimState {
  quality: AimQuality;
  worldX: number;
  worldY: number;
  worldZ: number;
}

export interface SealDefinition {
  id: SealId;
  kanji: string;
  nameZh: string;
  nameEn: string;
  gestureZh: string;
  gestureShort: string;
  gestureHint: string;
  key: string;
  color: string;
  softBg: string;
  pitchHz: number;
  role: string;
  voiceKeywords: string[];
}

export type SpellKind = 'attack' | 'shield' | 'hybrid' | 'ultimate';

export interface SpellRecipe {
  id: string;
  seals: SealId[];
  nameZh: string;
  nameEn: string;
  kind: SpellKind;
  element: SealId | 'arcane';
  basePower: number;
  shieldGain: number;
  healAmount: number;
  manaCost: number;
  armorBreak?: number;
  reflectNext?: boolean;
  color: string;
  description: string;
}

export type BossIntentKind = 'attack' | 'heavy' | 'seal_break' | 'barrier' | 'combo' | 'rain' | 'dash' | 'lock';

export interface BossIntent {
  id: string;
  kind: BossIntentKind;
  nameZh: string;
  damage: number;
  durationSec: number;
  remainingSec: number;
  counterHint: string;
  requiredSeals?: SealId[];
  brokenIndices?: number[];
  /** 連擊 / 落雨的段數與間隔 */
  hits?: number;
  hitGap?: number;
  /** 封印秒數 */
  lockSec?: number;
  /** 出招時播放的語音 id */
  voice?: string;
}

export interface BossDefinition {
  id: string;
  stage: number;
  nameZh: string;
  nameEn: string;
  titleZh: string;
  chapterZh: string;
  storyPremise: string;
  quoteZh: string;
  enrageQuoteZh: string;
  clearEpilogue: string;
  maxHp: number;
  startingShield: number;
  weakness: SealId;
  resistance?: SealId;
  color: string;
  accent: string;
  adaptive?: boolean;
  description: string;
}

export interface FingerStates {
  thumb: boolean;
  index: boolean;
  middle: boolean;
  ring: boolean;
  pinky: boolean;
}

export interface LandmarkPoint {
  x: number;
  y: number;
  z: number;
}

export interface HandTelemetry {
  active: boolean;
  loading: boolean;
  error: string | null;
  handsCount: number;
  detectedSeal: SealId | null;
  releasing: boolean;
  partingArmed: boolean;
  partingProgress: number;
  confidence: number;
  holdProgress: number;
  dualHandReady: boolean;
  fingerStates: FingerStates;
  pinchRatio: number;
  fps: number;
  landmarks: LandmarkPoint[][];
}

export interface VoiceTelemetry {
  active: boolean;
  error: string | null;
  speechSupported: boolean;
  speechActive: boolean;
  rms: number;
  peakRms: number;
  pitchHz: number;
  pitchZone: PitchZone;
  powerMultiplier: number;
  lastTranscript: string;
  lastMatchedKeyword: string | null;
  /** 最近一次聽到口令的時間（performance.now；0 = 沒聽過），畫面用它決定要不要跳提示 */
  keywordAt: number;
  waveform: number[];
}

export interface CombatLogEntry {
  id: number;
  timeStr: string;
  tag: 'SPELL' | 'PARRY' | 'BOSS' | 'BREAK' | 'VOICE' | 'COOP' | 'SYSTEM';
  text: string;
  highlight?: 'positive' | 'negative' | 'hue' | 'neutral';
}

export interface FloatingNumber {
  id: number;
  x: number;
  y: number;
  text: string;
  subtext?: string;
  color: string;
  age: number;
  maxAge: number;
  scale: number;
}

export type PitchZone = 'low' | 'mid' | 'high';

export interface SpellProjectile {
  id: number;
  kind: SpellKind;
  element: SealId | 'arcane';
  color: string;
  progress: number;
  powerScale: number;
  isCrit: boolean;
  fromBoss?: boolean;
  /** 首領的「從天而降」攻擊：從玩家頭頂落下 */
  fromSky?: boolean;
  fromSlot?: number;
  /** 首領閃避成功：投射物飛向原位落空 */
  missed?: boolean;
  targetX?: number;
  targetY?: number;
  targetZ?: number;
}

export interface ArenaParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  alpha: number;
  age: number;
  maxAge: number;
}

export interface BattleSnapshot {
  phase: 'ready' | 'fighting' | 'stage_clear' | 'victory' | 'defeat';
  bossIndex: number;
  bossHp: number;
  bossMaxHp: number;
  bossShield: number;
  bossWeakness: SealId;
  bossStaggerSec: number;
  bossEnraged: boolean;
  bossIntroTriggerId: number;
  /** 完美格擋後的「破綻」秒數：期間首領無法閃避 */
  bossOpeningSec: number;
  /** 本場首領成功閃避次數 */
  bossDodges: number;
  hpScale: number;
  intent: BossIntent;
  playerHp: number;
  playerMaxHp: number;
  playerShield: number;
  playerMana: number;
  playerMaxMana: number;
  playerReflect: boolean;
  guarding: boolean;
  ultGauge: number;
  sealQueue: SealId[];
  combo: number;
  maxCombo: number;
  score: number;
  totalDamage: number;
  perfectParries: number;
  voiceOverdrives: number;
  /** 最近一次放招時的聲音加成（要在大字提示用） */
  voiceCast: {
    /** 序號：每次放招 +1，方便 UI 判斷是新的一招 */
    seq: number;
    mult: number;
    zone: 'low' | 'mid' | 'high';
    keyword: string | null;
    ultimate: boolean;
  } | null;
  spellsCast: number;
  elapsedSec: number;
  lastSpellName: string | null;
  lastVoiceMult: number;
  combatLog: CombatLogEntry[];
  /** 多人連線中倒下 → 觀戰（不能行動、不再受傷），直到過關或全員倒下 */
  playerDown: boolean;
  /** 首領「封印」：這個印記暫時不能用 */
  sealLock: { seal: SealId; sec: number } | null;
  /** 無盡挑戰模式（Boss Rush：血量不重置連續挑戰強化首領） */
  endless: boolean;
  /** 無盡模式目前波數（1 起算） */
  endlessWave: number;
}

export interface RoomPlayer {
  id: string;
  name: string;
  slot: number;
  color: string;
  isHost: boolean;
  hp: number;
  maxHp: number;
  shield: number;
  guarding: boolean;
  sealQueue: SealId[];
  activeSeal: SealId | null;
  totalDamage: number;
  /** 選擇的法師（舊版伺服器沒有這個欄位） */
  avatar?: string;
  /** 已倒下、正在觀戰 */
  down?: boolean;
}

export interface RoomState {
  code: string;
  hostId: string;
  bossIndex: number;
  phase: BattleSnapshot['phase'];
  hpScale: number;
  players: RoomPlayer[];
}

export interface PublicRoomSummary {
  code: string;
  hostName: string;
  playerCount: number;
  maxPlayers: number;
  bossIndex: number;
  phase: string;
}

export interface CoopSpellEvent {
  fromId: string;
  fromName: string;
  fromSlot: number;
  fromColor: string;
  spellName: string;
  element: SealId | 'arcane';
  color: string;
  damage: number;
  armorBreak: number;
  isCrit: boolean;
  isUltimate: boolean;
  voiceMult: number;
  healAll?: number;
  shieldAll?: number;
  /** 兩位隊友 1.5 秒內同屬性施放：伺服器加成 +30% 並標記 */
  combo?: boolean;
  comboWith?: string;
}

export interface SyncedBossState {
  phase: BattleSnapshot['phase'];
  bossIndex: number;
  bossHp: number;
  bossMaxHp: number;
  bossShield: number;
  bossWeakness: SealId;
  bossStaggerSec: number;
  intent: BossIntent;
  score: number;
  combo: number;
}
