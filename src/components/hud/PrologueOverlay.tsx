import { useCallback, useEffect, useRef, useState } from 'react';
import { PROLOGUE, PROLOGUE_TIMING as T } from '../../data/prologue';
import { prologueMusic } from '../../audio/chiptune';
import { utSfx } from '../../audio/utSfx';
import { HeartIcon } from '../../ui/pixelArt';
import { ctx2d, ensurePixelFont, makeCanvas } from '../../ui/pixelCanvas';
import { SCENES, SCENE_H, SCENE_W, type SceneId } from '../../ui/prologueScenes';

type Stage = 'gate' | 'story' | 'title';
type Phase = 'fadeIn' | 'typing' | 'hold' | 'gap' | 'fadeOut';

const SILENT = /[\s*＊・·、，。！？「」《》（）…—\-.,!?]/;
const FPS = 15;

interface PrologueOverlayProps {
  reduceMotion: boolean;
  onDone: () => void;
}

/**
 * 開場序章（Undertale 開場風格）：
 * 「按 Z 開始」→ 七格褐色像素插畫＋逐字旁白（自動前進）→ 標題 → 回到準備畫面。
 * Z / 空白 / Enter / 點擊：打字中→整句顯示；已顯示→下一句。Esc：跳過。
 */
export function PrologueOverlay({ reduceMotion, onDone }: PrologueOverlayProps) {
  const [stage, setStage] = useState<Stage>('gate');
  const [phase, setPhase] = useState<Phase>('fadeIn');
  const [panel, setPanel] = useState(0);
  const [line, setLine] = useState(0);
  const [shown, setShown] = useState(0);

  const rootRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const panelStartRef = useRef(0);
  const lineStartRef = useRef(0);
  const doneRef = useRef(false);
  const stateRef = useRef({ stage, phase, panel, line, shown });
  stateRef.current = { stage, phase, panel, line, shown };

  const lines = PROLOGUE[panel].lines;
  const text = lines[Math.min(line, lines.length - 1)].text;
  const typeMs = reduceMotion ? 18 : T.typeMs;

  const finish = useCallback(() => {
    if (doneRef.current) return;
    doneRef.current = true;
    prologueMusic.stop(1.2);
    onDone();
  }, [onDone]);

  useEffect(() => {
    rootRef.current?.focus({ preventScroll: true });
    return () => prologueMusic.stop(0.6);
  }, []);

  const startLine = useCallback((p: number, l: number) => {
    lineStartRef.current = performance.now();
    const sfx = PROLOGUE[p].lines[l]?.sfx;
    if (sfx) utSfx.play(sfx, { volume: sfx === 'battlefall' ? 0.55 : 0.7 });
  }, []);

  const begin = useCallback(() => {
    void utSfx.preload();
    prologueMusic.play();
    void ensurePixelFont().then(() => {
      if (doneRef.current) return;
      panelStartRef.current = performance.now();
      setPanel(0);
      setLine(0);
      setShown(0);
      setPhase('fadeIn');
      setStage('story');
    });
  }, []);

  /** 本句結束：同一格的下一句，或淡出換格 */
  const nextLine = useCallback(() => {
    const { panel: p, line: l } = stateRef.current;
    if (l < PROLOGUE[p].lines.length - 1) {
      setShown(0);
      setPhase('gap');
    } else {
      setPhase('fadeOut');
    }
  }, []);

  // 各階段的計時
  useEffect(() => {
    if (stage === 'title') {
      const id = window.setTimeout(finish, T.titleMs);
      return () => window.clearTimeout(id);
    }
    if (stage !== 'story') return;
    if (phase === 'fadeIn') {
      const id = window.setTimeout(() => {
        startLine(panel, 0);
        setPhase('typing');
      }, T.fade);
      return () => window.clearTimeout(id);
    }
    if (phase === 'typing') {
      let i = 0;
      const id = window.setInterval(() => {
        i += 1;
        setShown(i);
        const ch = text[i - 1];
        if (ch && !SILENT.test(ch)) utSfx.blip('txt');
        if (i >= text.length) {
          window.clearInterval(id);
          setPhase('hold');
        }
      }, typeMs);
      return () => window.clearInterval(id);
    }
    if (phase === 'hold') {
      const id = window.setTimeout(nextLine, T.holdMs);
      return () => window.clearTimeout(id);
    }
    if (phase === 'gap') {
      const id = window.setTimeout(() => {
        startLine(panel, line + 1);
        setLine(line + 1);
        setShown(0);
        setPhase('typing');
      }, T.gapMs);
      return () => window.clearTimeout(id);
    }
    // fadeOut
    const id = window.setTimeout(() => {
      if (panel + 1 < PROLOGUE.length) {
        panelStartRef.current = performance.now();
        setPanel(panel + 1);
        setLine(0);
        setShown(0);
        setPhase('fadeIn');
      } else {
        setStage('title');
      }
    }, T.fade);
    return () => window.clearTimeout(id);
  }, [stage, phase, panel, line, text, typeMs, finish, nextLine, startLine]);

  const advance = useCallback(() => {
    const st = stateRef.current;
    if (st.stage === 'gate') {
      begin();
      return;
    }
    if (st.stage === 'title') {
      finish();
      return;
    }
    if (st.phase === 'typing') {
      setShown(PROLOGUE[st.panel].lines[st.line].text.length);
      setPhase('hold');
    } else if (st.phase === 'hold') {
      nextLine();
    }
  }, [begin, finish, nextLine]);

  // 鍵盤（捕獲階段攔下，避免觸發遊戲快捷鍵）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      e.stopPropagation();
      if (e.repeat) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        finish();
      } else if (e.key === ' ' || e.key === 'Enter' || e.key === 'z' || e.key === 'Z') {
        e.preventDefault();
        advance();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [advance, finish]);

  // 插畫：低解析度畫布、每秒 15 格（8-bit 的頓挫感）
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const g = ctx2d(canvas);
    const bases = new Map<SceneId, HTMLCanvasElement>();
    let raf = 0;
    let lastQ = -1;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const st = stateRef.current;
      if (st.stage !== 'story') return;
      const now = performance.now();
      const q = Math.floor(now / (1000 / FPS));
      if (q === lastQ) return;
      lastQ = q;
      const id = PROLOGUE[st.panel].scene;
      const scene = SCENES[id];
      let base = bases.get(id);
      if (!base) {
        base = makeCanvas(SCENE_W, scene.height ?? SCENE_H);
        scene.base(ctx2d(base));
        bases.set(id, base);
      }
      const f = {
        t: (now - panelStartRef.current) / 1000,
        line: st.line,
        lineT: st.phase === 'fadeIn' ? 0 : Math.max(0, (now - lineStartRef.current) / 1000),
        reduceMotion,
      };
      const panY = scene.pan?.(f) ?? 0;
      const sh = reduceMotion ? 0 : (scene.shake?.(f) ?? 0);
      const sx = sh ? (q % 2 ? sh : -sh) : 0;
      g.fillStyle = '#000';
      g.fillRect(0, 0, SCENE_W, SCENE_H);
      g.save();
      g.translate(sx, -panY);
      g.drawImage(base, 0, 0);
      scene.draw(g, f);
      g.restore();
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [reduceMotion]);

  const fadeClass = stage === 'story' && phase === 'fadeIn' ? 'is-fadein' : stage === 'story' && phase === 'fadeOut' ? 'is-fadeout' : '';

  return (
    <div
      ref={rootRef}
      className={`prologue stage-${stage}`}
      role="dialog"
      aria-label="序章"
      tabIndex={-1}
      onClick={advance}
    >
      {stage === 'gate' && (
        <div className="prologue-gate">
          <HeartIcon size={32} className="prologue-gate-heart" />
          <p className="prologue-gate-text">按 Z 或點擊・開始序章</p>
          <p className="prologue-gate-sub">Esc 直接進入遊戲</p>
        </div>
      )}

      <div className={`prologue-frame ${fadeClass}`} hidden={stage !== 'story'}>
        <canvas ref={canvasRef} className="prologue-canvas" width={SCENE_W} height={SCENE_H} aria-hidden="true" />
        <p className="prologue-text" aria-live="polite">
          {phase === 'gap' || phase === 'fadeIn' ? '' : text.slice(0, shown)}
        </p>
      </div>

      {stage === 'title' && (
        <div className="prologue-title">
          <HeartIcon size={28} />
          <h1 className="prologue-title-name">
            我重生了，
            <br />
            這一世我要奪回屬於我的獎狀！
          </h1>
          <p className="prologue-title-en">HANDSEAL ARENA</p>
          <p className="prologue-title-sub">— 再拔一獎・畢典風暴 —</p>
        </div>
      )}

      {stage !== 'gate' && (
        <button
          type="button"
          className="hud-btn sm prologue-skip"
          onClick={(e) => {
            e.stopPropagation();
            finish();
          }}
        >
          跳過 ▶▶ <kbd>Esc</kbd>
        </button>
      )}
    </div>
  );
}
