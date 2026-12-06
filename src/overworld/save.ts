import { BOSSES } from '../data/grimoire';
import { areaAt, isSolidTile, MAP_VERSION, START_POS, TILE, type Dir } from './mapData';

/** 冒險模式的進度：存檔點存檔、打倒首領時自動存檔 */
export interface AdventureState {
  x: number;
  y: number;
  dir: Dir;
  cleared: boolean[];
  savedAt?: number;
  /** 存檔時的地圖版本 */
  map?: number;
}

const KEY = 'handseal-adventure-v1';

export function newAdventure(): AdventureState {
  return { x: START_POS.x, y: START_POS.y, dir: START_POS.dir, cleared: BOSSES.map(() => false) };
}

export function loadAdventure(): AdventureState | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const s = JSON.parse(raw) as Partial<AdventureState>;
    if (typeof s.x !== 'number' || typeof s.y !== 'number' || !Array.isArray(s.cleared)) return null;
    const dir: Dir = s.dir === 'up' || s.dir === 'left' || s.dir === 'right' ? s.dir : 'down';
    // 地圖改版過（或位置卡在牆裡）：保留進度，人送回校門口
    const stale = s.map !== MAP_VERSION || isSolidTile(Math.floor(s.x / TILE), Math.floor((s.y - 2) / TILE));
    return {
      x: stale ? START_POS.x : s.x,
      y: stale ? START_POS.y : s.y,
      dir: stale ? START_POS.dir : dir,
      map: MAP_VERSION,
      cleared: BOSSES.map((_, i) => Boolean(s.cleared?.[i])),
      savedAt: typeof s.savedAt === 'number' ? s.savedAt : undefined,
    };
  } catch {
    return null;
  }
}

export function saveAdventure(s: AdventureState) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...s, map: MAP_VERSION, savedAt: Date.now() }));
  } catch {
    // 無痕模式等寫不進去就算了
  }
}

export function clearAdventure() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // ignore
  }
}

/** 主畫面顯示的存檔摘要：「中庭・2/3 幕」 */
export function adventureSummary(s: AdventureState): string {
  const n = s.cleared.filter(Boolean).length;
  const area = areaAt(Math.floor(s.x / TILE), Math.floor((s.y - 2) / TILE));
  return n >= s.cleared.length ? `${area}・全破` : `${area}・${n}/${s.cleared.length} 幕`;
}
