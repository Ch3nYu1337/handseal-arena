import type { CharacterId } from '../data/characters';
import { CHARACTERS, getCharacter } from '../data/characters';
import { CAMPUS_CLUES, type ClueId } from '../data/progression';

/**
 * 地圖資料：臺北市立內湖高工（56×36 格，每格 16px）。
 * 校門口 → 中庭 → 評審會場（第一幕）/ 三年級教室 → 實習工廠與選手室 / 大禮堂（第二幕、最終幕）。
 */

export const TILE = 16;

// 圖例
//   ' ' 虛空   # 牆頂   W 牆面   . 石磚   , 草地   = 木地板   c 紅地毯   s 舞台
//   h 禮堂座椅   - 室內地磚   t 評審長桌   e 課桌   S 焊接台   L 置物櫃 / 檔案櫃   u 盆栽
//   T 樹   b 長椅   f 花圃   w 噴水池   B 公佈欄   V 販賣機   d 門口
//   F 圍牆   g 門柱   n 告示牌   k 警衛室   r 馬路   H 樹籬
export const MAP_ROWS: readonly string[] = [
  '                                                        ',
  '        ########################                        ',
  '        #WWWWWWWWWWWWWWWWWWWWWW#                        ',
  '        #ssssssssssssssssssssss#                        ',
  '        #ssssssssssssssssssssss#                        ',
  '        #ssssssssssssssssssssss#                        ',
  '        #======================#                        ',
  '        #=hhhhhhhh=cc=hhhhhhhh=#                        ',
  '        #==========cc==========#                        ',
  '        #=hhhhhhhh=cc=hhhhhhhh=#                        ',
  '        #==========cc==========#                        ',
  '        #=hhhhhhhh=cc=hhhhhhhh=#                        ',
  '        #==========cc==========#                        ',
  '###################dd###################################',
  '#WWWWWWWW#WWWWWWWWWddWWWWWWWWW#WWWWWWWW#WWWWWWWWWWWWWWW#',
  '#LL----LL#,BB,,,,,....,,,,,,V,#LL--LL--#L-SS-------SS-L#',
  '#--------#,,,,,,,,....,,,,,,,,#--------#---------------#',
  '#-tttttt-#,T,,,,,......,,,,T,,#-ee-ee--#---------------#',
  '#-tttttt-#,,,,bb,.wwww.,bb,,,,#--------#---------------#',
  '#--------#,,,,,,,.wwww.,,,,,,,#-ee-ee--########dd#######',
  '#--------#,,,,,,,......,,,,,,,#--------#WWWWWWWddWWWWWW#',
  '#--------d....................d--------d---------------#',
  '#--------d....................d--------d---------------#',
  '#-u----u-#,,,,,,,,....,,,,,,,,#-ee-ee--#--SS-------SS--#',
  '#--------#,T,,,,,,....,,,,,T,,#--------#---------------#',
  '#--------#,,,fff,,....,,fff,,,#------u-#L-------------L#',
  '##########,,,,,,,,....,,,,,,,,#################dd#######',
  'WWWWWWWWWW,,,,,,,,....,,,,,,,,WWWWWWWWWWWWWWWWWddWWWWWWW',
  'FFFFFFFFFFFFFFFFg......gFFFFFFFFFFFFFFFFFFFFFFF..FFFFFFF',
  '...............n.........kk...................n.........',
  '.........................kk.............................',
  'rrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrr',
  'rrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrr',
  'rrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrr',
  '........................................................',
  'HHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHH',
];

export const MAP_W = MAP_ROWS[0].length;
export const MAP_H = MAP_ROWS.length;

const SOLID = new Set([' ', '#', 'W', 'h', 't', 'e', 'S', 'L', 'u', 'T', 'b', 'f', 'w', 'B', 'V', 'F', 'g', 'n', 'k', 'H']);

export function tileAt(tx: number, ty: number): string {
  if (ty < 0 || ty >= MAP_H || tx < 0 || tx >= MAP_W) return ' ';
  return MAP_ROWS[ty][tx];
}

export function isSolidTile(tx: number, ty: number): boolean {
  return SOLID.has(tileAt(tx, ty));
}

/** 地圖上的區域名稱（進入時左上角跳出名字） */
export function areaAt(tx: number, ty: number): string {
  if (ty <= 13 && tx >= 8 && tx <= 31) return '大禮堂';
  if (ty >= 28) return '校門口';
  if (tx >= 40 && ty <= 19) return '實習工廠・選手室';
  if (tx >= 40) return '實習工廠';
  if (tx <= 9) return '評審會場';
  if (tx >= 30) return '三年級教室';
  return '中庭';
}

