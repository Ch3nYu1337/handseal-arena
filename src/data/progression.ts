export type ClueId = 'meeting_minutes' | 'omitted_list' | 'junior_board' | 'appeal_stub';

export type SolderBuffTier = 'none' | 'calibrated' | 'overclocked';

export interface CampusClueDef {
  id: ClueId;
  titleZh: string;
  areaZh: string;
  hintZh: string;
  summaryZh: string;
  lines: string[];
}

export const CAMPUS_CLUES: readonly CampusClueDef[] = [
  {
    id: 'meeting_minutes',
    titleZh: '評選會議紀錄',
    areaZh: '三年級教室',
    hintZh: '在三年級教室的講台與置物櫃附近找找看。',
    summaryZh: '紀錄顯示王同學技能初選全校第一、唯一績優保送，卻在二輪被以「無記名」理由刷掉。',
    lines: [
      '* 你在三年級教室角落撿起一份被折起的《市長獎評選會議紀錄》！',
      '* 上面寫著：「初選第一名、全校唯一績優保送，但二輪無記名審查未獲過半同意。」',
      '* 備註欄被紅筆重重畫了底線：「未附任何書面理由——合乎規定？」',
      '* （已收入校園調查筆記！）',
    ],
  },
  {
    id: 'omitted_list',
    titleZh: '漏頒名單影本',
    areaZh: '中庭公佈欄',
    hintZh: '去中庭公佈欄旁邊調查散落的文件。',
    summaryZh: '畢典受獎名單影本上原本有王同學的名字，卻被立可帶塗掉並標註「行政疏漏」。',
    lines: [
      '* 你在公佈欄旁的地上發現一張《畢業典禮受獎名單影本》！',
      '* 王同學的名字赫然在列，旁邊卻蓋著一個歪斜的印章：「行政疏漏・事後補寄」。',
      '* 連親手頒獎的瞬間都被跳過……難怪大禮堂會掀起雷罰風暴！',
      '* （已收入校園調查筆記！）',
    ],
  },
  {
    id: 'junior_board',
    titleZh: '學弟的測試板',
    areaZh: '實習工廠',
    hintZh: '實習工廠下排焊接台附近似乎放著某塊電路板。',
    summaryZh: '電路板背面刻著王同學留給學弟的字條：「不管頒不頒獎，焊點不會騙人。」',
    lines: [
      '* 你拿起實習工廠焊接台旁的一塊《雙面測試電路板》！',
      '* 每一顆電容的焊點都圓潤飽滿，背面用奇異筆寫著王學長留給學弟的叮嚀：',
      '* 「獎狀可能會被抽走，但你練出來的真功夫誰也搶不走。」',
      '* （已收入校園調查筆記！）',
    ],
  },
  {
    id: 'appeal_stub',
    titleZh: '申訴存根影本',
    areaZh: '實習工廠・選手室',
    hintZh: '選手室的零件工具櫃附近有疊厚厚的申訴收據。',
    summaryZh: '整整三個月、連續 37 次申訴收件存根，全部只換來同一句制式回覆。',
    lines: [
      '* 你在選手室工具櫃旁找到一疊綁著橡皮筋的《校內申訴存根影本》！',
      '* 從三月到六月整整 37 張回執聯，每一張的處理結果都只印著四個字：「合乎規定」。',
      '* 這股累積了三個月的執念，正是畢典風暴的核心真相……',
      '* （已收入校園調查筆記！）',
    ],
  },
] as const;

export interface GameProgression {
  /** 是否曾全破三幕（解鎖無盡挑戰模式） */
  campaignCleared: boolean;
  /** 無盡挑戰模式最佳波數與分數 */
  bossRushBestWave: number;
  bossRushBestScore: number;
  /** 已收集的校園線索（4/4 解鎖真結局 + 隱藏終極奧義） */
  clues: ClueId[];
  /** 實習工廠焊接小遊戲獲得的戰鬥增益 */
  solderBuff: SolderBuffTier;
  /** 指導老師 30 秒結印特訓最高分與增益 */
  drillBestScore: number;
  drillBuff: boolean;
}

const KEY = 'handseal-progression-v1';

const VALID_CLUES = new Set<ClueId>(CAMPUS_CLUES.map((c) => c.id));

export function defaultProgression(): GameProgression {
  return {
    campaignCleared: false,
    bossRushBestWave: 0,
    bossRushBestScore: 0,
    clues: [],
    solderBuff: 'none',
    drillBestScore: 0,
    drillBuff: false,
  };
}

export function loadProgression(): GameProgression {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return defaultProgression();
    const parsed = JSON.parse(raw) as Partial<GameProgression>;
    const clues = Array.isArray(parsed.clues)
      ? Array.from(new Set(parsed.clues.filter((c): c is ClueId => VALID_CLUES.has(c as ClueId))))
      : [];
    const solderBuff: SolderBuffTier =
      parsed.solderBuff === 'overclocked' || parsed.solderBuff === 'calibrated' ? parsed.solderBuff : 'none';
    return {
      campaignCleared: Boolean(parsed.campaignCleared),
      bossRushBestWave: typeof parsed.bossRushBestWave === 'number' ? Math.max(0, Math.floor(parsed.bossRushBestWave)) : 0,
      bossRushBestScore: typeof parsed.bossRushBestScore === 'number' ? Math.max(0, Math.floor(parsed.bossRushBestScore)) : 0,
      clues,
      solderBuff,
      drillBestScore: typeof parsed.drillBestScore === 'number' ? Math.max(0, Math.floor(parsed.drillBestScore)) : 0,
      drillBuff: Boolean(parsed.drillBuff),
    };
  } catch {
    return defaultProgression();
  }
}

export function saveProgression(p: GameProgression) {
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    // ignore storage errors in private mode
  }
}

export function hasAllClues(p: GameProgression): boolean {
  return p.clues.length >= CAMPUS_CLUES.length;
}

export function getActiveBuffBadges(p: GameProgression): Array<{ id: string; label: string; detail: string; accent: string }> {
  const out: Array<{ id: string; label: string; detail: string; accent: string }> = [];
  if (p.solderBuff === 'overclocked') {
    out.push({
      id: 'solder',
      label: '過載電容',
      detail: '法術傷害 +25%・開戰護盾 +50・HP 上限 +20',
      accent: '#ffe11a',
    });
  } else if (p.solderBuff === 'calibrated') {
    out.push({
      id: 'solder',
      label: '精密焊點',
      detail: '法術傷害 +15%・開戰護盾 +25',
      accent: '#5be38c',
    });
  }
  if (p.drillBuff) {
    out.push({
      id: 'drill',
      label: '導師特訓',
      detail: '魔力消耗 -15%・奧義蓄能 +25%',
      accent: '#42fcff',
    });
  }
  if (hasAllClues(p)) {
    out.push({
      id: 'true-ult',
      label: '真・全獎復權',
      detail: '線索 4/4！解鎖隱藏終極奧義與真結局',
      accent: '#ffd84a',
    });
  }
  return out;
}
