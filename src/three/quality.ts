/** 畫質設定：自動會依實際 FPS 調整內部解析度（角色與特效解析度不變，只是像素放大倍率） */
export type QualityPref = 'auto' | 'smooth' | 'sharp';

const KEY = 'handseal-quality';

export const QUALITY_LABEL: Record<QualityPref, string> = {
  auto: '自動',
  smooth: '流暢',
  sharp: '精緻',
};

export function loadQuality(): QualityPref {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw === 'smooth' || raw === 'sharp' || raw === 'auto') return raw;
  } catch {
    // ignore
  }
  return 'auto';
}

export function saveQuality(q: QualityPref) {
  try {
    localStorage.setItem(KEY, q);
  } catch {
    // ignore
  }
}

export function nextQuality(q: QualityPref): QualityPref {
  return q === 'auto' ? 'sharp' : q === 'sharp' ? 'smooth' : 'auto';
}

/** 固定的像素放大倍率偏移：正數＝更省效能 */
export function qualityOffset(q: QualityPref): number {
  if (q === 'smooth') return 1;
  if (q === 'sharp') return -1;
  return 0;
}
