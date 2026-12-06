import { BOSSES } from '../../data/grimoire';
import { HeartIcon } from '../../ui/pixelArt';
import { downloadCertificate } from '../../ui/certificate';
import { useTypewriter } from '../../ui/useTypewriter';
import { splitChapter } from './BossBar';
import type { BattleSnapshot } from '../../types/game';

interface MenuOption {
  label: string;
  onSelect: (anchor: HTMLElement) => void;
  disabled?: boolean;
}

/** Undertale 選單：滑過 / 鍵盤聚焦時出現紅心游標，預設停在第一項 */
function UtMenu({ options }: { options: MenuOption[] }) {
  return (
    <div className="ut-menu" role="group">
      {options.map((o, i) => (
        <button
          key={o.label}
          type="button"
          className="ut-menu-item"
          disabled={o.disabled}
          onClick={(e) => o.onSelect(e.currentTarget)}
          {...(i === 0 ? { 'data-default-focus': '' } : {})}
        >
          <span className="ut-menu-heart" aria-hidden="true">
            <HeartIcon size={16} />
          </span>
          {o.label}
        </button>
      ))}
    </div>
  );
}

function Typed({
  text,
  instant,
  className,
  voice = 'txt',
}: {
  text: string;
  instant: boolean;
  className?: string;
  voice?: 'txt' | 'txtBoss';
}) {
  const shown = useTypewriter(text, instant, 26, voice);
  return <p className={className}>{shown}</p>;
}

interface PhaseProps {
  battle: BattleSnapshot;
  camActive: boolean;
  camLoading: boolean;
  micActive: boolean;
  isGuest: boolean;
  reduceMotion: boolean;
  onStart: () => void;
  onStartSimCam?: () => void;
  /** 預覽框不給用鏡頭／麥克風：主選項改成模擬鏡頭 */
  mediaBlocked?: boolean;
  onNext: () => void;
  onRetry: () => void;
  onRestartAll: () => void;
  onStartBossRush?: () => void;
  onOpenGrimoire: (anchor: HTMLElement) => void;
  onOpenGestureDemo?: () => void;
  playerName?: string;
  /** 冒險模式：離開戰鬥回到地圖；自由模式：回主畫面 */
  adventure?: boolean;
  /** 收集齊 4 份校園真相線索解鎖真結局 */
  trueEnding?: boolean;
  /** 無盡挑戰歷史最高波數／分數 */
  bossRushBestWave?: number;
  bossRushBestScore?: number;
  onLeave?: () => void;
}

const WAIT_LABEL = '等待房主……';

function statsLine(b: BattleSnapshot) {
  return `* 分數 ${b.score.toLocaleString()}　總傷害 ${b.totalDamage.toLocaleString()}　最高連擊 ${b.maxCombo}　完美格擋 ${b.perfectParries}`;
}

/**
 * 準備 / 突破 / 全破：直接顯示在底部戰鬥框裡（Undertale 的文字都在那個框），
 * 不擋住畫面中央的首領。
 */
