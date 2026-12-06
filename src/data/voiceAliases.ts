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

/** 一句話的拼音音節陣列（給模糊比對用） */
export function toPinyinSyllables(text: string): string[] | null {
  if (!pinyinFn) return null;
  try {
    const arr = pinyinFn(text, { toneType: 'none', type: 'array', nonZh: 'consecutive' });
    return arr.map((x) => String(x).trim().toLowerCase()).filter(Boolean);
  } catch {
    return null;
  }
}

const syllableCache = new Map<string, string[]>();

export function keywordSyllables(keyword: string): string[] | null {
  const hit = syllableCache.get(keyword);
  if (hit) return hit;
  const arr = toPinyinSyllables(keyword);
  if (arr) syllableCache.set(keyword, arr);
  return arr;
}

/** 編輯距離（只看音節，處理 n/l、捲舌音等辨識誤差） */
const CONFUSABLE = [
  ['zh', 'z'],
  ['ch', 'c'],
  ['sh', 's'],
  ['n', 'l'],
  ['f', 'h'],
  // 送氣／不送氣：吞(tun) 被聽成 盾(dun)、他(ta) 變 打(da)
  ['d', 't'],
  ['b', 'p'],
  ['g', 'k'],
  ['j', 'q'],
  ['z', 'c'],
];

/** 音節拆成「聲母 + 韻母」，處理 shui/sui、lei/nei、huo/fo 這類聽錯 */
function splitSyllable(syl: string): { initial: string; final: string } {
  const m = syl.match(/^(zh|ch|sh|[bpmfdtnlgkhjqxrzcs])?([a-z]+)$/);
  if (!m) return { initial: syl, final: '' };
  let initial = m[1] || '';
  let final = m[2] || '';
  if (final.startsWith('u') && (initial === 'f' || initial === 'h')) final = final.slice(1);
  return { initial, final };
}

function sameSound(a: string, b: string): boolean {
  if (a === b) return true;
  const x = splitSyllable(a);
  const y = splitSyllable(b);
  if (!x.final || x.final !== y.final) return false;
  if (x.initial === y.initial) return true;
  const pair = [x.initial, y.initial].sort().join('/');
  return CONFUSABLE.some(([p, q]) => pair === [p, q].sort().join('/'));
}

function editDistance(a: string[], b: string[]): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
      );
    }
  }
  return dp[a.length][b.length];
}

/**
 * 模糊比對：在辨識結果的音節裡找「差一個音」的關鍵詞。
 * 例：聽成「水」→「雖/sui」、聽成「雷」→「內/nei」都還算命中。
 */
export function loosePinyinMatch(
  transcriptSyllables: string[] | null,
  keyword: string,
  maxDistance = 1
): boolean {
  if (!transcriptSyllables || transcriptSyllables.length === 0) return false;
  const kw = keywordSyllables(keyword);
  if (!kw || kw.length === 0) return false;
  if (kw.length === 1) {
    // 單音節只容許「捲舌／n-l／f-h」這類常見混淆，其餘交給精確比對，避免亂觸發
    return transcriptSyllables.some((syl) => sameSound(syl, kw[0]));
  }
  for (let start = 0; start + kw.length <= transcriptSyllables.length; start++) {
    const window = transcriptSyllables.slice(start, start + kw.length);
    if (editDistance(window, kw) <= maxDistance) return true;
  }
  return false;
}
