import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BOSSES, REQUIRED_SEALS_TO_CAST, SEALS, resolveSpell } from './data/grimoire';
import { BattleEngine } from './engine/battleEngine';
import { VoiceChantEngine } from './audio/voiceEngine';
import { BootScreen } from './components/hud/BootScreen';
import { MicCaption, VoiceCastBanner, VoiceKeyword, VoiceStatus } from './components/hud/VoiceFeedback';
import { loadQuality, nextQuality, QUALITY_LABEL, saveQuality, type QualityPref } from './three/quality';
import { isEmbedPermissionError, mediaBlockedByEmbed } from './ui/mediaAccess';
import { spellSynth } from './audio/spellSynth';
import { utSfx } from './audio/utSfx';
import { useBattleSfx } from './audio/useBattleSfx';
import { useBattleMusic, useSceneMusic } from './audio/useBattleMusic';
import { MultiplayerClient } from './net/multiplayer';
import { useScreenStack } from './ui/useScreenStack';
import {
  classifyTrackedHands,
  createStabilityState,
  detectFrame,
  drawHandSkeletonOverlay,
  getHandLandmarker,
  resetHandLandmarker,
  resetPartingGesture,
  tickSealStability,
  type SealStabilityState,
} from './vision/handTracker';
import type { ClassificationResult } from './vision/handClassifier';
import {
  HandSimulator,
  SIM_COMBO_PRESETS,
  type SimComboPreset,
  type SimPoseId,
} from './vision/handSimulator';
import { Arena3D } from './components/Arena3D';
import { CastChargeRing } from './components/GestureGuide';
import { BattleBox } from './components/hud/BattleBox';
import { HeartIcon } from './ui/pixelArt';
import { VsEntranceOverlay } from './components/VsEntranceOverlay';
import { preloadVsPortraits } from './components/VsPortrait3D';
import { GestureDemoOverlay } from './components/GestureDemoOverlay';
import { GrimoireView } from './components/GrimoireView';
import { CalibrationView } from './components/CalibrationView';
import { BossBar } from './components/hud/BossBar';
import { GameOverScreen, PhasePanel } from './components/hud/PhaseCard';
import { ScreenFx } from './components/hud/ScreenFx';
import { VictoryCinematic, type CinematicShot } from './components/hud/VictoryCinematic';
import { PrologueOverlay } from './components/hud/PrologueOverlay';
import { SpectatePanel } from './components/hud/SpectatePanel';
import { CharacterSelect, TitleScreen } from './components/TitleScreen';
import { Overworld } from './overworld/Overworld';
import { adventureSummary, clearAdventure, loadAdventure, newAdventure, saveAdventure, type AdventureState } from './overworld/save';
import type { DialogLine } from './overworld/mapData';
import { loadSavedCharacter, saveCharacter, type CharacterId } from './data/characters';
import {
  getActiveBuffBadges,
  hasAllClues,
  loadProgression,
  saveProgression,
  type GameProgression,
} from './data/progression';
import { ELEMENT_HEX } from './three/vfx';
import type {
  AimState,
  BattleSnapshot,
  CameraMode,
  HandTelemetry,
  PitchZone,
  PublicRoomSummary,
  RoomPlayer,
  RoomState,
  SealId,
  VoiceTelemetry,
} from './types/game';

const INITIAL_HAND: HandTelemetry = {
  active: false,
  loading: false,
  error: null,
  handsCount: 0,
  detectedSeal: null,
  releasing: false,
  partingArmed: false,
  partingProgress: 0,
  confidence: 0,
  holdProgress: 0,
  dualHandReady: false,
  fingerStates: { thumb: false, index: false, middle: false, ring: false, pinky: false },
  pinchRatio: 1,
  fps: 0,
  landmarks: [],
};

