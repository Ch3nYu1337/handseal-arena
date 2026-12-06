import { useEffect, useState } from 'react';
import { SEALS, SEAL_ORDER } from '../data/grimoire';
import { spellSynth } from '../audio/spellSynth';
import type { SealId } from '../types/game';

/** 8-bit 風格五指手勢視覺圖示：一眼看懂每種法印該伸哪幾根手指 */
export function HandPoseDiagram({
  seal,
  size = 54,
  animated = false,
}: {
  seal: SealId | 'parting';
  size?: number;
  animated?: boolean;
}) {
  if (seal === 'parting') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 64 64"
        className={`hand-diagram parting${animated ? ' is-anim' : ''}`}
        aria-hidden="true"
      >
        <rect x="6" y="20" width="16" height="24" rx="4" fill="#ffe11a" stroke="#000" strokeWidth="2" className="part-l" />
        <rect x="42" y="20" width="16" height="24" rx="4" fill="#42fcff" stroke="#000" strokeWidth="2" className="part-r" />
        <path d="M24 32 L12 32 M16 26 L10 32 L16 38" stroke="#fff" strokeWidth="3" fill="none" strokeLinecap="square" />
        <path d="M40 32 L52 32 M48 26 L54 32 L48 38" stroke="#fff" strokeWidth="3" fill="none" strokeLinecap="square" />
      </svg>
    );
  }

  const up = {
    fire: { thumb: true, index: true, middle: true, ring: true, pinky: true },
    water: { thumb: false, index: true, middle: true, ring: false, pinky: false },
    thunder: { thumb: false, index: true, middle: false, ring: false, pinky: false },
    earth: { thumb: false, index: false, middle: false, ring: false, pinky: false },
  }[seal];

  const color = SEALS[seal].color;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      className={`hand-diagram${animated ? ' is-anim' : ''}`}
      aria-hidden="true"
    >
      {/* 手掌 */}
      <rect x="18" y="30" width="28" height="24" rx="4" fill={color} stroke="#fff" strokeWidth="2" />
      {/* 拇指 */}
      {up.thumb ? (
        <rect x="7" y="26" width="11" height="12" rx="3" fill={color} stroke="#fff" strokeWidth="2" />
      ) : (
        <rect x="14" y="34" width="9" height="8" rx="2" fill="#333" stroke="#888" strokeWidth="1.5" />
      )}
      {/* 食指 */}
      <rect
        x="19"
        y={up.index ? 6 : 24}
        width="6"
        height={up.index ? 24 : 8}
        rx="2"
        fill={up.index ? color : '#333'}
        stroke={up.index ? '#fff' : '#888'}
        strokeWidth="2"
      />
      {/* 中指 */}
      <rect
        x="26"
        y={up.middle ? 4 : 24}
        width="6"
        height={up.middle ? 26 : 8}
        rx="2"
        fill={up.middle ? color : '#333'}
        stroke={up.middle ? '#fff' : '#888'}
        strokeWidth="2"
      />
      {/* 無名指 */}
      <rect
        x="33"
        y={up.ring ? 8 : 24}
        width="6"
        height={up.ring ? 22 : 8}
        rx="2"
        fill={up.ring ? color : '#333'}
        stroke={up.ring ? '#fff' : '#888'}
        strokeWidth="2"
      />
      {/* 小指 */}
      <rect
        x="40"
        y={up.pinky ? 12 : 25}
        width="5.5"
        height={up.pinky ? 18 : 7}
        rx="2"
        fill={up.pinky ? color : '#333'}
        stroke={up.pinky ? '#fff' : '#888'}
        strokeWidth="2"
      />
    </svg>
  );
}

interface GestureDemoOverlayProps {
  /** 嵌入式（校準頁）或浮動卡片（戰鬥 HUD） */
  variant?: 'floating' | 'embedded';
  onClose?: () => void;
  /** 一鍵示範時觸發模擬手勢預覽或提示 */
  onDemoSeal?: (seal: SealId | 'parting') => void;
  /** 一鍵示範完整連招（模擬鏡頭） */
  onDemoFullCombo?: () => void;
  detectedSeal?: SealId | null;
}

const DEMO_ORDER: Array<SealId | 'parting'> = ['fire', 'water', 'thunder', 'earth', 'parting'];

/**
 * 即時手勢教學浮層／一鍵示範卡片：
 * 清楚呈現四元素手勢（火/水/雷/盾）＋ 雙手划開施法，點擊任意項目或「自動輪播示範」即可動態示範。
 */
