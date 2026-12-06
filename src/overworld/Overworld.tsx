import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { utSfx } from '../audio/utSfx';
import { BOSSES } from '../data/grimoire';
import { getCharacter, type CharacterId } from '../data/characters';
import {
  CAMPUS_CLUES,
  getActiveBuffBadges,
  type ClueId,
  type GameProgression,
  type SolderBuffTier,
} from '../data/progression';
import { ClueNotebook } from '../components/ClueNotebook';
import { SealDrillModal } from '../components/SealDrillModal';
import { SolderingMinigame } from '../components/SolderingMinigame';
import { downloadCertificate, renderCertificate } from '../ui/certificate';
import { HeartIcon } from '../ui/pixelArt';
import {
  areaAt,
  buildObjects,
  examineTile,
  extraBlocked,
  FOUNTAIN,
  isSolidTile,
  MAP_H,
  MAP_W,
  TILE,
  tileAt,
  type DialogLine,
  type Dir,
  type Interaction,
  type OwObject,
  type Progress,
} from './mapData';
import { getBossSprites, getCatFrames, getMageSheet, getNpcSheet, getSaveFrames, type BossSprites, type SpriteSheet } from './sprites';
import { buildProps, paintGround } from './tilePainter';
import type { AdventureState } from './save';

interface OverworldProps {
  characterId: CharacterId;
  /** 獎狀上「見證人」的名字 */
  playerName: string;
  /** 進入地圖時的位置與進度 */
  initial: AdventureState;
  /** 全域進度（校園線索 / 焊接與特訓戰鬥增益） */
  progression: GameProgression;
  onUpdateProgression: (updater: (prev: GameProgression) => GameProgression) => void;
  /** 進入地圖時先顯示的訊息（例如打倒首領後） */
  notice?: DialogLine[];
  reduceMotion: boolean;
  onEncounter: (bossIndex: number, state: AdventureState) => void;
  onSave: (state: AdventureState) => void;
  onExit: (state: AdventureState) => void;
}

type After =
  | { kind: 'boss'; bossIndex: number }
  | { kind: 'save' }
  | { kind: 'certificate' }
  | { kind: 'solder' }
  | { kind: 'drill' }
  | { kind: 'clue'; clueId: ClueId }
  | null;

interface DialogState {
  lines: DialogLine[];
  after: After;
}

const SILENT = /[\s*＊・·、，。！？「」《》（）…—\-.,!?]/;
const WALK_SPEED = 66;
const RUN_SPEED = 112;
const DIR_VEC: Record<Dir, [number, number]> = { down: [0, 1], up: [0, -1], left: [-1, 0], right: [1, 0] };
const OPPOSITE: Record<Dir, Dir> = { down: 'up', up: 'down', left: 'right', right: 'left' };
const KEY_DIR: Record<string, Dir> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
  w: 'up',
  s: 'down',
  a: 'left',
  d: 'right',
  W: 'up',
  S: 'down',
  A: 'left',
  D: 'right',
};
const isConfirm = (k: string) => k === 'z' || k === 'Z' || k === 'Enter' || k === ' ';
const isCancel = (k: string) => k === 'x' || k === 'X' || k === 'Shift';

/**
 * Undertale 式地圖探索：方向鍵 / WASD 移動、按住 X 或 Shift 跑步、Z 調查與對話、Esc 選單。
 * 走到首領面前會觸發遭遇 → 「!」→ 黑屏紅心 → 進入戰鬥。
 */