export type Dir = 'down' | 'up' | 'left' | 'right';

export interface Progress {
  cleared: readonly boolean[];
  character: CharacterId;
  clues?: readonly ClueId[];
}

export interface DialogLine {
  text: string;
  /** 說話者的「嗓音」：首領用 Asgore，其餘一般打字音 */
  voice?: 'txt' | 'txtBoss';
}

export type Interaction =
  | { kind: 'talk'; lines: DialogLine[] }
  | { kind: 'save'; lines: DialogLine[] }
  | { kind: 'boss'; bossIndex: number; lines: DialogLine[] }
  | { kind: 'certificate'; lines: DialogLine[] }
  | { kind: 'solder'; lines: DialogLine[] }
  | { kind: 'drill'; lines: DialogLine[] }
  | { kind: 'clue'; clueId: ClueId; lines: DialogLine[] };

const N = (text: string): DialogLine => ({ text });
const B = (text: string): DialogLine => ({ text, voice: 'txtBoss' });
const talk = (...texts: string[]): Interaction => ({ kind: 'talk', lines: texts.map(N) });

const allClear = (p: Progress) => p.cleared.every(Boolean);

export type NpcPreset = 'guard' | 'dean' | 'teacher' | 'girl' | 'boy' | 'glasses' | 'junior' | 'instructor';

/** 角色外觀：法師（由 3D 模型算出的像素圖）、首領、程式繪製的路人、貓、存檔點、閃亮線索 */
export type SpriteRef =
  | { type: 'mage'; id: CharacterId }
  | { type: 'boss'; bossIndex: number; pose: 'stand' | 'kneel' }
  | { type: 'npc'; preset: NpcPreset }
  | { type: 'cat' }
  | { type: 'save' }
  | { type: 'clue' };

export interface OwObject {
  id: string;
  /** 腳底座標（px） */
  x: number;
  y: number;
  facing: Dir;
  sprite: SpriteRef;
  /** 碰撞箱半寬（px），預設 6 */
  halfW?: number;
  interact: () => Interaction;
  /** 走進這個範圍（格，含邊界）會自動觸發對話（首領遭遇） */
  trigger?: { x0: number; y0: number; x1: number; y1: number };
}

/** tx 取 .5 = 該格中心；ty 是腳底所在的格列 */
const at = (tx: number, ty: number) => ({ x: tx * TILE, y: ty * TILE + 14 });

export const START_POS = { ...at(20, 32), dir: 'up' as Dir };

