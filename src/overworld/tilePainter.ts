import { bayer, ctx2d, disc, dither, line, makeCanvas, pixelText, rect, type Ctx } from '../ui/pixelCanvas';
import { AMPHITHEATER, MAP_H, MAP_LABELS, MAP_ROWS, MAP_W, TILE, tileAt, zoneAt, type MapLabel } from './mapData';

/**
 * 地圖美術（程式繪製的 16×16 像素磚）：
 * - 地面層：一次畫好整張地圖（草地、石磚、木地板、地毯、牆面、馬路、噴水池……）
 * - 物件層：樹、販賣機、櫃子、座椅、圍牆等「有高度」的東西，跟角色一起依 y 排序繪製，才能被擋住
 */

export interface Prop {
  canvas: HTMLCanvasElement;
  x: number;
  y: number;
  /** 依這個 y 跟角色排序（物件的底邊） */
  sortY: number;
}

const hash = (x: number, y: number, k = 0) => {
  let h = (x * 73856093) ^ (y * 19349663) ^ (k * 83492791);
  h = (h ^ (h >>> 13)) * 1274126177;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
};

const C = {
  grass: '#3e7f3a',
  grassLight: '#55993f',
  grassDark: '#2f6a2f',
  pave: '#a69d8c',
  paveLight: '#bdb4a3',
  paveJoint: '#857d6f',
  walk: '#b5ac9a',
  wood: '#9a6538',
  woodLight: '#b07a46',
  woodSeam: '#6e4526',
  carpet: '#a8262c',
  carpetDark: '#7c1a20',
  gold: '#d4a62a',
  stage: '#c08a50',
  stageSeam: '#93643a',
  office: '#a7afb8',
  officeJoint: '#8b939c',
  classFloor: '#b88a58',
  road: '#4b4b55',
  roadLight: '#575762',
  lane: '#e8e0a0',
  wallTop: '#2b2333',
  wallRim: '#463c55',
  plaster: '#e6d6b4',
  plasterShade: '#cdbb96',
  trim: '#8a6a48',
  glass: '#6a9ccc',
  glassLight: '#a8d0f0',
  frame: '#f4ead6',
  curtain: '#7c1a20',
  curtainFold: '#5c1016',
  curtainLight: '#9c2a30',
  water: '#3f8fd0',
  waterLight: '#6fb8ee',
  stone: '#cfc8b8',
  stoneDark: '#a39c8c',
  soil: '#5a3a22',
  hedge: '#2f5f2c',
  hedgeLight: '#4a7f3a',
  shadow: '#1a1420',
};

const isWallish = (ch: string) => ch === '#' || ch === 'W' || ch === ' ';

/** 物件格底下的地面：看四周最多的是哪種地面（中庭的樹在石磚上、草地上的樹在草上） */
const GROUND_CHARS = new Set([',', '.', '=', '-', 'c', 's', 'P', 'J', 'Q']);

function neighbourGround(tx: number, ty: number, fallback: string): string {
  const count = new Map<string, number>();
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue;
      const ch = tileAt(tx + dx, ty + dy);
      if (GROUND_CHARS.has(ch)) count.set(ch, (count.get(ch) ?? 0) + 1);
    }
  }
  let best = fallback;
  let n = 0;
  for (const [ch, k] of count) {
    if (k > n) {
      best = ch;
      n = k;
    }
  }
  return best;
}

const isStreet = (tx: number, ty: number) => zoneAt(tx, ty)?.id === 'street';

/** 這格底下應該鋪什麼地面（物件格也要有地面） */
function groundOf(ch: string, tx: number, ty: number): string {
  switch (ch) {
    case 'T':
    case 'b':
    case 'B':
    case 'V':
    case 'f':
    case 'D':
    case 'G':
      return neighbourGround(tx, ty, ',');
    case 'h':
      return '=';
    case 't':
    case 'L':
    case 'e':
    case 'S':
    case 'u':
      return neighbourGround(tx, ty, '-');
    case 'Y':
      return 'J';
    case 'K':
      return 'P';
    case 'M':
    case 'g':
    case 'n':
    case 'k':
    case 'F':
      return isStreet(tx, ty) ? 'walk' : '.';
    case 'w':
      return '.';
    case 'd': {
      const z = zoneAt(tx, ty)?.id;
      return z === 'hall' ? 'door-hall' : z === 'contestant' || z === 'workshop' ? 'door-workshop' : 'door-side';
    }
    case '.':
      return isStreet(tx, ty) ? 'walk' : '.';
    default:
      return ch;
  }
}

