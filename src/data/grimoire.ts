import type { BossDefinition, SealDefinition, SealId, SpellRecipe } from '../types/game';

/**
 * 4 Iconic, Zero-Confusion Hand Seals:
 * - Fire    (Open Palm / 5 fingers)
 * - Water   (Peace V-Sign / 2 fingers)
 * - Thunder (Index Point / 1 finger)
 * - Earth   (Closed Fist / 0 fingers — Shield & Perfect Parry)
 */
export const SEALS: Record<SealId, SealDefinition> = {
  fire: {
    id: 'fire',
    kanji: '炎',
    nameZh: '火印',
    nameEn: 'Fire',
    gestureZh: '張開五指（手掌）',
    gestureShort: '張開五指',
    gestureHint: '五指張開面向鏡頭',
    key: '1',
    color: '#d94826',
    softBg: 'rgba(217, 72, 38, 0.14)',
    pitchHz: 293.66, // D4
    role: '高爆發攻擊 · 組合蒸發／超載',
    voiceKeywords: ['火', '炎', '燒', '爆', '火球', 'fire', 'flame'],
  },
  water: {
    id: 'water',
    kanji: '水',
    nameZh: '水印',
    nameEn: 'Water',
    gestureZh: '比 V 剪刀手',
    gestureShort: '比 V 手勢',
    gestureHint: '伸出食指與中指比 V',
    key: '2',
    color: '#1d5fbf',
    softBg: 'rgba(29, 95, 191, 0.15)',
    pitchHz: 392.0, // G4
    role: '克制炎魔 · 兼顧回復生命',
    voiceKeywords: ['水', '冰', '浪', '癒', 'water', 'ice', 'heal'],
  },
  thunder: {
    id: 'thunder',
    kanji: '雷',
    nameZh: '雷印',
    nameEn: 'Thunder',
    gestureZh: '食指向上比 1',
    gestureShort: '食指比 1',
    gestureHint: '僅伸出食指指向天空',
    key: '3',
    color: '#c98a00',
    softBg: 'rgba(201, 138, 0, 0.15)',
    pitchHz: 440.0, // A4
    role: '高速暴擊 · 快速擊碎首領護盾',
    voiceKeywords: ['雷', '電', '閃', '雷擊', 'thunder', 'lightning', 'bolt'],
  },
  earth: {
    id: 'earth',
    kanji: '盾',
    nameZh: '盾印',
    nameEn: 'Guard',
    gestureZh: '握緊拳頭',
    gestureShort: '握緊拳頭',
    gestureHint: '五指握拳；長按即時格擋反彈',
    key: '4',
    color: '#2e7d5b',
    softBg: 'rgba(46, 125, 91, 0.15)',
    pitchHz: 329.63, // E4
    role: '展開護盾 · 格擋並反彈首領重擊',
    voiceKeywords: ['盾', '防', '擋', '護盾', '拳', 'shield', 'guard'],
  },
};

export const SEAL_ORDER: SealId[] = ['fire', 'water', 'thunder', 'earth'];
export const REQUIRED_SEALS_TO_CAST = 3;

export const CAST_VOICE_KEYWORDS = [
  '放',
  '發動',
  '釋放',
  '詠唱',
  '破',
  '斬',
  '射',
  '轟',
  '去吧',
  '大招',
  '奧義',
  '發射',
  '出擊',
  '開火',
  '放招',
  'cast',
  'burst',
  'release',
  'strike',
  'boom',
  'ult',
];

