import { useEffect, useRef, useState } from 'react';
import type { BattleSnapshot } from '../../types/game';

/**
 * 聲浪回饋：放招時在畫面左側大字顯示「1.62x 聲浪」與高音／低音／過載標籤。
 * 只反映麥克風的音量與音高，不含任何語音辨識。
 */
export function VoiceCastBanner({ battle }: { battle: BattleSnapshot }) {
  const cast = battle.voiceCast;
  const [shown, setShown] = useState<typeof cast>(null);
  const timer = useRef(0);

  useEffect(() => {
    if (!cast) return;
    setShown(cast);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setShown(null), 1500);
    return () => window.clearTimeout(timer.current);
  }, [cast?.seq]);

  if (!shown) return null;
  const tags: string[] = [];
  if (shown.zone === 'high') tags.push('高音暴擊');
  if (shown.zone === 'low') tags.push('低音破盾');
  if (shown.mult >= 1.32) tags.push('聲浪過載');
  if (shown.ultimate) tags.push('奧義');

  return (
    <div className="voice-cast" key={shown.seq} role="status" aria-live="polite">
      <b>{shown.mult > 1.02 ? `${shown.mult.toFixed(2)}x` : '聲浪'}</b>
      <span>聲浪</span>
      {tags.length > 0 && <em>{tags.join('・')}</em>}
    </div>
  );
}