function paintGroundTile(g: Ctx, kind: string, tx: number, ty: number) {
  const x = tx * TILE;
  const y = ty * TILE;
  const T = TILE;
  switch (kind) {
    case ',': {
      rect(g, x, y, T, T, C.grass);
      dither(g, x, y, T, T, C.grassDark, 0.14);
      for (let i = 0; i < 4; i++) {
        const bx = x + Math.floor(hash(tx, ty, i) * 15);
        const by = y + Math.floor(hash(tx, ty, i + 9) * 14);
        rect(g, bx, by, 1, 2, C.grassLight);
      }
      if (hash(tx, ty, 77) < 0.12) {
        const fx = x + 3 + Math.floor(hash(tx, ty, 78) * 10);
        const fy = y + 3 + Math.floor(hash(tx, ty, 79) * 10);
        rect(g, fx, fy, 2, 2, hash(tx, ty, 80) < 0.5 ? '#f4f0e0' : '#ffd84a');
      }
      break;
    }
    case '.':
    case 'walk': {
      const base = kind === 'walk' ? C.walk : C.pave;
      rect(g, x, y, T, T, base);
      dither(g, x, y, T, T, C.paveLight, 0.08);
      rect(g, x, y, T, 1, C.paveJoint);
      rect(g, x, y + 8, T, 1, C.paveJoint);
      const off = ty % 2 ? 8 : 0;
      rect(g, x + off, y, 1, 8, C.paveJoint);
      rect(g, x + ((off + 8) % 16), y + 8, 1, 8, C.paveJoint);
      break;
    }
    case '=': {
      rect(g, x, y, T, T, C.wood);
      for (let r = 0; r < 4; r++) {
        rect(g, x, y + r * 4, T, 1, C.woodSeam);
        rect(g, x, y + r * 4 + 1, T, 1, C.woodLight);
        const j = Math.floor(hash(tx, ty, r) * 16);
        rect(g, x + j, y + r * 4, 1, 4, C.woodSeam);
      }
      break;
    }
    case 'c': {
      rect(g, x, y, T, T, C.carpet);
      dither(g, x, y, T, T, C.carpetDark, 0.12);
      if (tileAt(tx - 1, ty) !== 'c') rect(g, x, y, 2, T, C.gold);
      if (tileAt(tx + 1, ty) !== 'c') rect(g, x + T - 2, y, 2, T, C.gold);
      break;
    }
    case 's': {
      rect(g, x, y, T, T, C.stage);
      for (let r = 0; r < 4; r++) rect(g, x, y + r * 4, T, 1, C.stageSeam);
      if (tileAt(tx, ty + 1) !== 's') {
        rect(g, x, y + T - 5, T, 5, C.woodSeam);
        rect(g, x, y + T - 5, T, 1, C.gold);
      }
      break;
    }
    case '-': {
      const z = zoneAt(tx, ty)?.id;
      if (z === 'contestant' || z === 'workshop') {
        const esd = z === 'contestant';
        rect(g, x, y, T, T, esd ? '#8ca0a6' : '#96a0aa');
        const joint = esd ? '#73878e' : '#7b858f';
        rect(g, x, y, T, 1, joint);
        rect(g, x, y, 1, T, joint);
        rect(g, x, y + 8, T, 1, joint);
        rect(g, x + 8, y, 1, T, joint);
      } else if (z === 'class') {
        rect(g, x, y, T, T, C.classFloor);
        for (let r = 0; r < 4; r++) rect(g, x, y + r * 4, T, 1, '#9a6e42');
      } else {
        rect(g, x, y, T, T, C.office);
        rect(g, x, y, T, 1, C.officeJoint);
        rect(g, x, y, 1, T, C.officeJoint);
        rect(g, x, y + 8, T, 1, C.officeJoint);
        rect(g, x + 8, y, 1, T, C.officeJoint);
      }
      break;
    }
    case 'r': {
      rect(g, x, y, T, T, C.road);
      dither(g, x, y, T, T, C.roadLight, 0.18);
      if (ty === 50 && (tx < 22 || tx > 28) && tx % 2 === 0) rect(g, x + 2, y + 7, 12, 2, C.lane);
      // 校門前的斑馬線
      if (tx >= 22 && tx <= 28) {
        for (let k = 0; k < 4; k++) rect(g, x + 1 + k * 4, y, 2, T, '#e6e6ea');
      }
      break;
    }
    case 'door-hall': {
      rect(g, x, y, T, T, C.wood);
      for (let r = 0; r < 4; r++) rect(g, x, y + r * 4, T, 1, C.woodSeam);
      if (tileAt(tx, ty - 1) === 'd') {
        // 敞開的禮堂大門
        rect(g, x, y, T, 10, '#1a1420');
        rect(g, tileAt(tx - 1, ty) !== 'd' ? x : x + 12, y, 4, 12, C.woodSeam);
      }
      break;
    }
    case 'door-side': {
      rect(g, x, y, T, T, C.pave);
      rect(g, x, y, T, 1, C.wallTop);
      rect(g, x, y + T - 1, T, 1, C.wallTop);
      for (let r = 0; r < 4; r++) rect(g, x + 2, y + 2 + r * 3, 12, 1, C.paveJoint);
      break;
    }
    case 'door-workshop': {
      rect(g, x, y, T, T, '#96a0aa');
      rect(g, x, y, T, 1, '#58626e');
      rect(g, x, y + T - 1, T, 1, '#58626e');
      rect(g, x + 2, y + 7, 12, 2, '#d4a62a');
      break;
    }
    case 'R': {
      // 平屋頂：水泥地面 + 女兒牆 + 冷氣室外機
      rect(g, x, y, T, T, '#8f8c97');
      dither(g, x, y, T, T, '#7f7c88', 0.14);
      if (tileAt(tx, ty - 1) !== 'R') rect(g, x, y, T, 3, '#b8b5c0');
      if (tileAt(tx - 1, ty) !== 'R') rect(g, x, y, 3, T, '#a8a5b0');
      if (tileAt(tx + 1, ty) !== 'R') rect(g, x + T - 3, y, 3, T, '#6e6b78');
      if (tileAt(tx, ty + 1) !== 'R') rect(g, x, y + T - 3, T, 3, '#5e5b68');
      const v = hash(tx, ty, 41);
      if (v < 0.035) {
        rect(g, x + 3, y + 4, 10, 8, '#5e5b68');
        rect(g, x + 3, y + 3, 10, 8, '#d8d6de');
        disc(g, x + 8, y + 7, 3, '#7f7c88');
        rect(g, x + 7, y + 6, 2, 2, '#4a4754');
      } else if (v < 0.06) {
        rect(g, x + 5, y + 5, 6, 6, '#6e6b78');
        rect(g, x + 6, y + 6, 4, 4, '#3a3744');
      }
      break;
    }
    case 'Q': {
      // PU 跑道
      rect(g, x, y, T, T, '#b4553c');
      dither(g, x, y, T, T, '#9a4430', 0.16);
      const n = (dx: number, dy: number) => tileAt(tx + dx, ty + dy) === 'Q';
      if (!n(0, -1)) rect(g, x, y, T, 1, '#f4ead6');
      if (!n(0, 1)) rect(g, x, y + T - 1, T, 1, '#f4ead6');
      if (!n(-1, 0)) rect(g, x, y, 1, T, '#f4ead6');
      if (!n(1, 0)) rect(g, x + T - 1, y, 1, T, '#f4ead6');
      break;
    }
    case 'J': {
      // 籃球場：藍綠色地面 + 白線
      rect(g, x, y, T, T, '#3d7a86');
      dither(g, x, y, T, T, '#356a75', 0.1);
      const isCourt = (dx: number, dy: number) => {
        const c2 = tileAt(tx + dx, ty + dy);
        return c2 === 'J' || c2 === 'Y';
      };
      if (!isCourt(0, -1)) rect(g, x, y, T, 1, '#f4f4f0');
      if (!isCourt(0, 1)) rect(g, x, y + T - 1, T, 1, '#f4f4f0');
      if (!isCourt(-1, 0)) rect(g, x, y, 1, T, '#f4f4f0');
      if (!isCourt(1, 0)) rect(g, x + T - 1, y, 1, T, '#f4f4f0');
      // 兩個半場的分界、中線
      if (tx === 58) rect(g, x, y, 1, T, '#f4f4f0');
      if (ty === 41) rect(g, x, y + T - 1, T, 1, '#f4f4f0');
      break;
    }
    case 'P': {
      // 停車場柏油 + 停車格白線（上下兩排停車格，中間是車道）
      rect(g, x, y, T, T, C.road);
      dither(g, x, y, T, T, C.roadLight, 0.14);
      const lane = ty === 40 || ty === 41 || ty === 42 || ty === 43;
      if (!lane && tx % 2 === 0) rect(g, x, y, 1, T, '#e6e6ea');
      if (ty === 39 || ty === 44) rect(g, x, ty === 39 ? y + T - 1 : y, T, 1, '#e6e6ea');
      if (ty === 41 && tx % 3 === 0) rect(g, x + 2, y + T - 1, 9, 2, C.lane);
      break;
    }
    case 'Z': {
      // 樓梯
      rect(g, x, y, T, T, '#b9b2a2');
      for (let r = 0; r < 4; r++) {
        rect(g, x, y + r * 4, T, 1, '#8a8274');
        rect(g, x, y + r * 4 + 1, T, 1, '#d6cfbf');
      }
      if (tileAt(tx - 1, ty) !== 'Z') rect(g, x, y, 2, T, '#6e6658');
      if (tileAt(tx + 1, ty) !== 'Z') rect(g, x + T - 2, y, 2, T, '#6e6658');
      break;
    }
    case 'o': {
      // 露天舞台講台（橄欖綠石塊）
      rect(g, x, y, T, T, '#7f7d34');
      dither(g, x, y, T, T, '#6a6828', 0.2);
      if (tileAt(tx, ty - 1) !== 'o') rect(g, x, y, T, 2, '#a8a650');
      if (tileAt(tx, ty + 1) !== 'o') rect(g, x, y + T - 3, T, 3, '#4f4d1c');
      if (tileAt(tx - 1, ty) !== 'o') rect(g, x, y, 1, T, '#4f4d1c');
      if (tileAt(tx + 1, ty) !== 'o') rect(g, x + T - 1, y, 1, T, '#4f4d1c');
      break;
    }
    case 'H': {
      rect(g, x, y, T, T, C.hedge);
      for (let i = 0; i < 3; i++) disc(g, x + 3 + i * 5, y + 4, 3, C.hedgeLight);
      dither(g, x, y + 8, T, 8, '#1f3f1c', 0.4);
      break;
    }
    case '#': {
      rect(g, x, y, T, T, C.wallTop);
      if (!isWallish(tileAt(tx, ty + 1)) && tileAt(tx, ty + 1) !== 'd') rect(g, x, y + T - 2, T, 2, C.wallRim);
      if (!isWallish(tileAt(tx - 1, ty))) rect(g, x, y, 2, T, C.wallRim);
      if (!isWallish(tileAt(tx + 1, ty))) rect(g, x + T - 2, y, 2, T, C.wallRim);
      break;
    }
    case 'W':
      paintWallFace(g, tx, ty);
      break;
    case 'f': {
      rect(g, x, y, T, T, C.grass);
      rect(g, x + 1, y + 2, T - 2, T - 3, '#7a5a3a');
      rect(g, x + 2, y + 3, T - 4, T - 5, C.soil);
      const cols = ['#e8505a', '#ffd84a', '#f4f0e0', '#f48ac0'];
      for (let i = 0; i < 5; i++) {
        const fx = x + 3 + Math.floor(hash(tx, ty, i) * 9);
        const fy = y + 4 + Math.floor(hash(tx, ty, i + 5) * 7);
        rect(g, fx, fy, 2, 2, cols[Math.floor(hash(tx, ty, i + 11) * cols.length)]);
        rect(g, fx, fy + 2, 1, 1, '#3e7f3a');
      }
      break;
    }
    case ' ':
    default:
      rect(g, x, y, T, T, '#000000');
  }
}

