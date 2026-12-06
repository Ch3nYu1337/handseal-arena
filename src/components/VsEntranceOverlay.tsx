import { useEffect, useState } from 'react';
import { getCharacter, type CharacterId } from '../data/characters';
import { BOSSES } from '../data/grimoire';
import { MAGE_PALETTE, PixelImage, PixelSprite, SPRITE_HEART, SPRITE_MAGE } from '../ui/pixelArt';
import { VsPortrait3D } from './VsPortrait3D';

interface VsEntranceOverlayProps {
  triggerId: number;
  bossIndex: number;
  characterId: CharacterId;
  playerName: string;
  reduceMotion?: boolean;
}

/**
 * 8-bit VS 進場：左右面板滑入、3D 法師動態招式 vs 3D 首領怒撕獎狀動畫，
 * 並同步首領大喊「學校欺我太甚！！再拔一獎！！」（3.85s）。
 */
export function VsEntranceOverlay({
  triggerId,
  bossIndex,
  characterId,
  playerName,
  reduceMotion = false,
}: VsEntranceOverlayProps) {
  const [phase, setPhase] = useState<'hidden' | 'enter' | 'exit'>('hidden');
  const [shoutStage, setShoutStage] = useState<1 | 2>(1);

  useEffect(() => {
    if (triggerId <= 0) {
      setPhase('hidden');
      return;
    }
    setPhase('enter');
    setShoutStage(1);
    const roarTimer = window.setTimeout(() => setShoutStage(2), 1750);
    const exitTimer = window.setTimeout(() => setPhase('exit'), 3450);
    const hideTimer = window.setTimeout(() => setPhase('hidden'), 3860);
    return () => {
      window.clearTimeout(roarTimer);
      window.clearTimeout(exitTimer);
      window.clearTimeout(hideTimer);
    };
  }, [triggerId]);

  if (phase === 'hidden') return null;
  const boss = BOSSES[bossIndex] || BOSSES[0];
  const ch = getCharacter(characterId);

  return (
    <div className={`vs-overlay ${phase} ${reduceMotion ? 'reduced-motion' : ''}`} aria-hidden="true">
      <div className="vs-panel vs-left" style={{ '--mage': ch.color } as React.CSSProperties}>
        <div className="vs-art-wrap left">
          <PixelSprite sprite={SPRITE_MAGE} palette={MAGE_PALETTE} size={200} className="vs-challenger-svg vs-fallback" />
          <VsPortrait3D kind="mage" characterId={characterId} reduceMotion={reduceMotion} />
        </div>
        <div className="vs-meta left">
          <span className="vs-role-tag blue">CHALLENGER</span>
          <div className="vs-char-name">{playerName || '結印法師'}</div>
          <div className="vs-char-sub">
            * {ch.nameZh} · {ch.titleZh}
          </div>
        </div>
      </div>

      <div className="vs-panel vs-right" style={{ '--boss-accent': boss.color } as React.CSSProperties}>
        <div className="vs-art-wrap right">
          <PixelImage src="./images/boss_portrait.png" alt={boss.nameZh} pixelHeight={64} className="vs-boss-portrait vs-fallback" keyBackground />
          <VsPortrait3D kind="boss" bossIndex={bossIndex} reduceMotion={reduceMotion} />
        </div>
        <div className="vs-meta right">
          <span className="vs-role-tag crimson">{boss.titleZh}</span>
          <div className="vs-char-name">{boss.nameZh}</div>
          <div className={`vs-boss-shout stage-${shoutStage}`}>
            {shoutStage === 1 ? '「學校欺我太甚！！」' : '「學校欺我太甚！！再拔一獎！！」'}
          </div>
          <div className="vs-char-quote">* {boss.quoteZh}</div>
        </div>
      </div>

      <div className="vs-clash-badge">
        <PixelSprite sprite={SPRITE_HEART} palette={{ '#': '#ff0000' }} size={84} className="vs-clash-heart" />
        <span className="vs-clash-text">VS</span>
      </div>

      <div className="vs-story-ribbon">
        <span className="vs-story-chapter">* {boss.chapterZh}</span>
        <span className="vs-story-text">{boss.storyPremise}</span>
      </div>
    </div>
  );
}
