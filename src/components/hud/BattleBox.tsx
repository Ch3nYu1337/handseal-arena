import { useEffect, useRef, useState } from 'react';
import { useTypewriter } from '../../ui/useTypewriter';
import { BOSSES, REQUIRED_SEALS_TO_CAST, SEALS, SEAL_ORDER } from '../../data/grimoire';
import { ELEMENT_HEX } from '../../three/vfx';
import { HandGestureIcon } from '../GestureGuide';
import {
  HeartIcon,
  PixelSprite,
  SPRITE_BOOK,
  SPRITE_HAND_FIST,
  SPRITE_HAND_OPEN,
  SPRITE_STAR,
} from '../../ui/pixelArt';
import type { BattleSnapshot, SealId, SpellRecipe } from '../../types/game';

const UT_ORANGE = '#ff7f27';
const UT_YELLOW = '#ffff00';

interface Line {
  /** 打字機文字（不可包含每幀變動的數字，否則會一直重打） */
  text: string;
  /** 打完後直接顯示的動態尾巴（倒數秒數等） */
  extra?: string;
  tone?: 'warn' | 'good' | 'info';
}

function TypeLine({ line, instant }: { line: Line; instant: boolean }) {
  const shown = useTypewriter(line.text, instant, 32, 'txt');
  const done = shown.length >= line.text.length;
  return (
    <p className={`ut-line${line.tone ? ` tone-${line.tone}` : ''}`}>
      {shown}
      {done && line.extra && <span className="ut-line-extra">{line.extra}</span>}
    </p>
  );
}

/**
 * 旁白只講「你現在該做什麼」：招式名稱與倒數已經在首領頭上，這裡不再重複。
 * 第二行只在真的需要補充時才出現。
 */
function narrate(
  battle: BattleSnapshot,
  handActive: boolean,
  guarding: boolean,
  castActive: boolean,
  recipe: SpellRecipe | null,
  justDodged: boolean
): [Line, Line | null] {
  const boss = BOSSES[battle.bossIndex] || BOSSES[0];
  // 「初選第一・失格怒炎」→「失格怒炎」：旁白用短名，避免一行塞不下
  const name = boss.nameZh.split(/[・·]/).pop()?.trim() || boss.nameZh;
  const intent = battle.intent;
  const remaining = Math.max(0, intent.remainingSec);

  if (battle.phase !== 'fighting') {
    return [{ text: `* ${name} 擋住了去路。` }, null];
  }

  if (battle.bossStaggerSec > 0) {
    return [{ text: '* 破防了！趁現在結印猛攻，傷害 +50%！', tone: 'info' }, null];
  }

  if (battle.bossOpeningSec > 0) {
    return [{ text: '* 露出破綻！現在出手必定命中！', tone: 'good' }, null];
  }

  if (intent.kind === 'seal_break' && intent.requiredSeals) {
    const broken = intent.brokenIndices?.length || 0;
    const next = intent.requiredSeals[broken];
    if (next) {
      return [
        {
          text: `* 快比「${SEALS[next].gestureShort}」打斷儀式！`,
          extra: ` ${broken + 1}/${intent.requiredSeals.length}`,
          tone: 'warn',
        },
        null,
      ];
    }
  }

  if (battle.sealLock && battle.sealLock.sec > 0 && remaining > 1.6) {
    const s = SEALS[battle.sealLock.seal];
    return [
      { text: `* ${s.nameZh}被封住了，先用其他屬性！`, extra: ` ${battle.sealLock.sec.toFixed(1)}s`, tone: 'warn' },
      null,
    ];
  }

  if (intent.kind === 'combo' && remaining <= 3.2) {
    return [
      guarding
        ? { text: '* 撐住！每一下都擋下來！', tone: 'good' }
        : { text: `* 握拳格擋！${intent.hits ?? 3} 連擊要來了！`, tone: 'warn' },
      null,
    ];
  }

  if (intent.kind === 'rain' && remaining <= 3.2) {
    return [
      guarding
        ? { text: '* 護住頭了，傷害減半！', tone: 'good' }
        : { text: '* 握拳護頭！從天而降的攻擊減半！', tone: 'warn' },
      null,
    ];
  }

  if (intent.kind === 'dash' && remaining <= 3.4) {
    return [
      guarding
        ? { text: '* 準備好了，衝過來就反彈！', tone: 'good' }
        : { text: '* 握拳！衝到面前的瞬間可以反彈！', tone: 'warn' },
      null,
    ];
  }

  if (intent.kind === 'lock' && remaining <= 3.2) {
    const s = SEALS[battle.bossWeakness];
    return [{ text: `* 它要封住你的${s.nameZh}，先換其他屬性！`, tone: 'warn' }, null];
  }

  if ((intent.kind === 'heavy' && remaining <= 3.8) || (intent.kind === 'attack' && remaining <= 1.6)) {
    return [
      guarding
        ? { text: '* 準備好了，打過來就反彈！', tone: 'good' }
        : { text: '* 握拳格擋！最後一刻可以完美反彈！', tone: 'warn' },
      null,
    ];
  }

  if (justDodged) {
    return [{ text: `* 被${name}閃開了！破防或格擋後它閃不掉。`, tone: 'warn' }, null];
  }

  if (battle.sealQueue.length >= REQUIRED_SEALS_TO_CAST && recipe) {
    const ult = battle.ultGauge >= 100;
    // 魔力不足時划開也不會發射（奧義除外）：直接講清楚，避免以為手勢壞了
    if (!ult && battle.playerMana < recipe.manaCost) {
      return [
        { text: '* 魔力不夠，等 MP 回復再划開……', extra: ` ${Math.floor(battle.playerMana)}/${recipe.manaCost}`, tone: 'warn' },
        null,
      ];
    }
    return [
      { text: castActive ? '* 繼續往兩側划開！' : '* 划開雙手——或直接喊「發射」！', tone: 'good' },
      null,
    ];
  }

  if (!handActive) return [{ text: '* 先開啟鏡頭（或模擬鏡頭），用手勢結印。' }, null];
  const lowHp = battle.playerHp < battle.playerMaxHp * 0.42;
  if (lowHp) return [{ text: `* 血量偏低！比「${SEALS.water.gestureShort}」結水印回復。`, tone: 'warn' }, null];
  const target = SEALS[battle.bossWeakness];
  const left = REQUIRED_SEALS_TO_CAST - battle.sealQueue.length;
  return [{ text: `* 比「${target.gestureShort}」結${target.nameZh}打弱點（還差 ${left} 印）。` }, null];
}