const INTERIOR_BELOW = new Set(['-', '=', 's', 'c', 'e', 't', 'S', 'L', 'u', 'h', 'd']);

function paintWallFace(g: Ctx, tx: number, ty: number) {
  const x = tx * TILE;
  const y = ty * TILE;
  const T = TILE;
  const zone = zoneAt(tx, ty);
  const below = tileAt(tx, ty + 1);
  const rel = zone ? tx - zone.x0 : 0;
  const interior = INTERIOR_BELOW.has(below) && zoneAt(tx, ty + 1)?.id === zone?.id;
  if (below === 's' || (interior && zone?.id === 'hall')) {
    // 禮堂舞台背幕：紅色布幕 + 金色垂飾
    rect(g, x, y, T, T, C.curtain);
    for (let i = 0; i < 4; i++) {
      rect(g, x + i * 4 + 1, y, 1, T, C.curtainFold);
      rect(g, x + i * 4 + 2, y, 1, T, C.curtainLight);
    }
    rect(g, x, y, T, 3, C.gold);
    rect(g, x + 2, y + 3, 2, 2, C.gold);
    rect(g, x + 10, y + 3, 2, 2, C.gold);
    return;
  }
  if (interior && zone?.id === 'review') {
    // 評審會場（第一會議室）：海報 + 名牌
    rect(g, x, y, T, T, '#cfc6b8');
    rect(g, x, y + T - 3, T, 3, '#7a6a58');
    if (rel === 2 || rel === 6) {
      rect(g, x + 3, y + 3, 10, 8, '#6e4526');
      rect(g, x + 4, y + 4, 8, 6, '#f4ead6');
      rect(g, x + 6, y + 6, 4, 1, '#b3261e');
    }
    if (rel === 4) rect(g, x, y + 4, T, 7, '#2b3a67');
    return;
  }
  if (interior && zone?.id === 'class') {
    rect(g, x, y, T, T, '#e2d8c0');
    rect(g, x, y + T - 3, T, 3, '#8a6a48');
    if (rel >= 3 && rel <= 9) {
      // 黑板
      rect(g, x, y + 2, T, 10, '#2f4f3f');
      rect(g, x, y + 12, T, 1, '#8a6a48');
      if (hash(tx, ty, 3) < 0.7) line(g, x + 2, y + 5 + Math.floor(hash(tx, ty, 4) * 3), x + 12, y + 6, '#e8efe8');
      if (rel === 6) rect(g, x + 4, y + 8, 6, 1, '#e8efe8');
    }
    return;
  }
  if (interior && zone?.id === 'contestant') {
    rect(g, x, y, T, T, '#d4dde4');
    rect(g, x, y + T - 3, T, 3, '#526273');
    if (rel >= 6 && rel <= 10) {
      // 選手室白板 / 電路圖與題目進度表
      rect(g, x, y + 2, T, 10, '#f4f6f8');
      rect(g, x, y + 12, T, 1, '#526273');
      if (rel === 7) {
        rect(g, x + 2, y + 4, 11, 1, '#2b5f8f');
        rect(g, x + 3, y + 7, 8, 1, '#2e8b57');
      } else if (rel === 9) {
        rect(g, x + 2, y + 5, 10, 1, '#c8312a');
        rect(g, x + 4, y + 8, 9, 1, '#2b5f8f');
      }
    } else if (rel === 4 || rel === 12) {
      // 安全規範海報
      rect(g, x + 3, y + 3, 10, 8, '#2b3a67');
      rect(g, x + 4, y + 4, 8, 6, '#ffe11a');
      rect(g, x + 6, y + 6, 4, 2, '#c8312a');
    }
    return;
  }
  if (interior && zone?.id === 'workshop') {
    rect(g, x, y, T, T, '#cfd8e0');
    rect(g, x, y + T - 3, T, 3, '#526273');
    // 選手室觀察窗
    if ((rel >= 2 && rel <= 4) || (rel >= 13 && rel <= 14)) {
      rect(g, x, y + 2, T, 10, '#3a4654');
      rect(g, x + 1, y + 3, T - 2, 8, C.glass);
      rect(g, x + 2, y + 4, 4, 2, C.glassLight);
    }
    return;
  }
  if (interior && zone?.id === 'admin') {
    // 行政大樓辦公室：淺灰牆 + 相框
    rect(g, x, y, T, T, '#d8dce2');
    rect(g, x, y + T - 3, T, 3, '#6e7682');
    if (tx === 34) {
      rect(g, x + 3, y + 2, 10, 9, '#8a6a48');
      rect(g, x + 4, y + 3, 8, 7, '#a8c8e8');
      rect(g, x + 6, y + 5, 4, 3, '#3e7f3a');
    }
    return;
  }
  // 外牆：米色灰泥、窗戶、腳線
  rect(g, x, y, T, T, C.plaster);
  dither(g, x, y, T, T, C.plasterShade, 0.1);
  rect(g, x, y + T - 3, T, 3, C.trim);
  if ((tx + ty) % 2 === 0) {
    rect(g, x + 3, y + 2, 10, 9, C.frame);
    rect(g, x + 4, y + 3, 8, 7, C.glass);
    rect(g, x + 4, y + 3, 3, 2, C.glassLight);
    rect(g, x + 7, y + 3, 1, 7, C.frame);
  }
}

