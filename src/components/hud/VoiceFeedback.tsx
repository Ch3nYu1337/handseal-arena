import { useEffect, useRef, useState } from 'react';
import type { BattleSnapshot, VoiceTelemetry } from '../../types/game';

/**
 * 聲音回饋：
 * - 放招時在畫面中央大字顯示「聲浪 1.62x」與高音／低音／口令加成
 * - 麥克風辨識到的句子以字幕顯示在下方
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
      <b>{shown.mult > 1.02 ? `${shown.mult.toFixed(2)}x` : '詠唱'}</b>
      <span>聲浪</span>
      {(tags.length > 0 || shown.keyword) && (
        <em>{[...tags, shown.keyword ? `詠唱「${shown.keyword}」` : ''].filter(Boolean).join('・')}</em>
      )}
    </div>
  );
}

export function MicCaption({ voice, offset }: { voice: VoiceTelemetry; offset: boolean }) {
  const [line, setLine] = useState('');
  const [key, setKey] = useState(0);
  const last = useRef('');
  const timer = useRef(0);

  useEffect(() => {
    const text = voice.active ? (voice.lastTranscript || '').trim() : '';
    if (!text || text === last.current) return;
    last.current = text;
    setLine(text);
    setKey((k) => k + 1);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setLine(''), 3600);
    return () => window.clearTimeout(timer.current);
  }, [voice.active, voice.lastTranscript]);

  useEffect(() => {
    if (!voice.active) {
      setLine('');
      last.current = '';
    }
  }, [voice.active]);

  if (!voice.active || !line) return null;
  return (
    <p className={`mic-caption${offset ? ' is-above-battle' : ''}`} key={key} aria-live="polite">
      <span className="mic-tag" aria-hidden="true">MIC</span> {line}
    </p>
  );
}
