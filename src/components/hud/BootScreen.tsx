import { useCallback, useEffect, useRef, useState } from 'react';
import { CHARACTERS } from '../../data/characters';
import { loadCharacterTemplate } from '../../three/danceAvatar';
import { preloadBossGltf } from '../../three/bossLoader';
import { getHandLandmarker } from '../../vision/handTracker';
import { ensurePixelFont } from '../../ui/pixelCanvas';
import { isEmbedPermissionError, mediaBlockedByEmbed } from '../../ui/mediaAccess';

/**
 * 開機畫面：先把字型、角色模型、首領模型、手勢辨識引擎、鏡頭與麥克風都準備好，
 * 進度條跑完才進主畫面——第一次開遊戲就不會在選角或開戰時卡一下。
 */

interface BootProps {
  onDone: () => void;
}

interface Step {
  label: string;
  weight: number;
  run: () => Promise<void>;
}

export function BootScreen({ onDone }: BootProps) {
  const [progress, setProgress] = useState(0);
  const [label, setLabel] = useState('準備中……');
  const [note, setNote] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const timer = useRef(0);

  const finish = useCallback(() => {
    setProgress(100);
    setLabel('準備完成');
    setDone(true);
    timer.current = window.setTimeout(onDone, 700);
  }, [onDone]);

  useEffect(() => {
    let alive = true;
    const raf = () => new Promise<void>((r) => setTimeout(r, 30));

    const steps: Step[] = [
      {
        label: '載入點陣字型',
        weight: 6,
        run: async () => {
          await ensurePixelFont();
          if (document.fonts?.ready) await document.fonts.ready;
        },
      },
      ...CHARACTERS.map<Step>((ch) => ({
        label: `載入${ch.nameZh}的模型`,
        weight: 11,
        run: async () => {
          await loadCharacterTemplate(ch.id);
        },
      })),
      {
        label: '載入首領模型',
        weight: 22,
        run: async () => {
          await preloadBossGltf();
        },
      },
      {
        label: '啟動手勢辨識（MediaPipe）',
        weight: 22,
        run: async () => {
          await getHandLandmarker();
        },
      },
      {
        label: '檢查鏡頭與麥克風（瀏覽器可能會詢問權限）',
        weight: 6,
        run: async () => {
          if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
            setNote('這個瀏覽器沒有鏡頭／麥克風 API，可以用「模擬鏡頭」玩。');
            return;
          }
          if (mediaBlockedByEmbed('camera') || mediaBlockedByEmbed('microphone')) {
            setNote('預覽框不能用鏡頭和麥克風。要用真的鏡頭，請開平台上的「獨立網址（可用麥克風／相機）」；現在可以先用模擬鏡頭玩。');
            return;
          }
          // 詢問權限時不要卡住開機：沒回答就先進去，遊戲裡再開
          const ask = (constraints: MediaStreamConstraints) =>
            Promise.race([
              navigator.mediaDevices.getUserMedia(constraints),
              new Promise<never>((_, reject) => window.setTimeout(() => reject(new Error('ask-timeout')), 6000)),
            ]);
          const [video, audio] = await Promise.allSettled([ask({ video: true }), ask({ audio: true })]);
          for (const r of [video, audio]) if (r.status === 'fulfilled') r.value.getTracks().forEach((t) => t.stop());
          const timedOut =
            (video.status === 'rejected' && video.reason?.message === 'ask-timeout') ||
            (audio.status === 'rejected' && audio.reason?.message === 'ask-timeout');
          if (timedOut) {
            setNote('還沒回答鏡頭／麥克風權限，先讓你進遊戲；要用的時候在右上角開啟就可以了。');
            return;
          }
          if (video.status === 'rejected' && audio.status === 'rejected') {
            setNote(
              isEmbedPermissionError(video.reason)
                ? '預覽框不能用鏡頭和麥克風，請開平台上的「獨立網址」。'
                : '沒有取得鏡頭／麥克風權限。進遊戲後可以在右上角重新開啟，或用「模擬鏡頭」玩。'
            );
            return;
          }
          const missing = [video.status === 'rejected' ? '鏡頭' : '', audio.status === 'rejected' ? '麥克風' : ''].filter(Boolean);
          if (missing.length) setNote(`沒有取得${missing.join('與')}權限，進遊戲後可以在右上角重新開啟。`);
        },
      },
    ];

    const total = steps.reduce((s, x) => s + x.weight, 0);
    let doneWeight = 0;

    const run = async () => {
      for (const step of steps) {
        if (!alive) return;
        setLabel(step.label);
        try {
          // 任何一步卡住（網路慢、檔案 404）都不能把開機鎖死
          await Promise.race([
            step.run(),
            new Promise((_, reject) => window.setTimeout(() => reject(new Error('timeout')), step.weight >= 20 ? 20000 : step.label.includes('鏡頭') ? 9000 : 12000)),
          ]);
        } catch (err) {
          if (step.label.includes('手勢')) {
            setNote('手勢引擎載入較慢或失敗；進遊戲後可以先用「模擬鏡頭」或語音施法。');
          } else if (err instanceof Error && err.message === 'timeout') {
            setNote((prev) => prev ?? '有資源載入較慢，先讓你進遊戲；需要時會再載入一次。');
          }
        }
        doneWeight += step.weight;
        if (alive) setProgress(Math.round((doneWeight / total) * 100));
        await raf();
      }
      if (alive) finish();
    };

    void run();

    return () => {
      alive = false;
      window.clearTimeout(timer.current);
    };
  }, [finish]);

  return (
    <div className="boot" role="dialog" aria-modal="true" aria-label="遊戲載入中">
      <div className="boot-inner">
        <p className="boot-title">我重生了，這一世我要奪回屬於我的獎狀！</p>
        <div className="boot-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}>
          <i style={{ width: `${progress}%` }} />
          <span className="boot-pct">{progress}%</span>
        </div>
        <p className="boot-step">{done ? '準備完成' : label}</p>
        {note && <p className="boot-note">* {note}</p>}
        {done && (
          <button type="button" className="hud-btn boot-go" onClick={onDone}>
            進入遊戲
          </button>
        )}
      </div>
    </div>
  );
}