/** 噴水池（4×2 格）：石砌外圈、池水、中央小雕像 */
function paintFountain(g: Ctx, tx0: number, ty0: number) {
  const x = tx0 * TILE;
  const y = ty0 * TILE;
  const w = 4 * TILE;
  const h = 2 * TILE;
  rect(g, x + 1, y + 1, w - 2, h - 2, C.stoneDark);
  rect(g, x + 1, y, w - 2, h - 3, C.stone);
  rect(g, x + 4, y + 3, w - 8, h - 9, C.water);
  dither(g, x + 4, y + 3, w - 8, h - 9, C.waterLight, 0.18);
  const cx = x + w / 2;
  rect(g, cx - 3, y + 6, 6, 12, C.stone);
  rect(g, cx - 5, y + 16, 10, 3, C.stoneDark);
  rect(g, cx - 1, y + 2, 2, 5, C.waterLight);
}

/** 中庭露天舞台：西側講台、往東展開的半圓形看台（一圈一圈的台階） */
function paintAmphitheater(g: Ctx) {
  const { cx, cy, r } = AMPHITHEATER;
  const tiers = ['#d98a4a', '#e8b878', '#7fb3d8', '#cfc8b8', '#e8b878', '#d98a4a'];
  for (let py = cy - r; py <= cy + r; py++) {
    for (let px = cx; px <= cx + r; px++) {
      const ch = tileAt(Math.floor(px / TILE), Math.floor(py / TILE));
      if (ch !== '.') continue;
      const d = Math.hypot(px - cx + 0.5, py - cy + 0.5);
      if (d < 18 || d > r) continue;
      const band = Math.floor((d - 18) / 13);
      const inBand = (d - 18) % 13;
      g.fillStyle = inBand < 1.2 ? '#6e5a3e' : tiers[band % tiers.length];
      g.fillRect(px, py, 1, 1);
    }
  }
}

