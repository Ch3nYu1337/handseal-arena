import { useCallback, useEffect, useRef, useState } from 'react';
import { utSfx } from '../audio/utSfx';
import { spellSynth } from '../audio/spellSynth';
import { SEALS, SEAL_ORDER } from '../data/grimoire';
import { detectFrame, getHandLandmarker } from '../vision/handTracker';
import { HandPoseDiagram } from './GestureDemoOverlay';
import type { SealId } from '../types/game';

interface SealDrillModalProps {
  bestScore: number;
  alreadyHasBuff: boolean;
  onFinish: (result: { score: number; maxStreak: number; earnedBuff: boolean }) => void;
  onClose: () => void;
}

const DRILL_DURATION = 30;
const PASS_SCORE = 6;

function pickNextSeal(prev: SealId | null): SealId {
  const pool = SEAL_ORDER.filter((s) => s !== prev);
  return pool[Math.floor(Math.random() * pool.length)];
}

/**
 * 指導老師「30 秒結印限時特訓」：
 * - 支援三種輸入：實體鏡頭即時手勢辨識（選配開啟）、鍵盤 1/2/3/4、或滑鼠/觸控點擊對應手勢鈕。
 * - 30 秒內完成 6 組以上法印，即獲得永久戰鬥增益【導師特訓】（魔力消耗 -15%・奧義蓄能 +25%）。
 */