export function Overworld({
  characterId,
  playerName,
  initial,
  progression,
  onUpdateProgression,
  notice,
  reduceMotion,
  onEncounter,
  onSave,
  onExit,
}: OverworldProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [ready, setReady] = useState(false);
  const [dialog, setDialog] = useState<DialogState | null>(notice && notice.length ? { lines: notice, after: null } : null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [solderOpen, setSolderOpen] = useState(false);
  const [drillOpen, setDrillOpen] = useState(false);
  const [notebookOpen, setNotebookOpen] = useState(false);
  const [area, setArea] = useState<{ name: string; key: number } | null>(null);
  const [encounter, setEncounter] = useState<{ bossIndex: number; stage: 'alert' | 'flash' } | null>(null);
  const [cert, setCert] = useState<string | null>(null);
  const [dialogTop, setDialogTop] = useState(false);

  const progress: Progress = useMemo(
    () => ({ cleared: initial.cleared, character: characterId, clues: progression.clues }),
    [initial.cleared, characterId, progression.clues]
  );
  const objects = useMemo(() => buildObjects(progress), [progress]);
  const blocked = useMemo(() => new Set(extraBlocked(progress).map(([x, y]) => `${x},${y}`)), [progress]);

  const player = useRef({ x: initial.x, y: initial.y, dir: initial.dir as Dir, moving: false, animT: 0 });
  const keys = useRef(new Set<Dir>());
  const running = useRef(false);
  const facing = useRef(new Map<string, Dir>());
  const disarmed = useRef(new Set<string>());
  const sheets = useRef<{ mages: Map<CharacterId, SpriteSheet>; bosses: Map<number, BossSprites> }>({ mages: new Map(), bosses: new Map() });
  const uiBlocked = useRef(false);
  uiBlocked.current = Boolean(dialog || menuOpen || encounter || cert || solderOpen || drillOpen || notebookOpen);

  const snapshotState = useCallback(
    (): AdventureState => ({ x: player.current.x, y: player.current.y, dir: player.current.dir, cleared: [...initial.cleared] }),
    [initial.cleared]
  );

  // 一開始就在首領觸發區裡（例如從戰鬥逃回來）時，先不要再觸發
  useEffect(() => {
    const p = player.current;
    const tx = Math.floor(p.x / TILE);
    const ty = Math.floor((p.y - 2) / TILE);
    for (const o of objects) {
      const t = o.trigger;
      if (t && tx >= t.x0 && tx <= t.x1 && ty >= t.y0 && ty <= t.y1) disarmed.current.add(o.id);
    }
  }, [objects]);

  // ---- 載入像素圖（玩家 + 另外兩位法師 + 首領） ----
  useEffect(() => {
    let cancelled = false;
    const mageIds = new Set<CharacterId>([characterId]);
    objects.forEach((o) => {
      if (o.sprite.type === 'mage') mageIds.add(o.sprite.id);
    });
    const bossIds = new Set<number>();
    objects.forEach((o) => {
      if (o.sprite.type === 'boss') bossIds.add(o.sprite.bossIndex);
    });
    Promise.all([
      ...[...mageIds].map((id) =>
        getMageSheet(id)
          .then((s) => sheets.current.mages.set(id, s))
          .catch((err) => console.warn('[Overworld] 角色像素圖產生失敗', id, err))
      ),
      ...[...bossIds].map((i) =>
        getBossSprites(i)
          .then((s) => sheets.current.bosses.set(i, s))
          .catch((err) => console.warn('[Overworld] 首領像素圖產生失敗', i, err))
      ),
    ]).then(() => {
      if (!cancelled) setReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, [characterId, objects]);

  // ---- 互動 ----
  const runInteraction = useCallback((it: Interaction) => {
    switch (it.kind) {
      case 'talk':
        setDialog({ lines: it.lines, after: null });
        break;
      case 'save':
        setDialog({ lines: it.lines, after: { kind: 'save' } });
        break;
      case 'boss':
        setDialog({ lines: it.lines, after: { kind: 'boss', bossIndex: it.bossIndex } });
        break;
      case 'certificate':
        setDialog({ lines: it.lines, after: { kind: 'certificate' } });
        break;
      case 'solder':
        setDialog({ lines: it.lines, after: { kind: 'solder' } });
        break;
      case 'drill':
        setDialog({ lines: it.lines, after: { kind: 'drill' } });
        break;
      case 'clue':
        utSfx.play('heal', { volume: 0.7 });
        setDialog({ lines: it.lines, after: { kind: 'clue', clueId: it.clueId } });
        break;
    }
  }, []);

  const objectHit = (o: OwObject, px: number, py: number) => {
    const hw = (o.halfW ?? 6) + 3;
    return px >= o.x - hw && px <= o.x + hw && py >= o.y - 14 && py <= o.y + 5;
  };

  const tryInteract = useCallback(() => {
    const p = player.current;
    const [vx, vy] = DIR_VEC[p.dir];
    const px = p.x + vx * 13;
    const py = p.y - 3 + vy * 12;
    const target = objects.find((o) => objectHit(o, px, py));
    if (target) {
      if (target.sprite.type !== 'save') facing.current.set(target.id, OPPOSITE[p.dir]);
      if (target.trigger) disarmed.current.add(target.id);
      runInteraction(target.interact());
      return;
    }
    const ex = Math.floor(px / TILE);
    const ey = Math.floor(py / TILE);
    const it = examineTile(tileAt(ex, ey), progress, ex, ey);
    if (it) runInteraction(it);
  }, [objects, progress, runInteraction]);

  const startEncounter = useCallback(
    (bossIndex: number) => {
      setEncounter({ bossIndex, stage: 'alert' });
      utSfx.play('noise');
      const k = reduceMotion ? 0.4 : 1;
      window.setTimeout(() => {
        setEncounter({ bossIndex, stage: 'flash' });
        utSfx.play('noise');
        utSfx.play('noise', { delayMs: 160 });
      }, 520 * k);
      window.setTimeout(() => {
        utSfx.play('battlefall');
        onEncounter(bossIndex, snapshotState());
      }, 1250 * k);
    },
    [onEncounter, reduceMotion, snapshotState]
  );

  const finishDialog = useCallback(
    (choice?: 'yes' | 'no') => {
      const after = dialog?.after ?? null;
      if (!after) {
        setDialog(null);
        return;
      }
      if (after.kind === 'boss') {
        if (choice === 'yes') {
          setDialog(null);
          startEncounter(after.bossIndex);
        } else {
          setDialog({ lines: [{ text: '* 你決定先做好準備再來。' }], after: null });
        }
        return;
      }
      if (after.kind === 'save') {
        const s = snapshotState();
        onSave(s);
        utSfx.play('heal', { volume: 0.6 });
        const where = areaAt(Math.floor(s.x / TILE), Math.floor((s.y - 2) / TILE));
        setDialog({ lines: [{ text: `* 進度已存檔。（${where}）` }], after: null });
        return;
      }
      if (after.kind === 'certificate') {
        setDialog(null);
        void renderCertificate({ playerName }).then((c) => setCert(c.toDataURL()));
        return;
      }
      if (after.kind === 'solder') {
        setDialog(null);
        if (choice === 'yes') {
          keys.current.clear();
          setSolderOpen(true);
        }
        return;
      }
      if (after.kind === 'drill') {
        setDialog(null);
        if (choice === 'yes') {
          keys.current.clear();
          setDrillOpen(true);
        }
        return;
      }
      if (after.kind === 'clue') {
        const hadAlready = progression.clues.includes(after.clueId);
        const nextCount = hadAlready ? progression.clues.length : progression.clues.length + 1;
        onUpdateProgression((prev) => ({
          ...prev,
          clues: prev.clues.includes(after.clueId) ? prev.clues : [...prev.clues, after.clueId],
        }));
        if (!hadAlready && nextCount >= CAMPUS_CLUES.length) {
          utSfx.play('heal', { volume: 0.85 });
          setDialog({
            lines: [
              { text: '* ★ 四份校園真相線索已全部收集完成（4/4）！' },
              { text: '* 隱藏終極奧義【真・內湖神威・全獎復權】已覺醒，第三幕真結局路線也已解鎖！' },
            ],
            after: null,
          });
        } else {
          setDialog(null);
        }
      }
    },
    [dialog, startEncounter, snapshotState, onSave, playerName, progression.clues, onUpdateProgression]
  );

  // ---- 鍵盤 ----
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
      const d = KEY_DIR[e.key];
      if (d) {
        keys.current.add(d);
        e.preventDefault();
        return;
      }
      if (e.key === 'x' || e.key === 'X' || e.key === 'Shift') running.current = true;
      if (uiBlocked.current || e.repeat) return;
      if (isConfirm(e.key)) {
        e.preventDefault();
        tryInteract();
      } else if (e.key === 'Escape' || e.key === 'c' || e.key === 'C') {
        e.preventDefault();
        utSfx.play('squeak');
        setMenuOpen(true);
      }
    };
    const up = (e: KeyboardEvent) => {
      const d = KEY_DIR[e.key];
      if (d) keys.current.delete(d);
      if (e.key === 'x' || e.key === 'X' || e.key === 'Shift') running.current = false;
    };
    const blur = () => {
      keys.current.clear();
      running.current = false;
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
    };
  }, [tryInteract]);

  // ---- 主迴圈：移動、碰撞、觸發、繪製 ----
  useEffect(() => {
    if (!ready) return;
    const canvas = canvasRef.current;
    const host = hostRef.current;
    if (!canvas || !host) return;
    const g = canvas.getContext('2d')!;
    const ground = paintGround();
    const props = buildProps();
    const cat = getCatFrames();
    const star = getSaveFrames();
    let W = 320;
    let H = 180;

    const resize = () => {
      const w = Math.max(1, host.clientWidth);
      const h = Math.max(1, host.clientHeight);
      const scale = Math.max(2, Math.floor(Math.min(w / 300, h / 190)));
      W = Math.ceil(w / scale);
      H = Math.ceil(h / scale);
      canvas.width = W;
      canvas.height = H;
      canvas.style.width = `${W * scale}px`;
      canvas.style.height = `${H * scale}px`;
      g.imageSmoothingEnabled = false;
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(host);

    const solidAt = (px: number, py: number) => {
      const tx = Math.floor(px / TILE);
      const ty = Math.floor(py / TILE);
      return isSolidTile(tx, ty) || blocked.has(`${tx},${ty}`);
    };
    const collides = (x: number, y: number) => {
      const x0 = x - 5;
      const x1 = x + 5;
      const y0 = y - 4;
      const y1 = y;
      if (solidAt(x0, y0) || solidAt(x1, y0) || solidAt(x0, y1) || solidAt(x1, y1)) return true;
      for (const o of objects) {
        const hw = o.halfW ?? 6;
        if (x1 > o.x - hw && x0 < o.x + hw && y1 > o.y - 5 && y0 < o.y + 1) return true;
      }
      return false;
    };

    let lastArea = '';
    let raf = 0;
    let last = performance.now();
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const p = player.current;

      // 移動
      const k = keys.current;
      let dx = (k.has('right') ? 1 : 0) - (k.has('left') ? 1 : 0);
      let dy = (k.has('down') ? 1 : 0) - (k.has('up') ? 1 : 0);
      if (uiBlocked.current) {
        dx = 0;
        dy = 0;
      }
      p.moving = dx !== 0 || dy !== 0;
      if (p.moving) {
        if (dx && dy) {
          if (!((p.dir === 'left' && dx < 0) || (p.dir === 'right' && dx > 0) || (p.dir === 'up' && dy < 0) || (p.dir === 'down' && dy > 0))) {
            p.dir = dy < 0 ? 'up' : 'down';
          }
        } else {
          p.dir = dx < 0 ? 'left' : dx > 0 ? 'right' : dy < 0 ? 'up' : 'down';
        }
        const len = Math.hypot(dx, dy);
        const sp = (running.current ? RUN_SPEED : WALK_SPEED) * dt;
        const nx = p.x + (dx / len) * sp;
        const ny = p.y + (dy / len) * sp;
        if (!collides(nx, p.y)) p.x = nx;
        if (!collides(p.x, ny)) p.y = ny;
        p.animT += dt * (running.current ? 1.6 : 1);
      } else {
        p.animT = 0;
      }

      // 區域名稱 / 首領觸發區
      const tx = Math.floor(p.x / TILE);
      const ty = Math.floor((p.y - 2) / TILE);
      const areaName = areaAt(tx, ty);
      if (areaName !== lastArea) {
        lastArea = areaName;
        setArea({ name: areaName, key: now });
      }
      if (!uiBlocked.current) {
        for (const o of objects) {
          const t = o.trigger;
          if (!t) continue;
          const inside = tx >= t.x0 && tx <= t.x1 && ty >= t.y0 && ty <= t.y1;
          if (!inside) disarmed.current.delete(o.id);
          else if (!disarmed.current.has(o.id)) {
            disarmed.current.add(o.id);
            keys.current.clear();
            runInteraction(o.interact());
            break;
          }
        }
      }
      setDialogTopIfNeeded(p.y);

      // ---- 繪製 ----
      const mapPxW = MAP_W * TILE;
      const mapPxH = MAP_H * TILE;
      const camX = mapPxW <= W ? Math.round((mapPxW - W) / 2) : Math.round(Math.max(0, Math.min(mapPxW - W, p.x - W / 2)));
      const camY = mapPxH <= H ? Math.round((mapPxH - H) / 2) : Math.round(Math.max(0, Math.min(mapPxH - H, p.y - 16 - H / 2)));
      g.fillStyle = '#000';
      g.fillRect(0, 0, W, H);
      g.drawImage(ground, -camX, -camY);

      // 噴水池水光
      const sh = Math.floor(now / 260) % 4;
      g.fillStyle = '#a8dcff';
      for (let i = 0; i < 5; i++) {
        const fx = FOUNTAIN.tx * TILE + 6 + ((i * 11 + sh * 7) % 50);
        const fy = FOUNTAIN.ty * TILE + 5 + ((i * 5 + sh * 3) % 14);
        g.fillRect(fx - camX, fy - camY, 2, 1);
      }

      type Drawable = { sortY: number; draw: () => void };
      const list: Drawable[] = [];
      const inView = (x: number, y: number, w: number, h: number) => x + w >= camX && x <= camX + W && y + h >= camY && y <= camY + H;
      for (const pr of props) {
        if (!inView(pr.x, pr.y, pr.canvas.width, pr.canvas.height)) continue;
        list.push({ sortY: pr.sortY, draw: () => g.drawImage(pr.canvas, Math.round(pr.x - camX), Math.round(pr.y - camY)) });
      }
      const drawSheet = (s: SpriteSheet, dir: Dir, frame: number, x: number, y: number) => {
        const c = s.frames[dir][frame] ?? s.frames.down[0];
        g.drawImage(c, Math.round(x - s.anchorX - camX), Math.round(y - s.anchorY - camY));
      };
      for (const o of objects) {
        if (!inView(o.x - 24, o.y - 56, 48, 64)) continue;
        const dir = facing.current.get(o.id) ?? o.facing;
        list.push({
          sortY: o.y,
          draw: () => {
            const spr = o.sprite;
            if (spr.type === 'mage') {
              const s = sheets.current.mages.get(spr.id);
              if (s) drawSheet(s, dir, 0, o.x, o.y);
            } else if (spr.type === 'npc') {
              drawSheet(getNpcSheet(spr.preset), dir, 0, o.x, o.y);
            } else if (spr.type === 'cat') {
              const c = cat[Math.floor(now / 600) % 2];
              g.drawImage(c, Math.round(o.x - 8 - camX), Math.round(o.y - 13 - camY));
            } else if (spr.type === 'save') {
              const c = star[Math.floor(now / 400) % 2];
              g.drawImage(c, Math.round(o.x - 7 - camX), Math.round(o.y - 16 - camY + (Math.floor(now / 500) % 2)));
            } else if (spr.type === 'clue') {
              const bob = Math.floor(now / 380) % 2;
              const cx = Math.round(o.x - 5 - camX);
              const cy = Math.round(o.y - 13 - camY + bob);
              // 閃亮金色線索文件
              g.fillStyle = '#000';
              g.fillRect(cx - 1, cy - 1, 12, 13);
              g.fillStyle = '#ffd84a';
              g.fillRect(cx, cy, 10, 11);
              g.fillStyle = '#fff9d6';
              g.fillRect(cx + 1, cy + 1, 8, 9);
              g.fillStyle = '#d94826';
              g.fillRect(cx + 2, cy + 3, 6, 1);
              g.fillRect(cx + 2, cy + 6, 5, 1);
              g.fillRect(cx + 2, cy + 8, 4, 1);
              if (Math.floor(now / 260) % 2 === 0) {
                g.fillStyle = '#fff';
                g.fillRect(cx + 9, cy - 3, 2, 2);
                g.fillRect(cx - 2, cy + 1, 1, 1);
              }
            } else {
              const bs = sheets.current.bosses.get(spr.bossIndex);
              drawBossAura(g, spr.bossIndex, spr.pose, o.x - camX, o.y - camY, now, 'back');
              if (bs) {
                const kneel = spr.pose === 'kneel';
                const c = kneel ? bs.kneel : bs.stand;
                g.drawImage(c, Math.round(o.x - bs.anchorX - camX), Math.round(o.y - (kneel ? bs.anchorYKneel : bs.anchorYStand) - camY));
              }
              drawBossAura(g, spr.bossIndex, spr.pose, o.x - camX, o.y - camY, now, 'front');
            }
          },
        });
      }
      const mine = sheets.current.mages.get(characterId);
      list.push({
        sortY: p.y,
        draw: () => {
          if (!mine) return;
          const frame = p.moving ? [1, 0, 2, 0][Math.floor(p.animT * 8) % 4] : 0;
          drawSheet(mine, p.dir, frame, p.x, p.y);
        },
      });
      list.sort((a, b) => a.sortY - b.sortY);
      for (const d of list) d.draw();

      // 遭遇：頭上的「!」
      if (encounterRef.current === 'alert') {
        const bx = Math.round(p.x - camX) - 5;
        const by = Math.round(p.y - 50 - camY);
        g.fillStyle = '#000';
        g.fillRect(bx - 1, by - 1, 12, 16);
        g.fillStyle = '#fff';
        g.fillRect(bx, by, 10, 14);
        g.fillStyle = '#e01010';
        g.fillRect(bx + 4, by + 2, 2, 7);
        g.fillRect(bx + 4, by + 10, 2, 2);
      }
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
    // setDialogTopIfNeeded 只會更新布林值
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, objects, blocked, characterId, runInteraction]);

  const encounterRef = useRef<'alert' | 'flash' | null>(null);
  encounterRef.current = encounter?.stage ?? null;

  const topRef = useRef(false);
  const setDialogTopIfNeeded = (py: number) => {
    const host = hostRef.current;
    const canvas = canvasRef.current;
    if (!host || !canvas) return;
    // 玩家在畫面下半部時，對話框移到上方（Undertale 的做法）
    const mapPxH = MAP_H * TILE;
    const H = canvas.height;
    const camY = mapPxH <= H ? (mapPxH - H) / 2 : Math.max(0, Math.min(mapPxH - H, py - 16 - H / 2));
    const top = (py - camY) / H > 0.58;
    if (top !== topRef.current) {
      topRef.current = top;
      setDialogTop(top);
    }
  };

  // ---- 觸控方向鍵 ----
  const press = (d: Dir, on: boolean) => {
    if (on) keys.current.add(d);
    else keys.current.delete(d);
  };

  const charName = getCharacter(characterId).nameZh;
  const clearedCount = initial.cleared.filter(Boolean).length;
  const buffBadges = getActiveBuffBadges(progression);
  const dialogChoice: [string, string] | null =
    dialog?.after?.kind === 'boss'
      ? ['結印迎戰', '先不要']
      : dialog?.after?.kind === 'solder'
        ? ['開始焊接校準', '先看看就好']
        : dialog?.after?.kind === 'drill'
          ? ['開始 30 秒特訓', '待會再練']
          : null;

  const handleSolderComplete = useCallback(
    ({ tier }: { tier: SolderBuffTier }) => {
      if (tier === 'none') return;
      onUpdateProgression((prev) => {
        const rank: Record<SolderBuffTier, number> = { none: 0, calibrated: 1, overclocked: 2 };
        return rank[tier] > rank[prev.solderBuff] ? { ...prev, solderBuff: tier } : prev;
      });
    },
    [onUpdateProgression]
  );

  const handleDrillFinish = useCallback(
    ({ score, earnedBuff }: { score: number; earnedBuff: boolean }) => {
      onUpdateProgression((prev) => ({
        ...prev,
        drillBestScore: Math.max(prev.drillBestScore, score),
        drillBuff: prev.drillBuff || earnedBuff,
      }));
    },
    [onUpdateProgression]
  );

  return (
    <div ref={hostRef} className="ow" data-reduce-motion={reduceMotion ? 'true' : undefined}>
      <canvas ref={canvasRef} className="ow-canvas" aria-label="地圖" />

      {!ready && <p className="ow-loading">* 正在走進校園……</p>}

      {area && ready && (
        <div key={area.key} className="ow-area">
          * {area.name}
        </div>
      )}

      {/* 右上角：線索收集進度 + 實習工廠／特訓增益條 */}
      {ready && (
        <div className="ow-status-bar">
          <button
            type="button"
            className={`ow-status-chip is-clickable${progression.clues.length >= CAMPUS_CLUES.length ? ' is-gold' : ''}`}
            onClick={() => {
              keys.current.clear();
              setNotebookOpen(true);
            }}
            title="檢視校園真相調查筆記"
          >
            ★ 線索 {progression.clues.length}/{CAMPUS_CLUES.length}
          </button>
          {buffBadges.map((b) => (
            <span
              key={b.id}
              className="ow-status-chip"
              style={{ borderColor: b.accent, color: b.accent }}
              title={b.detail}
            >
              {b.label}
            </span>
          ))}
        </div>
      )}

      <p className="ow-hint">方向鍵 移動・Z 調查・按住 X 跑步・Esc 選單</p>

      {dialog && (
        <OwDialog
          key={dialog.lines.map((l) => l.text).join('|')}
          lines={dialog.lines}
          top={dialogTop}
          choice={dialogChoice}
          reduceMotion={reduceMotion}
          onDone={finishDialog}
        />
      )}

      {menuOpen && (
        <OwMenu
          title={charName}
          lines={[
            `* 進度 ${clearedCount}/${BOSSES.length} 幕`,
            `* 校園線索 ${progression.clues.length}/${CAMPUS_CLUES.length}`,
            `* 目前位置：${area?.name ?? ''}`,
          ]}
          options={['繼續', '校園調查筆記', '返回主畫面']}
          onPick={(i) => {
            setMenuOpen(false);
            if (i === 1) setNotebookOpen(true);
            else if (i === 2) onExit(snapshotState());
          }}
        />
      )}

      {solderOpen && (
        <SolderingMinigame
          currentTier={progression.solderBuff}
          onComplete={handleSolderComplete}
          onClose={() => setSolderOpen(false)}
        />
      )}

      {drillOpen && (
        <SealDrillModal
          bestScore={progression.drillBestScore}
          alreadyHasBuff={progression.drillBuff}
          onFinish={handleDrillFinish}
          onClose={() => setDrillOpen(false)}
        />
      )}

      {notebookOpen && <ClueNotebook progression={progression} onClose={() => setNotebookOpen(false)} />}

      {cert && (
        <div className="ow-cert" role="dialog" aria-label="勇氣獎獎狀">
          <img src={cert} alt="勇氣獎獎狀：敢於追問真相的人" className="ow-cert-img" />
          <div className="ow-cert-actions">
            <button type="button" className="hud-btn" onClick={() => void downloadCertificate(playerName)}>
              保存獎狀 PNG
            </button>
            <button type="button" className="hud-btn" onClick={() => setCert(null)} data-default-focus="">
              關閉 <kbd>Z</kbd>
            </button>
          </div>
          <CloseOnConfirm onClose={() => setCert(null)} />
        </div>
      )}

      {encounter?.stage === 'flash' && (
        <div className="ow-encounter" aria-hidden="true">
          <HeartIcon size={24} className="ow-encounter-heart" />
        </div>
      )}

      <div className="ow-touch" aria-hidden="true">
        <div className="ow-dpad">
          {(['up', 'left', 'right', 'down'] as Dir[]).map((d) => (
            <button
              key={d}
              type="button"
              className={`ow-dpad-btn ${d}`}
              onPointerDown={(e) => {
                e.preventDefault();
                press(d, true);
              }}
              onPointerUp={() => press(d, false)}
              onPointerLeave={() => press(d, false)}
              onPointerCancel={() => press(d, false)}
            >
              {d === 'up' ? '▲' : d === 'down' ? '▼' : d === 'left' ? '◀' : '▶'}
            </button>
          ))}
        </div>
        <div className="ow-ab">
          <button
            type="button"
            className="ow-ab-btn"
            onPointerDown={(e) => {
              e.preventDefault();
              window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z' }));
            }}
          >
            Z
          </button>
          <button
            type="button"
            className="ow-ab-btn"
            onPointerDown={(e) => {
              e.preventDefault();
              running.current = true;
            }}
            onPointerUp={() => (running.current = false)}
            onPointerLeave={() => (running.current = false)}
          >
            X
          </button>
        </div>
      </div>
    </div>
  );
}

/** 首領身邊的氣場：怒炎 / 雷光 / 漫天碎紙；平息後只剩金色光點 */
function drawBossAura(g: CanvasRenderingContext2D, bossIndex: number, pose: 'stand' | 'kneel', x: number, y: number, now: number, layer: 'back' | 'front') {
  const t = now / 1000;
  if (pose === 'kneel') {
    if (layer !== 'front') return;
    g.fillStyle = '#ffd84a';
    for (let i = 0; i < 3; i++) {
      const life = (t * 0.5 + i / 3) % 1;
      g.fillRect(Math.round(x - 10 + i * 9), Math.round(y - 8 - life * 30), 1, 1);
    }
    return;
  }
  if (bossIndex === 0) {
    const cols = ['#ff6a1f', '#ffb347', '#ffe11a'];
    for (let i = 0; i < 9; i++) {
      const fx = x - 14 + i * 3.4;
      const h = 4 + Math.round((Math.sin(t * 9 + i * 1.7) + 1) * 3) + (i % 3 === 1 ? 3 : 0);
      if ((layer === 'back') !== (i % 2 === 0)) continue;
      for (let k = 0; k < h; k++) {
        g.fillStyle = cols[Math.min(2, Math.floor((k / h) * 3))];
        g.fillRect(Math.round(fx), Math.round(y - k), 2, 1);
      }
    }
  } else if (bossIndex === 1) {
    if (layer !== 'front') return;
    if (Math.floor(t * 5) % 3 === 0) {
      g.fillStyle = '#ffe11a';
      let px = x + (Math.floor(t * 5) % 2 ? -14 : 12);
      let py = y - 44;
      for (let k = 0; k < 6; k++) {
        const nx = px + (k % 2 ? 3 : -3);
        g.fillRect(Math.round(Math.min(px, nx)), Math.round(py), Math.abs(nx - px) + 1, 1);
        g.fillRect(Math.round(nx), Math.round(py), 1, 5);
        px = nx;
        py += 5;
      }
    }
  } else {
    for (let i = 0; i < 8; i++) {
      const a = t * 1.4 + i * 0.785;
      const front = Math.sin(a) > 0;
      if ((layer === 'front') !== front) continue;
      g.fillStyle = i % 3 === 0 ? '#f5c86b' : '#f4f0e0';
      g.fillRect(Math.round(x + Math.cos(a) * 16), Math.round(y - 20 + Math.sin(a) * 5 - (i % 4) * 4), 2, 1);
    }
  }
}

function CloseOnConfirm({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isConfirm(e.key) || e.key === 'Escape' || isCancel(e.key)) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);
  return null;
}

/** 地圖對話框：逐字打字＋嗓音；最後一句之後可以有二選一（紅心游標） */
function OwDialog({
  lines,
  top,
  choice,
  reduceMotion,
  onDone,
}: {
  lines: DialogLine[];
  top: boolean;
  choice: [string, string] | null;
  reduceMotion: boolean;
  onDone: (choice?: 'yes' | 'no') => void;
}) {
  const [idx, setIdx] = useState(0);
  const [shown, setShown] = useState(0);
  const [sel, setSel] = useState(0);
  const line = lines[Math.min(idx, lines.length - 1)];
  const typed = shown >= line.text.length;
  const atChoice = choice !== null && idx === lines.length - 1 && typed;

  useEffect(() => {
    setShown(0);
    let i = 0;
    const voice = line.voice ?? 'txt';
    const id = window.setInterval(
      () => {
        i += 1;
        setShown((prev) => {
          if (prev >= line.text.length) {
            window.clearInterval(id);
            return prev;
          }
          return Math.max(prev, i);
        });
        const ch = line.text[i - 1];
        if (ch && !SILENT.test(ch)) utSfx.blip(voice);
        if (i >= line.text.length) window.clearInterval(id);
      },
      reduceMotion ? 12 : 38
    );
    return () => window.clearInterval(id);
  }, [line, reduceMotion]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (atChoice && (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'a' || e.key === 'd')) {
        e.preventDefault();
        setSel((s) => 1 - s);
        utSfx.play('squeak');
        return;
      }
      if (isCancel(e.key) && !typed) {
        setShown(line.text.length);
        return;
      }
      if (!isConfirm(e.key) || e.repeat) return;
      e.preventDefault();
      e.stopPropagation();
      if (!typed) {
        setShown(line.text.length);
        return;
      }
      if (atChoice) {
        utSfx.play('select');
        onDone(sel === 0 ? 'yes' : 'no');
        return;
      }
      if (idx < lines.length - 1) setIdx(idx + 1);
      else onDone();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [typed, atChoice, sel, idx, lines.length, line, onDone]);

  return (
    <div
      className={`ut-box ow-dialog ${top ? 'top' : ''}`}
      role="dialog"
      aria-live="polite"
      onClick={() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z' }))}
    >
      <p className={`ow-dialog-line ${line.voice === 'txtBoss' ? 'boss' : ''}`}>{line.text.slice(0, shown)}</p>
      {atChoice && choice && (
        <div className="ow-choice" role="group">
          {choice.map((c, i) => (
            <button
              key={c}
              type="button"
              className={`ow-choice-item ${sel === i ? 'on' : ''}`}
              onClick={(e) => {
                e.stopPropagation();
                utSfx.play('select');
                onDone(i === 0 ? 'yes' : 'no');
              }}
              onPointerEnter={() => setSel(i)}
            >
              <span className="ow-choice-heart">{sel === i && <HeartIcon size={14} />}</span>
              {c}
            </button>
          ))}
        </div>
      )}
      {typed && !atChoice && <i className="ow-dialog-next">▼</i>}
    </div>
  );
}

/** 地圖選單（Esc）：上下選擇，Z 確定，X / Esc 關閉 */
function OwMenu({ title, lines, options, onPick }: { title: string; lines: string[]; options: string[]; onPick: (i: number) => void }) {
  const [sel, setSel] = useState(0);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'ArrowDown' || e.key === 's') {
        e.preventDefault();
        setSel((s) => (s + (e.key === 'ArrowUp' || e.key === 'w' ? options.length - 1 : 1)) % options.length);
        utSfx.play('squeak');
      } else if (isConfirm(e.key) && !e.repeat) {
        e.preventDefault();
        e.stopPropagation();
        utSfx.play('select');
        onPick(sel);
      } else if (e.key === 'Escape' || e.key === 'x' || e.key === 'X' || e.key === 'c' || e.key === 'C') {
        e.preventDefault();
        e.stopPropagation();
        onPick(0);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [sel, options.length, onPick]);
  return (
    <div className="ut-box ow-menu" role="dialog" aria-label="選單">
      <p className="ow-menu-title">{title}</p>
      {lines.map((l) => (
        <p key={l} className="ow-menu-line">
          {l}
        </p>
      ))}
      <div className="ow-menu-options">
        {options.map((o, i) => (
          <button
            key={o}
            type="button"
            className={`ow-choice-item ${sel === i ? 'on' : ''}`}
            onClick={() => onPick(i)}
            onPointerEnter={() => setSel(i)}
          >
            <span className="ow-choice-heart">{sel === i && <HeartIcon size={14} />}</span>
            {o}
          </button>
        ))}
      </div>
    </div>
  );
}