function paintLabel(g: Ctx, l: MapLabel) {
  switch (l.kind) {
    case 'roof':
      pixelText(g, l.text, l.x + 2, l.y + 2, '#5e5b68', 24, 'center');
      pixelText(g, l.text, l.x, l.y, '#f4ead6', 24, 'center');
      break;
    case 'roofV':
      [...l.text].forEach((ch, i) => {
        pixelText(g, ch, l.x + 2, l.y + i * 36 + 2, '#5e5b68', 24, 'center');
        pixelText(g, ch, l.x, l.y + i * 36, '#f4ead6', 24, 'center');
      });
      break;
    case 'groundV':
      // 操場中央的白色大字（像用石灰畫在草地上）
      [...l.text].forEach((ch, i) => {
        pixelText(g, ch, l.x + 1, l.y + i * 64 + 1, '#2f6a2f', 24, 'center');
        pixelText(g, ch, l.x, l.y + i * 64, '#e8f0d8', 24, 'center');
      });
      break;
    case 'ground':
      pixelText(g, l.text, l.x, l.y, '#c8c8d0', 12, 'center');
      break;
    case 'banner':
      rect(g, l.x - 30, l.y, 60, 13, '#f4ead6');
      rect(g, l.x - 30, l.y, 60, 1, C.gold);
      rect(g, l.x - 30, l.y + 12, 60, 1, C.gold);
      pixelText(g, l.text, l.x, l.y, '#7c1a20', 12, 'center');
      break;
    case 'plate':
    case 'plateBlue': {
      const blue = l.kind === 'plateBlue';
      const w = l.text.length * 12 + 8;
      rect(g, l.x - w / 2, l.y, w, 13, blue ? '#2b4a6f' : '#1f2b3d');
      rect(g, l.x - w / 2, l.y, w, 1, blue ? '#9fd8ff' : C.gold);
      rect(g, l.x - w / 2, l.y + 12, w, 1, blue ? '#9fd8ff' : C.gold);
      pixelText(g, l.text, l.x, l.y, blue ? '#ffffff' : '#ffe8a0', 12, 'center');
      break;
    }
  }
}

export function paintGround(): HTMLCanvasElement {
  const c = makeCanvas(MAP_W * TILE, MAP_H * TILE);
  const g = ctx2d(c);
  for (let ty = 0; ty < MAP_H; ty++) {
    for (let tx = 0; tx < MAP_W; tx++) {
      paintGroundTile(g, groundOf(MAP_ROWS[ty][tx], tx, ty), tx, ty);
    }
  }
  // 噴水池（找到左上角那格）
  for (let ty = 0; ty < MAP_H; ty++) {
    for (let tx = 0; tx < MAP_W; tx++) {
      if (tileAt(tx, ty) === 'w' && tileAt(tx - 1, ty) !== 'w' && tileAt(tx, ty - 1) !== 'w') paintFountain(g, tx, ty);
    }
  }
  // 樹影
  for (let ty = 0; ty < MAP_H; ty++) {
    for (let tx = 0; tx < MAP_W; tx++) {
      if (tileAt(tx, ty) === 'T') {
        for (let yy = -3; yy <= 3; yy++) {
          for (let xx = -11; xx <= 11; xx++) {
            if ((xx * xx) / 121 + (yy * yy) / 9 > 1) continue;
            const px = tx * TILE + 8 + xx;
            const py = ty * TILE + 14 + yy;
            if (bayer(px, py) < 0.5) rect(g, px, py, 1, 1, C.shadow);
          }
        }
      }
    }
  }
  paintAmphitheater(g);
  for (const label of MAP_LABELS) paintLabel(g, label);
  return c;
}

// ---------------------------------------------------------------------------
// 物件層
// ---------------------------------------------------------------------------

const propCache = new Map<string, HTMLCanvasElement>();

function cached(key: string, w: number, h: number, draw: (g: Ctx) => void): HTMLCanvasElement {
  let c = propCache.get(key);
  if (!c) {
    c = makeCanvas(w, h);
    draw(ctx2d(c));
    propCache.set(key, c);
  }
  return c;
}

const OUT = '#120c18';

function treeCanvas(variant: number) {
  return cached(`tree${variant}`, 32, 44, (g) => {
    rect(g, 13, 28, 6, 15, '#6a4426');
    rect(g, 14, 28, 2, 15, '#8a5a32');
    rect(g, 12, 41, 8, 2, '#4a2e18');
    const blobs: Array<[number, number, number]> = [
      [16, 14, 11],
      [9, 20, 8],
      [23, 20, 8],
      [16, 24, 8],
    ];
    for (const [cx, cy, r] of blobs) disc(g, cx, cy, r + 1, OUT);
    for (const [cx, cy, r] of blobs) disc(g, cx, cy, r, '#2f6b2a');
    disc(g, 13 + variant, 11, 5, '#3d8236');
    disc(g, 20, 17, 3, '#3d8236');
    dither(g, 4, 18, 24, 12, '#245522', 0.35);
    rect(g, 11 + variant, 8, 2, 2, '#5aa048');
  });
}

function vendingCanvas() {
  return cached('vending', 16, 30, (g) => {
    rect(g, 0, 0, 16, 30, OUT);
    rect(g, 1, 1, 14, 28, '#c8312a');
    rect(g, 2, 3, 9, 14, '#9fd8ff');
    const cans = ['#ffd84a', '#3fb2ff', '#2ee06a', '#ff6a1f'];
    for (let r = 0; r < 3; r++) for (let k = 0; k < 4; k++) rect(g, 3 + k * 2, 4 + r * 4, 1, 3, cans[(r + k) % 4]);
    rect(g, 12, 5, 2, 3, '#1a1420');
    rect(g, 12, 10, 2, 1, '#ffd84a');
    rect(g, 3, 20, 10, 4, '#1a1420');
    rect(g, 1, 27, 14, 2, '#7c1a20');
  });
}

