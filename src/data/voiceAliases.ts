/**
 * 語音口令的同音容錯：語音辨識常常把「炎」聽成「鹽」、「雷」聽成「累」。
 * 比對前先把常見的同音字換回本字，玩家唸對音就好，不用怕辨識挑錯字。
 * （顯示在字幕上的仍是原本辨識到的字。）
 */

/** 先換整詞（長的優先），再換單字 */
const PHRASES: Array<[string, string]> = [
  ['發社', '發射'],
  ['發射吧', '發射'],
  ['發社吧', '發射'],
  ['放昭', '放招'],
  ['奧意', '奧義'],
  ['傲義', '奧義'],
  ['開伙', '開火'],
  ['出及', '出擊'],
  ['初級', '出擊'],
  ['去罷', '去吧'],
  ['護頓', '護盾'],
];

const CHARS: Record<string, string> = {
  // 火
  伙: '火',
  鹽: '炎',
  嚴: '炎',
  延: '炎',
  研: '炎',
  巖: '炎',
  // 水
  誰: '水',
  睡: '水',
  稅: '水',
  兵: '冰',
  餅: '冰',
  狼: '浪',
  預: '癒',
  遇: '癒',
  // 雷
  累: '雷',
  淚: '雷',
  類: '雷',
  店: '電',
  墊: '電',
  殿: '電',
  陝: '閃',
  // 盾
  頓: '盾',
  遁: '盾',
  噸: '盾',
  鈍: '盾',
  檔: '擋',
  權: '拳',
  房: '防',
};

/** 拼音（動態載入，只有開麥克風時才會下載；載不到就退回同音字表） */
let pinyinFn: ((text: string, options: Record<string, unknown>) => string[]) | null = null;
const pinyinCache = new Map<string, string>();

export async function loadPinyin(): Promise<boolean> {
  if (pinyinFn) return true;
  try {
    const mod = await import('pinyin-pro');
    pinyinFn = mod.pinyin as unknown as typeof pinyinFn;
    return true;
  } catch {
    return false;
  }
}

/** 一句話的無聲調拼音流（例：「鹽」→ yan、「發社」→ fashe），比對用 */
export function toPinyinStream(text: string): string | null {
  if (!pinyinFn) return null;
  try {
    const arr = pinyinFn(text, { toneType: 'none', type: 'array', nonZh: 'consecutive' });
    return arr.join('').replace(/\s+/g, '').toLowerCase();
  } catch {
    return null;
  }
}

/** 單詞的拼音流（有快取）；拿不到拼音就回 null */
export function keywordPinyin(keyword: string): string | null {
  const hit = pinyinCache.get(keyword);
  if (hit !== undefined) return hit;
  const p = toPinyinStream(keyword);
  if (p) pinyinCache.set(keyword, p);
  return p;
}

/** 把辨識文字換成「聽起來一樣」的本字，只用來比對，不用來顯示 */
export function normalizeVoiceText(text: string): string {
  let out = text;
  for (const [from, to] of PHRASES) out = out.split(from).join(to);
  let normalized = '';
  for (const ch of out) normalized += CHARS[ch] ?? ch;
  return normalized;
}