/** 依進度產生目前地圖上的物件（NPC 會隨劇情換位置、換台詞） */
export function buildObjects(p: Progress): OwObject[] {
  const c = p.cleared;
  const list: OwObject[] = [];

  // ---- 校門口 ----
  list.push({
    id: 'guard',
    ...at(24.5, 30),
    facing: 'down',
    sprite: { type: 'npc', preset: 'guard' },
    interact: () =>
      allClear(p)
        ? talk('* 典禮順利結束了，辛苦啦！', '* 以後回母校，記得來警衛室坐坐。')
        : c[1]
          ? talk('* 禮堂的雷聲停了。', '* 剩下最後一關了吧？年輕人，加油。')
          : c[0]
            ? talk('* 評審會場的煙散了。是你幫的忙？', '* 不過禮堂那邊……換成在打雷了。這什麼天氣啊。')
            : talk('* 喔，同學，早啊。今天是畢業典禮喔。', '* 不過評審會場那邊，從早上就一直在冒煙。', '* 年輕人火氣大，你去看看吧。'),
  });
  list.push({
    id: 'cat',
    ...at(11.5, 30),
    facing: 'down',
    sprite: { type: 'cat' },
    halfW: 5,
    interact: () =>
      allClear(p) ? talk('* 喵～', '* （它的脖子上掛著一張迷你獎狀。）') : talk('* 喵。', '* （它看起來也在等典禮開始。）'),
  });

  // ---- 中庭 ----
  list.push({
    id: 'girl',
    ...at(16.5, 20),
    facing: 'right',
    sprite: { type: 'npc', preset: 'girl' },
    interact: () =>
      allClear(p)
        ? talk('* 典禮最後頒了一張新的獎……「勇氣獎」。', '* 我覺得，那是今天最帥的一張。')
        : c[0]
          ? talk('* 評審會場的火熄了！', '* 聽說找到了失蹤的評選會議紀錄……是真的嗎？')
          : talk('* 你聽說了嗎？初選第一的那位，市長獎居然落選了。', '* 說是什麼……「無記名審查」。', '* 沒有人說得出理由，這樣誰會服氣啊。'),
  });
  list.push({
    id: 'boy',
    ...at(15, 18),
    facing: 'down',
    sprite: { type: 'npc', preset: 'boy' },
    interact: () =>
      allClear(p)
        ? talk('* 我決定了。以後遇到不合理的事，我也要問到底。')
        : c[1]
          ? talk('* 典禮上那陣雷……我手機都被嚇掉了。')
          : talk('* 申訴了三個月耶。換作是我，早就放棄了吧。', '* ……不過，放棄好像也不太對。'),
  });
  list.push({
    id: 'save-court',
    ...at(13.5, 20),
    facing: 'down',
    sprite: { type: 'save' },
    halfW: 5,
    interact: () => ({ kind: 'save', lines: [N('* （噴水池的水聲讓你平靜下來。）'), N('* （你充滿了決心。）')] }),
  });

  // 主任：第一幕結束前擋在禮堂門口
  list.push({
    id: 'dean',
    ...(c[0] ? at(23.5, 15) : at(20, 15)),
    facing: c[0] ? 'left' : 'down',
    sprite: { type: 'npc', preset: 'dean' },
    interact: () =>
      allClear(p)
        ? talk('* 評選程序……以後會全部公開。', '* 這是我答應那位同學的。')
        : c[0]
          ? talk('* ……評選會議紀錄找到了？', '* 咳。好吧，你進去吧。典禮……可能會有點亂。')
          : talk('* 典禮還在準備，閒雜人等不要進禮堂。', '* ……你說評審會場在冒煙？', '* 那邊的事處理好之前，誰都別想進來。'),
  });

  // 另外兩位法師（沒被選中的那兩位）
  const others = CHARACTERS.filter((ch) => ch.id !== p.character);
  const spots = [at(26.5, 20), at(32.5, 24)];
  others.forEach((ch, i) => {
    list.push({
      id: `mage-${ch.id}`,
      ...spots[i],
      facing: 'down',
      sprite: { type: 'mage', id: ch.id },
      interact: () =>
        allClear(p)
          ? talk(`* 嘿，${getCharacter(p.character).nameZh}！`, '* 典禮結束了，要不要一起跳一段？')
          : talk(`* 嘿，我是${ch.nameZh}。`, ...ch.npcLines),
    });
  });

  // ---- 三年級教室 ----
  list.push({
    id: 'teacher',
    ...at(37.5, 16),
    facing: 'down',
    sprite: { type: 'npc', preset: 'teacher' },
    interact: () =>
      allClear(p)
        ? talk('* 謝謝你。那孩子……終於笑了。')
        : talk('* 你要去幫那位同學？', '* 記得：雙手結出三印，再往兩側划開，法術才會發動。', '* 重擊來之前握緊拳頭，可以完美格擋。'),
  });
  list.push({
    id: 'glasses',
    ...at(33.5, 18),
    facing: 'down',
    sprite: { type: 'npc', preset: 'glasses' },
    interact: () =>
      allClear(p)
        ? talk('* 我把桌上的字改成「再拔一獎（已拔）」了。')
        : talk('* 這張桌子上刻著「再拔一獎」。', '* 不是我刻的喔。真的。'),
  });

  // ---- 實習工廠與選手室 ----
  list.push({
    id: 'junior',
    ...at(43.5, 16),
    facing: 'up',
    sprite: { type: 'npc', preset: 'junior' },
    interact: () =>
      allClear(p)
        ? talk(
            '* 剛才這塊電路板的焊點一次過關了！每個接腳都像小火山一樣漂亮！',
            '* 看到王學長重新露出笑容，我也要朝下一屆全國技能競賽金牌前進！'
          )
        : talk(
            '* 滋……（烙鐵碰上松香，冒出一縷白煙）',
            '* 學長！啊不對，你是來幫忙的法師前輩吧？',
            '* 我是王同學的學弟，正在這間選手室趕練雙面電路板焊接與除錯的題目。',
            '* 以前王學長每天都陪我在這張焊接台練到很晚……他初選第一，市長獎怎麼會落選呢？',
            '* 我一定會把題目練到零失誤，絕對不讓學長的努力白費！'
          ),
  });
  list.push({
    id: 'instructor',
    ...at(50.5, 17),
    facing: 'left',
    sprite: { type: 'npc', preset: 'instructor' },
    interact: () => ({
      kind: 'drill',
      lines: allClear(p)
        ? [
            N('* 評選程序終於公開透明了。看來我們在實習工廠裡熬過的所有夜晚，沒有白費。'),
            N('* 要不要順便來場「30 秒結印限時特訓」，維持一下手感？'),
          ]
        : [
            N('* 烙鐵拿穩、焊錫點準——控溫 350 度左右最穩定。'),
            N('* 王同學是我們科裡最拚的選手，初選第一、績優保送卻落得這種結果……連我這指導老師都替他抱不平。'),
            N('* 上戰場前要不要先做一輪「30 秒結印限時特訓」？通過可獲得【導師特訓】戰鬥增益！'),
          ],
    }),
  });

  // ---- 校園支線：4 份關鍵真相線索（收集齊全解鎖隱藏終極奧義與真結局） ----
  const collected = new Set<ClueId>(p.clues ?? []);
  const clueSpots: Record<ClueId, { x: number; y: number }> = {
    meeting_minutes: at(35.5, 16), // 三年級教室
    omitted_list: at(11.5, 16),    // 中庭公佈欄旁
    junior_board: at(46.5, 25),    // 實習工廠下排焊接台旁
    appeal_stub: at(48.5, 16),     // 選手室零件櫃旁
  };
  for (const clue of CAMPUS_CLUES) {
    if (collected.has(clue.id)) continue;
    list.push({
      id: `clue-${clue.id}`,
      ...clueSpots[clue.id],
      facing: 'down',
      sprite: { type: 'clue' },
      halfW: 6,
      interact: () => ({
        kind: 'clue',
        clueId: clue.id,
        lines: clue.lines.map(N),
      }),
    });
  }

  // ---- 評審會場：第一幕 ----
  list.push({
    id: 'boss-0',
    ...at(4.5, 16),
    facing: 'down',
    sprite: { type: 'boss', bossIndex: 0, pose: c[0] ? 'kneel' : 'stand' },
    halfW: 9,
    trigger: c[0] ? undefined : { x0: 1, y0: 19, x1: 6, y1: 22 },
    interact: () =>
      c[0]
        ? talk('* 失格怒炎安靜地坐著。', '* 桌上散落著評選會議紀錄——終於公開了。')
        : {
            kind: 'boss',
            bossIndex: 0,
            lines: [N('* 評審會場裡熱得讓人喘不過氣。'), B('「初選第一、績優保送……」'), B('「憑什麼說一切合乎規定？！」')],
          },
  });

  // ---- 大禮堂：第二幕 ----
  list.push({
    id: 'boss-1',
    ...(c[1] ? at(24.5, 12) : at(20, 9.2)),
    facing: 'down',
    sprite: { type: 'boss', bossIndex: 1, pose: c[1] ? 'kneel' : 'stand' },
    halfW: 12,
    trigger: c[1] ? undefined : { x0: 18, y0: 10, x1: 21, y1: 12 },
    interact: () =>
      c[1]
        ? { kind: 'talk', lines: [B('「名單上……明明有我的名字。」'), B('「謝謝你，沒有把我當成雜音。」')] }
        : {
            kind: 'boss',
            bossIndex: 1,
            lines: [N('* 禮堂裡雷聲轟隆，名單漫天飛舞。'), B('「連原本該給我的獎都能漏掉……」'), B('「事後補寄就算了嗎？！」')],
          },
  });
  list.push({
    id: 'save-hall',
    ...at(11.5, 12),
    facing: 'down',
    sprite: { type: 'save' },
    halfW: 5,
    interact: () => ({ kind: 'save', lines: [N('* （禮堂裡瀰漫著緊張的氣氛。）'), N('* （你充滿了決心。）')] }),
  });

  // ---- 大禮堂舞台：最終幕（第二幕結束後才出現） ----
  if (c[1]) {
    list.push({
      id: 'boss-2',
      ...at(20, 4),
      facing: 'down',
      sprite: { type: 'boss', bossIndex: 2, pose: c[2] ? 'kneel' : 'stand' },
      halfW: 9,
      trigger: c[2] ? undefined : { x0: 15, y0: 5, x1: 24, y1: 7 },
      interact: () =>
        c[2]
          ? {
              kind: 'certificate',
              lines:
                (p.clues?.length ?? 0) >= CAMPUS_CLUES.length
                  ? [
                      B('「你把所有評選紀錄、漏頒名單、測試板和 37 張申訴存根都找回來了……」'),
                      B('「這一次，大家終於看見完整的真相了。這張獎狀，我收下了！」'),
                      N('* ★ 真結局達成！那位同學笑著把真正的獎狀交給你看。'),
                    ]
                  : [B('「這一次，我收下了。」'), N('* 那位同學把獎狀拿給你看。')],
            }
          : {
              kind: 'boss',
              bossIndex: 2,
              lines: [N('* 舞台中央，有人緊緊握著一張被撕成兩半的獎狀。'), B('「校方欺我太甚！！」'), B('「這張獎狀——再拔一獎！！」')],
            },
    });
  }

  return list;
}