function bulletinCanvas(isLeft: boolean) {
  return cached(`bulletin${isLeft ? 'L' : 'R'}`, 16, 28, (g) => {
    rect(g, 0, 2, 16, 16, '#6e4526');
    rect(g, isLeft ? 1 : 0, 3, 15, 14, '#b88a52');
    if (isLeft) {
      rect(g, 3, 5, 7, 9, '#f4f0e0');
      rect(g, 4, 6, 5, 1, '#3a2510');
      rect(g, 4, 8, 4, 1, '#3a2510');
      rect(g, 4, 10, 5, 1, '#3a2510');
      rect(g, 8, 5, 2, 2, '#b88a52');
      rect(g, 1, 18, 2, 10, '#4a2e18');
    } else {
      rect(g, 2, 5, 6, 7, '#ffe8a0');
      rect(g, 9, 6, 5, 8, '#f4f0e0');
      rect(g, 10, 8, 3, 1, '#b3261e');
      rect(g, 13, 18, 2, 10, '#4a2e18');
    }
    rect(g, 0, 1, 16, 2, '#8a5a32');
  });
}

function lockerCanvas(cabinet: boolean) {
  return cached(`locker${cabinet ? 'C' : 'L'}`, 16, 28, (g) => {
    rect(g, 0, 0, 16, 28, OUT);
    rect(g, 1, 1, 14, 26, cabinet ? '#8a8f96' : '#5f7f9f');
    rect(g, 7, 1, 1, 26, OUT);
    for (const yy of [5, 7, 9]) {
      rect(g, 2, yy, 4, 1, '#2a3040');
      rect(g, 9, yy, 4, 1, '#2a3040');
    }
    rect(g, 5, 14, 1, 3, '#d8dce2');
    rect(g, 9, 14, 1, 3, '#d8dce2');
  });
}

function benchCanvas(isLeft: boolean) {
  return cached(`bench${isLeft ? 'L' : 'R'}`, 16, 16, (g) => {
    rect(g, 0, 2, 16, 4, '#6e4526');
    rect(g, 0, 3, 16, 1, '#9a6538');
    rect(g, 0, 8, 16, 4, '#9a6538');
    rect(g, 0, 8, 16, 1, '#b07a46');
    rect(g, isLeft ? 2 : 12, 12, 2, 4, '#3a2a1c');
  });
}

function tableCanvas(tx: number, ty: number) {
  const top = tileAt(tx, ty - 1) !== 't';
  const bottom = tileAt(tx, ty + 1) !== 't';
  const left = tileAt(tx - 1, ty) !== 't';
  const right = tileAt(tx + 1, ty) !== 't';
  return cached(`table${+top}${+bottom}${+left}${+right}${tx % 2}`, 16, 18, (g) => {
    rect(g, 0, 2, 16, 16, '#7a4a2a');
    if (top) rect(g, 0, 2, 16, 1, '#9a6538');
    if (left) rect(g, 0, 2, 1, 16, OUT);
    if (right) rect(g, 15, 2, 1, 16, OUT);
    if (bottom) {
      rect(g, 0, 12, 16, 6, '#4a2e18');
      rect(g, 0, 17, 16, 1, OUT);
    }
    if (top && tx % 2 === 0) {
      // 評審名牌（沒有名字）
      rect(g, 4, 0, 8, 5, '#f4ead6');
      rect(g, 4, 4, 8, 1, '#8a6a48');
    }
    if (!top && tx % 3 === 0) rect(g, 3, 4, 7, 5, '#f4f0e0');
  });
}

function deskCanvas() {
  return cached('desk', 16, 18, (g) => {
    rect(g, 1, 2, 14, 9, '#c49a62');
    rect(g, 1, 2, 14, 1, '#d8b07a');
    rect(g, 1, 11, 14, 4, '#9a7040');
    rect(g, 2, 15, 2, 3, '#5a4030');
    rect(g, 12, 15, 2, 3, '#5a4030');
    rect(g, 0, 2, 1, 13, OUT);
    rect(g, 15, 2, 1, 13, OUT);
  });
}

function solderingBenchCanvas(isLeft: boolean) {
  return cached(`solder${isLeft ? 'L' : 'R'}`, 16, 18, (g) => {
    // 金屬工業工作桌主體
    rect(g, 0, 2, 16, 10, '#627082');
    rect(g, 0, 2, 16, 1, '#8fa0b5');
    rect(g, 0, 12, 16, 4, '#3a4654');
    rect(g, 1, 16, 2, 2, '#1f2630');
    rect(g, 13, 16, 2, 2, '#1f2630');
    if (isLeft) rect(g, 0, 2, 1, 14, OUT);
    else rect(g, 15, 2, 1, 14, OUT);

    // 綠色防靜電焊墊
    rect(g, isLeft ? 2 : 0, 4, isLeft ? 14 : 14, 7, '#286e50');
    rect(g, isLeft ? 2 : 0, 4, isLeft ? 14 : 14, 1, '#3c9970');

    if (isLeft) {
      // 控溫焊台機身 + 烙鐵 + 綠色電路板
      rect(g, 2, 2, 5, 4, '#2b5f8f');
      rect(g, 3, 3, 3, 2, '#ffe11a');
      rect(g, 7, 5, 1, 3, '#d8dce2');
      rect(g, 9, 6, 6, 4, '#1e8449');
      rect(g, 10, 7, 1, 1, '#ffd84a');
      rect(g, 12, 8, 1, 1, '#ffd84a');
      rect(g, 13, 7, 1, 1, '#d8dce2');
    } else {
      // 示波器／電源供應器 + 電路板與焊錫捲
      rect(g, 1, 6, 6, 4, '#1e8449');
      rect(g, 2, 7, 1, 1, '#ffd84a');
      rect(g, 4, 7, 2, 1, '#a8e6cf');
      rect(g, 8, 2, 6, 5, '#485464');
      rect(g, 9, 3, 4, 3, '#1a2c24');
      rect(g, 9, 4, 4, 1, '#2ee06a');
      rect(g, 10, 8, 3, 2, '#c8ccd2');
    }
  });
}