const INITIAL_VOICE: VoiceTelemetry = {
  active: false,
  error: null,
  speechSupported: typeof window !== 'undefined' && ('SpeechRecognition' in window || 'webkitSpeechRecognition' in window),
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

const UI_SCALE_OPTIONS = [1, 1.15, 1.3] as const;
export type UiScaleOption = (typeof UI_SCALE_OPTIONS)[number];

function readSavedUiScale(): UiScaleOption {
  try {
    const raw = Number(localStorage.getItem('handseal-ui-scale'));
    if (raw === 1 || raw === 1.15 || raw === 1.3) return raw;
  } catch {
    // ignore storage failures
  }
  return 1;
}

function readSavedReduceMotion(): boolean {
  try {
    const raw = localStorage.getItem('handseal-reduce-motion');
    if (raw === 'true') return true;
    if (raw === 'false') return false;
  } catch {
    // ignore storage failures
  }
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

/** 打倒各幕首領、回到地圖時的旁白 */
const CLEAR_NOTICE: DialogLine[][] = [
  [
    { text: '* 評審會場的怒火熄滅了。' },
    { text: '* 你撿起了失蹤的評選會議紀錄。' },
    { text: '* （大禮堂的門……好像可以進去了。）' },
  ],
  [{ text: '* 禮堂的雷聲停了。' }, { text: '* 舞台中央，傳來紙張被撕開的聲音……' }],
  [{ text: '* 畢典風暴，平息了。' }, { text: '* （到處走走吧。大家都有話想對你說。）' }],
];

export default function App() {
  // Game UI/UX Screen Stack (replaces boolean overlay soup; handles focus trap & focus restore)
  const {
    topScreen,
    isModalTop,
    isScreenOpen,
    pushScreen,
    replaceTopScreen,
    popScreen,
    toggleScreen,
    registerContainer,
  } = useScreenStack();

  const menuOpen = isScreenOpen('menu');
  const roomDrawerOpen = isScreenOpen('coop');
  const activeModal: 'none' | 'grimoire' | 'lab' =
    topScreen === 'grimoire' ? 'grimoire' : topScreen === 'lab' ? 'lab' : 'none';
  // 校準畫面開著時才需要逐幀的原始追蹤資料，其他時候只在畫面會變時更新 React
  const labOpenRef = useRef(false);
  labOpenRef.current = activeModal === 'lab';

  const [uiScale, setUiScale] = useState<UiScaleOption>(readSavedUiScale);
  const [reduceMotion, setReduceMotion] = useState<boolean>(readSavedReduceMotion);
  const [muted, setMuted] = useState(false);
  // 戰鬥配樂開關（記住選擇）
  const [musicOn, setMusicOn] = useState(() => {
    try {
      return localStorage.getItem('handseal-music') !== '0';
    } catch {
      return true;
    }
  });
  const toggleMusic = () => {
    const next = !musicOn;
    setMusicOn(next);
    try {
      localStorage.setItem('handseal-music', next ? '1' : '0');
    } catch {
      // ignore
    }
  };
  const [holdMs, setHoldMs] = useState(240);
  const [shoutThreshold, setShoutThreshold] = useState(0.12);

  const [cameraMode, setCameraMode] = useState<CameraMode>('third');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const viewportRef = useRef<HTMLDivElement | null>(null);

  const handleChangeUiScale = useCallback((next: UiScaleOption) => {
    setUiScale(next);
    try {
      localStorage.setItem('handseal-ui-scale', String(next));
    } catch {
      // ignore
    }
  }, []);

  const cycleUiScale = useCallback(() => {
    const idx = UI_SCALE_OPTIONS.indexOf(uiScale);
    handleChangeUiScale(UI_SCALE_OPTIONS[(idx + 1) % UI_SCALE_OPTIONS.length]);
  }, [uiScale, handleChangeUiScale]);

  const toggleReduceMotion = useCallback(() => {
    setReduceMotion((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('handseal-reduce-motion', String(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  // Multiplayer & Host states
  const [playerName, setPlayerName] = useState(() => `法師_${Math.floor(100 + Math.random() * 899)}`);
  const [joinCode, setJoinCode] = useState(() => (new URLSearchParams(window.location.search).get('room') || '').toUpperCase());
  const [mpConnected, setMpConnected] = useState(false);
  const [mpClientId, setMpClientId] = useState<string | null>(null);
  const [mpError, setMpError] = useState<string | null>(null);
  const [room, setRoom] = useState<RoomState | null>(null);
  const [openRooms, setOpenRooms] = useState<PublicRoomSummary[]>([]);
  const [copiedRoom, setCopiedRoom] = useState(false);

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('room')) {
      pushScreen('coop');
    }
  }, [pushScreen]);

  const isHost = Boolean(room && mpClientId && room.hostId === mpClientId);
  const isGuest = Boolean(room && mpClientId && room.hostId !== mpClientId);
  const localPlayer = useMemo(
    () => room?.players.find((p) => p.id === mpClientId) || null,
    [room, mpClientId]
  );
  const teammates = useMemo(
    () => (room ? room.players.filter((p) => p.id !== mpClientId) : []),
    [room, mpClientId]
  );

  const handRef = useRef<HandTelemetry>(INITIAL_HAND);
  const teammatesRef = useRef<RoomPlayer[]>([]);
  teammatesRef.current = teammates;
  const aimStateRef = useRef<AimState>({ quality: 'body', worldX: 0, worldY: 3.15, worldZ: -5.4 });

  // Dual-hand center-to-outward parting cast progress (0..1)
  const [castProgress, setCastProgress] = useState(0);
  const castProgressRef = useRef(0);
  const chargeStartedAudioRef = useRef(false);

  const engineRef = useRef<BattleEngine | null>(null);
  if (!engineRef.current) {
    engineRef.current = new BattleEngine(() => {});
  }
  const engine = engineRef.current;

  // Dev-only debug handle (tree-shaken out of production builds)
  useEffect(() => {
    if (import.meta.env.DEV) {
      (window as unknown as { __hs?: unknown }).__hs = {
        engine,
        get voice() {
          return voiceEngineRef.current;
        },
        setCast: (p: number) => {
          castProgressRef.current = p;
          setCastProgress(p);
        },
      };
    }
  }, [engine]);

  // Event-driven HUD state: initialized once from engine, updated strictly via BattleEngine subscription
  const [battle, setBattle] = useState<BattleSnapshot>(() => engine.getSnapshot());

  // Undertale 音效：預載 + 依戰況播放
  useEffect(() => {
    void utSfx.preload();
  }, []);
  useBattleSfx(battle);

  // 獲勝轉場：戰鬥中 → 過關 / 全破 的那一刻啟動（黑屏 → 首領跪地 → 劇情）
  // 開場序章：第一次進入時自動播放，準備畫面可重看
  const [prologueOpen, setPrologueOpen] = useState(() => {
    try {
      return localStorage.getItem('handseal-prologue-seen') !== '1';
    } catch {
      return true;
    }
  });
  const closePrologue = useCallback(() => {
    setPrologueOpen(false);
    try {
      localStorage.setItem('handseal-prologue-seen', '1');
    } catch {
      // 無痕模式等無法寫入時，下次再播一次也無妨
    }
  }, []);
  // ---- 畫面流程：主畫面 / 選角 / 地圖探索 / 戰鬥 ----
  type Scene = 'title' | 'select' | 'overworld' | 'battle';
  /** 開機（載入模型、手勢引擎、鏡頭與麥克風）完成後才進主畫面 */
  const [booted, setBooted] = useState(false);
  const [scene, setScene] = useState<Scene>(() =>
    new URLSearchParams(window.location.search).get('room') ? 'battle' : 'title'
  );
  const sceneRef = useRef(scene);
  sceneRef.current = scene;
  const [mode, setMode] = useState<'free' | 'adventure'>('free');
  const [characterId, setCharacterId] = useState<CharacterId>(loadSavedCharacter);
  const characterRef = useRef(characterId);
  characterRef.current = characterId;
  const [adventure, setAdventure] = useState<AdventureState | null>(null);
  const [owEntry, setOwEntry] = useState<{ key: number; notice?: DialogLine[] }>({ key: 0 });
  const [saveSummary, setSaveSummary] = useState<string | null>(() => {
    const sv = loadAdventure();
    return sv ? adventureSummary(sv) : null;
  });
  const [selectReturn, setSelectReturn] = useState<Scene>('title');
  const [progression, setProgression] = useState<GameProgression>(() => {
    const p = loadProgression();
    const sv = loadAdventure();
    if (!p.campaignCleared && sv && sv.cleared.every(Boolean)) {
      const upgraded = { ...p, campaignCleared: true };
      saveProgression(upgraded);
      return upgraded;
    }
    return p;
  });
  const updateProgression = useCallback((updater: (prev: GameProgression) => GameProgression) => {
    setProgression((prev) => {
      const next = updater(prev);
      saveProgression(next);
      return next;
    });
  }, []);
  const [gestureDemoOpen, setGestureDemoOpen] = useState(false);

  // 將實習工廠焊接增益、指導老師特訓與 4/4 線索隱藏奧義同步至戰鬥引擎
  useEffect(() => {
    engine.setProgressionBuffs({
      solderBuff: progression.solderBuff,
      drillBuff: progression.drillBuff,
      trueUltUnlocked: hasAllClues(progression),
    });
  }, [engine, progression.solderBuff, progression.drillBuff, progression.clues]);

  // 全破三幕時解鎖無盡挑戰模式；無盡模式記錄最高波數與分數
  useEffect(() => {
    if (battle.phase === 'victory' && !battle.endless) {
      updateProgression((prev) => (prev.campaignCleared ? prev : { ...prev, campaignCleared: true }));
    }
    if (battle.endless && (battle.phase === 'stage_clear' || battle.phase === 'defeat')) {
      updateProgression((prev) => {
        const bestWave = Math.max(prev.bossRushBestWave, battle.endlessWave);
        const bestScore = Math.max(prev.bossRushBestScore, battle.score);
        if (bestWave === prev.bossRushBestWave && bestScore === prev.bossRushBestScore) return prev;
        return { ...prev, bossRushBestWave: bestWave, bossRushBestScore: bestScore };
      });
    }
  }, [battle.phase, battle.endless, battle.endlessWave, battle.score, updateProgression]);

  useEffect(() => {
    // 連線房間中被房主開戰時：收起序章、直接切到戰鬥畫面
    if (battle.phase === 'fighting' && room && sceneRef.current !== 'battle') {
      setPrologueOpen(false);
      setMode('free');
      setScene('battle');
    }
  }, [battle.phase, room]);

  useSceneMusic(scene, { active: !prologueOpen, enabled: musicOn });
  useBattleMusic(battle, { active: scene === 'battle' && !prologueOpen, enabled: musicOn });

  useEffect(() => {
    if (scene === 'battle') {
      preloadVsPortraits(characterId);
    }
  }, [scene, characterId]);

  const cineShotRef = useRef<CinematicShot>('none');
  const [cinematic, setCinematic] = useState<{ key: number; bossIndex: number } | null>(null);
  const prevPhaseRef = useRef(battle.phase);
  useEffect(() => {
    const prev = prevPhaseRef.current;
    prevPhaseRef.current = battle.phase;
    if (prev === 'fighting' && (battle.phase === 'stage_clear' || battle.phase === 'victory')) {
      setCinematic({ key: performance.now(), bossIndex: battle.bossIndex });
    } else if (battle.phase === 'fighting' || battle.phase === 'ready' || battle.phase === 'defeat') {
      setCinematic(null);
      cineShotRef.current = 'none';
    }
  }, [battle.phase, battle.bossIndex]);

  // Event-driven cast progress update (zero per-frame idle polling!)
  const updateCastProgressFromState = useCallback((h: HandTelemetry, snap: BattleSnapshot) => {
    const canCastSpell = snap.phase === 'fighting' && snap.sealQueue.length >= REQUIRED_SEALS_TO_CAST;
    let targetProg = 0;
    if (h.active && canCastSpell && (h.partingArmed || h.partingProgress > 0.16)) {
      targetProg = Math.max(0, Math.min(1, h.partingProgress));
      if (targetProg > 0.24 && !chargeStartedAudioRef.current) {
        chargeStartedAudioRef.current = true;
        const leadSeal = snap.sealQueue[snap.sealQueue.length - 1];
        spellSynth.playChargeStart(leadSeal ? SEALS[leadSeal].pitchHz : 392);
      }
    } else {
      chargeStartedAudioRef.current = false;
    }

    const smoothed =
      targetProg === 0 && castProgressRef.current < 0.08
        ? 0
        : castProgressRef.current + (targetProg - castProgressRef.current) * 0.48;
    const cleanProg = smoothed < 0.015 ? 0 : smoothed;
    if (Math.abs(cleanProg - castProgressRef.current) > 0.008 || (cleanProg === 0 && castProgressRef.current !== 0)) {
      castProgressRef.current = cleanProg;
      setCastProgress(cleanProg);
    }
  }, []);

  useEffect(() => {
    return engine.subscribe((snap) => {
      setBattle(snap);
      if (snap.phase !== 'fighting' || snap.sealQueue.length < REQUIRED_SEALS_TO_CAST) {
        if (castProgressRef.current !== 0) {
          castProgressRef.current = 0;
          chargeStartedAudioRef.current = false;
          setCastProgress(0);
        }
      }
    });
  }, [engine]);

  const mpRef = useRef<MultiplayerClient | null>(null);
  const [hand, setHand] = useState<HandTelemetry>(INITIAL_HAND);
  const handUiRef = useRef<HandTelemetry | null>(null);
  const handUiAtRef = useRef(0);
  const voiceUiRef = useRef({ active: false, at: 0 });
  const [camReconnecting, setCamReconnecting] = useState(false);
  const [voice, setVoice] = useState<VoiceTelemetry>(INITIAL_VOICE);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const camCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const camStreamRef = useRef<MediaStream | null>(null);
  const camRunningRef = useRef(false);
  const camRafRef = useRef(0);
  const [simCamActive, setSimCamActive] = useState(false);
  const simRunningRef = useRef(false);
  const simRafRef = useRef(0);
  const simRef = useRef<HandSimulator | null>(null);
  if (!simRef.current) simRef.current = new HandSimulator();
  const simStabilityRef = useRef<SealStabilityState | null>(null);
  const [quality, setQuality] = useState<QualityPref>(loadQuality);
  const [simUi, setSimUi] = useState<{
    pose: SimPoseId;
    handCount: 1 | 2;
    partingActive: boolean;
    comboLabel: string | null;
  }>({ pose: 'relaxed', handCount: 2, partingActive: false, comboLabel: null });
  const simUiLastRef = useRef(simUi);
  /** 被嵌在沒開鏡頭／麥克風權限的預覽框裡（例如比賽平台的預覽） */
  const mediaBlocked = useMemo(() => mediaBlockedByEmbed('camera') || mediaBlockedByEmbed('microphone'), []);
  const [embedNotice, setEmbedNotice] = useState(mediaBlocked);
  useEffect(() => {
    if (!embedNotice) return;
    const t = window.setTimeout(() => setEmbedNotice(false), 12000);
    return () => window.clearTimeout(t);
  }, [embedNotice]);
  /** 模擬鏡頭面板的進階按鈕（單指微調、連段示範）預設收起，戰鬥畫面才不會被塞滿 */
  const [simMore, setSimMore] = useState(false);
  const holdMsRef = useRef(holdMs);
  holdMsRef.current = holdMs;
  const voiceEngineRef = useRef<VoiceChantEngine | null>(null);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const toggleFullscreen = useCallback(async () => {
    if (document.fullscreenElement) {
      try {
        await document.exitFullscreen();
      } catch {
        // ignore
      }
      setIsFullscreen(false);
      return;
    }
    if (viewportRef.current?.requestFullscreen) {
      try {
        await viewportRef.current.requestFullscreen();
        setIsFullscreen(true);
      } catch {
        // ignore
      }
    }
  }, []);

  const toggleCameraMode = useCallback(() => {
    setCameraMode((prev) => (prev === 'third' ? 'first' : 'third'));
  }, []);

  useEffect(() => {
    const root = viewportRef.current;
    if (!root) return;
    const HOVER_SEL = '.ut-menu-item, .hud-menu-item, .hud-stage, button.ut-cmd';
    const CLICK_SEL = 'button, [role="menuitem"]';
    let lastHover: Element | null = null;
    const isDisabled = (el: Element) => (el as HTMLButtonElement).disabled === true;
    const onOver = (e: PointerEvent) => {
      const el = (e.target as Element | null)?.closest?.(HOVER_SEL) ?? null;
      if (el && el !== lastHover && !isDisabled(el)) utSfx.play('squeak', { throttleMs: 40 });
      lastHover = el;
    };
    const onFocus = (e: FocusEvent) => {
      const t = e.target as HTMLElement | null;
      const el = t?.closest?.(HOVER_SEL) ?? null;
      if (el && el !== lastHover && t?.matches(':focus-visible')) {
        lastHover = el;
        utSfx.play('squeak', { throttleMs: 40 });
      }
    };
    const onClick = (e: MouseEvent) => {
      const el = (e.target as Element | null)?.closest?.(CLICK_SEL) ?? null;
      if (el && !isDisabled(el)) utSfx.play('select', { throttleMs: 60 });
      // 滑鼠點過的 HUD 開關（鏡頭 / 麥克風 / 關卡 / 重來 / 模擬姿勢）立刻移除焦點：
      // 否則之後按空白鍵或 Enter 會再次觸發，鏡頭就被「莫名其妙」關掉
      if (e.detail > 0 && el instanceof HTMLElement && el.closest('.hud-toolbar, .hud-top-left, .hud-sim-panel')) {
        el.blur();
      }
    };
    root.addEventListener('pointerover', onOver);
    root.addEventListener('focusin', onFocus);
    root.addEventListener('click', onClick);
    return () => {
      root.removeEventListener('pointerover', onOver);
      root.removeEventListener('focusin', onFocus);
      root.removeEventListener('click', onClick);
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      if (e.key === 'v' || e.key === 'V') toggleCameraMode();
      else if (e.key === 'f' || e.key === 'F') void toggleFullscreen();
      else if (simRunningRef.current && sceneRef.current === 'battle' && !isModalTop) {
        if (e.key === '1') simRef.current?.setPose('fire', performance.now());
        else if (e.key === '2') simRef.current?.setPose('water', performance.now());
        else if (e.key === '3') simRef.current?.setPose('thunder', performance.now());
        else if (e.key === '4') simRef.current?.setPose('earth', performance.now());
        else if (e.key === '0' || e.key === 'c' || e.key === 'C') simRef.current?.setPose('relaxed', performance.now());
        else if (e.key === ' ' && engineRef.current?.peekSnapshot().phase === 'fighting' && t?.tagName !== 'BUTTON') {
          e.preventDefault();
          simRef.current?.triggerParting(performance.now());
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [toggleCameraMode, toggleFullscreen, isModalTop]);

  useEffect(() => {
    const client = new MultiplayerClient({
      onStatus: (connected, clientId, error) => {
        setMpConnected(connected);
        if (clientId) setMpClientId(clientId);
        setMpError(error);
      },
      onRoomUpdate: (nextRoom) => setRoom(nextRoom),
      onBossSync: (bossState, hpScale) => engineRef.current?.applyHostBossSync(bossState, hpScale),
      onHostCommand: (cmd) => {
        const eng = engineRef.current;
        if (!eng) return;
        if (cmd.command === 'start' || cmd.command === 'set_stage') {
          eng.startBattle(cmd.bossIndex ?? 0, cmd.hpScale ?? 1.0);
        } else if (cmd.command === 'next_stage') {
          eng.nextStage();
        } else if (cmd.command === 'set_hp_scale' && cmd.hpScale) {
          eng.setHpScale(cmd.hpScale);
        } else if (cmd.command === 'boss_attack' && cmd.damage) {
          eng.receiveBossAttack(cmd.damage, cmd.intentName || '首領攻擊', Boolean(cmd.heavy), {
            style: cmd.style,
            quiet: cmd.quiet,
            voice: cmd.voice,
            lock: cmd.lockSeal && cmd.lockSec ? { seal: cmd.lockSeal, sec: cmd.lockSec } : undefined,
          });
        }
      },
      onCoopSpell: (ev) => engineRef.current?.applyRemoteTeammateSpell(ev),
      onCoopSealBreak: (seal, fromName) => engineRef.current?.applyRemoteSealBreak(seal, fromName),
    });
    mpRef.current = client;
    void client.fetchOpenRooms().then((list) => setOpenRooms(list));
    return () => {
      client.disconnect();
      mpRef.current = null;
    };
  }, []);

  useEffect(() => {
    engine.setRemoteControlled(isGuest);
    // 房內有隊友時：倒下改為觀戰
    engine.setCoop(Boolean(room && room.players.length > 1));
    engine.setHooks({
      onLocalSpellCast: (payload) => {
        if (room) mpRef.current?.sendCoopSpell(payload);
      },
      onLocalSealQueued: (seal) => {
        if (room && isGuest) mpRef.current?.sendCoopSealBreak(seal);
      },
      onHostBossAttack: (damage, intentName, heavy, opts) => {
        if (room && isHost) {
          mpRef.current?.sendHostCommand({
            command: 'boss_attack',
            damage,
            intentName,
            heavy,
            style: opts.style,
            quiet: opts.quiet,
            voice: opts.voice,
            lockSeal: opts.lock?.seal,
            lockSec: opts.lock?.sec,
          });
        }
      },
    });
  }, [engine, room, isHost, isGuest]);

  useEffect(() => {
    if (!room) return;
    const bossInterval = isHost
      ? window.setInterval(() => {
          const snap = engine.getSnapshot();
          // 房主（自己也倒下時）確認全員都倒下 → 整場落敗；只要還有人站著就繼續
          if (snap.phase === 'fighting' && snap.playerDown && room) {
            const others = room.players.filter((p) => p.id !== mpClientId);
            if (others.every((p) => p.down || p.hp <= 0)) engine.declareSquadDefeat();
          }
          mpRef.current?.sendHostSync(engine.getSyncedBossState(), snap.hpScale);
        }, 110)
      : null;

    const playerInterval = window.setInterval(() => {
      const snap = engine.getSnapshot();
      mpRef.current?.sendPlayerState({
        hp: snap.playerHp,
        maxHp: snap.playerMaxHp,
        shield: snap.playerShield,
        guarding: snap.guarding,
        sealQueue: snap.sealQueue,
        activeSeal: handRef.current.detectedSeal,
        totalDamage: snap.totalDamage,
        avatar: characterRef.current,
        down: snap.playerDown,
      });
    }, 180);

    return () => {
      if (bossInterval) clearInterval(bossInterval);
      clearInterval(playerInterval);
    };
  }, [room, isHost, engine, mpClientId]);

  const handleStartOrStage = useCallback(
    (bossIdx: number) => {
      if (isGuest) return;
      if (engine.getSnapshot().endless) {
        engine.startEndlessWave(1);
        return;
      }
      const scale = room ? room.hpScale : 1.0;
      engine.startBattle(bossIdx, scale);
      if (room && isHost) {
        mpRef.current?.sendHostCommand({ command: 'start', bossIndex: bossIdx, hpScale: scale });
      }
    },
    [engine, room, isHost, isGuest]
  );

  const handleNextStage = useCallback(() => {
    if (isGuest) return;
    const snap = engine.getSnapshot();
    if (snap.endless) {
      engine.startEndlessWave(snap.endlessWave + 1);
      return;
    }
    handleStartOrStage((battle.bossIndex + 1) % BOSSES.length);
  }, [battle.bossIndex, engine, handleStartOrStage, isGuest]);

  const startBossRush = useCallback(() => {
    if (room) return;
    setMode('free');
    engine.prepareEndlessBattle();
    setScene('battle');
  }, [engine, room]);

  const enterOverworld = useCallback((state: AdventureState, notice?: DialogLine[]) => {
    setAdventure(state);
    setMode('adventure');
    setOwEntry({ key: performance.now(), notice });
    setScene('overworld');
  }, []);

  const startAdventure = useCallback(
    (fresh: boolean) => {
      const saved = fresh ? null : loadAdventure();
      if (fresh) {
        clearAdventure();
        setSaveSummary(null);
      }
      enterOverworld(
        saved ?? newAdventure(),
        saved
          ? [{ text: '* （你回到了熟悉的內湖高工。）' }]
          : [
              { text: '* 你站在內湖高工的校門口。' },
              { text: '* 遠處的大禮堂，傳來畢業典禮的音樂……' },
              { text: '* ……還有一陣不甘心的怒吼。' },
            ]
      );
    },
    [enterOverworld]
  );

  const handleEncounter = useCallback(
    (bossIndex: number, state: AdventureState) => {
      setAdventure(state);
      setMode('adventure');
      engine.prepareBattle(bossIndex, 1.0);
      setScene('battle');
    },
    [engine]
  );

  const handleOverworldSave = useCallback((state: AdventureState) => {
    saveAdventure(state);
    setAdventure(state);
    setSaveSummary(adventureSummary(state));
  }, []);

  const goTitle = useCallback(() => {
    setCinematic(null);
    cineShotRef.current = 'none';
    if (!room) engine.prepareBattle(0, 1.0);
    setScene('title');
  }, [engine, room]);

  /** 離開戰鬥：冒險模式回地圖（打贏就記錄並自動存檔），自由模式回主畫面 */
  const handleLeaveBattle = useCallback(() => {
    if (mode !== 'adventure' || !adventure) {
      goTitle();
      return;
    }
    setCinematic(null);
    cineShotRef.current = 'none';
    const snap = engine.getSnapshot();
    const won = snap.phase === 'stage_clear' || snap.phase === 'victory';
    engine.prepareBattle(snap.bossIndex, 1.0);
    if (won) {
      const cleared = [...adventure.cleared];
      cleared[snap.bossIndex] = true;
      const next = { ...adventure, cleared };
      saveAdventure(next);
      setSaveSummary(adventureSummary(next));
      enterOverworld(next, CLEAR_NOTICE[snap.bossIndex]);
    } else {
      enterOverworld(
        adventure,
        snap.phase === 'defeat'
          ? [{ text: '* 你撐住了最後一口氣。' }, { text: '* （決心還在。準備好了再回來吧。）' }]
          : undefined
      );
    }
  }, [mode, adventure, engine, enterOverworld, goTitle]);

  const startFreeBattle = useCallback(
    (openCoop: boolean) => {
      setMode('free');
      if (!room && (mode === 'adventure' || engine.getSnapshot().phase !== 'ready')) engine.prepareBattle(0, 1.0);
      setScene('battle');
      if (openCoop) pushScreen('coop');
    },
    [engine, mode, room, pushScreen]
  );

  const handleSetHpScale = useCallback(
    (scale: number) => {
      if (isGuest) return;
      engine.setHpScale(scale);
      if (room && isHost) {
        mpRef.current?.sendHostCommand({ command: 'set_hp_scale', hpScale: scale });
      }
    },
    [engine, room, isHost, isGuest]
  );

  const copyRoomInvite = () => {
    if (!room) return;
    const url = `${window.location.origin}${window.location.pathname}?room=${room.code}`;
    void navigator.clipboard?.writeText(url);
    setCopiedRoom(true);
    window.setTimeout(() => setCopiedRoom(false), 1800);
  };

  const refreshOpenRooms = async () => {
    const list = await mpRef.current?.fetchOpenRooms();
    if (list) setOpenRooms(list);
  };

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    spellSynth.setMuted(next);
    utSfx.setMuted(next);
  };



  useEffect(() => {
    const ve = new VoiceChantEngine(
      {
        // Microphone strictly provides real-time Voice Overdrive (1.0x-1.75x), Pitch Crit/Break,
        // and chant keyword bonuses when you swipe apart — ambient noise or speaker audio NEVER auto-fires spells!
        onShoutCast: () => {
          // 聲音不會自己放招：要說「發射」，或用手把三印划開
        },
        onVoiceSealHint: undefined,
        onVoiceSeal: (seal) => {
          // 說出屬性口令＝結印（沒開鏡頭也能用）
          engineRef.current?.queueSeal(seal);
        },
        onVoiceCancel: () => {
          engineRef.current?.clearSeals();
        },
        onVoiceCast: () => {
          const e = engineRef.current;
          if (!e) return;
          const snap = e.peekSnapshot();
          if (snap.phase !== 'fighting' || snap.playerDown) return;
          if (snap.sealQueue.length < REQUIRED_SEALS_TO_CAST) {
            const left = REQUIRED_SEALS_TO_CAST - snap.sealQueue.length;
            e.voiceHint(`還差 ${left} 個印`);
            return;
          }
          const ve = voiceEngineRef.current;
          const vt = ve?.getTelemetry();
          const mult = vt && vt.active ? Math.max(1.0, vt.powerMultiplier) : 1.0;
          const zone: PitchZone = vt && vt.active ? vt.pitchZone : 'mid';
          const kw = (ve?.takeKeyword() ?? null) || '發射';
          e.castQueuedSpell(mult, zone, kw, aimStateRef.current);
        },
      },
      (t) => {
        // 聲浪資料每秒 60 次；畫面只是音量條，約 10 次 / 秒即可（施法時另外即時讀取）
        const now = performance.now();
        const ui = voiceUiRef.current;
        if (t.active !== ui.active || now - ui.at >= (labOpenRef.current ? 66 : 100)) {
          ui.active = t.active;
          ui.at = now;
          setVoice(t);
        }
      }
    );
    voiceEngineRef.current = ve;
    return () => {
      ve.stop();
      voiceEngineRef.current = null;
    };
  }, []);

  useEffect(() => {
    voiceEngineRef.current?.setThreshold(shoutThreshold);
  }, [shoutThreshold]);

  const processDetectedHands = useCallback(
    (
      landmarks: HandTelemetry['landmarks'],
      classification: ClassificationResult,
      stability: SealStabilityState,
      now: number,
      currentFps: number
    ) => {
      const { lockedSeal, holdProgress } = tickSealStability(stability, classification, now, holdMsRef.current);

      engineRef.current?.setGuarding(classification.seal === 'earth' && classification.confidence > 0.72);
      const snapCur = engineRef.current?.peekSnapshot();
      const curQueueLen = snapCur ? snapCur.sealQueue.length : 0;
      const hasCompletedSeals = curQueueLen >= REQUIRED_SEALS_TO_CAST;
      const isSealBreakTrial = snapCur?.intent.kind === 'seal_break';
      // Once 3 seals are complete, freeze seal queuing (unless doing Boss Seal-Break) so parting gesture is never interrupted!
      const canQueueSeal = !hasCompletedSeals || isSealBreakTrial;
      if (lockedSeal && canQueueSeal && !classification.releasing && !classification.partingTriggered) {
        engineRef.current?.queueSeal(lockedSeal);
        // Reset parting arming only while building up to seal #3 so finishing seal #3 never misfires!
        if (curQueueLen < REQUIRED_SEALS_TO_CAST) {
          resetPartingGesture();
        }
      }

      // Dual-Hand Center-to-Outward Parting Launch — strictly requires completed 3-seal weave!
      if (classification.partingTriggered && engineRef.current) {
        const snapNow = engineRef.current.peekSnapshot();
        if (snapNow.phase === 'fighting') {
          const ve = voiceEngineRef.current;
          const vt = ve?.getTelemetry();
          const mult = vt && vt.active ? Math.max(1.0, vt.powerMultiplier) : 1.0;
          const zone: PitchZone = vt && vt.active ? vt.pitchZone : 'mid';
          const kw = vt && vt.active ? (ve?.takeKeyword() ?? null) : null;
          engineRef.current.castQueuedSpell(mult, zone, kw, aimStateRef.current);
        }
      }

      const ov = camCanvasRef.current;
      if (ov) {
        const rect = ov.getBoundingClientRect();
        const w = Math.max(120, Math.floor(rect.width));
        const h = Math.max(90, Math.floor(rect.height));
        if (ov.width !== w || ov.height !== h) {
          ov.width = w;
          ov.height = h;
        }
        const ctx = ov.getContext('2d');
        if (ctx) {
          drawHandSkeletonOverlay(
            ctx,
            w,
            h,
            landmarks,
            classification.seal,
            classification.releasing ? castProgressRef.current : holdProgress,
            classification.dualHandReady || classification.releasing,
            simRunningRef.current
          );
        }
      }

      const nextHand: HandTelemetry = {
        active: true,
        loading: false,
        error: null,
        handsCount: landmarks.length,
        detectedSeal: classification.seal,
        releasing: classification.releasing,
        partingArmed: classification.partingArmed,
        partingProgress: classification.partingProgress,
        confidence: classification.confidence,
        holdProgress,
        dualHandReady: classification.dualHandReady,
        fingerStates: classification.fingerStates,
        pinchRatio: classification.pinchRatio,
        fps: currentFps,
        landmarks,
      };
      handRef.current = nextHand;
      // 只有畫面上看得到的欄位變了才更新 React；FPS 每秒更新一次；校準畫面開著時即時更新
      const shown = handUiRef.current;
      const nowMs = performance.now();
      if (
        !shown ||
        shown.handsCount !== nextHand.handsCount ||
        shown.detectedSeal !== nextHand.detectedSeal ||
        shown.releasing !== nextHand.releasing ||
        shown.dualHandReady !== nextHand.dualHandReady ||
        shown.partingArmed !== nextHand.partingArmed ||
        nowMs - handUiAtRef.current >= (labOpenRef.current ? 66 : 1000)
      ) {
        handUiRef.current = nextHand;
        handUiAtRef.current = nowMs;
        setHand(nextHand);
      }
      if (engineRef.current) {
        updateCastProgressFromState(nextHand, engineRef.current.peekSnapshot());
      }
    },
    [updateCastProgressFromState]
  );

  const stopSimCamera = useCallback(() => {
    simRunningRef.current = false;
    if (simRafRef.current) {
      cancelAnimationFrame(simRafRef.current);
      simRafRef.current = 0;
    }
    setSimCamActive(false);
    simStabilityRef.current = null;
    simRef.current?.reset();
    if (!camRunningRef.current) {
      engineRef.current?.setGuarding(false);
      handRef.current = INITIAL_HAND;
      castProgressRef.current = 0;
      chargeStartedAudioRef.current = false;
      setCastProgress(0);
      handUiRef.current = null;
      setHand((prev) => ({ ...INITIAL_HAND, error: prev.error }));
    }
  }, []);

  const stopCamera = useCallback(() => {
    camRunningRef.current = false;
    if (camRafRef.current) {
      cancelAnimationFrame(camRafRef.current);
      camRafRef.current = 0;
    }
    if (camStreamRef.current) {
      camStreamRef.current.getTracks().forEach((t) => t.stop());
      camStreamRef.current = null;
    }
    if (videoRef.current) videoRef.current.srcObject = null;
    engineRef.current?.setGuarding(false);
    handRef.current = INITIAL_HAND;
    castProgressRef.current = 0;
    chargeStartedAudioRef.current = false;
    setCastProgress(0);
    setCamReconnecting(false);
    handUiRef.current = null;
    setHand((prev) => ({ ...INITIAL_HAND, error: prev.error }));
  }, []);

  useEffect(() => () => {
    stopCamera();
    stopSimCamera();
  }, [stopCamera, stopSimCamera]);

  const startSimCamera = useCallback(() => {
    if (simRunningRef.current) return;
    if (camRunningRef.current) stopCamera();
    const sim = simRef.current!;
    sim.reset(performance.now());
    const stability = createStabilityState();
    simStabilityRef.current = stability;
    simRunningRef.current = true;
    setSimCamActive(true);
    setHand((prev) => ({ ...prev, active: true, loading: false, error: null }));

    let frames = 0;
    let fpsStamp = performance.now();
    let currentFps = 60;

    const tickSim = () => {
      if (!simRunningRef.current) return;
      const now = performance.now();
      frames++;
      if (now - fpsStamp >= 1000) {
        currentFps = frames;
        frames = 0;
        fpsStamp = now;
      }

      if (sceneRef.current === 'battle') {
        const stability = simStabilityRef.current ?? createStabilityState();
        simStabilityRef.current = stability;
        const step = sim.tick(now);
        const { landmarks, classification } = classifyTrackedHands(step.landmarks, step.landmarks, now);
        processDetectedHands(landmarks, classification, stability, now, currentFps);

        const prevUi = simUiLastRef.current;
        if (
          prevUi.pose !== step.pose ||
          prevUi.handCount !== step.handCount ||
          prevUi.partingActive !== step.partingActive ||
          prevUi.comboLabel !== step.comboLabel
        ) {
          const nextUi = {
            pose: step.pose,
            handCount: step.handCount,
            partingActive: step.partingActive,
            comboLabel: step.comboLabel,
          };
          simUiLastRef.current = nextUi;
          setSimUi(nextUi);
        }
      }

      simRafRef.current = requestAnimationFrame(tickSim);
    };

    simRafRef.current = requestAnimationFrame(tickSim);
  }, [processDetectedHands, stopCamera]);

  const startCamera = useCallback(async () => {
    if (camRunningRef.current) return;
    if (mediaBlockedByEmbed('camera')) {
      // 預覽框不給用鏡頭：提示改開獨立網址，先用模擬鏡頭讓遊戲能玩
      setEmbedNotice(true);
      if (!simRunningRef.current) startSimCamera();
      return;
    }
    if (simRunningRef.current) stopSimCamera();
    if (!navigator.mediaDevices?.getUserMedia) {
      setHand((prev) => ({ ...prev, error: '瀏覽器不支援鏡頭' }));
      return;
    }

    setHand((prev) => ({ ...prev, loading: true, error: null }));

    // 手機鏡頭：解析度與幀率先壓低，能自動對焦就開連續對焦
    const openStream = async () => {
      const stream = await navigator.mediaDevices
        .getUserMedia({
          video: {
            facingMode: 'user',
            width: { ideal: 640 },
            height: { ideal: 480 },
            frameRate: { ideal: 24, max: 30 },
          },
          audio: false,
        })
        .catch(() => navigator.mediaDevices.getUserMedia({ video: true, audio: false }));
      const track = stream.getVideoTracks()[0];
      try {
        const caps = track.getCapabilities?.() as { focusMode?: string[] } | undefined;
        if (caps?.focusMode?.includes('continuous')) {
          await track.applyConstraints({ advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet] });
        }
      } catch {
        // 不支援就維持預設對焦
      }
      return stream;
    };

    // 斷線自動重連：串流結束 / 畫面停住時重新取得鏡頭，期間保留子畫面並顯示「重新連線中」
    let reconnecting = false;
    let lastAdvanceAt = performance.now();
    let lastPlayRetryAt = 0;

    const attachStream = async (stream: MediaStream) => {
      camStreamRef.current = stream;
      stream.getVideoTracks().forEach((track) => {
        track.addEventListener('ended', () => void reconnect('ended'));
      });
      const video = videoRef.current;
      if (video) {
        video.srcObject = stream;
        try {
          await video.play();
        } catch {
          // play() 被中斷（AbortError 等）不算失敗：迴圈內會再自動重試播放
        }
      }
      lastAdvanceAt = performance.now();
    };

    const reconnect = async (reason: string) => {
      if (reconnecting || !camRunningRef.current) return;
      reconnecting = true;
      setCamReconnecting(true);
      console.warn(`[camera] reconnecting (${reason})`);
      camStreamRef.current?.getTracks().forEach((t) => t.stop());
      camStreamRef.current = null;
      for (let attempt = 0; attempt < 5 && camRunningRef.current; attempt++) {
        try {
          const stream = await openStream();
          if (!camRunningRef.current) {
            stream.getTracks().forEach((t) => t.stop());
            break;
          }
          await attachStream(stream);
          reconnecting = false;
          setCamReconnecting(false);
          return;
        } catch {
          await new Promise((r) => window.setTimeout(r, 600 * (attempt + 1)));
        }
      }
      reconnecting = false;
      setCamReconnecting(false);
      if (camRunningRef.current) {
        stopCamera();
        setHand({ ...INITIAL_HAND, error: '鏡頭連線中斷，請重新開啟鏡頭' });
      }
    };

    try {
      const [stream, firstLandmarker] = await Promise.all([openStream(), getHandLandmarker()]);
      let landmarker = firstLandmarker;
      let landmarkerReady = true;
      let detectErrors = 0;

      camRunningRef.current = true;
      await attachStream(stream);

      const stability = createStabilityState();
      let lastVideoTime = -1;
      // 手勢辨識節流：手機先從 15fps 起跳，偵測不過來就再放慢
      const coarsePointer = window.matchMedia?.('(pointer: coarse)').matches ?? false;
      let detectEvery = coarsePointer ? 66 : 33;
      let lastDetectAt = 0;
      let frames = 0;
      let fpsStamp = performance.now();
      let currentFps = 0;

      setHand((prev) => ({ ...prev, active: true, loading: false, error: null }));

      const onVisibility = () => {
        // 切回分頁時重置停滯計時，避免誤判成斷線
        lastAdvanceAt = performance.now();
      };
      document.addEventListener('visibilitychange', onVisibility);

      const tickCam = () => {
        if (!camRunningRef.current) {
          document.removeEventListener('visibilitychange', onVisibility);
          return;
        }
        const v = videoRef.current;
        const now = performance.now();

        try {
          // 影片被瀏覽器暫停（省電 / 中斷的 play()）：自動續播
          if (v && v.srcObject && v.paused && now - lastPlayRetryAt > 1000) {
            lastPlayRetryAt = now;
            void v.play().catch(() => undefined);
          }

          // 停滯偵測：畫面 2.5 秒沒前進（且分頁在前景）→ 重新連線
          if (v && v.currentTime !== lastVideoTime) {
            lastAdvanceAt = now;
          } else if (!reconnecting && document.visibilityState === 'visible' && now - lastAdvanceAt > 2500) {
            void reconnect('stalled');
          }

          // 不在戰鬥畫面時不跑手勢辨識（最吃 CPU 的部分），鏡頭本身保持連線
          if (
            sceneRef.current === 'battle' &&
            landmarkerReady &&
            v &&
            v.readyState >= 2 &&
            v.currentTime !== lastVideoTime &&
            now - lastDetectAt >= detectEvery
          ) {
            lastDetectAt = now;
            // 偵測跟不上就放慢、跑順了就慢慢調回
            if (currentFps > 0 && currentFps < 20) detectEvery = Math.min(100, detectEvery + 12);
            else if (currentFps >= 28) detectEvery = Math.max(coarsePointer ? 50 : 30, detectEvery - 6);
            lastVideoTime = v.currentTime;
            frames++;
            if (now - fpsStamp >= 1000) {
              currentFps = frames;
              frames = 0;
              fpsStamp = now;
            }

            const { landmarks, classification } = detectFrame(landmarker, v, now);
            detectErrors = 0;
            processDetectedHands(landmarks, classification, stability, now, currentFps);
          }
        } catch (err) {
          // 單幀錯誤不再讓整個追蹤迴圈停擺；連續失敗才重建辨識器（例如 GPU context 遺失）
          detectErrors++;
          if (detectErrors === 1) console.warn('[camera] frame error', err);
          if (detectErrors >= 30 && landmarkerReady) {
            landmarkerReady = false;
            resetHandLandmarker();
            getHandLandmarker()
              .then((lm) => {
                landmarker = lm;
                detectErrors = 0;
                landmarkerReady = true;
              })
              .catch(() => {
                window.setTimeout(() => {
                  landmarkerReady = true;
                }, 2000);
              });
          }
        }

        camRafRef.current = requestAnimationFrame(tickCam);
      };

      camRafRef.current = requestAnimationFrame(tickCam);
    } catch (err) {
      stopCamera();
      if (isEmbedPermissionError(err)) {
        setHand({ ...INITIAL_HAND });
        setEmbedNotice(true);
        startSimCamera();
        return;
      }
      const msg = err instanceof Error ? err.message : '鏡頭啟動失敗';
      setHand({ ...INITIAL_HAND, error: msg });
    }
  }, [processDetectedHands, stopCamera, stopSimCamera, startSimCamera]);

  const toggleCamera = () => {
    if (camRunningRef.current) stopCamera();
    else void startCamera();
  };

  const toggleSimCamera = () => {
    if (simRunningRef.current) stopSimCamera();
    else startSimCamera();
  };

  const playSimCombo = (preset: SimComboPreset) => {
    if (!simRunningRef.current) startSimCamera();
    engineRef.current?.clearSeals();
    simStabilityRef.current = createStabilityState();
    simRef.current?.playCombo(preset, holdMsRef.current, performance.now());
  };

  const handleDemoSeal = useCallback(
    (seal: SealId | 'parting') => {
      if (!handRef.current.active && !simRunningRef.current) {
        startSimCamera();
      }
      if (!simRunningRef.current) return;
      if (seal === 'parting') {
        simRef.current?.triggerParting(performance.now());
      } else {
        simRef.current?.setPose(seal, performance.now());
      }
    },
    [startSimCamera]
  );

  const handleDemoFullCombo = useCallback(() => {
    playSimCombo(SIM_COMBO_PRESETS[0]);
  }, []);

  const toggleMic = () => {
    if (voice.active) voiceEngineRef.current?.stop();
    else if (mediaBlockedByEmbed('microphone')) setEmbedNotice(true);
    else void voiceEngineRef.current?.start();
  };

  const enableSensorsAndStart = useCallback(() => {
    if (!hand.active && !hand.loading) void startCamera();
    if (!voice.active && !mediaBlockedByEmbed('microphone')) void voiceEngineRef.current?.start();
    if (!isGuest && battle.phase !== 'fighting') {
      handleStartOrStage(battle.bossIndex);
    }
  }, [hand.active, hand.loading, startCamera, voice.active, isGuest, battle.phase, battle.bossIndex, handleStartOrStage]);

  const enableSimCamAndStart = useCallback(() => {
    if (!simRunningRef.current) startSimCamera();
    if (!isGuest && battle.phase !== 'fighting') {
      handleStartOrStage(battle.bossIndex);
    }
  }, [startSimCamera, isGuest, battle.phase, battle.bossIndex, handleStartOrStage]);

  const previewRecipe = useMemo(() => resolveSpell(battle.sealQueue), [battle.sealQueue]);
  const sealsComplete = battle.sealQueue.length >= REQUIRED_SEALS_TO_CAST;
  const readyForUlt = sealsComplete && battle.ultGauge >= 100;
  const fighting = battle.phase === 'fighting';
  const STAGE_NUMERALS = ['壹', '貳', '參', '肆'];
  const openGrimoire = (anchor: HTMLElement) => pushScreen('grimoire', anchor);
  const trueEndingUnlocked = hasAllClues(progression);
  const activeBuffBadges = useMemo(() => getActiveBuffBadges(progression), [progression]);
  const endlessRecord =
    progression.bossRushBestWave > 0
      ? `最高第 ${progression.bossRushBestWave} 波・${progression.bossRushBestScore.toLocaleString()} 分`
      : null;
  const phaseProps = {
    battle,
    camActive: hand.active,
    camLoading: hand.loading,
    micActive: voice.active,
    isGuest,
    reduceMotion,
    onStart: enableSensorsAndStart,
    onStartSimCam: enableSimCamAndStart,
    mediaBlocked,
    onNext: handleNextStage,
    onRetry: () => handleStartOrStage(battle.bossIndex),
    onRestartAll: () => handleStartOrStage(0),
    onStartBossRush: !room ? startBossRush : undefined,
    onOpenGrimoire: openGrimoire,
    onOpenGestureDemo: () => setGestureDemoOpen(true),
    playerName,
    adventure: mode === 'adventure',
    trueEnding: trueEndingUnlocked,
    bossRushBestWave: progression.bossRushBestWave,
    bossRushBestScore: progression.bossRushBestScore,
    onLeave: handleLeaveBattle,
  };
  const showPhasePanel = battle.phase === 'ready' || battle.phase === 'stage_clear' || battle.phase === 'victory';

  if (!booted) return <BootScreen onDone={() => setBooted(true)} />;

  return (
    <div
      ref={viewportRef}
      className="game-viewport"
      style={{ '--ui-scale': uiScale } as React.CSSProperties}
      data-reduce-motion={reduceMotion ? 'true' : 'false'}
      data-top-screen={topScreen || 'hud'}
      data-phase={battle.phase}
      data-cinematic={cinematic || prologueOpen ? 'true' : undefined}
      data-scene={scene}
      data-mode={mode}
      data-spectating={battle.playerDown && battle.phase === 'fighting' ? 'true' : undefined}
    >
      {/* 3D 世界（8-bit 像素化 + 限色抖色 + 像素粒子 + 世界座標 HUD） */}
      <Arena3D
        engine={engine}
        theme="dark"
        cameraMode={cameraMode}
        handRef={handRef}
        teammatesRef={teammatesRef}
        castProgressRef={castProgressRef}
        aimStateRef={aimStateRef}
        localPlayerColor={localPlayer?.color || '#5b9bff'}
        reduceMotion={reduceMotion}
        cinematicShotRef={cineShotRef}
        active={scene === 'battle' && !prologueOpen}
        characterId={characterId}
        quality={quality}
      />

      <ScreenFx battle={battle} />

      {cinematic && (
        <VictoryCinematic
          key={cinematic.key}
          bossIndex={cinematic.bossIndex}
          playerName={playerName}
          reduceMotion={reduceMotion}
          shotRef={cineShotRef}
          onDone={() => setCinematic(null)}
        />
      )}

      {scene === 'title' && !prologueOpen && (
        <TitleScreen
          characterId={characterId}
          saveSummary={saveSummary}
          endlessUnlocked={progression.campaignCleared}
          endlessRecord={endlessRecord}
          onAdventure={startAdventure}
          onFreeBattle={() => startFreeBattle(false)}
          onBossRush={startBossRush}
          onMultiplayer={() => startFreeBattle(true)}
          onSelectCharacter={() => {
            setSelectReturn('title');
            setScene('select');
          }}
          onPrologue={() => setPrologueOpen(true)}
                  settings={{
            qualityLabel: QUALITY_LABEL[quality],
            onCycleQuality: () => {
              const next = nextQuality(quality);
              setQuality(next);
              saveQuality(next);
            },
            musicOn,
            onToggleMusic: toggleMusic,
            muted,
            onToggleMute: toggleMute,
            reduceMotion,
            onToggleReduceMotion: toggleReduceMotion,
            uiScale,
            onCycleUiScale: cycleUiScale,
            micActive: voice.active,
            speechActive: voice.speechActive,
            micError: voice.error,
            lastTranscript: voice.lastTranscript,
            onToggleMic: toggleMic,
          }}
/>
      )}

      {scene === 'select' && (
        <CharacterSelect
          characterId={characterId}
          onConfirm={(id) => {
            setCharacterId(id);
            saveCharacter(id);
            setScene(selectReturn);
          }}
          onCancel={() => setScene(selectReturn)}
        />
      )}

      {scene === 'overworld' && adventure && (
        <Overworld
          key={owEntry.key}
          characterId={characterId}
          playerName={playerName}
          initial={adventure}
          progression={progression}
          onUpdateProgression={updateProgression}
          notice={owEntry.notice}
          reduceMotion={reduceMotion}
          onEncounter={handleEncounter}
          onSave={handleOverworldSave}
          onExit={(st) => {
            setAdventure(st);
            setScene('title');
          }}
        />
      )}

      {prologueOpen && <PrologueOverlay reduceMotion={reduceMotion} onDone={closePrologue} />}

      <VsEntranceOverlay
        triggerId={battle.bossIntroTriggerId}
        bossIndex={battle.bossIndex}
        characterId={characterId}
        playerName={playerName}
        reduceMotion={reduceMotion}
      />

      {/* 正中央：Undertale 式 FIGHT 準星條（雙手划開蓄力） */}
      <CastChargeRing progress={castProgress} recipe={previewRecipe} isUltimateCharge={readyForUlt} />

      <div
        className="hud-safe-layer"
        aria-hidden={isModalTop || prologueOpen || scene !== 'battle' ? true : undefined}
        inert={isModalTop || prologueOpen || !!cinematic || scene !== 'battle' || undefined}
      >
        {/* 左上：標題 + 關卡 + 分數 */}
        <div className="hud-top-left">
          <div className="hud-top-left-row">
            {!fighting && (
              <div className="hud-brand" title="我重生了，這一世我要奪回屬於我的獎狀！">
                <HeartIcon size={14} />
                <span>奪回獎狀</span>
              </div>
            )}
            {battle.endless ? (
              <span className="hud-endless-badge" title="無盡挑戰模式：血量不重置，每波首領強化">
                無盡 WAVE {battle.endlessWave} · {Math.round(battle.hpScale * 100)}%
              </span>
            ) : fighting ? null : (
              <nav className="hud-stages" aria-label="選擇首領關卡">
                {BOSSES.map((b, idx) => {
                  const active = idx === battle.bossIndex;
                  return (
                    <button
                      key={b.id}
                      type="button"
                      className={`hud-stage${active ? ' is-active' : ''}`}
                      disabled={isGuest}
                      aria-pressed={active}
                      onClick={() => handleStartOrStage(idx)}
                      title={`${b.titleZh}：${b.nameZh}`}
                    >
                      {STAGE_NUMERALS[idx] ?? idx + 1}
                    </button>
                  );
                })}
              </nav>
            )}
          </div>
          {battle.score > 0 && (
            <div className="hud-score" aria-label={`目前分數 ${battle.score}`}>
              <span>SCORE</span>
              <strong>{String(battle.score).padStart(6, '0')}</strong>
              {battle.combo > 1 && (
                <em key={battle.combo} className="hud-combo">
                  {battle.combo} COMBO!
                </em>
              )}
            </div>
          )}
          {activeBuffBadges.length > 0 && !fighting && (
            <div className="hud-buff-strip" aria-label="生效中的校園增益">
              {activeBuffBadges.map((b) => (
                <span
                  key={b.id}
                  className="hud-buff-pill"
                  style={{ borderColor: b.accent, color: b.accent }}
                  title={b.detail}
                >
                  ★ {b.label}
                </span>
              ))}
            </div>
          )}
        </div>

        {/* 頂部置中：首領狀態窗 */}
        <BossBar battle={battle} />
        {battle.playerDown && battle.phase === 'fighting' && <SpectatePanel players={room?.players ?? []} selfId={mpClientId} />}

        {/* 右上：感測器 / 多人 / 選單 */}
        <div className="hud-top-right">
          <div className="hud-toolbar" role="toolbar" aria-label="感測與系統控制">
            {(!fighting || !simCamActive) && (
            <button
              type="button"
              className={`hud-btn sensor${hand.active && !simCamActive ? ' is-on' : ''}${hand.error ? ' is-error' : ''}`}
              onClick={toggleCamera}
              disabled={hand.loading}
              aria-pressed={hand.active && !simCamActive}
              title={hand.error ? `鏡頭錯誤：${hand.error}` : hand.active && !simCamActive ? '關閉鏡頭' : '開啟鏡頭'}
            >
              <span className="hud-dot" aria-hidden="true" />
              {hand.loading ? '載入中' : '鏡頭'}
            </button>
            )}
            {(!fighting || simCamActive) && (
            <button
              type="button"
              className={`hud-btn sensor${simCamActive ? ' is-on' : ''}`}
              onClick={toggleSimCamera}
              aria-pressed={simCamActive}
              title={simCamActive ? '關閉模擬鏡頭' : '開啟模擬鏡頭（無實體攝影機時擺出攻擊姿勢）'}
            >
              <span className="hud-dot" aria-hidden="true" />
              模擬鏡頭
            </button>
            )}
            {(!fighting || gestureDemoOpen) && (
            <button
              type="button"
              className={`hud-btn${gestureDemoOpen ? ' is-on' : ''}`}
              onClick={() => setGestureDemoOpen((v) => !v)}
              aria-pressed={gestureDemoOpen}
              title="即時手勢教學與一鍵示範小卡"
            >
              ? 示範
            </button>
            )}
            <button
              type="button"
              className={`hud-btn sensor${voice.active ? ' is-on' : ''}${voice.error ? ' is-error' : ''}`}
              onClick={toggleMic}
              aria-pressed={voice.active}
              title={voice.error ? `麥克風錯誤：${voice.error}` : voice.active ? '關閉麥克風' : '開啟麥克風'}
            >
              <span className="hud-dot" aria-hidden="true" />
              {voice.active ? `聲浪 ${voice.powerMultiplier.toFixed(2)}x` : '麥克風'}
              {voice.active && (
                <span className="hud-mic-meter" aria-hidden="true">
                  {[0, 1, 2, 3, 4].map((i) => (
                    <i key={i} className={voice.rms * 30 > i ? 'on' : ''} />
                  ))}
                </span>
              )}
            </button>
            {(!fighting || room || roomDrawerOpen) && (
            <button
              type="button"
              className={`hud-btn${room || roomDrawerOpen ? ' is-on' : ''}`}
              aria-expanded={roomDrawerOpen}
              aria-controls="coop-drawer"
              onClick={(e) => toggleScreen('coop', e.currentTarget)}
            >
              {room ? `${room.code} ${room.players.length}/4` : '多人'}
            </button>
            )}
            <button
              type="button"
              className={`hud-btn${menuOpen ? ' is-on' : ''}`}
              aria-expanded={menuOpen}
              aria-haspopup="menu"
              aria-controls="hud-settings-menu"
              onClick={(e) => toggleScreen('menu', e.currentTarget)}
              title="更多設定（視角 / 全螢幕 / 魔導書 / 校準 / 介面縮放 / 返回主選單）"
            >
              選單
            </button>
          </div>

          {menuOpen && (
            <div
              id="hud-settings-menu"
              ref={registerContainer('menu')}
              role="menu"
              aria-label="系統與輔助設定"
              className="ut-box hud-menu"
            >
              <button
                type="button"
                role="menuitem"
                data-default-focus=""
                className="hud-menu-item"
                onClick={() => {
                  toggleCameraMode();
                  popScreen();
                }}
              >
                <span className="ut-menu-heart" aria-hidden="true">
                  <HeartIcon size={14} />
                </span>
                <span>{cameraMode === 'third' ? '第一人稱視角' : '第三人稱視角'}</span>
                <kbd>V</kbd>
              </button>
              <button
                type="button"
                role="menuitem"
                className="hud-menu-item"
                onClick={() => {
                  void toggleFullscreen();
                  popScreen();
                }}
              >
                <span className="ut-menu-heart" aria-hidden="true">
                  <HeartIcon size={14} />
                </span>
                <span>{isFullscreen ? '退出全螢幕' : '全螢幕'}</span>
                <kbd>F</kbd>
              </button>
              <button type="button" role="menuitem" className="hud-menu-item" onClick={cycleUiScale}>
                <span className="ut-menu-heart" aria-hidden="true">
                  <HeartIcon size={14} />
                </span>
                <span>介面縮放</span>
                <em>{Math.round(uiScale * 100)}%</em>
              </button>
              <button
                type="button"
                role="menuitem"
                className="hud-menu-item"
                onClick={() => {
                  const next = nextQuality(quality);
                  setQuality(next);
                  saveQuality(next);
                }}
                title="自動會依實際 FPS 調整解析度；掉幀時優先降畫質，不影響操作"
              >
                <span className="ut-menu-heart" aria-hidden="true">
                  <HeartIcon size={14} />
                </span>
                <span>畫質</span>
                <em>{QUALITY_LABEL[quality]}</em>
              </button>
              <button type="button" role="menuitem" className="hud-menu-item" onClick={toggleReduceMotion}>
                <span className="ut-menu-heart" aria-hidden="true">
                  <HeartIcon size={14} />
                </span>
                <span>減少動態</span>
                <em>{reduceMotion ? 'ON' : 'OFF'}</em>
              </button>
              <button
                type="button"
                role="menuitem"
                className="hud-menu-item"
                onClick={() => {
                  toggleMute();
                  popScreen();
                }}
              >
                <span className="ut-menu-heart" aria-hidden="true">
                  <HeartIcon size={14} />
                </span>
                <span>音效</span>
                <em>{muted ? 'OFF' : 'ON'}</em>
              </button>
              <button type="button" role="menuitem" className="hud-menu-item" onClick={toggleMusic}>
                <span className="ut-menu-heart" aria-hidden="true">
                  <HeartIcon size={14} />
                </span>
                <span>背景音樂</span>
                <em>{musicOn ? 'ON' : 'OFF'}</em>
              </button>
              {fighting && !isGuest && (
                <button
                  type="button"
                  role="menuitem"
                  className="hud-menu-item"
                  onClick={() => {
                    popScreen();
                    handleStartOrStage(battle.bossIndex);
                  }}
                >
                  <span className="ut-menu-heart" aria-hidden="true">
                    <HeartIcon size={14} />
                  </span>
                  <span>{battle.endless ? '無盡挑戰重來' : '重新開始本幕'}</span>
                </button>
              )}
              {fighting && (
                <button
                  type="button"
                  role="menuitem"
                  className="hud-menu-item"
                  onClick={() => {
                    setGestureDemoOpen((v) => !v);
                    popScreen();
                  }}
                >
                  <span className="ut-menu-heart" aria-hidden="true">
                    <HeartIcon size={14} />
                  </span>
                  <span>手勢示範</span>
                  <em>{gestureDemoOpen ? 'ON' : 'OFF'}</em>
                </button>
              )}
              {fighting && !simCamActive && (
                <button
                  type="button"
                  role="menuitem"
                  className="hud-menu-item"
                  onClick={() => {
                    popScreen();
                    toggleSimCamera();
                  }}
                >
                  <span className="ut-menu-heart" aria-hidden="true">
                    <HeartIcon size={14} />
                  </span>
                  <span>改用模擬鏡頭</span>
                </button>
              )}
              <button type="button" role="menuitem" className="hud-menu-item" onClick={() => replaceTopScreen('grimoire')}>
                <span className="ut-menu-heart" aria-hidden="true">
                  <HeartIcon size={14} />
                </span>
                <span>手勢魔導書</span>
              </button>
              <button type="button" role="menuitem" className="hud-menu-item" onClick={() => replaceTopScreen('lab')}>
                <span className="ut-menu-heart" aria-hidden="true">
                  <HeartIcon size={14} />
                </span>
                <span>感測校準</span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="hud-menu-item"
                onClick={() => {
                  popScreen();
                  goTitle();
                }}
              >
                <span className="ut-menu-heart" aria-hidden="true">
                  <HeartIcon size={14} />
                </span>
                <span>返回主選單</span>
              </button>
            </div>
          )}

          {roomDrawerOpen && (
            <div
              id="coop-drawer"
              ref={registerContainer('coop')}
              role="dialog"
              aria-label="多人共鬥房間"
              className="ut-box hud-coop"
            >
              <div className="hud-coop-head">
                <strong>* 多人共鬥</strong>
                <span className={`hud-coop-status${mpConnected ? ' ok' : ''}`}>
                  {room ? (isHost ? '房主' : '隊員') : mpConnected ? '已連線' : '離線'}
                </span>
                <button type="button" className="hud-btn sm" onClick={popScreen} aria-label="關閉多人面板">
                  ✕
                </button>
              </div>

              {!room ? (
                <>
                  <label className="hud-field">
                    <span>暱稱</span>
                    <div className="hud-field-row">
                      <input
                        data-default-focus=""
                        className="room-input"
                        value={playerName}
                        onChange={(e) => setPlayerName(e.target.value)}
                        placeholder="暱稱"
                        maxLength={14}
                      />
                      <button
                        type="button"
                        className="hud-btn primary"
                        onClick={() => void mpRef.current?.createRoom(playerName, battle.bossIndex)}
                      >
                        建房
                      </button>
                    </div>
                  </label>

                  <label className="hud-field">
                    <span>房號</span>
                    <div className="hud-field-row">
                      <input
                        className="room-input is-code"
                        value={joinCode}
                        onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                        placeholder="ABCD"
                        maxLength={6}
                      />
                      <button
                        type="button"
                        className="hud-btn gold"
                        disabled={!joinCode.trim()}
                        onClick={() => void mpRef.current?.joinRoom(joinCode, playerName)}
                      >
                        加入
                      </button>
                      <button
                        type="button"
                        className="hud-btn"
                        onClick={() => void refreshOpenRooms()}
                        title="刷新房間列表"
                        aria-label="刷新房間列表"
                      >
                        ↻
                      </button>
                    </div>
                  </label>

                  {openRooms.length > 0 && (
                    <ul className="squad-list">
                      {openRooms.map((r) => (
                        <li key={r.code} className="squad-row">
                          <span>
                            {r.code} · {r.hostName} ({r.playerCount}/{r.maxPlayers})
                          </span>
                          <button
                            type="button"
                            className="hud-btn sm"
                            onClick={() => void mpRef.current?.joinRoom(r.code, playerName)}
                          >
                            加入
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  {mpError && (
                    <div className="hud-error" role="alert">
                      * {mpError}
                    </div>
                  )}
                </>
              ) : (
                <>
                  <div className="hud-room-code">
                    <span>{room.code}</span>
                    <button type="button" data-default-focus="" className="hud-btn sm" onClick={copyRoomInvite}>
                      {copiedRoom ? '已複製 ✓' : '複製邀請'}
                    </button>
                    <button
                      type="button"
                      className="hud-btn sm"
                      onClick={() => mpRef.current?.leaveRoom()}
                      title="離開房間"
                    >
                      離開
                    </button>
                  </div>

                  <ul className="squad-list">
                    {room.players.map((p) => (
                      <li key={p.id} className="squad-row">
                        <span className="squad-name">
                          <span className="squad-swatch" style={{ background: p.color }} />
                          {p.isHost ? '★' : ''}
                          {p.name}
                          {p.id === mpClientId ? '（你）' : ''}
                        </span>
                        <span>{p.totalDamage.toLocaleString()}</span>
                      </li>
                    ))}
                  </ul>

                  {isHost && (
                    <div className="host-bar">
                      <span className="host-bar-label">首領血量倍率</span>
                      <div className="host-bar-row">
                        {[1.0, 1.6, 2.2, 3.0].map((sc) => (
                          <button
                            key={sc}
                            type="button"
                            className={`hud-btn sm${Math.abs(battle.hpScale - sc) < 0.05 ? ' gold' : ''}`}
                            onClick={() => handleSetHpScale(sc)}
                          >
                            {sc.toFixed(1)}x
                          </button>
                        ))}
                      </div>
                      <button type="button" className="hud-btn primary" onClick={() => handleStartOrStage(battle.bossIndex)}>
                        全員開戰
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {!roomDrawerOpen && !menuOpen && room && room.players.length > 1 && (
            <ul className="ut-box hud-mini-squad" aria-label="隊伍傷害">
              {room.players.map((p) => (
                <li key={p.id}>
                  <span className="squad-name">
                    <span className="squad-swatch" style={{ background: p.color }} />
                    {p.isHost ? '★' : ''}
                    {p.name}
                  </span>
                  <span>{p.totalDamage.toLocaleString()}</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* 左側浮動：即時手勢教學／一鍵示範卡片 */}
        {gestureDemoOpen && scene === 'battle' && (
          <GestureDemoOverlay
            variant="floating"
            detectedSeal={hand.detectedSeal}
            onDemoSeal={handleDemoSeal}
            onDemoFullCombo={handleDemoFullCombo}
            onClose={() => setGestureDemoOpen(false)}
          />
        )}

        {scene === 'battle' && <VoiceCastBanner battle={battle} />}
        <VoiceKeyword voice={voice} />

        {/* 底部置中：Undertale 戰鬥框 */}
        <div className="hud-bottom-center">
          <BattleBox
            battle={battle}
            playerName={playerName}
            handActive={hand.active}
            detectedSeal={hand.detectedSeal}
            castActive={hand.releasing || castProgress > 0.02}
            previewRecipe={previewRecipe}
            reduceMotion={reduceMotion}
            onOpenGrimoire={openGrimoire}
            phasePanel={showPhasePanel ? <PhasePanel {...phaseProps} /> : undefined}
          />
        </div>

        {/* 右下：模擬鏡頭姿勢面板 + 鏡頭子畫面 */}
        <div className="hud-pip-stack" style={{ display: hand.active ? 'flex' : 'none' }}>
          {simCamActive && (
            <div className="ut-box hud-sim-panel" role="region" aria-label="模擬鏡頭姿勢控制">
              <div className="hud-sim-head">
                <strong>* 模擬鏡頭</strong>
                <div className="hud-sim-head-actions">
                  <button
                    type="button"
                    className="hud-btn sm"
                    onClick={() => {
                      const next: 1 | 2 = simUi.handCount === 2 ? 1 : 2;
                      simRef.current?.setHandCount(next);
                      setSimUi((prev) => ({ ...prev, handCount: next }));
                    }}
                    title="切換單手或雙手"
                  >
                    {simUi.handCount === 2 ? '雙手' : '單手'}
                  </button>
                  <button
                    type="button"
                    className={`hud-btn sm${simMore ? ' is-on' : ''}`}
                    onClick={() => setSimMore((v) => !v)}
                    aria-expanded={simMore}
                    title="單指微調與連段示範"
                  >
                    {simMore ? '收合' : '更多'}
                  </button>
                  <button type="button" className="hud-btn sm" onClick={stopSimCamera} aria-label="關閉模擬鏡頭">
                    ✕
                  </button>
                </div>
              </div>

              <div className="hud-sim-seals" role="group" aria-label="基本手印姿勢">
                {(['fire', 'water', 'thunder', 'earth'] as const).map((id) => (
                  <button
                    key={id}
                    type="button"
                    className={`hud-btn sm hud-sim-seal${simUi.pose === id && !simUi.comboLabel ? ' is-on' : ''}`}
                    style={{ '--seal': ELEMENT_HEX[id] } as React.CSSProperties}
                    onClick={() => simRef.current?.setPose(id, performance.now())}
                    title={SEALS[id].gestureZh}
                  >
                    {SEALS[id].kanji} {SEALS[id].nameZh.slice(0, 1)}
                  </button>
                ))}
                <button
                  type="button"
                  className={`hud-btn sm${simUi.pose === 'relaxed' && !simUi.partingActive && !simUi.comboLabel ? ' is-on' : ''}`}
                  onClick={() => simRef.current?.setPose('relaxed', performance.now())}
                  title="放開目前手印（可再結同一印）"
                >
                  放開
                </button>
                <button
                  type="button"
                  className={`hud-btn sm primary${simUi.partingActive ? ' is-on' : ''}`}
                  onClick={() => simRef.current?.triggerParting(performance.now())}
                  title="雙手合攏後向兩側划開施放已結法印"
                >
                  划開施法
                </button>
              </div>

              {simMore && (
              <>
              <div className="hud-sim-fingers" role="group" aria-label="單指姿勢微調">
                {([
                  ['thumb', '拇'],
                  ['index', '食'],
                  ['middle', '中'],
                  ['ring', '無'],
                  ['pinky', '小'],
                ] as const).map(([key, label]) => {
                  const up = simRef.current?.getFingerStates()[key] ?? false;
                  return (
                    <button
                      key={key}
                      type="button"
                      className={`hud-btn sm${up ? ' is-on' : ''}`}
                      onClick={() => {
                        const sim = simRef.current;
                        if (!sim) return;
                        const next = { ...sim.getFingerStates(), [key]: !up };
                        sim.setCustomFingers(next, performance.now());
                      }}
                      title={`切換${label}指伸直／彎曲`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>

              <div className="hud-sim-combos" role="group" aria-label="攻擊連段姿勢">
                {SIM_COMBO_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    className={`hud-btn sm hud-sim-combo${simUi.comboLabel === preset.label ? ' is-on' : ''}`}
                    style={{ '--seal': preset.color } as React.CSSProperties}
                    onClick={() => playSimCombo(preset)}
                    title={`自動擺出 ${preset.seals.map((s) => SEALS[s].kanji).join('＋')} 並划開施法`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
              </>
              )}
            </div>
          )}

          <div
            className={`ut-box hud-pip${simCamActive ? ' is-sim' : ''}`}
            onPointerMove={
              simCamActive
                ? (e) => {
                    const r = e.currentTarget.getBoundingClientRect();
                    const nx = ((r.width - (e.clientX - r.left)) / Math.max(1, r.width) - 0.5) * 0.24;
                    const ny = ((e.clientY - r.top) / Math.max(1, r.height) - 0.5) * 0.24;
                    simRef.current?.setPointerOffset(nx, ny);
                  }
                : undefined
            }
            onPointerLeave={simCamActive ? () => simRef.current?.setPointerOffset(0, 0) : undefined}
          >
            <span className="hud-pip-live">{simCamActive ? `● SIM ${hand.fps}FPS` : `● REC ${hand.fps}FPS`}</span>
            {camReconnecting && !simCamActive && <span className="hud-pip-status">* 鏡頭重新連線中……</span>}
            {hand.detectedSeal && (
              <span className="hud-pip-seal" style={{ '--seal': ELEMENT_HEX[hand.detectedSeal] } as React.CSSProperties}>
                {SEALS[hand.detectedSeal].kanji}
              </span>
            )}
            <video
              ref={videoRef}
              className="cam-video"
              playsInline
              muted
              style={{ display: simCamActive ? 'none' : undefined }}
            />
            <canvas ref={camCanvasRef} className="cam-overlay" />
          </div>
        </div>

        {scene === 'battle' && <GameOverScreen {...phaseProps} />}
      </div>

      <MicCaption voice={voice} offset={scene === 'battle' && battle.phase === 'fighting'} />
      <VoiceStatus
        voice={voice}
        onRetry={() => {
          voiceEngineRef.current?.stop();
          window.setTimeout(() => void voiceEngineRef.current?.start(), 200);
        }}
      />

      {embedNotice && (
        <div className={`ut-box embed-banner${scene === 'battle' ? ' is-battle' : ''}`} role="status">
          {scene === 'battle' ? (
            <p>* 預覽框不能用鏡頭／麥克風：請改開平台的「<b>獨立網址</b>」，或改用「模擬鏡頭」。</p>
          ) : (
            <p>
              * 這個預覽框不能用鏡頭和麥克風。要用真的鏡頭與麥克風，請點平台上的「<b>獨立網址（可用麥克風／相機）</b>」開啟。
              <br />* 現在可以先用「模擬鏡頭」玩（鍵盤 1～4 結印、空白鍵划開）。
            </p>
          )}
          <button type="button" className="hud-btn sm" onClick={() => setEmbedNotice(false)}>
            知道了
          </button>
        </div>
      )}

      {activeModal !== 'none' && (
        <div className="hud-modal-backdrop" onClick={popScreen} role="presentation">
          <div
            ref={registerContainer(activeModal)}
            className="ut-box hud-modal-sheet"
            role="dialog"
            aria-modal="true"
            aria-labelledby="hud-modal-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="hud-modal-head">
              <strong id="hud-modal-title">
                * {activeModal === 'grimoire' ? '手勢魔導書' : '感測校準與介面設定'}
              </strong>
              <button type="button" data-default-focus="" className="hud-btn" onClick={popScreen}>
                返回 <kbd>Esc</kbd>
              </button>
            </div>

            {activeModal === 'grimoire' && (
              <GrimoireView trueUltUnlocked={trueEndingUnlocked} />
            )}

            {activeModal === 'lab' && (
              <CalibrationView
                hand={hand}
                voice={voice}
                holdMs={holdMs}
                onChangeHoldMs={setHoldMs}
                shoutThreshold={shoutThreshold}
                onChangeShoutThreshold={setShoutThreshold}
                uiScale={uiScale}
                onChangeUiScale={handleChangeUiScale}
                reduceMotion={reduceMotion}
                onToggleReduceMotion={toggleReduceMotion}
                onToggleCam={toggleCamera}
                simCamActive={simCamActive}
                onToggleSimCam={toggleSimCamera}
                onToggleMic={toggleMic}
                onDemoSeal={handleDemoSeal}
                onDemoFullCombo={handleDemoFullCombo}
                onSimulateVoice={(intensity, pitchHz) => {
                  voiceEngineRef.current?.triggerSimulatedChant(intensity, pitchHz);
                  spellSynth.playSealChime(pitchHz > 300 ? 'thunder' : 'earth', 0);
                }}
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