export function PhasePanel({
  battle,
  camActive,
  camLoading,
  micActive,
  isGuest,
  reduceMotion,
  onStart,
  onStartSimCam,
  mediaBlocked = false,
  onNext,
  onRestartAll,
  onStartBossRush,
  onOpenGrimoire,
  onOpenGestureDemo,
  playerName = '',
  adventure = false,
  trueEnding = false,
  onLeave,
}: PhaseProps) {
  const leave: MenuOption[] = onLeave ? [{ label: adventure ? '返回地圖' : '返回主畫面', onSelect: onLeave }] : [];
  const boss = BOSSES[battle.bossIndex] || BOSSES[0];
  const [act, title] = splitChapter(boss.chapterZh);

  if (battle.phase === 'ready') {
    const sensorsReady = camActive && micActive;
    return (
      <div className="phase-panel" aria-labelledby="phase-title">
        <h1 id="phase-title" className="phase-title">
          {battle.endless ? `* 無盡挑戰模式・第 ${battle.endlessWave} 波《${boss.nameZh}》` : `* ${act}《${title}》`}
        </h1>
        <Typed
          key={`ready-${battle.bossIndex}-${battle.endless ? battle.endlessWave : 'std'}`}
          text={
            battle.endless
              ? `* 強化版三連戰無限循環！每波首領生命與護盾提升（目前 ${Math.round(battle.hpScale * 100)}%），玩家血量不重置——看看你能衝到第幾波！`
              : `* ${boss.storyPremise}`
          }
          instant={reduceMotion}
          className="phase-story"
        />
        <p className="phase-sensors">
          {mediaBlocked ? (
            <span className="phase-tip">預覽框不能用鏡頭／麥克風 → 請改開平台上的「獨立網址」，或先用模擬鏡頭</span>
          ) : (
            <>
              <span className={camActive ? 'ok' : ''}>鏡頭 {camLoading ? '……' : camActive ? '✓' : '✗'}</span>
              <span className={micActive ? 'ok' : ''}>麥克風 {micActive ? '✓' : '✗'}</span>
            </>
          )}
          <span className="phase-tip">結滿 3 印 → 雙手往兩側划開 → 重擊時握拳｜也可以直接說「火・水・雷」結印、說「發射」放招</span>
        </p>
        <UtMenu
          options={[
            ...(mediaBlocked && !isGuest && onStartSimCam
              ? [{ label: camActive ? '開始戰鬥' : '模擬鏡頭・開戰', onSelect: camActive ? onStart : onStartSimCam }]
              : [
                  {
                    label: isGuest ? WAIT_LABEL : sensorsReady ? '開始戰鬥' : '開啟鏡頭與麥克風・開戰',
                    onSelect: onStart,
                    disabled: isGuest,
                  },
                  ...(!camActive && !isGuest && onStartSimCam
                    ? [{ label: '模擬鏡頭・開戰（免實體鏡頭）', onSelect: onStartSimCam }]
                    : []),
                ]),
            ...(onOpenGestureDemo ? [{ label: '手勢動作示範', onSelect: onOpenGestureDemo }] : []),
            { label: '手勢魔導書', onSelect: onOpenGrimoire },
            ...leave,
          ]}
        />
      </div>
    );
  }

  if (battle.phase === 'stage_clear') {
    if (battle.endless) {
      const nextWave = battle.endlessWave + 1;
      const nextBoss = BOSSES[(nextWave - 1) % BOSSES.length] || BOSSES[0];
      const nextScale = Math.round((1.15 + (nextWave - 1) * 0.18) * 100);
      return (
        <div className="phase-panel" aria-labelledby="phase-title">
          <h1 id="phase-title" className="phase-title">
            * 無盡第 {battle.endlessWave} 波突破！
          </h1>
          <Typed
            key={`endless-clear-${battle.endlessWave}`}
            text={`* ${boss.nameZh} 被擊倒！剩餘 HP ${Math.round(battle.playerHp)}/${battle.playerMaxHp} 將直接帶入第 ${nextWave} 波（${nextBoss.nameZh}・強度 ${nextScale}%）。`}
            instant={reduceMotion}
            className="phase-story"
          />
          <p className="phase-stats">{statsLine(battle)}</p>
          <UtMenu options={[{ label: `迎戰第 ${nextWave} 波`, onSelect: onNext }, ...leave]} />
        </div>
      );
    }
    return (
      <div className="phase-panel" aria-labelledby="phase-title">
        <h1 id="phase-title" className="phase-title">
          * {boss.nameZh} 被鎮壓了。
        </h1>
        <Typed key={`clear-${battle.bossIndex}`} text={`* ${boss.clearEpilogue}`} instant={reduceMotion} className="phase-story" />
        <p className="phase-stats">{statsLine(battle)}</p>
        <UtMenu
          options={
            adventure ? leave : [{ label: isGuest ? WAIT_LABEL : '前往下一幕', onSelect: onNext, disabled: isGuest }, ...leave]
          }
        />
      </div>
    );
  }

  if (battle.phase === 'victory') {
    return (
      <div className="phase-panel" aria-labelledby="phase-title">
        <h1 id="phase-title" className="phase-title">
          {trueEnding ? '* ★ 真結局達成！全獎復權！' : '* 你贏了！'}
        </h1>
        <Typed
          key={`victory-${trueEnding ? 'true' : 'std'}`}
          text={
            trueEnding
              ? `* 獲得 ${battle.score.toLocaleString()} 分、1 張「真・勇氣獎狀」！靠著校園 4 份完整證據，評選紀錄全面公開、漏頒獎項正式補頒，畢典風暴徹底平息！（已解鎖【無盡挑戰模式】）`
              : `* 獲得 ${battle.score.toLocaleString()} 分、1 張獎狀（勇氣獎）。真相大白，畢典風暴平息了！（已解鎖【無盡挑戰模式】）`
          }
          instant={reduceMotion}
          className="phase-story"
        />
        <p className="phase-stats">{statsLine(battle)}</p>
        <UtMenu
          options={[
            ...(onStartBossRush && !isGuest ? [{ label: '挑戰無盡模式（已解鎖！）', onSelect: onStartBossRush }] : []),
            ...(adventure ? [] : [{ label: isGuest ? WAIT_LABEL : '從第一幕再戰', onSelect: onRestartAll, disabled: isGuest }]),
            { label: '保存獎狀 PNG', onSelect: () => void downloadCertificate(playerName) },
            ...leave,
          ]}
        />
      </div>
    );
  }

  return null;
}

/** 落敗：全黑 GAME OVER 畫面 */
export function GameOverScreen({
  battle,
  isGuest,
  reduceMotion,
  onRetry,
  onOpenGrimoire,
  adventure = false,
  bossRushBestWave = 0,
  bossRushBestScore = 0,
  onLeave,
}: PhaseProps) {
  if (battle.phase !== 'defeat') return null;
  return (
    <div className="phase-gameover" role="dialog" aria-labelledby="gameover-title">
      <h1 id="gameover-title" className="gameover-title">
        GAME
        <br />
        OVER
      </h1>
      <section className="ut-box gameover-box">
        <Typed
          key={`defeat-${battle.endless ? battle.endlessWave : 'std'}`}
          text={
            battle.endless
              ? `* 無盡挑戰止步於第 ${battle.endlessWave} 波！\n* 歷史最佳：第 ${Math.max(bossRushBestWave, battle.endlessWave)} 波・最高分 ${Math.max(bossRushBestScore, battle.score).toLocaleString()}`
              : '* 你不能放棄……\n* 法師！保持你的決心！'
          }
          instant={reduceMotion}
          className="phase-story is-multiline"
          voice="txtBoss"
        />
        <p className="phase-stats">{statsLine(battle)}</p>
        <UtMenu
          options={[
            { label: isGuest ? WAIT_LABEL : battle.endless ? '重新挑戰無盡模式' : '重新挑戰本幕', onSelect: onRetry, disabled: isGuest },
            { label: '複習手勢', onSelect: onOpenGrimoire },
            ...(onLeave ? [{ label: adventure ? '返回地圖' : '返回主畫面', onSelect: onLeave }] : []),
          ]}
        />
      </section>
    </div>
  );
}