export function GestureDemoOverlay({
  variant = 'floating',
  onClose,
  onDemoSeal,
  onDemoFullCombo,
  detectedSeal = null,
}: GestureDemoOverlayProps) {
  const [activeDemo, setActiveDemo] = useState<SealId | 'parting'>('fire');
  const [autoPlaying, setAutoPlaying] = useState(false);

  useEffect(() => {
    if (!autoPlaying) return;
    let idx = DEMO_ORDER.indexOf(activeDemo);
    const id = window.setInterval(() => {
      idx = (idx + 1) % DEMO_ORDER.length;
      const next = DEMO_ORDER[idx];
      setActiveDemo(next);
      if (next !== 'parting') spellSynth.playSealChime(next, idx % 3);
      else spellSynth.playChargeStart(392);
      onDemoSeal?.(next);
    }, 1300);
    return () => window.clearInterval(id);
  }, [autoPlaying, activeDemo, onDemoSeal]);

  const triggerDemo = (target: SealId | 'parting') => {
    setAutoPlaying(false);
    setActiveDemo(target);
    if (target !== 'parting') spellSynth.playSealChime(target, 1);
    else spellSynth.playChargeStart(440);
    onDemoSeal?.(target);
  };

  const activeDesc =
    activeDemo === 'parting'
      ? {
          title: '雙手往兩側划開・施放法術',
          sub: '結滿 3 枚法印後，雙手由胸前向左右拉開（或按 Space）立刻發射！',
          color: '#ffe11a',
        }
      : {
          title: `${SEALS[activeDemo].kanji} ${SEALS[activeDemo].nameZh} — ${SEALS[activeDemo].gestureZh}`,
          sub: `${SEALS[activeDemo].gestureHint}（鍵盤快捷鍵 ${SEALS[activeDemo].key}）`,
          color: SEALS[activeDemo].color,
        };

  return (
    <aside
      className={`ut-box gesture-demo-card ${variant === 'embedded' ? 'is-embedded' : 'is-floating'}`}
      aria-label="即時手勢教學與一鍵示範"
    >
      <div className="gesture-demo-head">
        <strong>* 手勢示範卡</strong>
        <div className="gesture-demo-tools">
          <button
            type="button"
            className={`hud-btn sm${autoPlaying ? ' is-on' : ''}`}
            onClick={() => setAutoPlaying((v) => !v)}
          >
            {autoPlaying ? '■ 停止輪播' : '▶ 一鍵輪播'}
          </button>
          {onDemoFullCombo && (
            <button type="button" className="hud-btn sm gold" onClick={onDemoFullCombo} title="用模擬鏡頭示範一次完整三印施法">
              ★ 示範連招
            </button>
          )}
          {onClose && (
            <button type="button" className="hud-btn sm" onClick={onClose} aria-label="收合手勢示範卡">
              ✕
            </button>
          )}
        </div>
      </div>

      {/* 動態大示範區 */}
      <div className="gesture-demo-stage" style={{ '--demo-accent': activeDesc.color } as React.CSSProperties}>
        <HandPoseDiagram seal={activeDemo} size={62} animated />
        <div className="gesture-demo-copy">
          <strong>{activeDesc.title}</strong>
          <span>{activeDesc.sub}</span>
        </div>
      </div>

      {/* 5 個動作快速點選示範 */}
      <div className="gesture-demo-grid">
        {SEAL_ORDER.map((id) => {
          const s = SEALS[id];
          const isDemo = activeDemo === id;
          const isMatched = detectedSeal === id;
          return (
            <button
              key={id}
              type="button"
              className={`gesture-demo-chip${isDemo ? ' is-active' : ''}${isMatched ? ' is-detected' : ''}`}
              style={{ '--chip-accent': s.color } as React.CSSProperties}
              onClick={() => triggerDemo(id)}
            >
              <HandPoseDiagram seal={id} size={34} animated={isDemo} />
              <span className="gesture-demo-chip-name">
                <b>{s.kanji}</b> {s.gestureShort}
              </span>
              <kbd>{s.key}</kbd>
            </button>
          );
        })}
        <button
          type="button"
          className={`gesture-demo-chip wide${activeDemo === 'parting' ? ' is-active' : ''}`}
          style={{ '--chip-accent': '#ffe11a' } as React.CSSProperties}
          onClick={() => triggerDemo('parting')}
        >
          <HandPoseDiagram seal="parting" size={34} animated={activeDemo === 'parting'} />
          <span className="gesture-demo-chip-name">
            <b>發</b> 雙手往兩側划開施法
          </span>
          <kbd>Space</kbd>
        </button>
      </div>
    </aside>
  );
}