/** Clean, memorable 9-spell Grimoire: 1 Ultimate + 4 Dual Combos + 4 Single Quick Spells */
export const SPELL_RECIPES: SpellRecipe[] = [
  // ---- Ultimate (3 seals: Fire + Water + Thunder) ----
  {
    id: 'arcane_convergence',
    seals: ['fire', 'water', 'thunder'],
    nameZh: '禁術・天元破',
    nameEn: 'Arcane Convergence',
    kind: 'ultimate',
    element: 'arcane',
    basePower: 430,
    shieldGain: 45,
    healAmount: 35,
    manaCost: 36,
    armorBreak: 150,
    color: '#5b9bff',
    description: '炎・水・雷三元聚變禁術！貫穿護盾造成毀滅傷害，並回復生命與護盾。',
  },

  // ---- 4 Clean Dual-Seal Combos ----
  {
    id: 'vaporize_nova',
    seals: ['fire', 'water'],
    nameZh: '蒼炎蒸發彈',
    nameEn: 'Vaporize Nova',
    kind: 'attack',
    element: 'water',
    basePower: 265,
    shieldGain: 0,
    healAmount: 18,
    manaCost: 20,
    armorBreak: 55,
    color: '#1d5fbf',
    description: '火＋水劇烈蒸發爆發，克制炎魔同時微幅回復生命。',
  },
  {
    id: 'overload_detonation',
    seals: ['fire', 'thunder'],
    nameZh: '超載雷火轟',
    nameEn: 'Overload Detonation',
    kind: 'attack',
    element: 'fire',
    basePower: 280,
    shieldGain: 0,
    healAmount: 0,
    manaCost: 22,
    armorBreak: 105,
    color: '#d94826',
    description: '火＋雷超載衝擊波，擁有最高破盾威力。',
  },
  {
    id: 'electro_chain',
    seals: ['water', 'thunder'],
    nameZh: '感電連鎖雷',
    nameEn: 'Electro-Charged Chain',
    kind: 'attack',
    element: 'thunder',
    basePower: 255,
    shieldGain: 0,
    healAmount: 0,
    manaCost: 19,
    armorBreak: 65,
    color: '#c98a00',
    description: '水＋雷高壓感電連擊，極易觸發暴擊與硬直。',
  },
  {
    id: 'aegis_mirror',
    seals: ['water', 'earth'],
    nameZh: '聖泉鏡盾',
    nameEn: 'Aegis Mirror',
    kind: 'shield',
    element: 'earth',
    basePower: 75,
    shieldGain: 85,
    healAmount: 48,
    manaCost: 18,
    reflectNext: true,
    color: '#2e7d5b',
    description: '水＋盾展開 85 護盾、回復 48 HP，並 100% 反彈下一次首領攻擊！',
  },

  // ---- 4 Single-Seal Quick Spells ----
  {
    id: 'fireball',
    seals: ['fire'],
    nameZh: '爆炎火球',
    nameEn: 'Fireball',
    kind: 'attack',
    element: 'fire',
    basePower: 140,
    shieldGain: 0,
    healAmount: 0,
    manaCost: 10,
    armorBreak: 28,
    color: '#d94826',
    description: '張開五指速發火球，穩定高輸出。',
  },
  {
    id: 'aqua_bolt',
    seals: ['water'],
    nameZh: '寒潮水癒箭',
    nameEn: 'Aqua Mend Bolt',
    kind: 'hybrid',
    element: 'water',
    basePower: 120,
    shieldGain: 0,
    healAmount: 24,
    manaCost: 9,
    armorBreak: 22,
    color: '#1d5fbf',
    description: '比 V 施放水箭，克制炎魔並回復 24 HP。',
  },
  {
    id: 'thunder_lance',
    seals: ['thunder'],
    nameZh: '迅雷破盾槍',
    nameEn: 'Thunder Lance',
    kind: 'attack',
    element: 'thunder',
    basePower: 132,
    shieldGain: 0,
    healAmount: 0,
    manaCost: 10,
    armorBreak: 48,
    color: '#c98a00',
    description: '食指比 1 射出高速雷槍，擅長擊穿首領護盾。',
  },
  {
    id: 'stone_aegis',
    seals: ['earth'],
    nameZh: '岩壁護盾',
    nameEn: 'Stone Aegis',
    kind: 'shield',
    element: 'earth',
    basePower: 55,
    shieldGain: 70,
    healAmount: 18,
    manaCost: 8,
    color: '#2e7d5b',
    description: '握拳凝結 70 點護盾並回復 18 HP；長按握拳可完美格擋。',
  },
];