interface CommandProps {
  label: string;
  sub?: string;
  icon: React.ReactNode;
  selected: boolean;
  lit?: boolean;
  onClick?: () => void;
}

function Command({ label, sub, icon, selected, lit, onClick }: CommandProps) {
  const content = (
    <>
      <span className="ut-cmd-icon">{selected ? <HeartIcon size={16} /> : icon}</span>
      <span className="ut-cmd-label">{label}</span>
      {sub && <span className="ut-cmd-sub">{sub}</span>}
    </>
  );
  const cls = `ut-cmd${selected ? ' is-selected' : ''}${lit ? ' is-lit' : ''}`;
  return onClick ? (
    <button type="button" className={cls} onClick={onClick}>
      {content}
    </button>
  ) : (
    <div className={cls} aria-current={selected ? 'true' : undefined}>
      {content}
    </div>
  );
}

interface BattleBoxProps {
  battle: BattleSnapshot;
  playerName: string;
  handActive: boolean;
  detectedSeal: SealId | null;
  castActive: boolean;
  previewRecipe: SpellRecipe | null;
  reduceMotion: boolean;
  onOpenGrimoire: (anchor: HTMLElement) => void;
  /** 非戰鬥時（準備 / 突破 / 全破）取代旁白的關卡內容 */
  phasePanel?: React.ReactNode;
}

/**
 * Undertale 風戰鬥框：旁白對話框（打字機）＋ 三印槽 ＋ 四手勢對照，
 * 下方「名字 LV HP」狀態列與四顆指令鈕（結印 / 格擋 / 奧義 / 魔導書）。
 */
