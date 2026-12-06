import { useEffect, useRef, useState } from 'react';
import { BOSSES, SEALS } from '../../data/grimoire';
import { ELEMENT_HEX } from '../../three/vfx';
import { HandGestureIcon } from '../GestureGuide';
import type { BattleSnapshot } from '../../types/game';

/** 「第一幕《評選黑箱 · 無記名迷霧》」→ ['第一幕', '評選黑箱 · 無記名迷霧'] */
export function splitChapter(chapter: string): [string, string] {
  const m = chapter.match(/^(.*?)《(.*)》$/);
  return m ? [m[1], m[2]] : [chapter, ''];
}

/**
 * 頂部置中的首領狀態窗（Undertale 黑底白框）：
 * 只放「是誰、還剩多少血、弱點是什麼」；下一招與倒數畫在首領頭上，不在這裡重複。
 */
export function BossBar({ battle }: { battle: BattleSnapshot }) {
  const boss = BOSSES[battle.bossIndex] || BOSSES[0];
  const [act] = splitChapter(boss.chapterZh);
  const hpPct = Math.max(0, Math.min(100, (battle.bossHp / Math.max(1, battle.bossMaxHp)) * 100));
  const shieldPct = Math.min(100, (battle.bossShield / Math.max(160, battle.bossMaxHp * 0.25)) * 100);
  const weak = SEALS[battle.bossWeakness];
  const weakColor = ELEMENT_HEX[battle.bossWeakness];
  const staggered = battle.bossStaggerSec > 0;

  const prevHp = useRef(battle.bossHp);
  const [hitKey, setHitKey] = useState(0);
  useEffect(() => {
    if (battle.bossHp < prevHp.current - 0.5) setHitKey((k) => k + 1);
    prevHp.current = battle.bossHp;
  }, [battle.bossHp]);

  return (
    <section
      className={`ut-box boss-bar${staggered ? ' is-staggered' : ''}${battle.bossEnraged ? ' is-enraged' : ''}`}
      aria-label={`首領 ${boss.nameZh}`}
    >
      <header className="boss-bar-head">
        <span className="boss-bar-act">{act}</span>
        <h2 className="boss-bar-name">{boss.nameZh}</h2>
        {battle.bossEnraged && <span className="boss-chip enraged">狂暴</span>}
        {staggered && <span className="boss-chip stagger">破防</span>}
        {!staggered && battle.bossOpeningSec > 0 && <span className="boss-chip opening">破綻</span>}
        <span
          className="boss-weak"
          style={{ '--seal': weakColor } as React.CSSProperties}
          title={`弱點：${weak.nameZh}（${weak.gestureZh}）`}
        >
          弱點
          <HandGestureIcon seal={battle.bossWeakness} size={16} color={weakColor} />
          <b>{weak.kanji}</b>
        </span>
      </header>

      <div className="boss-hp-row">
        <span className="boss-hp-label">HP</span>
        <div
          className="boss-hp"
          role="progressbar"
          aria-label="首領血量"
          aria-valuenow={battle.bossHp}
          aria-valuemin={0}
          aria-valuemax={battle.bossMaxHp}
        >
          <div className="boss-hp-trail" style={{ width: `${hpPct}%` }} />
          <div className="boss-hp-fill" style={{ width: `${hpPct}%` }} />
          {battle.bossShield > 0 && <div className="boss-hp-shield" style={{ width: `${shieldPct}%` }} />}
          {hitKey > 0 && <span key={hitKey} className="boss-hp-hit" aria-hidden="true" />}
        </div>
        <span className="boss-hp-num">
          {battle.bossHp}
          {battle.bossShield > 0 && <i> 盾{battle.bossShield}</i>}
        </span>
      </div>

    </section>
  );
}