function plantCanvas() {
  return cached('plant', 16, 22, (g) => {
    rect(g, 4, 14, 8, 7, '#a0522d');
    rect(g, 4, 14, 8, 1, '#c06a3d');
    disc(g, 8, 9, 5, '#4a7f3a');
    disc(g, 6, 7, 2, '#5aa048');
    rect(g, 10, 4, 1, 4, '#8a7a3a');
  });
}

function chairCanvas() {
  return cached('chair', 16, 18, (g) => {
    rect(g, 2, 0, 12, 7, '#5c1016');
    rect(g, 3, 1, 10, 5, '#8e1b22');
    rect(g, 2, 8, 12, 6, '#8e1b22');
    rect(g, 2, 8, 12, 1, '#b8343a');
    rect(g, 3, 14, 2, 4, '#2a1a1a');
    rect(g, 11, 14, 2, 4, '#2a1a1a');
  });
}

function pillarCanvas() {
  return cached('pillar', 16, 38, (g) => {
    rect(g, 1, 4, 14, 34, OUT);
    rect(g, 2, 5, 12, 32, '#9a9aa6');
    for (let yy = 8; yy < 36; yy += 6) rect(g, 2, yy, 12, 1, '#7a7a86');
    rect(g, 0, 0, 16, 5, '#b8b8c4');
    rect(g, 0, 4, 16, 1, OUT);
  });
}

function fenceCanvas() {
  return cached('fence', 16, 22, (g) => {
    rect(g, 0, 14, 16, 8, '#8a5a42');
    rect(g, 0, 14, 16, 1, '#a87058');
    rect(g, 0, 18, 16, 1, '#6a4232');
    for (let k = 0; k < 4; k++) rect(g, 1 + k * 4, 2, 2, 12, '#3a3a46');
    rect(g, 0, 3, 16, 2, '#3a3a46');
    for (let k = 0; k < 4; k++) rect(g, 1 + k * 4, 0, 2, 2, '#5a5a66');
  });
}

function signCanvas() {
  return cached('sign', 16, 26, (g) => {
    rect(g, 2, 16, 2, 10, '#4a2e18');
    rect(g, 12, 16, 2, 10, '#4a2e18');
    rect(g, 0, 2, 16, 14, OUT);
    rect(g, 1, 3, 14, 12, '#f4ead6');
    rect(g, 3, 5, 10, 1, '#7c1a20');
    rect(g, 3, 8, 8, 1, '#3a2510');
    rect(g, 3, 11, 9, 1, '#b3261e');
  });
}

function boothCanvas() {
  return cached('booth', 32, 50, (g) => {
    // 招牌（最上面）→ 屋簷 → 牆
    rect(g, 3, 0, 26, 14, OUT);
    rect(g, 4, 1, 24, 12, '#f4ead6');
    pixelText(g, '警衛', 16, 0, '#2b3a67', 12, 'center');
    rect(g, 0, 14, 32, 8, OUT);
    rect(g, 1, 15, 30, 6, '#3f5f8f');
    rect(g, 1, 15, 30, 1, '#5f7faf');
    rect(g, 1, 22, 30, 28, OUT);
    rect(g, 2, 22, 28, 27, '#d8d0c0');
    rect(g, 5, 26, 14, 9, C.glass);
    rect(g, 5, 26, 5, 3, C.glassLight);
    rect(g, 22, 28, 6, 21, '#6e4526');
  });
}

/** 籃框（面向球場內側） */
function hoopCanvas(facingDown: boolean) {
  return cached(`hoop${facingDown ? 'D' : 'U'}`, 16, 38, (g) => {
    rect(g, 7, 8, 2, 30, '#3a3a46');
    rect(g, 1, facingDown ? 2 : 6, 14, 10, OUT);
    rect(g, 2, facingDown ? 3 : 7, 12, 8, '#f4f4f0');
    rect(g, 5, facingDown ? 5 : 9, 6, 4, '#c8312a');
    rect(g, 4, facingDown ? 13 : 1, 8, 2, '#ff7f27');
    rect(g, 5, facingDown ? 15 : 3, 6, 3, '#d8d8e0');
  });
}

const CAR_COLORS = ['#c8312a', '#2b5f8f', '#e8e8ee', '#3a3a46', '#d4a62a'];

/** 停車場的汽車（俯視，1×2 格） */
function carCanvas(color: number) {
  return cached(`car${color}`, 16, 36, (g) => {
    const body = CAR_COLORS[color % CAR_COLORS.length];
    rect(g, 1, 2, 14, 32, OUT);
    rect(g, 2, 3, 12, 30, body);
    rect(g, 3, 8, 10, 6, '#2a3a4e');
    rect(g, 4, 9, 4, 2, '#6a9ccc');
    rect(g, 3, 24, 10, 5, '#2a3a4e');
    rect(g, 3, 15, 10, 8, body);
    dither(g, 3, 15, 10, 8, '#000000', 0.08);
    rect(g, 3, 3, 3, 2, '#ffe8a0');
    rect(g, 10, 3, 3, 2, '#ffe8a0');
    rect(g, 3, 31, 3, 1, '#b3261e');
    rect(g, 10, 31, 3, 1, '#b3261e');
  });
}

/** 司令台（2×4 格，面向操場） */
function standCanvas() {
  return cached('stand', 32, 84, (g) => {
    // 屋頂
    rect(g, 0, 0, 32, 20, OUT);
    rect(g, 1, 1, 30, 18, '#a8262c');
    for (let yy = 4; yy < 18; yy += 4) rect(g, 1, yy, 30, 1, '#7c1a20');
    rect(g, 3, 3, 26, 14, '#7c1a20');
    // 柱子 + 平台
    rect(g, 2, 20, 3, 48, '#cfc8b8');
    rect(g, 27, 20, 3, 48, '#cfc8b8');
    rect(g, 0, 50, 32, 34, OUT);
    rect(g, 1, 51, 30, 32, '#bdb4a3');
    rect(g, 1, 51, 30, 2, '#d6cfbf');
    for (let yy = 58; yy < 82; yy += 6) rect(g, 1, yy, 30, 1, '#857d6f');
    // 講桌 + 麥克風
    rect(g, 10, 36, 12, 14, '#6e4526');
    rect(g, 11, 37, 10, 4, '#9a6538');
    rect(g, 15, 30, 1, 7, '#3a3a46');
    rect(g, 14, 28, 3, 3, '#1a1420');
    pixelText(g, '司令', 16, 3, '#ffe8a0', 12, 'center');
  });
}

