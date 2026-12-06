import { useCallback, useEffect, useRef, useState } from 'react';
import { utSfx } from '../audio/utSfx';
import { spellSynth } from '../audio/spellSynth';
import type { SolderBuffTier } from '../data/progression';

interface SolderingMinigameProps {
  currentTier: SolderBuffTier;
  onComplete: (result: { tier: SolderBuffTier; perfects: number; hits: number }) => void;
  onClose: () => void;
}

type JointGrade = 'pending' | 'perfect' | 'good' | 'miss';

const JOINT_LABELS = ['C1 濾波電容', 'C2 穩壓晶片', 'C3 奧義晶振'];
const JOINT_SECONDS = 5.0;

/**
 * 實習工廠「350°C 精密焊接」8-bit 時機條小遊戲：
 * 連續點焊 3 個焊點，每次 5 秒內抓準烙鐵游標落入金色區間按下 Space / Z / 點擊！
 * - 成功 2 顆以上：獲得【精密焊點】（法術傷害 +15%・開戰護盾 +25）
 * - 3 顆全 PERFECT：獲得【過載電容】（法術傷害 +25%・開戰護盾 +50・HP 上限 +20）
 */
export function SolderingMinigame({ currentTier, onComplete, onClose }: SolderingMinigameProps) {
  const [step, setStep] = useState(0);
  const [grades, setGrades] = useState<JointGrade[]>(['pending', 'pending', 'pending']);
  const [cursor, setCursor] = useState(0); // 0..100
  const [timeLeft, setTimeLeft] = useState(JOINT_SECONDS);
  const [feedback, setFeedback] = useState<{ text: string; tone: 'perfect' | 'good' | 'miss' } | null>(null);
  const [done, setDone] = useState(false);

  // 每個焊點的目標區間與速度略為提升
  const targetCenter = [50, 62, 38][step] ?? 50;
  const goodHalf = [17, 15, 13][step] ?? 14;
  const perfectHalf = [7, 6, 5.5][step] ?? 6;
  const speed = [1.45, 1.85, 2.25][step] ?? 1.8;

  const cursorRef = useRef(0);
  const lockedRef = useRef(false);
  const gradesRef = useRef<JointGrade[]>(grades);
  gradesRef.current = grades;
  const stepRef = useRef(step);
  stepRef.current = step;
  const doneRef = useRef(done);
  doneRef.current = done;

  const advanceOrFinish = useCallback(
    (nextGrades: JointGrade[]) => {
      const nextStep = stepRef.current + 1;
      if (nextStep >= JOINT_LABELS.length) {
        setDone(true);
        const perfects = nextGrades.filter((g) => g === 'perfect').length;
        const hits = nextGrades.filter((g) => g === 'perfect' || g === 'good').length;
        const tier: SolderBuffTier = perfects === 3 ? 'overclocked' : hits >= 2 ? 'calibrated' : 'none';
        if (tier !== 'none') {
          utSfx.play('heal', { volume: 0.75 });
          spellSynth.playSealChime('thunder', 2);
        } else {
          utSfx.play('hurt', { volume: 0.55 });
        }
        onComplete({ tier, perfects, hits });
      } else {
        window.setTimeout(() => {
          lockedRef.current = false;
          setStep(nextStep);
          setTimeLeft(JOINT_SECONDS);
          setFeedback(null);
        }, 520);
      }
    },
    [onComplete]
  );

  const strike = useCallback(() => {
    if (doneRef.current || lockedRef.current) return;
    lockedRef.current = true;
    const pos = cursorRef.current;
    const dist = Math.abs(pos - targetCenter);
    let grade: JointGrade = 'miss';
    if (dist <= perfectHalf) {
      grade = 'perfect';
      spellSynth.playSealChime('thunder', 2);
      setFeedback({ text: 'PERFECT！飽滿圓錐焊點！', tone: 'perfect' });
    } else if (dist <= goodHalf) {
      grade = 'good';
      spellSynth.playSealChime('earth', 1);
      setFeedback({ text: 'GOOD！導通正常！', tone: 'good' });
    } else {
      grade = 'miss';
      utSfx.play('hurt', { volume: 0.5 });
      setFeedback({ text: '冷焊 / 虛焊！溫度沒對準…', tone: 'miss' });
    }
    const next = [...gradesRef.current];
    next[stepRef.current] = grade;
    setGrades(next);
    advanceOrFinish(next);
  }, [advanceOrFinish, goodHalf, perfectHalf, targetCenter]);

  // 主動畫迴圈：游標來回掃描 + 5 秒倒數
  useEffect(() => {
    if (done) return;
    lockedRef.current = false;
    let raf = 0;
    let start = performance.now();
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      if (lockedRef.current || doneRef.current) return;
      const elapsed = (now - start) / 1000;
      const rem = Math.max(0, JOINT_SECONDS - elapsed);
      setTimeLeft(rem);
      // 三角波來回移動（0 -> 100 -> 0）
      const phase = (elapsed * speed) % 2;
      const pos = phase <= 1 ? phase * 100 : (2 - phase) * 100;
      cursorRef.current = pos;
      setCursor(pos);

      if (rem <= 0) {
        lockedRef.current = true;
        utSfx.play('hurt', { volume: 0.5 });
        setFeedback({ text: '超時過熱！松香燒焦了…', tone: 'miss' });
        const next = [...gradesRef.current];
        next[stepRef.current] = 'miss';
        setGrades(next);
        advanceOrFinish(next);
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [step, done, speed, advanceOrFinish]);

  // 鍵盤操作：Space / Z / Enter 點焊；Esc 離開
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat) return;
      if (e.key === 'Escape' || e.key === 'x' || e.key === 'X') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      if (e.key === ' ' || e.key === 'z' || e.key === 'Z' || e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        if (doneRef.current) onClose();
        else strike();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [strike, onClose]);

  const perfects = grades.filter((g) => g === 'perfect').length;
  const hits = grades.filter((g) => g === 'perfect' || g === 'good').length;
  const earnedTier: SolderBuffTier = perfects === 3 ? 'overclocked' : hits >= 2 ? 'calibrated' : 'none';

  return (
    <div className="ow-minigame-backdrop" role="dialog" aria-modal="true" aria-label="實習工廠焊接小遊戲">
      <div className="ut-box ow-minigame">
        <div className="ow-minigame-head">
          <div>
            <h2>* 實習工廠・350°C 精密點焊</h2>
            <p className="ow-minigame-sub">抓準烙鐵落入金色區間按下 Space / Z 或點按鈕，焊好 3 顆元件強化法杖電路！</p>
          </div>
          <button type="button" className="hud-btn sm" onClick={onClose}>
            ✕ 離開
          </button>
        </div>

        {/* PCB 電路板焊點進度 */}
        <div className="solder-pcb">
          {JOINT_LABELS.map((label, idx) => {
            const g = grades[idx];
            const active = !done && idx === step;
            return (
              <div key={label} className={`solder-joint ${g}${active ? ' is-active' : ''}`}>
                <span className="solder-pad" aria-hidden="true" />
                <strong>{label}</strong>
                <em>
                  {g === 'perfect' ? 'PERFECT' : g === 'good' ? 'GOOD' : g === 'miss' ? 'MISS' : active ? '焊接中…' : '待焊'}
                </em>
              </div>
            );
          })}
        </div>

        {!done ? (
          <>
            <div className="solder-meter-head">
              <span>目前焊點：{JOINT_LABELS[step]}</span>
              <span className={`solder-timer${timeLeft < 1.6 ? ' urgent' : ''}`}>剩餘 {timeLeft.toFixed(1)}s</span>
            </div>

            <div className="solder-track" aria-hidden="true">
              <div
                className="solder-zone-good"
                style={{ left: `${targetCenter - goodHalf}%`, width: `${goodHalf * 2}%` }}
              />
              <div
                className="solder-zone-perfect"
                style={{ left: `${targetCenter - perfectHalf}%`, width: `${perfectHalf * 2}%` }}
              />
              <div className="solder-cursor" style={{ left: `${cursor}%` }} />
            </div>

            <div className="solder-actions">
              <button type="button" className="hud-btn primary solder-strike-btn" onClick={strike}>
                ⚡ 點焊下去！ <kbd>Space</kbd> / <kbd>Z</kbd>
              </button>
              {feedback && <span className={`solder-feedback ${feedback.tone}`}>{feedback.text}</span>}
            </div>
          </>
        ) : (
          <div className="solder-result">
            <p className="solder-result-title">
              {earnedTier === 'overclocked'
                ? '★ 完美三連焊！獲得戰鬥增益【過載電容】'
                : earnedTier === 'calibrated'
                  ? '✓ 焊接合格！獲得戰鬥增益【精密焊點】'
                  : '✕ 焊點未達標準（至少需 2 顆合格）'}
            </p>
            <p className="solder-result-desc">
              {earnedTier === 'overclocked'
                ? '* 戰鬥時自動生效：法術傷害 +25%、開戰護盾 +50、最大 HP +20！'
                : earnedTier === 'calibrated'
                  ? '* 戰鬥時自動生效：法術傷害 +15%、開戰護盾 +25！（3 顆全 PERFECT 可升級為過載電容）'
                  : currentTier !== 'none'
                    ? '* 你原本保留的焊接增益不會消失，可隨時再挑戰一次！'
                    : '* 沒關係，烙鐵再預熱一下隨時可以重焊！'}
            </p>
            <div className="solder-result-btns">
              <button
                type="button"
                className="hud-btn"
                onClick={() => {
                  setStep(0);
                  setGrades(['pending', 'pending', 'pending']);
                  setTimeLeft(JOINT_SECONDS);
                  setFeedback(null);
                  setDone(false);
                }}
              >
                再焊一次
              </button>
              <button type="button" className="hud-btn primary" onClick={onClose}>
                完成返回 <kbd>Z</kbd>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