/** 依進度額外擋住的格子（主任守門時，禮堂門口不能通過） */
export function extraBlocked(p: Progress): Array<[number, number]> {
  return p.cleared[0]
    ? []
    : [
        [19, 13],
        [20, 13],
        [19, 14],
        [20, 14],
      ];
}

/** 地圖格子本身的調查文字 */
export function examineTile(ch: string, p: Progress, tx = 0, _ty = 0): Interaction | null {
  switch (ch) {
    case 'B':
      return allClear(p)
        ? talk('* 公佈欄貼了一張新的公告：', '* 「評選程序全面公開，並補發正式書面說明。」')
        : p.cleared[0]
          ? talk('* 公佈欄貼著「市長獎得獎名單」。', '* 旁邊多了一張紙：「評選會議紀錄 已尋獲」。')
          : talk('* 公佈欄貼著「市長獎得獎名單」。', '* 第一名的欄位……被撕掉了一角。');
    case 'V':
      return talk('* 自動販賣機。「結印能量飲」——售完。', '* 投幣口塞著一張紙條：「再拔一獎」。');
    case 'w':
      return talk('* 噴水池。水面映著你結印的雙手。');
    case 'n':
      if (tx >= 40) {
        return talk('* 「臺北市立內湖高工・實習工廠」', '* 內設電子／電機選手室。走廊盡頭傳來焊錫松香的味道。');
      }
      return talk('* 「內湖高工・畢業典禮 今日舉行」', '* 下面有人用紅筆寫了一行小字：「再拔一獎」。');
    case 'S':
      return {
        kind: 'solder',
        lines: allClear(p)
          ? [
              N('* 專業焊接台。綠色防靜電墊上擺著剛測完波形的電路板，350°C 控溫烙鐵正穩定待命中。'),
              N('* 要使用這張焊接台進行「精密點焊校準」，強化戰鬥增益嗎？'),
            ]
          : [
              N('* 專業焊接台。綠色防靜電墊上放著 350°C 控溫烙鐵與待焊的濾波電容電路板。'),
              N('* 抓準時機焊好 3 顆接點就能獲得【精密焊點 / 過載電容】戰鬥增益！要現在開始焊接嗎？'),
            ],
      };
    case 'k':
      return talk('* 警衛室。桌上攤著一本訪客登記簿。', '* 最後一行寫著：「申訴人，第 37 次來訪」。');
    case 't':
      return p.cleared[0]
        ? talk('* 評選會議紀錄攤在桌上。每一頁都蓋著「公開」。')
        : talk('* 長桌上排著寫著「評審」的名牌——上面沒有名字。');
    case 'e':
      return talk('* 一張課桌。抽屜裡塞滿了考卷。');
    case 'L':
      return tx >= 40
        ? talk('* 零件與工具櫃。貼著「電阻、電容、IC、松香焊錫、三用電表」的標籤。')
        : talk('* 置物櫃。鎖著。');
    case 'h':
      return talk('* 禮堂的座椅。椅背上貼著畢業生的名字。');
    case 'T':
      return talk('* 一棵老樹。樹皮上刻著好幾屆學長姐的名字。');
    case 'b':
      return talk('* 一張長椅。');
    case 'f':
      return talk('* 花圃裡的花開得正好。');
    case 'u':
      return talk('* 一盆有點枯的盆栽。');
    case 'g':
      return talk('* 校門柱。上面掛著「畢業快樂」的布條。');
    default:
      return null;
  }
}