/** 收集齊 4 份校園真相線索後解鎖的隱藏終極奧義 */
export const TRUE_ULTIMATE_RECIPE: SpellRecipe = {
  id: 'true_neihu_restoration',
  seals: ['fire', 'water', 'thunder'],
  nameZh: '真・內湖神威・全獎復權',
  nameEn: 'True Neihu Restoration',
  kind: 'ultimate',
  element: 'arcane',
  basePower: 580,
  shieldGain: 75,
  healAmount: 55,
  manaCost: 34,
  armorBreak: 230,
  reflectNext: true,
  color: '#ffd84a',
  description: '集齊 4 份校園真相線索解鎖的隱藏終極奧義！貫穿一切護盾造成毀滅打擊，並賦予全額護盾、大幅回血與下擊反彈！',
};

function sameSealSet(a: SealId[], b: SealId[]): boolean {
  if (a.length !== b.length) return false;
  const sa = [...a].sort();
  const sb = [...b].sort();
  return sa.every((v, i) => v === sb[i]);
}

export function resolveSpell(queue: SealId[]): SpellRecipe | null {
  if (queue.length < REQUIRED_SEALS_TO_CAST) return null;

  const exact = SPELL_RECIPES.find((r) => sameSealSet(r.seals, queue));
  if (exact) return exact;

  const distinct = new Set(queue).size;
  const primary = queue[queue.length - 1];
  if (distinct >= 3) {
    return {
      ...SPELL_RECIPES[0],
      id: `tri_${queue.join('_')}`,
      seals: [...queue],
    };
  }

  // 2-of-one-element + 1-of-another -> Empowered Elemental Fusion
  if (distinct === 2) {
    const has = (id: SealId) => queue.includes(id);
    if (has('fire') && has('water')) {
      return {
        ...SPELL_RECIPES[1],
        id: `tri_vaporize_${queue.join('_')}`,
        seals: [...queue],
        nameZh: '極意・蒼炎蒸發彈',
        basePower: 330,
        healAmount: 28,
        manaCost: 24,
        armorBreak: 75,
      };
    }
    if (has('fire') && has('thunder')) {
      return {
        ...SPELL_RECIPES[2],
        id: `tri_overload_${queue.join('_')}`,
        seals: [...queue],
        nameZh: '極意・超載雷火轟',
        basePower: 350,
        manaCost: 26,
        armorBreak: 125,
      };
    }
    if (has('water') && has('thunder')) {
      return {
        ...SPELL_RECIPES[3],
        id: `tri_electro_${queue.join('_')}`,
        seals: [...queue],
        nameZh: '極意・感電連鎖雷',
        basePower: 325,
        manaCost: 24,
        armorBreak: 85,
      };
    }
    if (has('water') && has('earth')) {
      return {
        ...SPELL_RECIPES[4],
        id: `tri_aegis_${queue.join('_')}`,
        seals: [...queue],
        nameZh: '極意・聖泉鏡盾',
        basePower: 145,
        shieldGain: 105,
        healAmount: 60,
        manaCost: 22,
      };
    }
    if (has('earth')) {
      const other = queue.find((x) => x !== 'earth') || 'fire';
      const os = SEALS[other];
      return {
        id: `tri_aegis_${other}`,
        seals: [...queue],
        nameZh: `極意・聖盾反擊${os.kanji}`,
        nameEn: `Grand ${os.nameEn} Aegis`,
        kind: 'hybrid',
        element: other,
        basePower: 255,
        shieldGain: 85,
        healAmount: 28,
        manaCost: 22,
        reflectNext: true,
        armorBreak: 65,
        color: os.color,
        description: `三印攻守一體：釋放強化${os.nameZh}衝擊並展開反彈護盾。`,
      };
    }
  }

  const s = SEALS[primary];
  return {
    id: `grand_${primary}`,
    seals: [...queue],
    nameZh: `極意・真${s.kanji}爆裂`,
    nameEn: `Grand ${s.nameEn} Burst`,
    kind: primary === 'earth' ? 'shield' : 'ultimate',
    element: primary,
    basePower: primary === 'earth' ? 160 : 360,
    shieldGain: primary === 'earth' ? 125 : 25,
    healAmount: primary === 'water' || primary === 'earth' ? 68 : 0,
    manaCost: 26,
    armorBreak: 95,
    color: s.color,
    description: `三重${s.nameZh}共鳴施放極致威力。`,
  };
}