export function BattleBox({
  battle,
  playerName,
  handActive,
  detectedSeal,
  castActive,
  previewRecipe,
  reduceMotion,
  onOpenGrimoire,
  phasePanel,
}: BattleBoxProps) {
  const fighting = battle.phase === 'fighting';

  // 首領閃避後 2 秒內，旁白提示反制方法
  const prevDodges = useRef(battle.bossDodges);
  const [dodgeNoticeUntil, setDodgeNoticeUntil] = useState(0);
  useEffect(() => {
    if (battle.bossDodges > prevDodges.current) setDodgeNoticeUntil(performance.now() + 2000);
    prevDodges.current = battle.bossDodges;
  }, [battle.bossDodges]);
  const justDodged = fighting && performance.now() < dodgeNoticeUntil;

  const [l1, l2] = narrate(battle, handActive, battle.guarding, castActive, previewRecipe, justDodged);
  const hpPct = Math.max(0, Math.min(100, (battle.playerHp / Math.max(1, battle.playerMaxHp)) * 100));
  const mpPct = Math.max(0, Math.min(100, (battle.playerMana / Math.max(1, battle.playerMaxMana)) * 100));
  const sealsComplete = battle.sealQueue.length >= REQUIRED_SEALS_TO_CAST;
  const ultReady = battle.ultGauge >= 100;
  const r = battle.intent.remainingSec;
  const k = battle.intent.kind;
  // 跟旁白「握拳格擋」同一套時間窗：愛心游標跟著跳到「格擋」
  const heavyIncoming =
    fighting &&
    battle.bossStaggerSec <= 0 &&
    ((k === 'heavy' && r <= 3.8) ||
      (k === 'dash' && r <= 3.4) ||
      ((k === 'combo' || k === 'rain') && r <= 3.2) ||
      (k === 'attack' && r <= 1.6));

  const selected: 'seal' | 'guard' | 'ult' | null = !fighting
    ? null
    : battle.guarding || heavyIncoming
      ? 'guard'
      : ultReady && sealsComplete
        ? 'ult'
        : 'seal';

  return (
    <div className={`ut-battle${sealsComplete ? ' is-armed' : ''}`}>
      <div className={`ut-box ut-dialog${phasePanel ? ' has-phase' : ''}`}>
        {phasePanel ? (
          <div className="ut-phase">{phasePanel}</div>
        ) : (
        <>
        <div className="ut-dialog-text" aria-live="polite">
          {/* 警告（握拳格擋等）要立刻看得到，不跑打字機 */}
          <TypeLine line={l1} instant={reduceMotion || l1.tone === 'warn'} />
          {l2 && <TypeLine line={l2} instant={reduceMotion} />}
          <div className="ut-slots" aria-label={`結印 ${battle.sealQueue.length}/${REQUIRED_SEALS_TO_CAST}`}>
            {[0, 1, 2].map((i) => {
              const sId = battle.sealQueue[i];
              return (
                <span
                  key={sId ? `${i}-${sId}-${battle.sealQueue.length}` : `e${i}`}
                  className={`ut-slot${sId ? ' is-filled' : ''}`}
                  style={sId ? ({ '--seal': ELEMENT_HEX[sId] } as React.CSSProperties) : undefined}
                >
                  {sId ? SEALS[sId].kanji : i + 1}
                </span>
              );
            })}
            <span className="ut-slot-arrow" aria-hidden="true">
              ▶
            </span>
            <span
              className="ut-slot-spell"
              style={
                sealsComplete && previewRecipe
                  ? ({ color: ultReady ? ELEMENT_HEX.arcane : ELEMENT_HEX[previewRecipe.element] } as React.CSSProperties)
                  : undefined
              }
            >
              {sealsComplete && previewRecipe ? (ultReady ? '禁術・天元破' : previewRecipe.nameZh) : '？？？'}
            </span>
          </div>
        </div>

        <div className="ut-gestures" aria-label="四大手勢">
          {SEAL_ORDER.map((id) => {
            const on = detectedSeal === id;
            const locked = battle.sealLock?.seal === id;
            return (
              <div
                key={id}
                className={`ut-gesture${on ? ' is-on' : ''}${locked ? ' is-locked' : ''}`}
                style={{ '--seal': ELEMENT_HEX[id] } as React.CSSProperties}
                title={`${SEALS[id].nameZh}：${SEALS[id].gestureZh}`}
              >
                <HandGestureIcon seal={id} size={24} color={on ? '#ffffff' : ELEMENT_HEX[id]} />
                <span>{locked ? '封' : SEALS[id].kanji}</span>
              </div>
            );
          })}
        </div>
        </>
        )}
      </div>

      <div className="ut-stats">
        <span className="ut-name">{playerName}</span>
        <span className="ut-lv">LV {battle.bossIndex + 1}</span>
        <span className="ut-stat-label">HP</span>
        <span
          className={`ut-hp${hpPct <= 35 ? ' is-low' : ''}`}
          role="progressbar"
          aria-label="玩家血量"
          aria-valuenow={battle.playerHp}
          aria-valuemin={0}
          aria-valuemax={battle.playerMaxHp}
        >
          <i style={{ width: `${hpPct}%` }} />
        </span>
        <span className="ut-num">
          {battle.playerHp} / {battle.playerMaxHp}
        </span>
        {battle.playerShield > 0 && <span className="ut-shield">盾+{battle.playerShield}</span>}
        <span className="ut-stat-label">MP</span>
        <span
          className="ut-mp"
          role="progressbar"
          aria-label="魔力"
          aria-valuenow={Math.floor(battle.playerMana)}
          aria-valuemin={0}
          aria-valuemax={battle.playerMaxMana}
        >
          <i style={{ width: `${mpPct}%` }} />
        </span>
        <span className="ut-num">{Math.floor(battle.playerMana)}</span>
      </div>

      <div className="ut-commands">
        <Command
          label="結印"
          icon={<PixelSprite sprite={SPRITE_HAND_OPEN} palette={{ '#': UT_ORANGE }} size={18} />}
          selected={selected === 'seal'}
        />
        <Command
          label="格擋"
          icon={<PixelSprite sprite={SPRITE_HAND_FIST} palette={{ '#': UT_ORANGE, d: '#000' }} size={18} />}
          selected={selected === 'guard'}
        />
        <Command
          label="奧義"
          sub={ultReady ? 'MAX' : `${Math.floor(battle.ultGauge)}%`}
          icon={<PixelSprite sprite={SPRITE_STAR} palette={{ '#': ultReady ? UT_YELLOW : UT_ORANGE, '+': '#fff' }} size={18} />}
          selected={selected === 'ult'}
          lit={ultReady}
        />
        <Command
          label="魔導書"
          icon={<PixelSprite sprite={SPRITE_BOOK} palette={{ '#': UT_ORANGE, '+': '#000', d: UT_ORANGE }} size={18} />}
          selected={false}
          onClick={() => {
            const el = document.activeElement instanceof HTMLElement ? document.activeElement : document.body;
            onOpenGrimoire(el);
          }}
        />
      </div>
    </div>
  );
}