/** 垃圾場的回收桶 */
function binCanvas(left: boolean) {
  return cached(`bin${left ? 'L' : 'R'}`, 16, 24, (g) => {
    rect(g, 2, 4, 12, 20, OUT);
    rect(g, 3, 5, 10, 18, left ? '#2e8b57' : '#2b5f8f');
    rect(g, 2, 3, 12, 3, left ? '#3fae70' : '#3f7fbf');
    rect(g, 5, 10, 6, 6, '#f4f0e0');
    rect(g, 6, 12, 4, 1, left ? '#2e8b57' : '#2b5f8f');
    if (left) rect(g, 9, 1, 5, 3, '#f4ead6');
  });
}

/** 機車停車棚：屋簷下一台機車 */
function scooterCanvas(alt: boolean) {
  return cached(`scooter${alt ? 'A' : 'B'}`, 16, 30, (g) => {
    rect(g, 0, 0, 16, 4, OUT);
    rect(g, 0, 1, 16, 2, '#5e7a96');
    rect(g, 0, 4, 1, 26, '#3a3a46');
    rect(g, 6, 10, 4, 18, OUT);
    rect(g, 7, 11, 2, 16, alt ? '#c8312a' : '#e8e8ee');
    rect(g, 5, 14, 6, 7, alt ? '#c8312a' : '#e8e8ee');
    rect(g, 4, 10, 8, 2, '#3a3a46');
    rect(g, 7, 26, 2, 4, '#1a1420');
    rect(g, 7, 8, 2, 2, '#1a1420');
  });
}

function bannerCanvas() {
  return cached('gate-banner', 112, 14, (g) => {
    rect(g, 0, 0, 112, 14, OUT);
    rect(g, 1, 1, 110, 12, '#f4f0e0');
    rect(g, 1, 1, 110, 1, '#e8505a');
    rect(g, 1, 12, 110, 1, '#e8505a');
    pixelText(g, '畢業快樂', 56, 0, '#b3261e', 12, 'center');
  });
}

/** 掃整張地圖，產生要跟角色一起排序的物件 */
export function buildProps(): Prop[] {
  const props: Prop[] = [];
  const add = (canvas: HTMLCanvasElement, tx: number, ty: number, offX: number, offY: number, sortOff = 15) =>
    props.push({ canvas, x: tx * TILE + offX, y: ty * TILE + offY, sortY: ty * TILE + sortOff });

  for (let ty = 0; ty < MAP_H; ty++) {
    for (let tx = 0; tx < MAP_W; tx++) {
      const ch = MAP_ROWS[ty][tx];
      switch (ch) {
        case 'T':
          add(treeCanvas(Math.floor((tx * 7 + ty) % 3)), tx, ty, -8, -28);
          break;
        case 'V':
          add(vendingCanvas(), tx, ty, 0, -14);
          break;
        case 'B':
          add(bulletinCanvas(tileAt(tx - 1, ty) !== 'B'), tx, ty, 0, -12);
          break;
        case 'L':
          add(lockerCanvas(zoneAt(tx, ty)?.id === 'review' || zoneAt(tx, ty)?.id === 'admin'), tx, ty, 0, -12);
          break;
        case 'b':
          add(benchCanvas(tileAt(tx - 1, ty) !== 'b'), tx, ty, 0, 0);
          break;
        case 't':
          add(tableCanvas(tx, ty), tx, ty, 0, -2);
          break;
        case 'e':
          add(deskCanvas(), tx, ty, 0, -2);
          break;
        case 'S':
          add(solderingBenchCanvas(tileAt(tx - 1, ty) !== 'S'), tx, ty, 0, -2);
          break;
        case 'u':
          add(plantCanvas(), tx, ty, 0, -6);
          break;
        case 'h':
          add(chairCanvas(), tx, ty, 0, -2);
          break;
        case 'g':
          add(pillarCanvas(), tx, ty, 0, -22);
          break;
        case 'F':
          add(fenceCanvas(), tx, ty, 0, -6);
          break;
        case 'n':
          add(signCanvas(), tx, ty, 0, -10);
          break;
        case 'k':
          if (tileAt(tx - 1, ty) !== 'k' && tileAt(tx, ty - 1) !== 'k') add(boothCanvas(), tx, ty, 0, -18, 31);
          break;
        case 'Y':
          add(hoopCanvas(tileAt(tx, ty + 1) !== 'J'), tx, ty, 0, -22);
          break;
        case 'K':
          if (tileAt(tx, ty - 1) !== 'K') add(carCanvas(Math.floor(hash(tx, ty, 5) * CAR_COLORS.length)), tx, ty, 0, -4, 31);
          break;
        case 'D':
          if (tileAt(tx - 1, ty) !== 'D' && tileAt(tx, ty - 1) !== 'D') add(standCanvas(), tx, ty, 0, -20, 63);
          break;
        case 'G':
          add(binCanvas(tileAt(tx - 1, ty) !== 'G'), tx, ty, 0, -8);
          break;
        case 'M':
          add(scooterCanvas(tx % 2 === 0), tx, ty, 0, -14);
          break;
        default:
          break;
      }
    }
  }
  // 校門上的「畢業快樂」布條
  props.push({ canvas: bannerCanvas(), x: 22 * TILE, y: 46 * TILE - 24, sortY: 46 * TILE + 16 });
  return props;
}
