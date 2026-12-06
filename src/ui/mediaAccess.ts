/**
 * 鏡頭／麥克風能不能用：作品被嵌在平台的預覽框（iframe）裡時，
 * 外層沒開權限的話瀏覽器會直接擋掉，這時要提示玩家改開「獨立網址」。
 */

interface PolicyLike {
  allowsFeature(feature: string): boolean;
}

/** 這個頁面是否被外層框住（跨網域時讀不到 top 也算） */
export function isEmbedded(): boolean {
  try {
    return window.top !== window.self;
  } catch {
    return true;
  }
}

/** 外層框是否不允許這個功能（沒有 Permissions Policy API 的瀏覽器一律當作允許，交給 getUserMedia 判斷） */
export function mediaBlockedByEmbed(feature: 'camera' | 'microphone'): boolean {
  if (typeof document === 'undefined') return false;
  const d = document as Document & { permissionsPolicy?: PolicyLike; featurePolicy?: PolicyLike };
  const policy = d.permissionsPolicy ?? d.featurePolicy;
  if (!policy) return false;
  try {
    return !policy.allowsFeature(feature);
  } catch {
    return false;
  }
}

/** getUserMedia 的錯誤是不是「被框擋住」造成的（不是玩家自己按拒絕） */
export function isEmbedPermissionError(err: unknown): boolean {
  const name = err instanceof DOMException || err instanceof Error ? err.name : '';
  return isEmbedded() && (name === 'NotAllowedError' || name === 'SecurityError');
}