export function SealDrillModal({ bestScore, alreadyHasBuff, onFinish, onClose }: SealDrillModalProps) {
  const [phase, setPhase] = useState<'intro' | 'running' | 'done'>('intro');
  const [timeLeft, setTimeLeft] = useState(DRILL_DURATION);
  const [target, setTarget] = useState<SealId>('fire');
  const [score, setScore] = useState(0);
  const [streak, setStreak] = useState(0);
  const [maxStreak, setMaxStreak] = useState(0);
  const [flash, setFlash] = useState<'ok' | 'bad' | null>(null);
  const [camOn, setCamOn] = useState(false);
  const [camLoading, setCamLoading] = useState(false);
  const [camError, setCamError] = useState<string | null>(null);
  const [liveSeal, setLiveSeal] = useState<SealId | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef(0);
  const targetRef = useRef<SealId>(target);
  targetRef.current = target;
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const scoreRef = useRef(score);
  scoreRef.current = score;
  const maxStreakRef = useRef(maxStreak);
  maxStreakRef.current = maxStreak;
  const lastCamMatchAtRef = useRef(0);

  const stopCam = useCallback(() => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    rafRef.current = 0;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setCamOn(false);
    setLiveSeal(null);
  }, []);

  useEffect(() => () => stopCam(), [stopCam]);

  const submitSeal = useCallback((seal: SealId) => {
    if (phaseRef.current !== 'running') return;
    if (seal === targetRef.current) {
      spellSynth.playSealChime(seal, 2);
      setScore((s) => s + 1);
      setStreak((st) => {
        const next = st + 1;
        setMaxStreak((m) => Math.max(m, next));
        return next;
      });
      setFlash('ok');
      setTarget((prev) => pickNextSeal(prev));
    } else {
      utSfx.play('hurt', { volume: 0.4 });
      setStreak(0);
      setFlash('bad');
    }
    window.setTimeout(() => setFlash(null), 180);
  }, []);

  const startCam = useCallback(async () => {
    if (camOn || camLoading) return;
    setCamError(null);
    setCamLoading(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      const landmarker = await getHandLandmarker();
      setCamOn(true);
      setCamLoading(false);

      let holdSeal: SealId | null = null;
      let holdSince = 0;
      let lastVideoTime = -1;

      const loop = () => {
        if (!streamRef.current) return;
        rafRef.current = requestAnimationFrame(loop);
        const v = videoRef.current;
        if (!v || v.readyState < 2 || v.currentTime === lastVideoTime) return;
        lastVideoTime = v.currentTime;
        const now = performance.now();
        try {
          const { classification } = detectFrame(landmarker, v, now);
          const det = classification.seal;
          setLiveSeal(det);
          if (phaseRef.current === 'running' && det) {
            if (det !== holdSeal) {
              holdSeal = det;
              holdSince = now;
            } else if (det === targetRef.current && now - holdSince >= 200 && now - lastCamMatchAtRef.current >= 360) {
              lastCamMatchAtRef.current = now;
              holdSeal = null;
              submitSeal(det);
            }
          } else {
            holdSeal = null;
          }
        } catch {
          // ignore transient frame errors
        }
      };
      rafRef.current = requestAnimationFrame(loop);
    } catch (err) {
      stopCam();
      setCamLoading(false);
      setCamError(err instanceof Error ? err.message : '無法啟動鏡頭，可改用鍵盤 1-4 或點擊按鈕特訓！');
    }
  }, [camLoading, camOn, stopCam, submitSeal]);

  const startRun = useCallback(() => {
    utSfx.play('select');
    setScore(0);
    setStreak(0);
    setMaxStreak(0);
    setTimeLeft(DRILL_DURATION);
    setTarget(pickNextSeal(null));
    setPhase('running');
  }, []);

  // 30 秒倒數計時器
  useEffect(() => {
    if (phase !== 'running') return;
    const endAt = performance.now() + DRILL_DURATION * 1000;
    const id = window.setInterval(() => {
      const rem = Math.max(0, (endAt - performance.now()) / 1000);
      setTimeLeft(rem);
      if (rem <= 0) {
        window.clearInterval(id);
        setPhase('done');
        const finalScore = scoreRef.current;
        const earned = finalScore >= PASS_SCORE;
        if (earned) utSfx.play('heal', { volume: 0.75 });
        else utSfx.play('squeak');
        onFinish({ score: finalScore, maxStreak: maxStreakRef.current, earnedBuff: earned });
      }
    }, 60);
    return () => window.clearInterval(id);
  }, [phase, onFinish]);

  // 鍵盤操作（1/2/3/4 對應火水雷盾，Esc 關閉）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        stopCam();
        onClose();
        return;
      }
      if (phaseRef.current === 'running') {
        const keyMap: Record<string, SealId> = { '1': 'fire', '2': 'water', '3': 'thunder', '4': 'earth' };
        const seal = keyMap[e.key];
        if (seal) {
          e.preventDefault();
          e.stopPropagation();
          submitSeal(seal);
        }
      } else if ((e.key === 'Enter' || e.key === 'z' || e.key === 'Z' || e.key === ' ') && phaseRef.current === 'intro') {
        e.preventDefault();
        e.stopPropagation();
        startRun();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose, startRun, stopCam, submitSeal]);

  const targetDef = SEALS[target];
  const passed = score >= PASS_SCORE;

  return (
    <div className="ow-minigame-backdrop" role="dialog" aria-modal="true" aria-label="指導老師 30 秒結印限時特訓">
      <div className={`ut-box ow-drill${flash ? ` flash-${flash}` : ''}`}>
        <div className="ow-minigame-head">
          <div>
            <h2>* 指導老師・30 秒結印限時特訓</h2>
            <p className="ow-minigame-sub">
              看題目迅速比出對應手勢（可用實體鏡頭，或按鍵盤 1～4 / 直接點按鈕）！完成 {PASS_SCORE} 組以上即可過關。
            </p>
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              type="button"
              className={`hud-btn sm${camOn ? ' is-on' : ''}`}
              disabled={camLoading}
              onClick={() => (camOn ? stopCam() : void startCam())}
            >
              {camLoading ? '開啟鏡頭中…' : camOn ? '鏡頭偵測 ON' : '啟用鏡頭特訓'}
            </button>
            <button
              type="button"
              className="hud-btn sm"
              onClick={() => {
                stopCam();
                onClose();
              }}
            >
              ✕ 離開
            </button>
          </div>
        </div>

        <video ref={videoRef} className={`drill-cam-preview${camOn ? ' is-on' : ''}`} muted playsInline />
        {camError && <p className="drill-cam-err">* {camError}</p>}

        {phase === 'intro' && (
          <div className="drill-intro">
            <div className="drill-guide-row">
              {SEAL_ORDER.map((id) => (
                <div key={id} className="drill-guide-item" style={{ '--chip-accent': SEALS[id].color } as React.CSSProperties}>
                  <HandPoseDiagram seal={id} size={46} />
                  <strong>
                    {SEALS[id].kanji} {SEALS[id].nameZh}
                  </strong>
                  <span>{SEALS[id].gestureShort}</span>
                  <kbd>鍵 {SEALS[id].key}</kbd>
                </div>
              ))}
            </div>
            <p className="drill-best">
              * 歷史最佳：{bestScore} 組　{alreadyHasBuff ? '｜已取得【導師特訓】增益（魔力消耗 -15%・奧義蓄能 +25%）' : `｜達 ${PASS_SCORE} 組可獲得【導師特訓】戰鬥增益`}
            </p>
            <button type="button" className="hud-btn primary drill-start-btn" onClick={startRun}>
              ▶ 開始 30 秒測驗 <kbd>Z</kbd>
            </button>
          </div>
        )}

        {phase === 'running' && (
          <div className="drill-running">
            <div className="drill-hud-bar">
              <span>
                剩餘時間：<b className={timeLeft < 6 ? 'urgent' : ''}>{timeLeft.toFixed(1)}s</b>
              </span>
              <span>
                完成數：<b>{score}</b>
              </span>
              <span>
                連段：<b>{streak}</b>
              </span>
              {camOn && (
                <span>
                  鏡頭偵測：<b>{liveSeal ? `${SEALS[liveSeal].kanji}${SEALS[liveSeal].nameZh}` : '—'}</b>
                </span>
              )}
            </div>

            <div className="drill-prompt" style={{ '--chip-accent': targetDef.color } as React.CSSProperties}>
              <HandPoseDiagram seal={target} size={78} animated />
              <div>
                <div className="drill-prompt-kicker">請比出這個手印！</div>
                <div className="drill-prompt-title">
                  {targetDef.kanji} {targetDef.nameZh}（{targetDef.gestureShort}）
                </div>
                <div className="drill-prompt-hint">{targetDef.gestureHint}</div>
              </div>
            </div>

            <div className="drill-buttons">
              {SEAL_ORDER.map((id) => {
                const s = SEALS[id];
                return (
                  <button
                    key={id}
                    type="button"
                    className="drill-seal-btn"
                    style={{ '--chip-accent': s.color } as React.CSSProperties}
                    onClick={() => submitSeal(id)}
                  >
                    <HandPoseDiagram seal={id} size={36} />
                    <strong>
                      {s.kanji} {s.nameZh}
                    </strong>
                    <span>{s.gestureShort}</span>
                    <kbd>{s.key}</kbd>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {phase === 'done' && (
          <div className="solder-result">
            <p className="solder-result-title">
              {passed
                ? `★ 測驗通過！30 秒完成 ${score} 組法印（最高連段 ${maxStreak}）！`
                : `時間到！完成 ${score} 組法印（達 ${PASS_SCORE} 組即可解鎖特訓增益）`}
            </p>
            <p className="solder-result-desc">
              {passed
                ? '* 指導老師點頭稱讚！已解鎖永久戰鬥增益【導師特訓】：法術魔力消耗 -15%、奧義蓄能 +25%！'
                : '* 熟能生巧！先記住「五指火、比V水、比1雷、握拳盾」，再挑戰一次吧！'}
            </p>
            <div className="solder-result-btns">
              <button type="button" className="hud-btn" onClick={startRun}>
                再練一次
              </button>
              <button
                type="button"
                className="hud-btn primary"
                onClick={() => {
                  stopCam();
                  onClose();
                }}
              >
                返回選手室
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