export const BOSSES: BossDefinition[] = [
  {
    id: 'ignis_warden',
    stage: 1,
    nameZh: '初選第一・失格怒炎',
    nameEn: 'First-Round Phantom',
    titleZh: '第一幕 · 無記名黑箱',
    chapterZh: '第一幕《評選黑箱 · 無記名迷霧》',
    storyPremise:
      '技能類初選第一、全校唯一績優保送，卻在二類市長獎「無記名審查」中離奇落選；申訴三個月石沉大海，只換來一句「合乎規定」——怒火瞬間燃遍評審會場！',
    quoteZh: '「初選第一、績優保送，憑什麼說一切合乎規定？！」',
    enrageQuoteZh: '「三個月不給書面回覆？審查黑箱給我燒乾淨！」',
    clearEpilogue:
      '第一道無記名黑箱迷霧被擊碎！你取得了失蹤的評選會議紀錄，緊接著趕往正在進行中的畢業典禮大禮堂……',
    maxHp: 3600,
    startingShield: 120,
    weakness: 'water',
    resistance: 'fire',
    color: '#d94826',
    accent: '#ff8a5b',
    description: '弱點「水印（比 V）」。開局自帶 120 護盾，半血狂暴；重擊前 1.35 秒內握拳可完美格擋反彈！',
  },
  {
    id: 'raijin_construct',
    stage: 2,
    nameZh: '漏頒雷罰・典禮暴走',
    nameEn: 'Omitted Award Storm',
    titleZh: '第二幕 · 行政疏失名單',
    chapterZh: '第二幕《典禮漏頒 · 行政疏失之雷》',
    storyPremise:
      '好不容易迎來畢業典禮當天，卻赫然發現連原本確認到手的獎項竟因「行政疏漏」遭漏頒撤除！滿場師生注目下，委屈化為暴走雷霆席捲大禮堂！',
    quoteZh: '「連原本該給我的獎都能漏掉，事後補寄就算了嗎？！」',
    enrageQuoteZh: '「行政疏失？全場音響跟名單一起給我炸開吧！！」',
    clearEpilogue:
      '校方終於坦承名單行政疏失並緊急補件，但壓抑三個月的真相仍未公開——舞台正中央，最後一場對決即將引爆！',
    maxHp: 5200,
    startingShield: 240,
    weakness: 'fire',
    resistance: 'thunder',
    color: '#c98a00',
    accent: '#f5c451',
    description: '弱點「火印（張五指）」。高速空中飛行＋三印破印矩陣，未打斷破印將大幅回血回盾！',
  },
  {
    id: 'void_weaver',
    stage: 3,
    nameZh: '再拔一獎・真相撕裂者',
    nameEn: 'Certificate Ripper',
    titleZh: '最終幕 · 台上怒撕獎狀',
    chapterZh: '最終幕《台上怒撕 · 校方欺我太甚！》',
    storyPremise:
      '頒獎台上領取「熱心服務獎」的最後一刻，所有不甘徹底潰堤——雙手將獎狀當眾撕成兩半、高舉怒吼「校方欺我太甚！再拔一獎！！」終極風暴全面降臨！',
    quoteZh: '「校方欺我太甚！！這張獎狀——再拔一獎！！」',
    enrageQuoteZh: '「無記名投票、迴避原則……我要全天下看見真相！！」',
    clearEpilogue:
      '風暴終於平息！破碎的獎狀化作漫天金光，評選程序透明化與正式書面說明終於落實——「再拔一獎」事件畫下傳奇句點！',
    maxHp: 7000,
    startingShield: 360,
    weakness: 'thunder',
    color: '#9b2c6f',
    accent: '#f5c86b',
    adaptive: true,
    description: '會動態切換弱點、頻繁空中瞬移並展開四印真相審判！善用完美格擋與三印禁術才能破關！',
  },
];
